import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { DiscrepancyIssueType } from '@/types/database';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeAdminClient(supabaseUrl: string, serviceRoleKey: string) {
  return createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

async function resolveAuthorityUnitIds(
  adminClient: ReturnType<typeof makeAdminClient>,
  caller: {
    id: string;
    role: string;
    seat_id: string | null;
    unit_id: string | null;
  }
): Promise<string[]> {
  const unitIdSet = new Set<string>();

  // Check Level 1 seats held directly or via acting charge (strictly authority_level = 1)
  const seatOrParts = [
    caller.seat_id ? `id.eq.${caller.seat_id}` : null,
    `user_id.eq.${caller.id}`,
    `acting_user_id.eq.${caller.id}`,
  ].filter(Boolean);

  let holdsLevel1Seat = false;

  if (seatOrParts.length > 0) {
    const { data: heldSeats } = await adminClient
      .from('seats')
      .select('id, authority_level')
      .eq('authority_level', 1)
      .or(seatOrParts.join(','));

    const heldSeatIds = ((heldSeats ?? []) as Array<{ id: string }>).map(
      (s) => s.id
    );

    if (heldSeatIds.length > 0) {
      holdsLevel1Seat = true;
      const { data: routingRows } = await adminClient
        .from('routing_matrix')
        .select('unit_id')
        .in('level_1_seat_id', heldSeatIds);

      for (const row of (routingRows ?? []) as Array<{ unit_id?: string | null }>) {
        if (row.unit_id) unitIdSet.add(row.unit_id);
      }
    }
  }

  // Fallback to caller's unit_id ONLY when caller actually holds a Level 1 seat
  if (unitIdSet.size === 0 && holdsLevel1Seat && caller.unit_id) {
    unitIdSet.add(caller.unit_id);
  }

  return Array.from(unitIdSet);
}

async function fetchAllUnitStaff(
  adminClient: ReturnType<typeof makeAdminClient>,
  unitId: string
) {
  const pageSize = 1000;
  let from = 0;
  const allRows: Array<Record<string, unknown>> = [];

  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await adminClient
      .from('profiles')
      .select(
        'id, pno_number, full_name, rank_id, unit_id, role, mobile, cug_number, duty_post_code, duty_post_note'
      )
      .eq('unit_id', unitId)
      .eq('is_active', true)
      .order('full_name', { ascending: true })
      .range(from, to);

    if (error) throw error;
    const batch = (data ?? []) as Array<Record<string, unknown>>;
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}

export async function GET(request: Request) {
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
        {
          code: 'SERVICE_ROLE_MISSING',
          error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
        },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);

    const { data: callerProfile, error: profileError } = await adminClient
      .from('profiles')
      .select('id, role, seat_id, unit_id, is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || !callerProfile) {
      return NextResponse.json(
        { error: profileError?.message || 'Active profile not found.' },
        { status: 403 }
      );
    }

    const caller = callerProfile as {
      id: string;
      role: string;
      seat_id: string | null;
      unit_id: string | null;
      is_active: boolean;
    };

    if (
      !caller.is_active ||
      (caller.role !== 'AUTHORITY' && caller.role !== 'SUPER_ADMIN')
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    let units: Array<{
      id: string;
      name_en: string;
      name_hi: string;
      unit_type: string;
    }> = [];

    if (caller.role === 'SUPER_ADMIN') {
      const { data: allUnitsData, error: allUnitsErr } = await adminClient
        .from('units')
        .select('id, name_en, name_hi, unit_type')
        .eq('is_active', true)
        .order('name_en', { ascending: true })
        .range(0, 999);
      if (allUnitsErr) {
        return NextResponse.json({ error: allUnitsErr.message }, { status: 400 });
      }
      units = (allUnitsData ?? []) as typeof units;
    } else {
      const resolvedUnitIds = await resolveAuthorityUnitIds(adminClient, caller);
      if (resolvedUnitIds.length > 0) {
        const { data: unitsData, error: unitsError } = await adminClient
          .from('units')
          .select('id, name_en, name_hi, unit_type')
          .in('id', resolvedUnitIds)
          .eq('is_active', true)
          .order('name_en', { ascending: true });

        if (unitsError) {
          return NextResponse.json(
            { error: unitsError.message },
            { status: 400 }
          );
        }
        units = (unitsData ?? []) as typeof units;
      }
    }

    if (units.length === 0) {
      if (caller.role !== 'SUPER_ADMIN') {
        return NextResponse.json(
          { error: 'No active Level 1 unit assigned to your seat.' },
          { status: 403 }
        );
      }
      return NextResponse.json({
        units: [],
        selectedUnitId: '',
        staff: [],
        ranks: [],
        activeLeavesByApplicant: {},
        reports: [],
        dutyPosts: [],
        externalDutyTypes: [],
        activeDeployments: [],
      });
    }

    const url = new URL(request.url);
    const requestedUnitId = url.searchParams.get('unitId')?.trim() || '';
    if (requestedUnitId && !UUID_REGEX.test(requestedUnitId)) {
      return NextResponse.json({ error: 'Invalid unitId.' }, { status: 400 });
    }
    const allowedSet = new Set(units.map((u) => u.id));
    if (requestedUnitId && !allowedSet.has(requestedUnitId)) {
      return NextResponse.json(
        { error: 'You are not authorized to inspect this unit.' },
        { status: 403 }
      );
    }
    const preferredFromProfile =
      caller.unit_id && allowedSet.has(caller.unit_id) ? caller.unit_id : '';
    const selectedUnitId = requestedUnitId || preferredFromProfile || units[0].id;

    // Ensure overstay and midnight expiry statuses are current
    await Promise.allSettled([
      serverSupabase.rpc('flag_overstay_leaves'),
      serverSupabase.rpc('expire_unactioned_leaves'),
    ]);

    const [staff, ranksRes, leavesRes, reportsRes, postsRes, typesRes, activeDepRes] =
      await Promise.all([
        fetchAllUnitStaff(adminClient, selectedUnitId),
        adminClient
          .from('ranks')
          .select('id, name_en, name_hi, code')
          .order('is_gazetted', { ascending: true })
          .order('name_en', { ascending: true }),
        adminClient
          .from('leave_applications')
          .select('id, applicant_id, status, leave_type, start_date, end_date')
          .eq('unit_id', selectedUnitId)
          .in('status', ['APPROVED', 'DEPARTED', 'OVERSTAY']),
        adminClient
          .from('force_discrepancy_reports')
          .select('*')
          .eq('unit_id', selectedUnitId)
          .order('created_at', { ascending: false }),
        adminClient
          .from('duty_posts')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('name_en', { ascending: true }),
        adminClient
          .from('external_duty_types')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('name_en', { ascending: true }),
        adminClient
          .from('external_duty_deployments')
          .select('*')
          .eq('unit_id', selectedUnitId)
          .eq('status', 'ACTIVE')
          .order('started_at', { ascending: false }),
      ]);

    if (ranksRes.error) {
      return NextResponse.json({ error: ranksRes.error.message }, { status: 400 });
    }
    if (leavesRes.error) {
      return NextResponse.json(
        { error: leavesRes.error.message },
        { status: 400 }
      );
    }
    if (reportsRes.error) {
      return NextResponse.json(
        { error: reportsRes.error.message },
        { status: 400 }
      );
    }

    const activeLeavesByApplicant: Record<
      string,
      {
        id: string;
        applicant_id: string;
        status: string;
        leave_type: string;
        start_date: string;
        end_date: string;
      }
    > = {};

    for (const row of (leavesRes.data ?? []) as Array<{
      id: string;
      applicant_id: string;
      status: string;
      leave_type: string;
      start_date: string;
      end_date: string;
    }>) {
      const existing = activeLeavesByApplicant[row.applicant_id];
      const priority: Record<string, number> = {
        OVERSTAY: 3,
        DEPARTED: 2,
        APPROVED: 1,
      };
      if (
        !existing ||
        (priority[row.status] ?? 0) >= (priority[existing.status] ?? 0)
      ) {
        activeLeavesByApplicant[row.applicant_id] = row;
      }
    }

    if (postsRes.error) {
      return NextResponse.json({ error: postsRes.error.message }, { status: 400 });
    }
    if (typesRes.error) {
      return NextResponse.json({ error: typesRes.error.message }, { status: 400 });
    }
    if (activeDepRes.error) {
      return NextResponse.json(
        { error: activeDepRes.error.message },
        { status: 400 }
      );
    }

    // Fetch incoming active external-duty personnel from other units whose duty type routes through selectedUnitId (e.g. RJB_DUTY -> RJB Parisar Suraksha)
    const routedDutyCodes = ((typesRes.data ?? []) as Array<{
      code: string;
      routing_unit_id?: string | null;
    }>)
      .filter((t) => t.routing_unit_id === selectedUnitId)
      .map((t) => t.code);

    let incomingDeployments: Array<{
      deployment: Record<string, unknown>;
      person: Record<string, unknown> | null;
      homeUnit: { id: string; name_en: string; name_hi: string } | null;
    }> = [];

    if (routedDutyCodes.length > 0) {
      const { data: incDepData } = await adminClient
        .from('external_duty_deployments')
        .select('*')
        .in('duty_type_code', routedDutyCodes)
        .eq('status', 'ACTIVE')
        .neq('unit_id', selectedUnitId)
        .order('started_at', { ascending: false })
        .range(0, 999);

      const incDeps = (incDepData ?? []) as Array<{
        id: string;
        personnel_id: string;
        unit_id: string;
      }>;

      if (incDeps.length > 0) {
        const incPersonIds = Array.from(new Set(incDeps.map((d) => d.personnel_id)));
        const incUnitIds = Array.from(new Set(incDeps.map((d) => d.unit_id)));

        const [incProfilesRes, incUnitsRes] = await Promise.all([
          adminClient
            .from('profiles')
            .select('id, pno_number, full_name, rank_id, unit_id, mobile, cug_number')
            .in('id', incPersonIds),
          adminClient
            .from('units')
            .select('id, name_en, name_hi')
            .in('id', incUnitIds),
        ]);

        const incPersonMap: Record<string, Record<string, unknown>> = {};
        for (const p of (incProfilesRes.data ?? []) as Array<Record<string, unknown>>) {
          if (typeof p.id === 'string') incPersonMap[p.id] = p;
        }
        const incUnitMap: Record<string, { id: string; name_en: string; name_hi: string }> = {};
        for (const u of (incUnitsRes.data ?? []) as Array<{
          id: string;
          name_en: string;
          name_hi: string;
        }>) {
          incUnitMap[u.id] = u;
        }

        incomingDeployments = incDeps.map((dep) => ({
          deployment: dep as unknown as Record<string, unknown>,
          person: incPersonMap[dep.personnel_id] ?? null,
          homeUnit: incUnitMap[dep.unit_id] ?? null,
        }));
      }
    }

    return NextResponse.json({
      units,
      selectedUnitId,
      staff,
      ranks: ranksRes.data ?? [],
      activeLeavesByApplicant,
      reports: reportsRes.data ?? [],
      dutyPosts: postsRes.data ?? [],
      externalDutyTypes: typesRes.data ?? [],
      activeDeployments: activeDepRes.data ?? [],
      incomingDeployments,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Unable to load unit force data.',
      },
      { status: 500 }
    );
  }
}

