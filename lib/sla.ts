import type { Language } from '@/lib/i18n/translations';
import type { AuthorityLevel } from '@/types/database';

export type SlaBreachAction = 'ALERT_ONLY' | 'AUTO_ESCALATE';

export interface SlaConfig {
  l1Hours: number;
  l2Hours: number;
  l3Hours: number;
  breachAction: SlaBreachAction;
}

export const SLA_SETTING_KEYS = {
  L1_HOURS: 'sla_l1_hours',
  L2_HOURS: 'sla_l2_hours',
  L3_HOURS: 'sla_l3_hours',
  BREACH_ACTION: 'sla_breach_action',
} as const;

export const SLA_QUICK_CHIPS = [6, 12, 24, 36, 48] as const;

export const DEFAULT_SLA_CONFIG: SlaConfig = {
  l1Hours: 24,
  l2Hours: 24,
  l3Hours: 24,
  breachAction: 'ALERT_ONLY',
};

export function parsePositiveHours(raw: unknown, fallback = 24): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1) {
    return fallback;
  }
  return Math.min(num, 720);
}

export function parseSlaSettingsRows(
  rows?: Array<{ key: string; value: string }> | null
): SlaConfig {
  const config: SlaConfig = { ...DEFAULT_SLA_CONFIG };
  if (!rows) return config;

  for (const row of rows) {
    if (row.key === SLA_SETTING_KEYS.L1_HOURS) {
      config.l1Hours = parsePositiveHours(row.value, DEFAULT_SLA_CONFIG.l1Hours);
    } else if (row.key === SLA_SETTING_KEYS.L2_HOURS) {
      config.l2Hours = parsePositiveHours(row.value, DEFAULT_SLA_CONFIG.l2Hours);
    } else if (row.key === SLA_SETTING_KEYS.L3_HOURS) {
      config.l3Hours = parsePositiveHours(row.value, DEFAULT_SLA_CONFIG.l3Hours);
    } else if (row.key === SLA_SETTING_KEYS.BREACH_ACTION) {
      const normalized = String(row.value || '').trim().toUpperCase();
      config.breachAction =
        normalized === 'AUTO_ESCALATE' ? 'AUTO_ESCALATE' : 'ALERT_ONLY';
    }
  }

  return config;
}

/**
 * Returns the configured SLA limit in hours for Levels 1, 2, 3 ONLY.
 * Level 4 (SSP) ALWAYS returns null (Unlimited / No Time Limit).
 */
export function getLevelSlaLimitHours(
  stage: AuthorityLevel | number,
  sla: Pick<SlaConfig, 'l1Hours' | 'l2Hours' | 'l3Hours'>
): number | null {
  if (stage === 1) return parsePositiveHours(sla.l1Hours, 24);
  if (stage === 2) return parsePositiveHours(sla.l2Hours, 24);
  if (stage === 3) return parsePositiveHours(sla.l3Hours, 24);
  return null;
}

export type SlaVisualState = 'OK' | 'WARNING' | 'OVERDUE' | 'UNLIMITED';

export interface EvaluatedSlaStatus {
  state: SlaVisualState;
  isUnlimited: boolean;
  isWarning: boolean;
  isOverdue: boolean;
  limitHours: number | null;
  exactHours: number;
  hours: number;
  minutes: number;
  badgeClass: string;
  labelEn: string;
  labelHi: string;
  compactText: string;
}

function formatSspElapsed(hours: number, minutes: number, language: Language): string {
  if (hours >= 48) {
    const days = Math.floor(hours / 24);
    return language === 'hi' ? `${days} दिन` : `${days}d`;
  }
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    if (remHours === 0) {
      return language === 'hi' ? `${days} दिन` : `${days}d`;
    }
    return language === 'hi' ? `${days}दि ${remHours}घं` : `${days}d ${remHours}h`;
  }
  if (hours >= 1) {
    return language === 'hi' ? `${hours}घं ${minutes}मि` : `${hours}h`;
  }
  return language === 'hi' ? `${minutes}मि` : `${minutes}m`;
}

export function evaluatePendingSla(params: {
  currentStage: AuthorityLevel | number;
  assignedAtIso: string;
  nowMs: number;
  sla: Pick<SlaConfig, 'l1Hours' | 'l2Hours' | 'l3Hours'>;
  language: Language;
}): EvaluatedSlaStatus {
  const { currentStage, assignedAtIso, nowMs, sla, language } = params;
  const assignedMs = new Date(assignedAtIso).getTime();
  const diffMs = Number.isNaN(assignedMs) ? 0 : Math.max(0, nowMs - assignedMs);
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const exactHours = diffMs / (1000 * 60 * 60);

  const limitHours = getLevelSlaLimitHours(currentStage, sla);

  // Level 4 (SSP): strictly Unlimited — never overdue, neutral pill only
  if (limitHours === null) {
    const sspEn = formatSspElapsed(hours, minutes, 'en');
    const sspHi = formatSspElapsed(hours, minutes, 'hi');
    const labelEn = `At SSP Desk · ${sspEn}`;
    const labelHi = `SSP डेस्क · ${sspHi}`;

    return {
      state: 'UNLIMITED',
      isUnlimited: true,
      isWarning: false,
      isOverdue: false,
      limitHours: null,
      exactHours,
      hours,
      minutes,
      badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
      labelEn,
      labelHi,
      compactText: language === 'hi' ? labelHi : labelEn,
    };
  }

  const warningStartHours = limitHours * 0.75;

  if (exactHours > limitHours) {
    const labelEn = `Overdue (>${limitHours}h · ${hours}h ${minutes}m)`;
    const labelHi = `अतिदेय (>${limitHours}घं · ${hours}घं ${minutes}मि)`;
    const compactText =
      language === 'hi'
        ? `${hours}घं अतिदेय (>${limitHours}घं)`
        : `${hours}h Overdue (>${limitHours}h)`;

    return {
      state: 'OVERDUE',
      isUnlimited: false,
      isWarning: false,
      isOverdue: true,
      limitHours,
      exactHours,
      hours,
      minutes,
      badgeClass: 'border-red-300 bg-red-50 text-red-700',
      labelEn,
      labelHi,
      compactText,
    };
  }

  if (exactHours >= warningStartHours) {
    const labelEn = `${hours}h ${minutes}m / ${limitHours}h held`;
    const labelHi = `${hours}घं ${minutes}मि / ${limitHours}घं लंबित`;
    const compactText =
      language === 'hi'
        ? `${hours}घं चेतावनी (${limitHours}घं)`
        : `${hours}h Warning (${limitHours}h)`;

    return {
      state: 'WARNING',
      isUnlimited: false,
      isWarning: true,
      isOverdue: false,
      limitHours,
      exactHours,
      hours,
      minutes,
      badgeClass: 'border-amber-300 bg-amber-50 text-amber-800',
      labelEn,
      labelHi,
      compactText,
    };
  }

  const labelEn = `${hours}h ${minutes}m / ${limitHours}h held`;
  const labelHi = `${hours}घं ${minutes}मि / ${limitHours}घं लंबित`;
  const compactText =
    language === 'hi' ? `${hours}घं / ${limitHours}घं` : `${hours}h / ${limitHours}h`;

  return {
    state: 'OK',
    isUnlimited: false,
    isWarning: false,
    isOverdue: false,
    limitHours,
    exactHours,
    hours,
    minutes,
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    labelEn,
    labelHi,
    compactText,
  };
}
