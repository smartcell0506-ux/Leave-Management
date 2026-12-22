import { createClient } from '@/lib/supabase/client';
import { formatDisplayDate, formatTimestampIst, getTodayIstYmd } from '@/lib/leave-schedule';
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
  NOT_RECOMMENDED: 'border-amber-300 bg-amber-50 text-amber-800',
  APPROVE: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REJECT: 'border-red-200 bg-red-50 text-red-700',
  AUTO_ESCALATE: 'border-purple-200 bg-purple-50 text-purple-700',
  AUTO_EXPIRE: 'border-orange-200 bg-orange-50 text-orange-800',
  REMINDER_SENT: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  CANCEL: 'border-slate-300 bg-slate-100 text-slate-600',
  RECALL: 'border-rose-200 bg-rose-50 text-rose-700',
};

export async function fetchApplicantHistoryData(
  applicantId: string,
  rankId?: string | null
): Promise<{
  applications: LeaveApplication[];
  logsByApp: Record<string, ApprovalLog[]>;
  seatsById: Record<string, SeatSummary>;
  routingByUnitId: Record<string, RoutingMatrix>;
  rules: LeaveRule[];
}> {
  const supabase = createClient();

  const [appsRes, rulesRes, seatsRes] = await Promise.all([
    supabase
      .from('leave_applications')
      .select('*')
      .eq('applicant_id', applicantId)
      .order('created_at', { ascending: false })
      .limit(150),
    rankId
      ? supabase
          .from('leave_rules')
          .select('*')
          .eq('rank_id', rankId)
          .eq('is_active', true)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from('seats')
      .select('id, seat_code, title_en, title_hi, authority_level'),
  ]);

  if (appsRes.error) throw appsRes.error;
  if (rulesRes.error) throw rulesRes.error;
  if (seatsRes.error) throw seatsRes.error;

  const applications = (appsRes.data ?? []) as LeaveApplication[];
  const rules = (rulesRes.data ?? []) as LeaveRule[];

  const seatsById: Record<string, SeatSummary> = {};
  ((seatsRes.data ?? []) as SeatSummary[]).forEach((seat) => {
    seatsById[seat.id] = seat;
  });

  if (applications.length === 0) {
    return {
      applications: [],
      logsByApp: {},
      seatsById,
      routingByUnitId: {},
      rules,
    };
  }

  const appIds = applications.map((a) => a.id);
  const unitIds = Array.from(
    new Set(
      applications.flatMap((a) =>
        a.routing_unit_id ? [a.unit_id, a.routing_unit_id] : [a.unit_id]
      )
    )
  );

  const [logsRes, routingRes] = await Promise.all([
    supabase
      .from('approval_logs')
      .select('*')
      .in('application_id', appIds)
      .order('created_at', { ascending: true }),
    supabase.from('routing_matrix').select('*').in('unit_id', unitIds),
  ]);

  if (logsRes.error) throw logsRes.error;
  if (routingRes.error) throw routingRes.error;

  const logsByApp: Record<string, ApprovalLog[]> = {};
  ((logsRes.data ?? []) as ApprovalLog[]).forEach((log) => {
    if (!logsByApp[log.application_id]) {
      logsByApp[log.application_id] = [];
    }
    logsByApp[log.application_id].push(log);
  });

  const routingByUnitId: Record<string, RoutingMatrix> = {};
  ((routingRes.data ?? []) as RoutingMatrix[]).forEach((row) => {
    routingByUnitId[row.unit_id] = row;
  });

  return { applications, logsByApp, seatsById, routingByUnitId, rules };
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

const DECISION_ACTIONS = new Set<string>([
  'RECOMMEND',
  'NOT_RECOMMEND',
  'NOT_RECOMMENDED',
  'APPROVE',
  'REJECT',
]);

export function canWithdrawApplication(
  app: LeaveApplication,
  logsByApp: Record<string, ApprovalLog[]>
): boolean {
  const appLogs = (logsByApp[app.id] ?? []).filter((l) =>
    DECISION_ACTIONS.has(l.action)
  );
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
  const routing =
    routingByUnitId[trackingApp.routing_unit_id ?? trackingApp.unit_id];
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
      const matchingLog = appLogs.find(
        (l) => l.actor_seat_id === item.seatId && DECISION_ACTIONS.has(l.action)
      );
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
  elPending: number;
  elAnnualQuota: number | null;
  elRemaining: number | null;
  cclTaken: number;
  cclPending: number;
  cclAnnualQuota: number | null;
  cclRemaining: number | null;
  medicalTaken: number;
  medicalPending: number;
  medicalAnnualQuota: number | null;
  medicalRemaining: number | null;
}

export function computeAnnualQuotaMetrics(
  applications: LeaveApplication[],
  rules: LeaveRule[],
  year: number = Number(getTodayIstYmd().slice(0, 4)) || new Date().getFullYear()
): AnnualQuotaMetrics {
  const yearPrefix = `${year}-`;
  const yearApps = applications.filter((a) => a.start_date.startsWith(yearPrefix));
  const takenStatuses = new Set(['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY']);

  const computeForType = (leaveType: LeaveApplication['leave_type']) => {
    const taken = yearApps
      .filter((a) => a.leave_type === leaveType && takenStatuses.has(a.status))
      .reduce((sum, a) => sum + a.current_recommended_days, 0);
    const pending = yearApps
      .filter((a) => a.leave_type === leaveType && a.status === 'PENDING')
      .reduce((sum, a) => sum + a.current_recommended_days, 0);
    const rule = rules.find((r) => r.leave_type === leaveType) ?? null;
    const annualQuota = rule?.annual_quota_days ?? null;
    const remaining =
      annualQuota !== null ? Math.max(0, annualQuota - taken - pending) : null;
    return { taken, pending, annualQuota, remaining };
  };

  const cl = computeForType('CL');
  const el = computeForType('EL');
  const ccl = computeForType('CCL');
  const medical = computeForType('MEDICAL');

  return {
    year,
    clTaken: cl.taken,
    clPending: cl.pending,
    clAnnualQuota: cl.annualQuota,
    clRemaining: cl.remaining,
    elTaken: el.taken,
    elPending: el.pending,
    elAnnualQuota: el.annualQuota,
    elRemaining: el.remaining,
    cclTaken: ccl.taken,
    cclPending: ccl.pending,
    cclAnnualQuota: ccl.annualQuota,
    cclRemaining: ccl.remaining,
    medicalTaken: medical.taken,
    medicalPending: medical.pending,
    medicalAnnualQuota: medical.annualQuota,
    medicalRemaining: medical.remaining,
  };
}

export async function withdrawPendingApplication(
  applicationId: string
): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('leave_applications')
    .delete()
    .eq('id', applicationId)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(
      'Application could not be withdrawn — an authority officer may have already acted on it.'
    );
  }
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