interface ReportDiscrepancyBody {
  unit_id?: string;
  issue_type?: DiscrepancyIssueType;
  pno_or_name?: string;
  details?: string;
}

const VALID_ISSUE_TYPES: DiscrepancyIssueType[] = [
  'MISSING_STAFF',
  'EXTRA_STAFF',
  'WRONG_RANK',
  'OTHER',
];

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

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        {
          code: 'SERVICE_ROLE_MISSING',
          error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
        },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);

    const { data: callerProfile, error: profileError } = await adminClient
      .from('profiles')
      .select('id, role, seat_id, unit_id, is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || !callerProfile) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const caller = callerProfile as {
      id: string;
      role: string;
      seat_id: string | null;
      unit_id: string | null;
      is_active: boolean;
    };

    if (
      !caller.is_active ||
      (caller.role !== 'AUTHORITY' && caller.role !== 'SUPER_ADMIN')
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as ReportDiscrepancyBody | null;
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const unitId = (body.unit_id ?? '').trim();
    const issueType = body.issue_type;
    const pnoOrName = (body.pno_or_name ?? '').trim();
    const details = (body.details ?? '').trim();

    if (
      !unitId ||
      !UUID_REGEX.test(unitId) ||
      !issueType ||
      !VALID_ISSUE_TYPES.includes(issueType) ||
      !pnoOrName ||
      !details
    ) {
      return NextResponse.json(
        { error: 'Unit, issue type, PNO/Name, and details are required.' },
        { status: 400 }
      );
    }

    if (caller.role !== 'SUPER_ADMIN') {
      const resolvedUnitIds = await resolveAuthorityUnitIds(adminClient, caller);
      if (!resolvedUnitIds.includes(unitId)) {
        return NextResponse.json(
          { error: 'Forbidden: unit is outside your assigned jurisdiction.' },
          { status: 403 }
        );
      }
    }

    const { error: insertError } = await adminClient
      .from('force_discrepancy_reports')
      .insert({
        unit_id: unitId,
        reported_by: caller.id,
        issue_type: issueType,
        pno_or_name: pnoOrName,
        details,
      });

    if (insertError) {
      console.error('[unit-force] discrepancy insert failed:', insertError.message);
      return NextResponse.json(
        { error: 'Unable to submit discrepancy report. Please try again.' },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unable to submit discrepancy report.',
      },
      { status: 500 }
    );
  }
}
