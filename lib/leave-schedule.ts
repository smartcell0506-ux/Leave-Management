import type { AuthorityLevel, LeaveType, RoutingMatrix } from '@/types/database';
import type { Language } from '@/lib/i18n/translations';

const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTHS_HI = [
  'जन',
  'फर',
  'मार्च',
  'अप्रै',
  'मई',
  'जून',
  'जुल',
  'अग',
  'सित',
  'अक्टू',
  'नव',
  'दिस',
];

export const LEAVE_TYPE_NAMES: Record<LeaveType, { en: string; hi: string }> = {
  CL: { en: 'Casual Leave (CL)', hi: 'आकस्मिक अवकाश (CL)' },
  EL: { en: 'Earned Leave (EL)', hi: 'उपार्जित अवकाश (EL)' },
  CCL: { en: 'Child Care Leave (CCL)', hi: 'बाल्य देखभाल अवकाश (CCL)' },
  MEDICAL: { en: 'Medical Leave', hi: 'चिकित्सा अवकाश (MEDICAL)' },
};

export function parseYmd(ymd: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
  const parts = parseYmd(ymd);
  if (!parts) return ymd;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function calculateEndDate(startDateYmd: string, appliedDays: number): string {
  const safeDays = Math.max(1, Math.floor(appliedDays));
  return addDaysToYmd(startDateYmd, safeDays - 1);
}

export function calculateDepartureEligibleIso(startDateYmd: string): string {
  const prevDay = addDaysToYmd(startDateYmd, -1);
  return `${prevDay}T12:00:00+05:30`;
}

export function calculateReturnDeadlineIso(endDateYmd: string): string {
  const nextDay = addDaysToYmd(endDateYmd, 1);
  return `${nextDay}T12:00:00+05:30`;
}

export function getTodayIstYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function formatShortDate(ymd: string, lang: Language): string {
  const parts = parseYmd(ymd);
  if (!parts) return ymd;
  const monthLabel =
    lang === 'hi' ? MONTHS_HI[parts.month - 1] : MONTHS_EN[parts.month - 1];
  return `${parts.day} ${monthLabel}`;
}

export function formatDisplayDate(ymd: string, lang: Language): string {
  const parts = parseYmd(ymd);
  if (!parts) return ymd;
  const monthLabel =
    lang === 'hi' ? MONTHS_HI[parts.month - 1] : MONTHS_EN[parts.month - 1];
  return `${parts.day} ${monthLabel} ${parts.year}`;
}

export function formatTimestampIst(iso: string, lang: Language): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

export function getPendingDuration(
  receivedIso: string,
  nowMs: number,
  lang: Language
): { hours: number; minutes: number; label: string; isOver24h: boolean } {
  const receivedMs = new Date(receivedIso).getTime();
  if (Number.isNaN(receivedMs)) {
    return {
      hours: 0,
      minutes: 0,
      label: lang === 'hi' ? '0 घंटे' : '0h 0m',
      isOver24h: false,
    };
  }

  const diffMs = Math.max(0, nowMs - receivedMs);
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  const label =
    lang === 'hi'
      ? `${hours} घंटे ${minutes} मिनट से लंबित`
      : `Pending for ${hours}h ${minutes}m`;

  return {
    hours,
    minutes,
    label,
    isOver24h: hours >= 24,
  };
}

export function findFirstRoutingSeat(
  routing: RoutingMatrix,
  applicantSeatId?: string | null
): { stage: AuthorityLevel; seatId: string } | null {
  let minStage = 1;
  if (applicantSeatId) {
    if (routing.level_4_seat_id === applicantSeatId) minStage = 5;
    else if (routing.level_3_seat_id === applicantSeatId) minStage = 4;
    else if (routing.level_2_seat_id === applicantSeatId) minStage = 3;
    else if (routing.level_1_seat_id === applicantSeatId) minStage = 2;
  }

  if (minStage <= 1 && routing.level_1_seat_id) {
    return { stage: 1, seatId: routing.level_1_seat_id };
  }
  if (minStage <= 2 && routing.level_2_seat_id) {
    return { stage: 2, seatId: routing.level_2_seat_id };
  }
  if (minStage <= 3 && routing.level_3_seat_id) {
    return { stage: 3, seatId: routing.level_3_seat_id };
  }
  if (minStage <= 4 && routing.level_4_seat_id) {
    return { stage: 4, seatId: routing.level_4_seat_id };
  }
  return null;
}