export type LiveStepStatus =
  | 'completed'
  | 'current'
  | 'rejected'
  | 'warning'
  | 'pending'
  | 'skipped';

export interface LiveProgressStep {
  key: string;
  label: string;
  sublabel: string;
  status: LiveStepStatus;
  badgeText?: string;
}

export function formatPendingSinceLabel(
  receivedIso: string,
  nowMs: number,
  language: Language
): string {
  const receivedMs = new Date(receivedIso).getTime();
  if (Number.isNaN(receivedMs)) {
    return language === 'hi' ? '0 मिनट' : '0m';
  }
  const diffMs = Math.max(0, nowMs - receivedMs);
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (language === 'hi') {
    if (hours === 0) return `${minutes} मिनट`;
    if (minutes === 0) return `${hours} घंटे`;
    return `${hours} घंटे ${minutes} मि`;
  }
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

function getStageLimitForRule(rule: LeaveRule, stage: AuthorityLevel): number {
  switch (stage) {
    case 1:
      return rule.level_1_max_days;
    case 2:
      return rule.level_2_max_days;
    case 3:
      return rule.level_3_max_days;
    case 4:
      return rule.level_4_max_days;
  }
}

function formatStageStepLabel(
  stage: AuthorityLevel,
  seat: SeatSummary | undefined,
  language: Language
): string {
  if (stage === 1) {
    const short =
      seat?.seat_code?.startsWith('SHO_')
        ? 'SHO'
        : language === 'hi'
          ? seat?.title_hi || 'प्रभारी'
          : seat?.title_en || 'Incharge';
    return language === 'hi' ? `स्तर 1 (${short})` : `Level 1 (${short})`;
  }
  if (stage === 2) {
    return language === 'hi' ? 'स्तर 2 (CO)' : 'Level 2 (CO)';
  }
  if (stage === 3) {
    return language === 'hi' ? 'स्तर 3 (Addl. SP)' : 'Level 3 (Addl. SP)';
  }
  return language === 'hi' ? 'स्तर 4 (SSP)' : 'Level 4 (SSP)';
}

export function buildLiveProgressSteps(params: {
  app: LeaveApplication;
  routing?: RoutingMatrix | null;
  logs: ApprovalLog[];
  seatsById: Record<string, SeatSummary>;
  rules: LeaveRule[];
  language: Language;
  isMinisterial?: boolean;
}): LiveProgressStep[] {
  const {
    app,
    routing,
    logs,
    seatsById,
    rules,
    language,
    isMinisterial = false,
  } = params;

  const steps: LiveProgressStep[] = [
    {
      key: 'applied',
      label:
        language === 'hi'
          ? 'आवेदन दर्ज (Applied)'
          : 'Applied (आवेदन दर्ज)',
      sublabel: formatTimestampIst(app.created_at, language),
      status: 'completed',
    },
  ];

  const configuredCandidates: { stage: AuthorityLevel; seatId: string }[] = [];
  if (routing) {
    const raw: { stage: AuthorityLevel; seatId: string | null }[] = [
      { stage: 1, seatId: routing.level_1_seat_id },
      { stage: 2, seatId: routing.level_2_seat_id },
      { stage: 3, seatId: routing.level_3_seat_id },
      { stage: 4, seatId: routing.level_4_seat_id },
    ];
    for (const item of raw) {
      if (item.seatId) {
        configuredCandidates.push({ stage: item.stage, seatId: item.seatId });
      }
    }
  } else if (app.current_seat_id) {
    configuredCandidates.push({
      stage: app.current_stage,
      seatId: app.current_seat_id,
    });
  }

  // Determine entry stage (dual-mode authority skips lower stages) & end stage
  const seatIdToStage = new Map<string, AuthorityLevel>();
  configuredCandidates.forEach((c) => seatIdToStage.set(c.seatId, c.stage));

  const touchedStages: AuthorityLevel[] = [app.current_stage];
  for (const log of logs) {
    if (log.actor_seat_id) {
      const stage = seatIdToStage.get(log.actor_seat_id);
      if (stage) touchedStages.push(stage);
    }
  }

  const minStage: AuthorityLevel = Math.min(...touchedStages) as AuthorityLevel;
  const maxTouchedStage: AuthorityLevel = Math.max(
    ...touchedStages
  ) as AuthorityLevel;

  let maxVisibleStage: AuthorityLevel = maxTouchedStage;

  if (app.status === 'PENDING') {
    const daysNeeded = app.current_recommended_days || app.applied_days;
    const rule = rules.find((r) => r.leave_type === app.leave_type) ?? null;

    if (rule) {
      const sanctionStageCandidate = configuredCandidates.find(
        (c) =>
          c.stage >= app.current_stage &&
          getStageLimitForRule(rule, c.stage) >= daysNeeded
      );
      if (sanctionStageCandidate) {
        maxVisibleStage = Math.max(
          maxTouchedStage,
          sanctionStageCandidate.stage
        ) as AuthorityLevel;
      } else if (configuredCandidates.length > 0) {
        maxVisibleStage =
          configuredCandidates[configuredCandidates.length - 1].stage;
      }
    } else if (configuredCandidates.length > 0) {
      maxVisibleStage =
        configuredCandidates[configuredCandidates.length - 1].stage;
    }
  }

  const relevantCandidates = configuredCandidates.filter(
    (c) => c.stage >= minStage && c.stage <= maxVisibleStage
  );

  for (const candidate of relevantCandidates) {
    const seat = seatsById[candidate.seatId];
    const matchingLog = [...logs]
      .reverse()
      .find(
        (l) =>
          l.actor_seat_id === candidate.seatId &&
          (DECISION_ACTIONS.has(l.action) || l.action === 'AUTO_ESCALATE')
      );

    const isCurrent =
      app.status === 'PENDING' && app.current_seat_id === candidate.seatId;
    const isRejectedHere =
      app.status === 'REJECTED' &&
      (matchingLog?.action === 'REJECT' ||
        app.current_seat_id === candidate.seatId);

    let status: LiveStepStatus = 'pending';
    let sublabel = seat
      ? language === 'hi'
        ? seat.title_hi
        : seat.title_en
      : `Level ${candidate.stage}`;
    let badgeText: string | undefined;

    if (isRejectedHere) {
      status = 'rejected';
      sublabel = matchingLog
        ? `${matchingLog.actor_name} · ${formatTimestampIst(matchingLog.created_at, language)}`
        : language === 'hi'
          ? 'अस्वीकृत'
          : 'Rejected';
    } else if (isCurrent) {
      status = 'current';
      sublabel =
        language === 'hi'
          ? `${seat?.title_hi ?? 'अधिकारी'} के पास विचाराधीन`
          : `With ${seat?.title_en ?? 'Authority'}`;
    } else if (matchingLog) {
      status = 'completed';
      if (
        matchingLog.action === 'NOT_RECOMMEND' ||
        matchingLog.action === 'NOT_RECOMMENDED'
      ) {
        badgeText =
          language === 'hi' ? 'असंस्तुत (Not Recommended)' : 'Not Recommended';
      } else if (matchingLog.action === 'RECOMMEND') {
        badgeText = `${matchingLog.days_recommended ?? app.current_recommended_days}d Rec.`;
      } else if (matchingLog.action === 'APPROVE') {
        badgeText = `${matchingLog.days_recommended ?? app.current_recommended_days}d Approved`;
      } else if (matchingLog.action === 'AUTO_ESCALATE') {
        badgeText = language === 'hi' ? 'स्वत: एस्केलेट' : 'Auto-Escalated';
      }
      sublabel = `${matchingLog.actor_name} · ${formatTimestampIst(matchingLog.created_at, language)}`;
    } else if (
      (app.status !== 'PENDING' &&
        app.status !== 'REJECTED' &&
        candidate.stage <= app.current_stage) ||
      (app.status === 'PENDING' && candidate.stage < app.current_stage)
    ) {
      status = 'completed';
      sublabel =
        language === 'hi' ? 'अग्रेषित / पूर्ण' : 'Forwarded / Completed';
    }

    steps.push({
      key: `stage-${candidate.stage}-${candidate.seatId}`,
      label: formatStageStepLabel(candidate.stage, seat, language),
      sublabel,
      status,
      badgeText,
    });
  }

  if (isMinisterial) {
    let minStatus: LiveStepStatus = 'pending';
    let minSublabel =
      language === 'hi'
        ? 'स्वीकृति के बाद अवकाश तिथि की सुबह से स्वतः प्रारंभ (बिना जीडी)'
        : 'Auto-starts morning of leave date upon approval (Non-GD)';

    if (app.status === 'DEPARTED') {
      minStatus = 'current';
      minSublabel =
        language === 'hi'
          ? `अवकाश पर (${formatDisplayDate(app.end_date, 'hi')} के बाद स्वतः आमद)`
          : `On Leave (Auto-returns after ${formatDisplayDate(app.end_date, 'en')})`;
    } else if (app.status === 'RETURNED') {
      minStatus = 'completed';
      minSublabel = app.returned_at
        ? `${language === 'hi' ? 'ड्यूटी पर स्वतः आमद' : 'Auto-returned'}: ${formatTimestampIst(app.returned_at, language)}`
        : language === 'hi'
          ? 'ड्यूटी पर स्वतः आमद पूर्ण'
          : 'Auto-returned to duty';
    } else if (app.status === 'APPROVED') {
      minStatus = 'current';
      minSublabel =
        language === 'hi'
          ? `${formatDisplayDate(app.start_date, 'hi')} को सुबह स्वतः प्रारंभ (बिना जीडी)`
          : `Auto-starts morning of ${formatDisplayDate(app.start_date, 'en')} (Non-GD)`;
    } else if (
      app.status === 'REJECTED' ||
      app.status === 'CANCELLED' ||
      app.status === 'EXPIRED'
    ) {
      minStatus = 'skipped';
      minSublabel =
        language === 'hi'
          ? 'आवेदन बंद होने के कारण लागू नहीं'
          : 'Skipped (application closed)';
    }

    steps.push({
      key: 'ministerial-auto',
      label:
        language === 'hi'
          ? 'अवकाश प्रारंभ व स्वतः आमद (मिनिस्ट्रियल)'
          : 'Auto Leave Start & Return (Ministerial)',
      sublabel: minSublabel,
      status: minStatus,
    });

    return steps;
  }

  // Final Step: GD Ravanagi / Return (Munshi)
  let gdStatus: LiveStepStatus = 'pending';
  let gdSublabel =
    language === 'hi' ? 'स्वीकृति के बाद जीडी प्रविष्टि' : 'After approval at Unit GD';

  if (app.status === 'DEPARTED') {
    gdStatus = 'completed';
    gdSublabel = app.departed_at
      ? `${language === 'hi' ? 'रवानगी' : 'Departed'}: ${formatTimestampIst(app.departed_at, language)}`
      : language === 'hi'
        ? 'रवानगी दर्ज'
        : 'Departed';
  } else if (app.status === 'RETURNED') {
    gdStatus = 'completed';
    gdSublabel = app.returned_at
      ? `${language === 'hi' ? 'आमद पूर्ण' : 'Returned'}: ${formatTimestampIst(app.returned_at, language)}`
      : language === 'hi'
        ? 'आमद दर्ज'
        : 'Returned';
  } else if (app.status === 'OVERSTAY') {
    gdStatus = 'warning';
    gdSublabel =
      language === 'hi'
        ? 'आमद समय-सीमा पार — तुरंत रिपोर्ट करें'
        : 'Overstay — report to Munshi immediately';
  } else if (app.status === 'APPROVED') {
    gdStatus = 'current';
    gdSublabel =
      language === 'hi'
        ? 'मुंशी जीडी डेस्क पर रवानगी हेतु तैयार'
        : 'Ready at Munshi GD Desk';
  } else if (
    app.status === 'REJECTED' ||
    app.status === 'CANCELLED' ||
    app.status === 'EXPIRED'
  ) {
    gdStatus = 'skipped';
    gdSublabel =
      language === 'hi' ? 'आवेदन बंद / लागू नहीं' : 'Not applicable';
  }

  steps.push({
    key: 'gd-munshi',
    label:
      language === 'hi'
        ? 'GD रवानगी / आमद (मुंशी)'
        : 'GD Ravanagi / Return (Munshi)',
    sublabel: gdSublabel,
    status: gdStatus,
  });

  return steps;
}
