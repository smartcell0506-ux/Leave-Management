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

export function calculateDepartureSchedule(
  startDateYmd: string,
  nowMs: number = Date.now(),
  isMinisterial: boolean = false
): {
  iso: string;
  isImmediateClamped: boolean;
  standardPrevDayYmd: string;
  eligibleDateYmd: string;
} {
  const prevDay = addDaysToYmd(startDateYmd, -1);
  const eligibleYmd = isMinisterial ? startDateYmd : prevDay;
  const standardIso = isMinisterial
    ? `${startDateYmd}T00:00:00+05:30`
    : `${prevDay}T12:00:00+05:30`;
  const standardMs = new Date(standardIso).getTime();

  if (!Number.isNaN(standardMs) && standardMs < nowMs) {
    return {
      iso: new Date(nowMs).toISOString(),
      isImmediateClamped: true,
      standardPrevDayYmd: prevDay,
      eligibleDateYmd: eligibleYmd,
    };
  }

  return {
    iso: standardIso,
    isImmediateClamped: false,
    standardPrevDayYmd: prevDay,
    eligibleDateYmd: eligibleYmd,
  };
}

export function calculateDepartureEligibleIso(
  startDateYmd: string,
  nowMs: number = Date.now(),
  isMinisterial: boolean = false
): string {
  return calculateDepartureSchedule(startDateYmd, nowMs, isMinisterial).iso;
}

export function calculateReturnDeadlineIso(
  endDateYmd: string,
  isMinisterial: boolean = false
): string {
  const nextDay = addDaysToYmd(endDateYmd, 1);
  return isMinisterial
    ? `${nextDay}T10:00:00+05:30`
    : `${nextDay}T12:00:00+05:30`;
}

export function getTodayIstYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getTomorrowIstYmd(): string {
  return addDaysToYmd(getTodayIstYmd(), 1);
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
  applicantSeatOrHeldIds?: string | string[] | null
): { stage: AuthorityLevel; seatId: string } | null {
  const heldSet = new Set(
    Array.isArray(applicantSeatOrHeldIds)
      ? applicantSeatOrHeldIds.filter(Boolean)
      : applicantSeatOrHeldIds
        ? [applicantSeatOrHeldIds]
        : []
  );

  let minStage = 1;
  if (heldSet.size > 0) {
    if (routing.level_4_seat_id && heldSet.has(routing.level_4_seat_id)) minStage = 5;
    else if (routing.level_3_seat_id && heldSet.has(routing.level_3_seat_id)) minStage = 4;
    else if (routing.level_2_seat_id && heldSet.has(routing.level_2_seat_id)) minStage = 3;
    else if (routing.level_1_seat_id && heldSet.has(routing.level_1_seat_id)) minStage = 2;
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

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][]
): void {
  const lines = [headers, ...rows].map((row) =>
    row.map((cell) => escapeCsvCell(cell)).join(',')
  );
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function normalizeIndianPhone10(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return null;
}

/**
 * Checks whether an IST return timestamp (`YYYY-MM-DDTHH:mm`) is past the
 * 12:00 PM return deadline and formats the delay label for GD audit remarks.
 */
export function evaluateReturnLateness(
  app: { end_date: string; return_deadline_at: string | null } | null,
  returnTimeLocal: string
): { isLate: boolean; lateLabel: string } {
  if (!app || !returnTimeLocal || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(returnTimeLocal)) {
    return { isLate: false, lateLabel: '' };
  }
  const deadlineIso =
    app.return_deadline_at || `${addDaysToYmd(app.end_date, 1)}T12:00:00+05:30`;
  const selectedMs = new Date(`${returnTimeLocal}:00+05:30`).getTime();
  const deadlineMs = new Date(deadlineIso).getTime();

  if (!Number.isNaN(selectedMs) && !Number.isNaN(deadlineMs) && selectedMs > deadlineMs) {
    const totalMinutes = Math.max(1, Math.floor((selectedMs - deadlineMs) / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const duration =
      hours > 0 && minutes > 0
        ? `${hours}h ${minutes}m`
        : hours > 0
          ? `${hours} hours`
          : `${minutes} minutes`;
    return { isLate: true, lateLabel: `Late by ${duration}` };
  }

  return { isLate: false, lateLabel: '' };
}

export function buildWhatsAppPassShareUrl(params: {
  mobile?: string | null;
  applicantName: string;
  pnoNumber?: string | null;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  approvedDays: number;
  approvedByTitle?: string | null;
  verifyUrl: string;
}): string {
  const phone10 = normalizeIndianPhone10(params.mobile);
  const pnoSuffix = params.pnoNumber ? ` (PNO: ${params.pnoNumber})` : '';
  const lines = [
    `*अयोध्या पुलिस — आधिकारिक अवकाश पास (Ayodhya Police Leave Pass)*`,
    `नाम / Name: ${params.applicantName}${pnoSuffix}`,
    `अवकाश / Leave: ${params.leaveType} — ${params.approvedDays} दिन (${formatDisplayDate(params.startDate, 'en')} से ${formatDisplayDate(params.endDate, 'en')})`,
    params.approvedByTitle ? `स्वीकृतकर्ता / Approved By: ${params.approvedByTitle}` : null,
    `ई-सत्यापन लिंक / Verify QR Pass: ${params.verifyUrl}`,
  ].filter(Boolean);

  const text = encodeURIComponent(lines.join('\n'));
  return phone10
    ? `https://wa.me/91${phone10}?text=${text}`
    : `https://wa.me/?text=${text}`;
}
