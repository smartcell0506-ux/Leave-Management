import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  UUID_REGEX,
  makeAdminClient,
  resolveDutyCallerScope,
} from '@/lib/unit-duties-server';

async function fetchAllUnitStaffForDuties(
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
        'id, pno_number, full_name, rank_id, unit_id, role, mobile, cug_number, duty_post_code, duty_post_note, duty_post_updated_at'
      )
      .eq('unit_id', unitId)
      .eq('is_active', true)
      .neq('role', 'SUPER_ADMIN')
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
        { error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.' },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    const scope = await resolveDutyCallerScope(adminClient, user.id);

    if (!scope) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (scope.units.length === 0) {
      return NextResponse.json({
        units: [],
        selectedUnitId: '',
        dutyPosts: [],
        externalDutyTypes: [],
        staff: [],
        ranks: [],
        activeDeployments: [],
        recentDeployments: [],
        activeLeavesByApplicant: {},
      });
    }

    const url = new URL(request.url);
    const requestedUnitId = url.searchParams.get('unitId')?.trim() || '';
    if (requestedUnitId && !UUID_REGEX.test(requestedUnitId)) {
      return NextResponse.json({ error: 'Invalid unitId.' }, { status: 400 });
    }

    const allowedSet = new Set(scope.units.map((u) => u.id));
    if (requestedUnitId && !allowedSet.has(requestedUnitId)) {
      return NextResponse.json(
        { error: 'You are not authorized to access this unit.' },
        { status: 403 }
      );
    }

    const preferredFromProfile =
      scope.caller.unit_id && allowedSet.has(scope.caller.unit_id)
        ? scope.caller.unit_id
        : '';
    const selectedUnitId = requestedUnitId || preferredFromProfile || scope.units[0].id;

    await Promise.allSettled([
      serverSupabase.rpc('flag_overstay_leaves'),
      serverSupabase.rpc('expire_unactioned_leaves'),
    ]);

    const [
      staff,
      ranksRes,
      postsRes,
      typesRes,
      activeDepRes,
      recentDepRes,
      leavesRes,
    ] = await Promise.all([
      fetchAllUnitStaffForDuties(adminClient, selectedUnitId),
      adminClient
        .from('ranks')
        .select('id, name_en, name_hi, code')
        .order('is_gazetted', { ascending: true })
        .order('name_en', { ascending: true }),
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
      adminClient
        .from('external_duty_deployments')
        .select('*')
        .eq('unit_id', selectedUnitId)
        .in('status', ['RETURNED', 'CANCELLED'])
        .order('updated_at', { ascending: false })
        .limit(40),
      adminClient
        .from('leave_applications')
        .select('id, applicant_id, status, leave_type, start_date, end_date')
        .eq('unit_id', selectedUnitId)
        .in('status', ['APPROVED', 'DEPARTED', 'OVERSTAY']),
    ]);

    if (ranksRes.error) {
      return NextResponse.json({ error: ranksRes.error.message }, { status: 400 });
    }
    if (postsRes.error) {
      return NextResponse.json({ error: postsRes.error.message }, { status: 400 });
    }
    if (typesRes.error) {
      return NextResponse.json({ error: typesRes.error.message }, { status: 400 });
    }
    if (activeDepRes.error) {
      return NextResponse.json({ error: activeDepRes.error.message }, { status: 400 });
    }
    if (recentDepRes.error) {
      return NextResponse.json({ error: recentDepRes.error.message }, { status: 400 });
    }
    if (leavesRes.error) {
      return NextResponse.json({ error: leavesRes.error.message }, { status: 400 });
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

    return NextResponse.json({
      units: scope.units,
      selectedUnitId,
      dutyPosts: postsRes.data ?? [],
      externalDutyTypes: typesRes.data ?? [],
      staff,
      ranks: ranksRes.data ?? [],
      activeDeployments: activeDepRes.data ?? [],
      recentDeployments: recentDepRes.data ?? [],
      activeLeavesByApplicant,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load unit duties.' },
      { status: 500 }
    );
  }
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

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.' },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    const scope = await resolveDutyCallerScope(adminClient, user.id);

    if (!scope || (!scope.isGlobal && scope.units.length === 0)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const body = rawBody as {
      action?: string;
      unitId?: string;
      personnelIds?: unknown;
      dutyPostCode?: string | null;
      dutyPostNote?: string | null;
      dutyTypeCode?: string;
      dutyLocation?: string | null;
      ravanagiGdNo?: string;
      startedAt?: string;
      expectedReturnDate?: string | null;
      deploymentId?: string;
      deploymentIds?: unknown;
      returnGdNo?: string;
      returnedAt?: string;
      returnRemarks?: string | null;
      cancelReason?: string | null;
    };

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const unitId = typeof body.unitId === 'string' ? body.unitId.trim() : '';

    if (!UUID_REGEX.test(unitId)) {
      return NextResponse.json({ error: 'Valid unitId is required.' }, { status: 400 });
    }

    const allowedUnitIds = new Set(scope.units.map((u) => u.id));
    if (!allowedUnitIds.has(unitId)) {
      return NextResponse.json(
        { error: 'You are not authorized to manage duties for this unit.' },
        { status: 403 }
      );
    }

    // -------------------------------------------------------------------------
    // Action 1: Assign / Clear Station Functional Duty Post
    // -------------------------------------------------------------------------
    if (action === 'ASSIGN_DUTY_POST') {
      if (!Array.isArray(body.personnelIds)) {
        return NextResponse.json(
          { error: 'personnelIds must be an array.' },
          { status: 400 }
        );
      }

      const personnelIds = Array.from(
        new Set(
          body.personnelIds.filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        )
      );
      if (personnelIds.length === 0) {
        return NextResponse.json(
          { error: 'Select at least one personnel record.' },
          { status: 400 }
        );
      }

      const rawCode =
        typeof body.dutyPostCode === 'string' && body.dutyPostCode.trim()
          ? body.dutyPostCode.trim()
          : null;

      if (rawCode) {
        const { data: postRow, error: postErr } = await adminClient
          .from('duty_posts')
          .select('code, is_active')
          .eq('code', rawCode)
          .maybeSingle();

        if (postErr || !postRow || !(postRow as { is_active: boolean }).is_active) {
          return NextResponse.json(
            { error: `Invalid or inactive duty post: ${rawCode}` },
            { status: 400 }
          );
        }
      }

      const { data: targetStaff, error: staffCheckErr } = await adminClient
        .from('profiles')
        .select('id, unit_id, full_name, duty_post_code')
        .in('id', personnelIds)
        .eq('unit_id', unitId)
        .eq('is_active', true)
        .neq('role', 'SUPER_ADMIN');

      if (staffCheckErr) {
        return NextResponse.json({ error: staffCheckErr.message }, { status: 400 });
      }
      if (!targetStaff || targetStaff.length !== personnelIds.length) {
        return NextResponse.json(
          { error: 'One or more selected personnel do not belong to this active unit.' },
          { status: 400 }
        );
      }

      const touchedSsi =
        rawCode === 'SSI' ||
        (targetStaff as Array<{ duty_post_code?: string | null }>).some(
          (s) => s.duty_post_code === 'SSI'
        );

      const noteTrimmed =
        typeof body.dutyPostNote === 'string' && body.dutyPostNote.trim()
          ? body.dutyPostNote.trim().slice(0, 120)
          : null;

      const updatePayload: Record<string, unknown> = {
        duty_post_code: rawCode,
        duty_post_updated_at: new Date().toISOString(),
      };
      if (rawCode === null) {
        updatePayload.duty_post_note = null;
      } else if (body.dutyPostNote !== undefined) {
        updatePayload.duty_post_note = noteTrimmed;
      }

      const { error: updErr } = await adminClient
        .from('profiles')
        .update(updatePayload)
        .in('id', personnelIds)
        .eq('unit_id', unitId);

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }

      if (touchedSsi) {
        const { error: rpcErr } = await adminClient.rpc('resync_unit_acting_ssi', {
          p_unit_id: unitId,
        });
        if (rpcErr) {
          return NextResponse.json({ error: rpcErr.message }, { status: 400 });
        }
      }

      return NextResponse.json({
        updatedCount: personnelIds.length,
        dutyPostCode: rawCode,
      });
    }

    // -------------------------------------------------------------------------
    // Action 2: Mark External Duty Departure (RJB / Yellow Zone / etc.)
    // -------------------------------------------------------------------------
    if (action === 'MARK_EXTERNAL_DUTY') {
      if (!Array.isArray(body.personnelIds)) {
        return NextResponse.json(
          { error: 'personnelIds must be an array.' },
          { status: 400 }
        );
      }

      const personnelIds = Array.from(
        new Set(
          body.personnelIds.filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        )
      );
      if (personnelIds.length === 0) {
        return NextResponse.json(
          { error: 'कम से कम 1 कर्मी चुनें (Select at least one personnel).' },
          { status: 400 }
        );
      }

      const dutyTypeCode =
        typeof body.dutyTypeCode === 'string' ? body.dutyTypeCode.trim() : '';
      const ravanagiGdNo =
        typeof body.ravanagiGdNo === 'string' ? body.ravanagiGdNo.trim() : '';

      if (!dutyTypeCode) {
        return NextResponse.json(
          { error: 'ड्यूटी का प्रकार चुनें (Duty type is required).' },
          { status: 400 }
        );
      }
      if (!ravanagiGdNo) {
        return NextResponse.json(
          { error: 'रवानगी GD संख्या आवश्यक है (Ravanagi GD Number is required).' },
          { status: 400 }
        );
      }

      const { data: typeRow, error: typeErr } = await adminClient
        .from('external_duty_types')
        .select('code, is_active')
        .eq('code', dutyTypeCode)
        .maybeSingle();

      if (typeErr || !typeRow || !(typeRow as { is_active: boolean }).is_active) {
        return NextResponse.json(
          { error: `Invalid or inactive duty type: ${dutyTypeCode}` },
          { status: 400 }
        );
      }

      const { data: targetStaff, error: staffErr } = await adminClient
        .from('profiles')
        .select('id, full_name, unit_id')
        .in('id', personnelIds)
        .eq('unit_id', unitId)
        .eq('is_active', true)
        .neq('role', 'SUPER_ADMIN');

      if (staffErr) {
        return NextResponse.json({ error: staffErr.message }, { status: 400 });
      }
      if (!targetStaff || targetStaff.length !== personnelIds.length) {
        return NextResponse.json(
          { error: 'Selected personnel must actively belong to this unit.' },
          { status: 400 }
        );
      }

      const nameMap = new Map<string, string>(
        (targetStaff as Array<{ id: string; full_name: string }>).map((p) => [
          p.id,
          p.full_name,
        ])
      );

      // Guardrail 1: Cannot send someone on Out-Duty if DEPARTED/OVERSTAY on Leave
      const { data: onLeaveRows, error: leaveErr } = await adminClient
        .from('leave_applications')
        .select('applicant_id, status')
        .in('applicant_id', personnelIds)
        .in('status', ['DEPARTED', 'OVERSTAY']);

      if (leaveErr) {
        return NextResponse.json({ error: leaveErr.message }, { status: 400 });
      }
      if (onLeaveRows && onLeaveRows.length > 0) {
        const names = (onLeaveRows as Array<{ applicant_id: string }>)
          .map((r) => nameMap.get(r.applicant_id) || r.applicant_id)
          .join(', ');
        return NextResponse.json(
          {
            error: `ये कर्मी अभी अवकाश पर हैं, पहले अवकाश वापसी (Return) दर्ज करें: ${names}`,
          },
          { status: 409 }
        );
      }

      // Guardrail 2: Cannot have two simultaneous ACTIVE external duties
      const { data: alreadyOutRows, error: activeErr } = await adminClient
        .from('external_duty_deployments')
        .select('personnel_id, duty_type_code')
        .in('personnel_id', personnelIds)
        .eq('status', 'ACTIVE');

      if (activeErr) {
        return NextResponse.json({ error: activeErr.message }, { status: 400 });
      }
      if (alreadyOutRows && alreadyOutRows.length > 0) {
        const names = (
          alreadyOutRows as Array<{ personnel_id: string; duty_type_code: string }>
        )
          .map(
            (r) =>
              `${nameMap.get(r.personnel_id) || r.personnel_id} (${r.duty_type_code})`
          )
          .join(', ');
        return NextResponse.json(
          {
            error: `ये कर्मी पहले से बाहरी ड्यूटी पर दर्ज हैं, पहले वापसी दर्ज करें: ${names}`,
          },
          { status: 409 }
        );
      }

      const startedIso =
        typeof body.startedAt === 'string' &&
        !Number.isNaN(new Date(body.startedAt).getTime())
          ? new Date(body.startedAt).toISOString()
          : new Date().toISOString();

      const expectedDate =
        typeof body.expectedReturnDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(body.expectedReturnDate.trim())
          ? body.expectedReturnDate.trim()
          : null;

      const dutyLocation =
        typeof body.dutyLocation === 'string' && body.dutyLocation.trim()
          ? body.dutyLocation.trim().slice(0, 140)
          : null;

      const rowsToInsert = personnelIds.map((pid) => ({
        personnel_id: pid,
        unit_id: unitId,
        duty_type_code: dutyTypeCode,
        duty_location: dutyLocation,
        ravanagi_gd_no: ravanagiGdNo.slice(0, 80),
        started_at: startedIso,
        expected_return_date: expectedDate,
        status: 'ACTIVE',
        marked_by: scope.caller.id,
      }));

      const { data: inserted, error: insertErr } = await adminClient
        .from('external_duty_deployments')
        .insert(rowsToInsert)
        .select('*');

      if (insertErr) {
        if (insertErr.code === '23505') {
          return NextResponse.json(
            { error: 'चयनित कर्मी पहले से किसी बाहरी ड्यूटी पर सक्रिय हैं।' },
            { status: 409 }
          );
        }
        return NextResponse.json({ error: insertErr.message }, { status: 400 });
      }

      return NextResponse.json(
        { insertedCount: inserted?.length ?? 0, deployments: inserted ?? [] },
        { status: 201 }
      );
    }

    // -------------------------------------------------------------------------
    // Action 3: Edit an Active External Duty Deployment
    // -------------------------------------------------------------------------
    if (action === 'EDIT_EXTERNAL_DUTY') {
      const deploymentId =
        typeof body.deploymentId === 'string' ? body.deploymentId.trim() : '';
      if (!UUID_REGEX.test(deploymentId)) {
        return NextResponse.json(
          { error: 'Valid deploymentId is required.' },
          { status: 400 }
        );
      }

      const dutyTypeCode =
        typeof body.dutyTypeCode === 'string' ? body.dutyTypeCode.trim() : '';
      const ravanagiGdNo =
        typeof body.ravanagiGdNo === 'string' ? body.ravanagiGdNo.trim() : '';

      if (!dutyTypeCode || !ravanagiGdNo) {
        return NextResponse.json(
          { error: 'ड्यूटी प्रकार और रवानगी GD संख्या आवश्यक है।' },
          { status: 400 }
        );
      }

      const { data: typeRow, error: typeErr } = await adminClient
        .from('external_duty_types')
        .select('code, is_active')
        .eq('code', dutyTypeCode)
        .maybeSingle();

      if (typeErr || !typeRow || !(typeRow as { is_active: boolean }).is_active) {
        return NextResponse.json(
          { error: `Invalid or inactive duty type: ${dutyTypeCode}` },
          { status: 400 }
        );
      }

      const patch: Record<string, unknown> = {
        duty_type_code: dutyTypeCode,
        ravanagi_gd_no: ravanagiGdNo.slice(0, 80),
        duty_location:
          typeof body.dutyLocation === 'string' && body.dutyLocation.trim()
            ? body.dutyLocation.trim().slice(0, 140)
            : null,
        expected_return_date:
          typeof body.expectedReturnDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(body.expectedReturnDate.trim())
            ? body.expectedReturnDate.trim()
            : null,
      };

      if (
        typeof body.startedAt === 'string' &&
        !Number.isNaN(new Date(body.startedAt).getTime())
      ) {
        patch.started_at = new Date(body.startedAt).toISOString();
      }

      const { data: updated, error: updErr } = await adminClient
        .from('external_duty_deployments')
        .update(patch)
        .eq('id', deploymentId)
        .eq('unit_id', unitId)
        .eq('status', 'ACTIVE')
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }
      if (!updated) {
        return NextResponse.json(
          { error: 'Active out-duty deployment not found for this unit.' },
          { status: 404 }
        );
      }

      return NextResponse.json({ deployment: updated });
    }

    // -------------------------------------------------------------------------
    // Action 4: Cancel a Mistaken Active External Duty Deployment
    // -------------------------------------------------------------------------
    if (action === 'CANCEL_EXTERNAL_DUTY') {
      if (!Array.isArray(body.deploymentIds)) {
        return NextResponse.json(
          { error: 'deploymentIds must be an array.' },
          { status: 400 }
        );
      }

      const deploymentIds = Array.from(
        new Set(
          body.deploymentIds.filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        )
      );
      if (deploymentIds.length === 0) {
        return NextResponse.json(
          { error: 'Select at least one active deployment to cancel.' },
          { status: 400 }
        );
      }

      const reason =
        typeof body.cancelReason === 'string' && body.cancelReason.trim()
          ? body.cancelReason.trim().slice(0, 160)
          : 'Cancelled mistaken out-duty entry';

      const { data: cancelled, error: cancelErr } = await adminClient
        .from('external_duty_deployments')
        .update({
          status: 'CANCELLED',
          returned_at: new Date().toISOString(),
          return_remarks: reason,
          returned_by: scope.caller.id,
        })
        .in('id', deploymentIds)
        .eq('unit_id', unitId)
        .eq('status', 'ACTIVE')
        .select('*');

      if (cancelErr) {
        return NextResponse.json({ error: cancelErr.message }, { status: 400 });
      }
      if (!cancelled || cancelled.length === 0) {
        return NextResponse.json(
          { error: 'No matching active out-duty deployments found in this unit.' },
          { status: 404 }
        );
      }

      return NextResponse.json({
        cancelledCount: cancelled.length,
        deployments: cancelled,
      });
    }

    // -------------------------------------------------------------------------
    // Action 5: Return from External Duty (Wapsi / Aamad)
    // -------------------------------------------------------------------------
    if (action === 'RETURN_EXTERNAL_DUTY') {
      if (!Array.isArray(body.deploymentIds)) {
        return NextResponse.json(
          { error: 'deploymentIds must be an array.' },
          { status: 400 }
        );
      }

      const deploymentIds = Array.from(
        new Set(
          body.deploymentIds.filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        )
      );
      if (deploymentIds.length === 0) {
        return NextResponse.json(
          { error: 'Select at least one active deployment to mark returned.' },
          { status: 400 }
        );
      }

      const returnGdNo =
        typeof body.returnGdNo === 'string' ? body.returnGdNo.trim() : '';
      if (!returnGdNo) {
        return NextResponse.json(
          { error: 'वापसी GD संख्या आवश्यक है (Return GD Number is required).' },
          { status: 400 }
        );
      }

      const returnedIso =
        typeof body.returnedAt === 'string' &&
        !Number.isNaN(new Date(body.returnedAt).getTime())
          ? new Date(body.returnedAt).toISOString()
          : new Date().toISOString();

      // Fetch active target rows to verify existence and started_at <= returnedIso
      const { data: activeRows, error: fetchErr } = await adminClient
        .from('external_duty_deployments')
        .select('id, started_at')
        .in('id', deploymentIds)
        .eq('unit_id', unitId)
        .eq('status', 'ACTIVE');

      if (fetchErr) {
        return NextResponse.json({ error: fetchErr.message }, { status: 400 });
      }
      if (!activeRows || activeRows.length === 0) {
        return NextResponse.json(
          { error: 'No matching active out-duty deployments found in this unit.' },
          { status: 404 }
        );
      }

      const retMs = new Date(returnedIso).getTime();
      const earlierRow = (
        activeRows as Array<{ id: string; started_at: string }>
      ).find((r) => new Date(r.started_at).getTime() > retMs);

      if (earlierRow) {
        return NextResponse.json(
          { error: 'वापसी का समय रवानगी समय से पहले नहीं हो सकता (Return time cannot precede departure).' },
          { status: 400 }
        );
      }

      const returnRemarks =
        typeof body.returnRemarks === 'string' && body.returnRemarks.trim()
          ? body.returnRemarks.trim().slice(0, 160)
          : null;

      const { data: updated, error: updErr } = await adminClient
        .from('external_duty_deployments')
        .update({
          status: 'RETURNED',
          return_gd_no: returnGdNo.slice(0, 80),
          returned_at: returnedIso,
          return_remarks: returnRemarks,
          returned_by: scope.caller.id,
        })
        .in('id', deploymentIds)
        .eq('unit_id', unitId)
        .eq('status', 'ACTIVE')
        .select('*');

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }

      return NextResponse.json({
        returnedCount: updated?.length ?? 0,
        deployments: updated ?? [],
      });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to process unit duty action.' },
      { status: 500 }
    );
  }
}
