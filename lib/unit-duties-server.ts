import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import type { UserRole } from '@/types/database';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function makeAdminClient(supabaseUrl: string, serviceRoleKey: string) {
  return createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export interface UnitScopeUnit {
  id: string;
  name_en: string;
  name_hi: string;
  unit_type: string;
  gd_unit_id?: string | null;
  munshi_user_id?: string | null;
}

export interface CallerScopeResult {
  caller: {
    id: string;
    full_name: string;
    role: UserRole;
    seat_id: string | null;
    unit_id: string | null;
    is_active: boolean;
  };
  isGlobal: boolean;
  isSsp: boolean;
  units: UnitScopeUnit[];
}

export async function resolveDutyCallerScope(
  adminClient: ReturnType<typeof makeAdminClient>,
  userId: string
): Promise<CallerScopeResult | null> {
  const { data: profileData, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, full_name, role, seat_id, unit_id, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (profileErr || !profileData) return null;

  const caller = profileData as CallerScopeResult['caller'];
  if (!caller.is_active) return null;

  if (caller.role === 'SUPER_ADMIN') {
    const { data: unitsData, error: unitsErr } = await adminClient
      .from('units')
      .select('id, name_en, name_hi, unit_type, gd_unit_id, munshi_user_id')
      .eq('is_active', true)
      .order('name_en', { ascending: true })
      .range(0, 999);
    if (unitsErr) throw unitsErr;
    return {
      caller,
      isGlobal: true,
      isSsp: true,
      units: (unitsData ?? []) as UnitScopeUnit[],
    };
  }

  if (caller.role === 'MUNSHI') {
    const { data: unitsData, error: unitsErr } = await adminClient
      .from('units')
      .select('id, name_en, name_hi, unit_type, gd_unit_id, munshi_user_id')
      .eq('is_active', true)
      .order('name_en', { ascending: true })
      .range(0, 999);
    if (unitsErr) throw unitsErr;

    const allUnits = (unitsData ?? []) as UnitScopeUnit[];
    const explicitGdUnits = allUnits.filter((u) => u.munshi_user_id === caller.id);
    const gdUnits =
      explicitGdUnits.length > 0
        ? explicitGdUnits
        : caller.unit_id
          ? allUnits.filter((u) => u.id === caller.unit_id)
          : [];

    const gdUnitIds = new Set(gdUnits.map((u) => u.id));
    const coveredUnits = allUnits.filter(
      (u) =>
        gdUnitIds.has(u.id) ||
        (Boolean(u.gd_unit_id) && gdUnitIds.has(u.gd_unit_id as string))
    );

    return {
      caller,
      isGlobal: false,
      isSsp: false,
      units: coveredUnits,
    };
  }

  if (caller.role === 'AUTHORITY') {
    const seatOrParts = [
      caller.seat_id ? `id.eq.${caller.seat_id}` : null,
      `user_id.eq.${caller.id}`,
      `acting_user_id.eq.${caller.id}`,
    ].filter(Boolean);

    const { data: heldSeatsData } =
      seatOrParts.length > 0
        ? await adminClient
            .from('seats')
            .select('id, authority_level')
            .or(seatOrParts.join(','))
        : { data: [] };

    const heldSeats = (heldSeatsData ?? []) as Array<{
      id: string;
      authority_level: number;
    }>;

    const isSsp = heldSeats.some((s) => s.authority_level === 4);
    const level1SeatIds = heldSeats
      .filter((s) => s.authority_level === 1)
      .map((s) => s.id);

    if (isSsp) {
      const { data: unitsData, error: unitsErr } = await adminClient
        .from('units')
        .select('id, name_en, name_hi, unit_type, gd_unit_id, munshi_user_id')
        .eq('is_active', true)
        .order('name_en', { ascending: true })
        .range(0, 999);
      if (unitsErr) throw unitsErr;
      return {
        caller,
        isGlobal: true,
        isSsp: true,
        units: (unitsData ?? []) as UnitScopeUnit[],
      };
    }

    const unitIdSet = new Set<string>();
    if (level1SeatIds.length > 0) {
      const { data: routingRows } = await adminClient
        .from('routing_matrix')
        .select('unit_id')
        .in('level_1_seat_id', level1SeatIds);

      for (const row of (routingRows ?? []) as Array<{ unit_id?: string | null }>) {
        if (row.unit_id) unitIdSet.add(row.unit_id);
      }
      if (unitIdSet.size === 0 && caller.unit_id) {
        unitIdSet.add(caller.unit_id);
      }
    }

    const unitIds = Array.from(unitIdSet);
    if (unitIds.length === 0) {
      return { caller, isGlobal: false, isSsp: false, units: [] };
    }

    const { data: unitsData, error: unitsErr } = await adminClient
      .from('units')
      .select('id, name_en, name_hi, unit_type, gd_unit_id, munshi_user_id')
      .in('id', unitIds)
      .eq('is_active', true)
      .order('name_en', { ascending: true });
    if (unitsErr) throw unitsErr;

    return {
      caller,
      isGlobal: false,
      isSsp: false,
      units: (unitsData ?? []) as UnitScopeUnit[],
    };
  }

  return null;
}

export function sanitizeCatalogCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}
