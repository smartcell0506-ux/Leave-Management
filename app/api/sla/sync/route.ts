import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const SYNC_COOLDOWN_MS = 180_000;

interface SlaSyncResult {
  skipped: boolean;
  expired_count: number;
  escalated_count: number;
  overstay_count: number;
  mutated: boolean;
  executed_at: string;
}

let lastSyncAt = 0;
let inFlightSync: Promise<SlaSyncResult> | null = null;

async function isExecutiveCaller(
  serverSupabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  role: string | null | undefined,
  seatRelation: unknown
): Promise<boolean> {
  if (role === 'SUPER_ADMIN') return true;
  if (role !== 'AUTHORITY') return false;

  const seatRel = seatRelation as
    | { authority_level?: number }
    | { authority_level?: number }[]
    | null
    | undefined;
  const primaryLevel = Array.isArray(seatRel)
    ? seatRel[0]?.authority_level
    : seatRel?.authority_level;
  if (primaryLevel === 4) return true;

  const { data: heldL4Seats } = await serverSupabase
    .from('seats')
    .select('id')
    .eq('authority_level', 4)
    .or(`user_id.eq.${userId},acting_user_id.eq.${userId}`)
    .limit(1);

  return Array.isArray(heldL4Seats) && heldL4Seats.length > 0;
}

async function runMaintenanceRpcs(
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<SlaSyncResult> {
  const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Always expire past-start-date leaves before escalating overdue approvals.
  const expireRes = await adminClient.rpc('expire_unactioned_leaves');
  const [escalateRes, overstayRes] = await Promise.all([
    adminClient.rpc('escalate_overdue_leaves'),
    adminClient.rpc('flag_overstay_leaves'),
  ]);

  const errors = [
    expireRes.error?.message,
    escalateRes.error?.message,
    overstayRes.error?.message,
  ].filter((msg): msg is string => Boolean(msg));

  if (errors.length > 0) {
    throw new Error(errors.join('; '));
  }

  const expiredCount = typeof expireRes.data === 'number' ? expireRes.data : 0;
  const escalatedCount = typeof escalateRes.data === 'number' ? escalateRes.data : 0;
  const overstayCount = typeof overstayRes.data === 'number' ? overstayRes.data : 0;

  lastSyncAt = Date.now();

  return {
    skipped: false,
    expired_count: expiredCount,
    escalated_count: escalatedCount,
    overstay_count: overstayCount,
    mutated: expiredCount + escalatedCount + overstayCount > 0,
    executed_at: new Date(lastSyncAt).toISOString(),
  };
}

export async function POST(request: Request) {
  try {
    const serverSupabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await serverSupabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: callerProfile, error: profileError } = await serverSupabase
      .from('profiles')
      .select('id, role, is_active, seat:seats(authority_level)')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || !callerProfile?.is_active) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const forceRequested = new URL(request.url).searchParams.get('force') === '1';
    const canForce =
      forceRequested &&
      (await isExecutiveCaller(
        serverSupabase,
        user.id,
        callerProfile.role,
        callerProfile.seat
      ));

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'Service role configuration is missing.' },
        { status: 503 }
      );
    }

    const now = Date.now();
    if (!canForce && !inFlightSync && now - lastSyncAt < SYNC_COOLDOWN_MS) {
      return NextResponse.json({
        skipped: true,
        expired_count: 0,
        escalated_count: 0,
        overstay_count: 0,
        mutated: false,
        executed_at: new Date(lastSyncAt).toISOString(),
      });
    }

    if (!inFlightSync) {
      inFlightSync = (async () => {
        try {
          return await runMaintenanceRpcs(supabaseUrl, serviceRoleKey);
        } finally {
          inFlightSync = null;
        }
      })();
    }

    const result = await inFlightSync;
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'SLA maintenance sync failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
