import type { DutyPost, DutyPostScope, UnitType } from '@/types/database';

export const UNIT_TYPE_ORDER: UnitType[] = [
  'THANA',
  'POLICE_LINE',
  'WING',
  'PESHI',
  'OFFICE',
];

export const UNIT_TYPE_META: Record<
  UnitType,
  {
    en: string;
    hi: string;
    fullEn: string;
    fullHi: string;
    badgeClass: string;
    sortRank: number;
  }
> = {
  THANA: {
    en: 'Thana',
    hi: 'थाना',
    fullEn: 'THANA (Police Station)',
    fullHi: 'थाना (Police Station)',
    badgeClass: 'border-blue-200 bg-blue-50 text-blue-700',
    sortRank: 0,
  },
  POLICE_LINE: {
    en: 'Police Line',
    hi: 'पुलिस लाइन',
    fullEn: 'POLICE LINE (Reserve Police Lines)',
    fullHi: 'रिजर्व पुलिस लाइन',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
    sortRank: 1,
  },
  WING: {
    en: 'Wing',
    hi: 'विंग',
    fullEn: 'WING (Traffic / UP-112 / Radio / Fire / LIU)',
    fullHi: 'विंग (Traffic / UP-112 / Radio / Fire / LIU)',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    sortRank: 2,
  },
  PESHI: {
    en: 'Peshi',
    hi: 'पेशी',
    fullEn: 'PESHI (CO / Addl. SP Office)',
    fullHi: 'पेशी (सीओ / अपर पु०अ० कार्यालय)',
    badgeClass: 'border-violet-200 bg-violet-50 text-violet-700',
    sortRank: 3,
  },
  OFFICE: {
    en: 'Office',
    hi: 'कार्यालय',
    fullEn: 'OFFICE (HQ Cell / Branch / Specialized Office)',
    fullHi: 'कार्यालय (प्रकोष्ठ / शाखा / कार्यालय)',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
    sortRank: 4,
  },
};

export function getUnitTypeLabel(
  unitType: UnitType | string | null | undefined,
  language: 'en' | 'hi' = 'en'
): string {
  const meta = unitType ? UNIT_TYPE_META[unitType as UnitType] : undefined;
  if (!meta) {
    return language === 'hi' ? 'कार्यालय' : 'Office';
  }
  return language === 'hi' ? meta.hi : meta.en;
}

export function getUnitTypeBadgeClass(
  unitType: UnitType | string | null | undefined
): string {
  const meta = unitType ? UNIT_TYPE_META[unitType as UnitType] : undefined;
  return meta?.badgeClass ?? 'border-slate-200 bg-slate-100 text-slate-700';
}

export function getUnitTypeSortRank(
  unitType: UnitType | string | null | undefined
): number {
  const meta = unitType ? UNIT_TYPE_META[unitType as UnitType] : undefined;
  return meta?.sortRank ?? 9;
}

export const DUTY_POST_SCOPE_OPTIONS: Array<{
  value: DutyPostScope;
  en: string;
  hi: string;
}> = [
  { value: 'ALL', en: 'All Units', hi: 'सभी इकाइयाँ' },
  { value: 'POLICE_LINE', en: 'Reserve Police Line Only', hi: 'केवल रिजर्व पुलिस लाइन' },
  { value: 'THANA', en: 'Thanas Only', hi: 'केवल थाने' },
  { value: 'THANA_LINE', en: 'Thana & Police Line', hi: 'थाना व पुलिस लाइन' },
  { value: 'WING', en: 'Wings Only (Traffic / UP-112 / Radio / Fire / LIU)', hi: 'केवल विंग' },
  { value: 'PESHI', en: 'CO / Addl. SP Peshi Only', hi: 'केवल CO / Addl. SP पेशी' },
  { value: 'OFFICE', en: 'Offices / HQ Cells Only', hi: 'केवल कार्यालय / प्रकोष्ठ' },
];

export function getDutyPostScopeLabel(
  scope: DutyPostScope | string | null | undefined,
  language: 'en' | 'hi' = 'en'
): string {
  const found = DUTY_POST_SCOPE_OPTIONS.find((opt) => opt.value === scope);
  if (!found) {
    return language === 'hi' ? 'सभी इकाइयाँ' : 'All Units';
  }
  return language === 'hi' ? found.hi : found.en;
}

export function isDutyPostAllowedForUnit(
  post: Pick<DutyPost, 'code' | 'unit_scope'>,
  unitType: UnitType | string | null | undefined,
  currentAssignedCode?: string | null
): boolean {
  if (currentAssignedCode && post.code === currentAssignedCode) {
    return true;
  }
  const scope = (post.unit_scope ?? 'ALL') as DutyPostScope;
  if (scope === 'ALL' || !unitType) {
    return true;
  }
  if (scope === 'THANA_LINE') {
    return unitType === 'THANA' || unitType === 'POLICE_LINE';
  }
  return scope === unitType;
}

export function getDefaultDutyPostScopeForUnit(
  unitType: UnitType | string | null | undefined
): DutyPostScope {
  if (unitType === 'POLICE_LINE') return 'POLICE_LINE';
  if (unitType === 'THANA') return 'THANA';
  if (unitType === 'WING') return 'WING';
  if (unitType === 'PESHI') return 'PESHI';
  if (unitType === 'OFFICE') return 'OFFICE';
  return 'ALL';
}

export function getWorkProfileSectionTitle(
  unitType: UnitType | string | null | undefined,
  language: 'en' | 'hi' = 'en'
): string {
  if (unitType === 'POLICE_LINE') {
    return language === 'hi'
      ? 'पुलिस लाइन अनुभाग / वर्क प्रोफ़ाइल'
      : 'Police Line Sections / Work Profile';
  }
  if (unitType === 'THANA') {
    return language === 'hi'
      ? 'थाना कार्य-पद / वर्क प्रोफ़ाइल'
      : 'Station Posts / Work Profile';
  }
  return language === 'hi'
    ? 'कार्य-प्रोफ़ाइल / अनुभाग'
    : 'Work Profile / Sections';
}

/**
 * Command/acting-charge duty posts that an APPLICANT cannot self-assign
 * on their personal profile screen without Munshi / Unit Authority / Admin approval.
 */
export const PROTECTED_WORK_PROFILE_CODES = new Set<string>([
  'THANA_PRABHARI',
  'SSI',
  'GD_OFFICE',
]);
