import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // If Supabase env vars are not configured yet, allow /login to render gracefully
  if (
    !supabaseUrl ||
    !supabaseAnonKey ||
    supabaseUrl.includes('your-project-id') ||
    supabaseAnonKey.includes('your-supabase-anon-key')
  ) {
    const pathname = request.nextUrl.pathname;
    if (pathname !== '/login') {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  const { data: claimsData } = await supabase.auth.getClaims();
  const hasAuthenticatedUser = Boolean(claimsData?.claims?.sub);

  const pathname = request.nextUrl.pathname;
  const isLoginPage = pathname === '/login';
  const isPublicPassRoute =
    pathname === '/verify-pass' || pathname.startsWith('/verify-pass/');
  const isPublicApiRoute =
    pathname.startsWith('/api/cron/') || pathname.startsWith('/api/auth/');
  const isManifestRoute =
    pathname === '/manifest.webmanifest' ||
    pathname === '/manifest.json' ||
    pathname === '/sw.js';

  if (
    !hasAuthenticatedUser &&
    !isLoginPage &&
    !isPublicPassRoute &&
    !isPublicApiRoute &&
    !isManifestRoute
  ) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  if (hasAuthenticatedUser && isLoginPage) {
    // Confirm live session with getUser() before redirecting /login -> / to prevent redirect loops
    const {
      data: { user: verifiedUser },
    } = await supabase.auth.getUser();
    if (verifiedUser) {
      const url = request.nextUrl.clone();
      url.pathname = '/';
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
