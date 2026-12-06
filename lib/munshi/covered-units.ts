import { createClient } from '@/lib/supabase/client';
import type { Unit } from '@/types/database';

export type CoveredUnitSnippet = Pick<
  Unit,
  'id' | 'name_en' | 'name_hi' | 'unit_type' | 'gd_unit_id' | 'munshi_user_id'
>;

export async function resolveMunshiCoveredUnits(
  userId: string,
  profileUnitId: string | null
): Promise<{
  allUnits: CoveredUnitSnippet[];
  gdUnits: CoveredUnitSnippet[];
  coveredUnits: CoveredUnitSnippet[];
  coveredUnitIds: string[];
}> {
  const supabase = createClient();
  const { data: unitsData, error } = await supabase
    .from('units')
    .select('id, name_en, name_hi, unit_type, gd_unit_id, munshi_user_id')
    .eq('is_active', true)
    .order('name_en', { ascending: true })
    .range(0, 999);

  if (error) throw error;

  const allUnits = (unitsData ?? []) as CoveredUnitSnippet[];
  const explicitGdUnits = allUnits.filter((u) => u.munshi_user_id === userId);
  const gdUnits =
    explicitGdUnits.length > 0
      ? explicitGdUnits
      : profileUnitId
        ? allUnits.filter((u) => u.id === profileUnitId)
        : [];

  const gdUnitIds = new Set(gdUnits.map((u) => u.id));
  const coveredUnits = allUnits.filter(
    (u) => gdUnitIds.has(u.id) || (Boolean(u.gd_unit_id) && gdUnitIds.has(u.gd_unit_id as string))
  );

  const coveredUnitIds =
    coveredUnits.length > 0
      ? coveredUnits.map((u) => u.id)
      : profileUnitId
        ? [profileUnitId]
        : [];

  return {
    allUnits,
    gdUnits,
    coveredUnits,
    coveredUnitIds,
  };
}
