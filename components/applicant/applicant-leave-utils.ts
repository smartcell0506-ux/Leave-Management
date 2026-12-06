import { createClient } from '@/lib/supabase/client';
import type { Language } from '@/lib/i18n/translations';
import type {
  ApplicationStatus,
  ApprovalAction,
  ApprovalLog,
  AuthorityLevel,
  LeaveApplication,
  LeaveRule,
  RoutingMatrix,
  Seat,
} from '@/types/database';

export type SeatSummary = Pick<
  Seat,
  'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'
>;

export const STATUS_BADGE_STYLES: Record<ApplicationStatus, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-800',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REJECTED: 'border-red-200 bg-red-50 text-red-700',
  DEPARTED: 'border-sky-200 bg-sky-50 text-sky-700',
  RETURNED: 'border-slate-200 bg-slate-100 text-slate-700',
  OVERSTAY: 'border-rose-300 bg-rose-50 text-rose-800',
  EXPIRED: 'border-slate-300 bg-slate-100 text-slate-600',
  CANCELLED: 'border-slate-300 bg-slate-100 text-slate-600',
};

export const ACTION_BADGE_STYLES: Record<ApprovalAction, string> = {
  RECOMMEND: 'border-sky-200 bg-sky-50 text-sky-700',
  NOT_RECOMMEND: 'border-amber-200 bg-amber-50 text-amber-800',
  APPROVE: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REJECT: 'border-red-200 bg-red-50 text-red-700',
  AUTO_ESCALATE: 'border-purple-200 bg-purple-50 text-purple-700',
  AUTO_EXPIRE: 'border-orange-200 bg-orange-50 text-orange-800',
  REMINDER_SENT: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  CANCEL: 'border-slate-300 bg-slate-100 text-slate-600',
  RECALL: 'border-rose-200 bg-rose-50 text-rose-700',
};

export async function fetchApplicantHistoryData(applicantId: string): Promise<{
  applications: LeaveApplication[];
  logsByApp: Record<string, ApprovalLog[]>;
  seatsById: Record<string, SeatSummary>;
  routingByUnitId: Record<string, RoutingMatrix>;
}> {
  const supabase = createClient();

  const { data: appsData, error: appsError } = await supabase
    .from('leave_applications')
    .select('*')
    .eq('applicant_id', applicantId)
    .order('created_at', { ascending: false });

  if (appsError) throw appsError;

  const applications = (appsData ?? []) as LeaveApplication[];
  if (applications.length === 0) {
    return {
      applications: [],
      logsByApp: {},
      seatsById: {},
      routingByUnitId: {},
    };
  }

  const appIds = applications.map((a) => a.id);
  const unitIds = Array.from(new Set(applications.map((a) => a.unit_id)));

  const [logsRes, seatsRes, routingRes] = await Promise.all([
    supabase
      .from('approval_logs')
      .select('*')
      .in('application_id', appIds)
      .order('created_at', { ascending: true }),
    supabase
      .from('seats')
      .select('id, seat_code, title_en, title_hi, authority_level'),
    supabase.from('routing_matrix').select('*').in('unit_id', unitIds),
  ]);

  if (logsRes.error) throw logsRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (routingRes.error) throw routingRes.error;

  const logsByApp: Record<string, ApprovalLog[]> = {};
  ((logsRes.data ?? []) as ApprovalLog[]).forEach((log) => {
    if (!logsByApp[log.application_id]) {
      logsByApp[log.application_id] = [];
    }
    logsByApp[log.application_id].push(log);
  });

  const seatsById: Record<string, SeatSummary> = {};
  ((seatsRes.data ?? []) as SeatSummary[]).forEach((seat) => {
    seatsById[seat.id] = seat;
  });

  const routingByUnitId: Record<string, RoutingMatrix> = {};
  ((routingRes.data ?? []) as RoutingMatrix[]).forEach((row) => {
    routingByUnitId[row.unit_id] = row;
  });

  return { applications, logsByApp, seatsById, routingByUnitId };
}

