import { NextResponse } from 'next/server';
import { createClient, isServerSupabaseConfigured } from '@/lib/supabase/server';
import { loadProfileWithAdminFallback } from '@/lib/supabase/profile';

export async function GET() {
  try {
    if (!isServerSupabaseConfigured()) {
      return NextResponse.json(
        { userId: null, email: null, profile: null },
        { status: 503 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { userId: null, email: null, profile: null },
        { status: 401 }
      );
    }

    const profile = await loadProfileWithAdminFallback(supabase, user.id);

    return NextResponse.json(
      {
        userId: user.id,
        email: user.email ?? null,
        profile,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch {
    return NextResponse.json(
      { userId: null, email: null, profile: null, error: 'Failed to sync session.' },
      { status: 500 }
    );
  }
}
