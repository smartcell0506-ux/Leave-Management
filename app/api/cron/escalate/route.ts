import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

function hasValidCronSecret(request: Request): boolean {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret) return false;

  const headerSecret = request.headers.get('x-cron-secret');
  const authHeader = request.headers.get('authorization');
  const bearerSecret = authHeader?.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : null;

  return headerSecret === configuredSecret || bearerSecret === configuredSecret;
}

async function handleEscalate(request: Request) {
  try {
    // Path A: External cron call authenticated via CRON_SECRET
    if (hasValidCronSecret(request)) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

      if (!supabaseUrl || !serviceRoleKey) {
        return NextResponse.json(
          {
            error:
              'SUPABASE_SERVICE_ROLE_KEY is required for secret-header cron execution.',
          },
          { status: 503 }
        );
      }

      const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const { data, error } = await adminClient.rpc('escalate_overdue_leaves');
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      return NextResponse.json({
        escalated_count: typeof data === 'number' ? data : 0,
        executed_at: new Date().toISOString(),
      });
    }

    // Path B: Authenticated Super Admin manual trigger
    const serverSupabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await serverSupabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const [{ data: callerProfile }, { data: heldL4Seats }] = await Promise.all([
      serverSupabase
        .from('profiles')
        .select('role, is_active, seat:seats(authority_level)')
        .eq('id', user.id)
        .maybeSingle(),
      serverSupabase
        .from('seats')
        .select('id')
        .eq('authority_level', 4)
        .or(`user_id.eq.${user.id},acting_user_id.eq.${user.id}`)
        .limit(1),
    ]);

    const seatRel = callerProfile?.seat as
      | { authority_level?: number }
      | { authority_level?: number }[]
      | null
      | undefined;
    const authorityLevel = Array.isArray(seatRel)
      ? seatRel[0]?.authority_level
      : seatRel?.authority_level;
    const holdsLevel4Seat =
      authorityLevel === 4 || (Array.isArray(heldL4Seats) && heldL4Seats.length > 0);

    const isAuthorizedExecutive =
      Boolean(callerProfile?.is_active) &&
      (callerProfile?.role === 'SUPER_ADMIN' ||
        (callerProfile?.role === 'AUTHORITY' && holdsLevel4Seat));

    if (!isAuthorizedExecutive) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { data, error } = await serverSupabase.rpc('escalate_overdue_leaves');
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      escalated_count: typeof data === 'number' ? data : 0,
      executed_at: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unexpected server error.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  return handleEscalate(request);
}

export async function GET(request: Request) {
  return handleEscalate(request);
}