export async function fetchApplicantDashboardData(
  applicantId: string,
  rankId: string | null
): Promise<{
  applications: LeaveApplication[];
  logsByApp: Record<string, ApprovalLog[]>;
  seatsById: Record<string, SeatSummary>;
  routingByUnitId: Record<string, RoutingMatrix>;
  rules: LeaveRule[];
}> {
  const supabase = createClient();

  const [historyData, rulesRes] = await Promise.all([
    fetchApplicantHistoryData(applicantId),
    rankId
      ? supabase
          .from('leave_rules')
          .select('*')
          .eq('rank_id', rankId)
          .eq('is_active', true)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (rulesRes.error) throw rulesRes.error;

  return {
    ...historyData,
    rules: (rulesRes.data ?? []) as LeaveRule[],
  };
}

export function getApplicantSeatLabel(
  seatsById: Record<string, SeatSummary>,
  seatId: string | null,
  language: Language
): string {
  if (!seatId) return '—';
  const seat = seatsById[seatId];
  if (!seat) return '—';
  return language === 'hi' ? seat.title_hi : seat.title_en;
}

export function canWithdrawApplication(
  app: LeaveApplication,
  logsByApp: Record<string, ApprovalLog[]>
): boolean {
  const appLogs = logsByApp[app.id] ?? [];
  return app.status === 'PENDING' && appLogs.length === 0;
}

export interface TrackingStepItem {
  stage: AuthorityLevel;
  seatId: string;
  seat: SeatSummary | null;
  matchingLog?: ApprovalLog;
  isCurrent: boolean;
  isPassed: boolean;
}

export function buildApplicantTrackingSteps(
  trackingApp: LeaveApplication | null,
  routingByUnitId: Record<string, RoutingMatrix>,
  logsByApp: Record<string, ApprovalLog[]>,
  seatsById: Record<string, SeatSummary>
): TrackingStepItem[] {
  if (!trackingApp) return [];
  const routing = routingByUnitId[trackingApp.unit_id];
  const appLogs = logsByApp[trackingApp.id] ?? [];

  const levels: { stage: AuthorityLevel; seatId: string | null }[] = routing
    ? [
        { stage: 1, seatId: routing.level_1_seat_id },
        { stage: 2, seatId: routing.level_2_seat_id },
        { stage: 3, seatId: routing.level_3_seat_id },
        { stage: 4, seatId: routing.level_4_seat_id },
      ]
    : trackingApp.current_seat_id
      ? [{ stage: trackingApp.current_stage, seatId: trackingApp.current_seat_id }]
      : [];

  return levels
    .filter((item): item is { stage: AuthorityLevel; seatId: string } =>
      Boolean(item.seatId)
    )
    .map((item) => {
      const seat = seatsById[item.seatId] ?? null;
      const matchingLog = appLogs.find((l) => l.actor_seat_id === item.seatId);
      const isCurrent =
        trackingApp.status === 'PENDING' &&
        trackingApp.current_seat_id === item.seatId;
      const isPassed =
        Boolean(matchingLog) ||
        (trackingApp.status !== 'PENDING' &&
          item.stage <= trackingApp.current_stage &&
          trackingApp.status !== 'REJECTED') ||
        (trackingApp.status === 'PENDING' &&
          item.stage < trackingApp.current_stage);

      return {
        stage: item.stage,
        seatId: item.seatId,
        seat,
        matchingLog,
        isCurrent,
        isPassed,
      };
    });
}

export interface AnnualQuotaMetrics {
  year: number;
  clTaken: number;
  clPending: number;
  clAnnualQuota: number | null;
  clRemaining: number | null;
  elTaken: number;
  cclTaken: number;
  medicalTaken: number;
}

export function computeAnnualQuotaMetrics(
  applications: LeaveApplication[],
  rules: LeaveRule[],
  year: number = new Date().getFullYear()
): AnnualQuotaMetrics {
  const yearPrefix = `${year}-`;
  const yearApps = applications.filter((a) => a.start_date.startsWith(yearPrefix));
  const takenStatuses = new Set(['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY']);

  const sumTaken = (leaveType: LeaveApplication['leave_type']) =>
    yearApps
      .filter((a) => a.leave_type === leaveType && takenStatuses.has(a.status))
      .reduce((sum, a) => sum + a.current_recommended_days, 0);

  const clTaken = sumTaken('CL');
  const clPending = yearApps
    .filter((a) => a.leave_type === 'CL' && a.status === 'PENDING')
    .reduce((sum, a) => sum + a.current_recommended_days, 0);
  const clRule = rules.find((r) => r.leave_type === 'CL') ?? null;
  const clAnnualQuota = clRule?.annual_quota_days ?? null;
  const clRemaining =
    clAnnualQuota !== null
      ? Math.max(0, clAnnualQuota - clTaken - clPending)
      : null;

  return {
    year,
    clTaken,
    clPending,
    clAnnualQuota,
    clRemaining,
    elTaken: sumTaken('EL'),
    cclTaken: sumTaken('CCL'),
    medicalTaken: sumTaken('MEDICAL'),
  };
}

export async function withdrawPendingApplication(
  applicationId: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from('leave_applications')
    .delete()
    .eq('id', applicationId);
  if (error) throw error;
}

export async function cancelApprovedApplication(
  applicationId: string,
  reason: string | null,
  fallbackTarget: LeaveApplication
): Promise<LeaveApplication> {
  const supabase = createClient();
  const { data: updatedApp, error } = await supabase.rpc('cancel_approved_leave', {
    p_application_id: applicationId,
    p_reason: reason?.trim() || null,
  });
  if (error) throw error;
  return (updatedApp ?? {
    ...fallbackTarget,
    status: 'CANCELLED',
  }) as LeaveApplication;
}
