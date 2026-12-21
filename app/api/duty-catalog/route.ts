import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  makeAdminClient,
  resolveDutyCallerScope,
  sanitizeCatalogCode,
} from '@/lib/unit-duties-server';
import type { DutyBadgeTone, DutyPostScope } from '@/types/database';

const ALLOWED_BADGE_TONES = new Set<DutyBadgeTone>([
  'amber',
  'orange',
  'rose',
  'sky',
  'violet',
  'indigo',
  'emerald',
  'slate',
]);

const ALLOWED_POST_SCOPES = new Set<DutyPostScope>([
  'ALL',
  'THANA',
  'POLICE_LINE',
  'THANA_LINE',
  'WING',
  'PESHI',
  'OFFICE',
]);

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
    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (!(callerProfile as { is_active?: boolean } | null)?.is_active) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const url = new URL(request.url);
    const includeInactive = url.searchParams.get('includeInactive') === '1';

    let postsQuery = adminClient
      .from('duty_posts')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name_en', { ascending: true });
    let typesQuery = adminClient
      .from('external_duty_types')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name_en', { ascending: true });

    if (!includeInactive) {
      postsQuery = postsQuery.eq('is_active', true);
      typesQuery = typesQuery.eq('is_active', true);
    }

    const [postsRes, typesRes] = await Promise.all([postsQuery, typesQuery]);
    if (postsRes.error) {
      return NextResponse.json({ error: postsRes.error.message }, { status: 400 });
    }
    if (typesRes.error) {
      return NextResponse.json({ error: typesRes.error.message }, { status: 400 });
    }

    return NextResponse.json({
      dutyPosts: postsRes.data ?? [],
      externalDutyTypes: typesRes.data ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to load duty catalog.' },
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
      return NextResponse.json(
        { error: 'Only authorized SHO, Munshi, or Super Admin can add duty categories.' },
        { status: 403 }
      );
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const body = rawBody as {
      kind?: string;
      code?: string;
      name_en?: string;
      name_hi?: string;
      short_label?: string;
      is_station_desk?: boolean;
      unit_scope?: string;
      badge_tone?: string;
      show_dedicated_tv_col?: boolean;
      sort_order?: number;
    };

    if (body.kind !== 'DUTY_POST' && body.kind !== 'EXTERNAL_DUTY_TYPE') {
      return NextResponse.json(
        { error: 'kind must be DUTY_POST or EXTERNAL_DUTY_TYPE.' },
        { status: 400 }
      );
    }
    const kind = body.kind;
    const nameEn = typeof body.name_en === 'string' ? body.name_en.trim() : '';
    const nameHi =
      typeof body.name_hi === 'string' && body.name_hi.trim()
        ? body.name_hi.trim()
        : nameEn;

    if (!nameEn || nameEn.length < 2 || nameEn.length > 60) {
      return NextResponse.json(
        { error: 'Please enter a valid English name (2-60 characters).' },
        { status: 400 }
      );
    }

    const generatedCode = sanitizeCatalogCode(
      typeof body.code === 'string' && body.code.trim() ? body.code : nameEn
    );
    if (!generatedCode || generatedCode.length < 2) {
      return NextResponse.json(
        { error: 'Could not derive a valid code from the name. Use English letters/numbers.' },
        { status: 400 }
      );
    }

    const shortLabel =
      (typeof body.short_label === 'string' ? body.short_label.trim() : '').slice(0, 14) ||
      nameEn.slice(0, 10);
    const sortOrder =
      typeof body.sort_order === 'number' && Number.isFinite(body.sort_order)
        ? Math.round(body.sort_order)
        : 200;

    if (kind === 'DUTY_POST') {
      const { data: existing } = await adminClient
        .from('duty_posts')
        .select('code')
        .eq('code', generatedCode)
        .maybeSingle();

      if (existing) {
        return NextResponse.json(
          { error: `Duty post code "${generatedCode}" already exists.` },
          { status: 409 }
        );
      }

      const rawScope = (body.unit_scope ?? 'ALL') as DutyPostScope;
      const unitScope: DutyPostScope = ALLOWED_POST_SCOPES.has(rawScope)
        ? rawScope
        : 'ALL';

      const { data: inserted, error: insertErr } = await adminClient
        .from('duty_posts')
        .insert({
          code: generatedCode,
          name_en: nameEn,
          name_hi: nameHi,
          short_label: shortLabel,
          is_station_desk: Boolean(body.is_station_desk),
          unit_scope: unitScope,
          is_system: false,
          sort_order: sortOrder,
          is_active: true,
          created_by: scope.caller.id,
        })
        .select('*')
        .single();

      if (insertErr) {
        const status = insertErr.code === '23505' ? 409 : 400;
        return NextResponse.json({ error: insertErr.message }, { status });
      }

      await adminClient.from('admin_audit_logs').insert({
        actor_id: scope.caller.id,
        actor_name: scope.caller.full_name,
        action_type: 'DUTY_POST_ADDED',
        entity_type: 'DUTY_POST',
        entity_id: generatedCode,
        target_label: `${nameEn} (${generatedCode})`,
        details: `Added custom station duty post by ${scope.caller.role}`,
      });

      return NextResponse.json({ item: inserted, kind }, { status: 201 });
    }

    const { data: existingType } = await adminClient
      .from('external_duty_types')
      .select('code')
      .eq('code', generatedCode)
      .maybeSingle();

    if (existingType) {
      return NextResponse.json(
        { error: `External duty type code "${generatedCode}" already exists.` },
        { status: 409 }
      );
    }

    const rawTone = (body.badge_tone ?? 'indigo') as DutyBadgeTone;
    const badgeTone: DutyBadgeTone = ALLOWED_BADGE_TONES.has(rawTone)
      ? rawTone
      : 'indigo';

    const { data: insertedType, error: insertTypeErr } = await adminClient
      .from('external_duty_types')
      .insert({
        code: generatedCode,
        name_en: nameEn,
        name_hi: nameHi,
        short_label: shortLabel,
        badge_tone: badgeTone,
        show_dedicated_tv_col: Boolean(body.show_dedicated_tv_col),
        is_system: false,
        sort_order: sortOrder,
        is_active: true,
        created_by: scope.caller.id,
      })
      .select('*')
      .single();

    if (insertTypeErr) {
      const status = insertTypeErr.code === '23505' ? 409 : 400;
      return NextResponse.json({ error: insertTypeErr.message }, { status });
    }

    await adminClient.from('admin_audit_logs').insert({
      actor_id: scope.caller.id,
      actor_name: scope.caller.full_name,
      action_type: 'EXTERNAL_DUTY_TYPE_ADDED',
      entity_type: 'EXTERNAL_DUTY_TYPE',
      entity_id: generatedCode,
      target_label: `${nameEn} (${generatedCode})`,
      details: `Added custom external duty type by ${scope.caller.role}`,
    });

    return NextResponse.json({ item: insertedType, kind }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to save duty category.' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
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
      .select('id, full_name, role, is_active')
      .eq('id', user.id)
      .maybeSingle();

    const caller = callerProfile as {
      id: string;
      full_name: string;
      role: string;
      is_active: boolean;
    } | null;

    if (!caller || !caller.is_active || caller.role !== 'SUPER_ADMIN') {
      return NextResponse.json(
        { error: 'Only Super Admin can edit or toggle master duty catalog entries.' },
        { status: 403 }
      );
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const body = rawBody as {
      kind?: string;
      code?: string;
      name_en?: string;
      name_hi?: string;
      short_label?: string;
      is_station_desk?: boolean;
      unit_scope?: string;
      badge_tone?: string;
      show_dedicated_tv_col?: boolean;
      is_active?: boolean;
      sort_order?: number;
    };

    if (body.kind !== 'DUTY_POST' && body.kind !== 'EXTERNAL_DUTY_TYPE') {
      return NextResponse.json(
        { error: 'kind must be DUTY_POST or EXTERNAL_DUTY_TYPE.' },
        { status: 400 }
      );
    }

    const kind = body.kind;
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code) {
      return NextResponse.json({ error: 'code is required.' }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof body.name_en === 'string' && body.name_en.trim()) {
      patch.name_en = body.name_en.trim().slice(0, 60);
    }
    if (typeof body.name_hi === 'string' && body.name_hi.trim()) {
      patch.name_hi = body.name_hi.trim().slice(0, 80);
    }
    if (typeof body.short_label === 'string' && body.short_label.trim()) {
      patch.short_label = body.short_label.trim().slice(0, 14);
    }
    if (typeof body.is_active === 'boolean') {
      patch.is_active = body.is_active;
    }
    if (typeof body.sort_order === 'number' && Number.isFinite(body.sort_order)) {
      patch.sort_order = Math.round(body.sort_order);
    }

    if (kind === 'DUTY_POST') {
      if (typeof body.is_station_desk === 'boolean') {
        patch.is_station_desk = body.is_station_desk;
      }
      if (
        typeof body.unit_scope === 'string' &&
        ALLOWED_POST_SCOPES.has(body.unit_scope as DutyPostScope)
      ) {
        patch.unit_scope = body.unit_scope;
      }
      if (Object.keys(patch).length === 0) {
        return NextResponse.json(
          { error: 'No valid fields provided for update.' },
          { status: 400 }
        );
      }

      const { data: updated, error: updErr } = await adminClient
        .from('duty_posts')
        .update(patch)
        .eq('code', code)
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }
      if (!updated) {
        return NextResponse.json({ error: `Duty post "${code}" not found.` }, { status: 404 });
      }

      await adminClient.from('admin_audit_logs').insert({
        actor_id: caller.id,
        actor_name: caller.full_name,
        action_type: 'DUTY_POST_UPDATED',
        entity_type: 'DUTY_POST',
        entity_id: code,
        target_label: code,
        details: `Updated duty post fields: ${Object.keys(patch).join(', ')}`,
      });

      return NextResponse.json({ item: updated, kind });
    }

    if (typeof body.show_dedicated_tv_col === 'boolean') {
      patch.show_dedicated_tv_col = body.show_dedicated_tv_col;
    }
    if (
      typeof body.badge_tone === 'string' &&
      ALLOWED_BADGE_TONES.has(body.badge_tone as DutyBadgeTone)
    ) {
      patch.badge_tone = body.badge_tone;
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json(
        { error: 'No valid fields provided for update.' },
        { status: 400 }
      );
    }

    const { data: updatedType, error: updTypeErr } = await adminClient
      .from('external_duty_types')
      .update(patch)
      .eq('code', code)
      .select('*')
      .maybeSingle();

    if (updTypeErr) {
      return NextResponse.json({ error: updTypeErr.message }, { status: 400 });
    }
    if (!updatedType) {
      return NextResponse.json(
        { error: `External duty type "${code}" not found.` },
        { status: 404 }
      );
    }

    await adminClient.from('admin_audit_logs').insert({
      actor_id: caller.id,
      actor_name: caller.full_name,
      action_type: 'EXTERNAL_DUTY_TYPE_UPDATED',
      entity_type: 'EXTERNAL_DUTY_TYPE',
      entity_id: code,
      target_label: code,
      details: `Updated external duty type fields: ${Object.keys(patch).join(', ')}`,
    });

    return NextResponse.json({ item: updatedType, kind });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to update duty catalog.' },
      { status: 500 }
    );
  }
}
