import type { DutyBadgeTone } from '@/types/database';

export const DUTY_TONE_LIGHT: Record<DutyBadgeTone, string> = {
  amber: 'border-amber-300 bg-amber-50 text-amber-800',
  orange: 'border-orange-300 bg-orange-50 text-orange-800',
  rose: 'border-rose-300 bg-rose-50 text-rose-800',
  sky: 'border-sky-300 bg-sky-50 text-sky-800',
  violet: 'border-violet-300 bg-violet-50 text-violet-800',
  indigo: 'border-indigo-300 bg-indigo-50 text-indigo-800',
  emerald: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  slate: 'border-slate-300 bg-slate-100 text-slate-700',
};

export const DUTY_TONE_TV_DARK: Record<DutyBadgeTone, string> = {
  amber: 'border-amber-500/40 bg-amber-500/20 text-amber-200',
  orange: 'border-orange-500/40 bg-orange-500/20 text-orange-200',
  rose: 'border-rose-500/40 bg-rose-500/20 text-rose-200',
  sky: 'border-sky-500/40 bg-sky-500/20 text-sky-200',
  violet: 'border-violet-500/40 bg-violet-500/20 text-violet-200',
  indigo: 'border-indigo-500/40 bg-indigo-500/20 text-indigo-200',
  emerald: 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200',
  slate: 'border-slate-600 bg-slate-800 text-slate-200',
};

export function getDutyToneLight(tone?: string | null): string {
  if (tone && tone in DUTY_TONE_LIGHT) {
    return DUTY_TONE_LIGHT[tone as DutyBadgeTone];
  }
  return DUTY_TONE_LIGHT.indigo;
}

export function getDutyToneTvDark(tone?: string | null): string {
  if (tone && tone in DUTY_TONE_TV_DARK) {
    return DUTY_TONE_TV_DARK[tone as DutyBadgeTone];
  }
  return DUTY_TONE_TV_DARK.indigo;
}
