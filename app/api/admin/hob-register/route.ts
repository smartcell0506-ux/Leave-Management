import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { makeAdminClient } from '@/lib/unit-duties-server';

export async function GET() {
  try {
    const serverSupabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await serverSupabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.' },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('id, role, seat_id, is_active')
      .eq('id', user.id)
      .maybeSingle();

    const caller = callerProfile as {
      id: string;
      role: string;
      seat_id: string | null;
      is_active: boolean;
    } | null;

    if (!caller || !caller.is_active) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    let allowed = caller.role === 'SUPER_ADMIN';
    if (!allowed && caller.role === 'AUTHORITY') {
      const seatOr = caller.seat_id
        ? `id.eq.${caller.seat_id},user_id.eq.${caller.id},acting_user_id.eq.${caller.id}`
        : `user_id.eq.${caller.id},acting_user_id.eq.${caller.id}`;
      const { data: heldSeats } = await adminClient
        .from('seats')
        .select('seat_code, authority_level')
        .or(seatOr);

      allowed = ((heldSeats ?? []) as Array<{
        seat_code?: string | null;
        authority_level?: number | null;
      }>).some(
        (s) =>
          s.authority_level === 4 ||
          s.seat_code?.toUpperCase() === 'HEAD_CLERK'
      );
    }

    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const apps: Array<Record<string, unknown>> = [];
    let from = 0;
    const pageSize = 1000;
    while (true) {
      const { data, error } = await adminClient
        .from('leave_applications')
        .select('*')
        .eq('leave_type', 'EL')
        .in('status', ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'])
        .order('start_date', { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      const batch = (data ?? []) as Array<Record<string, unknown>>;
      apps.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }

    const [unitsRes, ranksRes, seatsRes, pendingElRes] = await Promise.all([
      adminClient
        .from('units')
        .select('*')
        .eq('is_active', true)
        .order('name_en', { ascending: true })
        .range(0, 999),
      adminClient.from('ranks').select('id, name_en, name_hi, code'),
      adminClient
        .from('seats')
        .select('id, seat_code, title_en, title_hi')
        .range(0, 999),
      adminClient
        .from('leave_applications')
        .select('id', { count: 'exact', head: true })
        .eq('leave_type', 'EL')
        .eq('status', 'PENDING'),
    ]);

    if (unitsRes.error) {
      return NextResponse.json({ error: unitsRes.error.message }, { status: 400 });
    }
    if (ranksRes.error) {
      return NextResponse.json({ error: ranksRes.error.message }, { status: 400 });
    }
    if (seatsRes.error) {
      return NextResponse.json({ error: seatsRes.error.message }, { status: 400 });
    }

    const applicantIds = Array.from(
      new Set(
        apps
          .map((a) => a.applicant_id as string | undefined)
          .filter((v): v is string => Boolean(v))
      )
    );
    const profilesById: Record<string, Record<string, unknown>> = {};
    for (let i = 0; i < applicantIds.length; i += 250) {
      const batchIds = applicantIds.slice(i, i + 250);
      const { data: profs, error: profErr } = await adminClient
        .from('profiles')
        .select('id, pno_number, full_name, rank_id, unit_id, mobile')
        .in('id', batchIds);
      if (profErr) {
        return NextResponse.json({ error: profErr.message }, { status: 400 });
      }
      for (const p of (profs ?? []) as Array<Record<string, unknown>>) {
        profilesById[p.id as string] = p;
      }
    }

    const appIds = apps
      .map((a) => a.id as string | undefined)
      .filter((v): v is string => Boolean(v));
    const approveLogsByApp: Record<string, Record<string, unknown>> = {};
    for (let i = 0; i < appIds.length; i += 250) {
      const batchIds = appIds.slice(i, i + 250);
      const { data: logs, error: logsErr } = await adminClient
        .from('approval_logs')
        .select('*')
        .in('application_id', batchIds)
        .eq('action', 'APPROVE')
        .order('created_at', { ascending: false });
      if (logsErr) {
        return NextResponse.json({ error: logsErr.message }, { status: 400 });
      }
      for (const l of (logs ?? []) as Array<Record<string, unknown>>) {
        const aid = l.application_id as string;
        if (!approveLogsByApp[aid]) approveLogsByApp[aid] = l;
      }
    }

    return NextResponse.json({
      applications: apps,
      pendingElCount: pendingElRes.count ?? 0,
      units: unitsRes.data ?? [],
      ranks: ranksRes.data ?? [],
      seats: seatsRes.data ?? [],
      profilesById,
      approveLogsByApp,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to load HOB register.' },
      { status: 500 }
    );
  }
}
