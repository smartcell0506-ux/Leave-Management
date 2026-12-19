'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Eye,
  History,
  Loader2,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  ThumbsUp,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { triggerBackgroundLeaveMaintenance } from '@/lib/supabase/background-sync';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import {
  DEFAULT_SLA_CONFIG,
  evaluatePendingSla,
  parseSlaSettingsRows,
  SLA_SETTING_KEYS,
  type SlaConfig,
} from '@/lib/sla';
import {
  addDaysToYmd,
  calculateEndDate,
  formatDisplayDate,
  formatShortDate,
  formatTimestampIst,
  getTodayIstYmd,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type {
  ApprovalAction,
  ApprovalLog,
  AuthorityLevel,
  LeaveApplication,
  LeaveRule,
  Profile,
  Rank,
  RoutingMatrix,
  Seat,
  Unit,
} from '@/types/database';

type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'unit_id' | 'mobile'
>;

type SeatSnippet = Pick<
  Seat,
  'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'
>;

type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;
type UnitSnippet = Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>;

interface PendingInboxData {
  seat: SeatSnippet | null;
  mySeats: SeatSnippet[];
  actingSeatIds: string[];
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  ranksById: Record<string, RankSnippet>;
  unitsById: Record<string, UnitSnippet>;
  seatsById: Record<string, SeatSnippet>;
  routingByUnit: Record<string, RoutingMatrix>;
  rules: LeaveRule[];
  logsByApp: Record<string, ApprovalLog[]>;
  slaConfig: SlaConfig;
  unitStaffTotalByUnit: Record<string, number>;
  activeLeavesByUnit: Record<
    string,
    Array<{
      id: string;
      applicant_id: string;
      start_date: string;
      end_date: string;
      status: string;
      rank_id: string | null;
    }>
  >;
}

interface ApplicantPastLeaveRow {
  application: LeaveApplication;
  approvedByLabel: string;
}

const PAST_STATUS_BADGE: Record<string, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-800',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  DEPARTED: 'border-sky-200 bg-sky-50 text-sky-700',
  RETURNED: 'border-slate-200 bg-slate-100 text-slate-700',
  REJECTED: 'border-red-200 bg-red-50 text-red-700',
  OVERSTAY: 'border-red-300 bg-red-100 text-red-800',
  EXPIRED: 'border-slate-300 bg-slate-100 text-slate-600',
  CANCELLED: 'border-slate-300 bg-slate-100 text-slate-600',
};

const ACTION_BADGE_STYLES: Record<ApprovalAction, string> = {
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

const QUICK_REMARK_CHIPS: ReadonlyArray<{
  en: string;
  hi: string;
  forActions?: Array<'APPROVE' | 'RECOMMEND' | 'NOT_RECOMMENDED' | 'REJECT'>;
}> = [
  {
    en: 'Recommended as per rules',
    hi: 'नियमानुसार संस्तुत',
    forActions: ['APPROVE', 'RECOMMEND'],
  },
  {
    en: 'Approved; maintain unit relief order',
    hi: 'स्वीकृत; कार्यभार सौंपकर रवाना हों',
    forActions: ['APPROVE'],
  },
  {
    en: 'Staff shortage / law & order duty',
    hi: 'थाने पर बल कमी / कानून-व्यवस्था ड्यूटी',
    forActions: ['NOT_RECOMMENDED', 'REJECT'],
  },
  {
    en: 'Apply with fewer days',
    hi: 'कम दिनों हेतु पुनः आवेदन करें',
    forActions: ['NOT_RECOMMENDED', 'REJECT'],
  },
  {
    en: 'High unit leave percentage',
    hi: 'इकाई में अत्यधिक कार्मिक पहले से अवकाश पर',
    forActions: ['NOT_RECOMMENDED', 'REJECT'],
  },
];

async function fetchApplicantPastLeaves(
  applicantId: string,
  excludeAppId: string,
  seatsById: Record<string, SeatSnippet>
): Promise<{
  items: ApplicantPastLeaveRow[];
  totalClYear: number;
  totalElYear: number;
  totalCclYear: number;
  totalMedicalYear: number;
  lastLeave: ApplicantPastLeaveRow | null;
}> {
  const supabase = createClient();
  const { data: appsData, error } = await supabase
    .from('leave_applications')
    .select('*')
    .eq('applicant_id', applicantId)
    .neq('id', excludeAppId)
    .order('start_date', { ascending: false })
    .limit(50);

  if (error) throw error;

  const pastApps = (appsData ?? []) as LeaveApplication[];
  const approveLogMap: Record<string, ApprovalLog> = {};

  if (pastApps.length > 0) {
    const pastIds = pastApps.map((a) => a.id);
    const { data: logsData, error: logsError } = await supabase
      .from('approval_logs')
      .select('*')
      .in('application_id', pastIds)
      .in('action', ['APPROVE', 'REJECT'])
      .order('created_at', { ascending: false });

    if (logsError) throw logsError;

    for (const log of (logsData ?? []) as ApprovalLog[]) {
      if (!approveLogMap[log.application_id]) {
        approveLogMap[log.application_id] = log;
      }
    }
  }

  const currentYear = getTodayIstYmd().slice(0, 4);
  const sanctionedStatuses = new Set(['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY']);

  let totalClYear = 0;
  let totalElYear = 0;
  let totalCclYear = 0;
  let totalMedicalYear = 0;

  const items: ApplicantPastLeaveRow[] = pastApps.map((app) => {
    if (
      app.start_date.startsWith(currentYear) &&
      sanctionedStatuses.has(app.status)
    ) {
      if (app.leave_type === 'CL') totalClYear += app.current_recommended_days;
      if (app.leave_type === 'EL') totalElYear += app.current_recommended_days;
      if (app.leave_type === 'CCL') totalCclYear += app.current_recommended_days;
      if (app.leave_type === 'MEDICAL') totalMedicalYear += app.current_recommended_days;
    }

    const log = approveLogMap[app.id];
    const seatFromLog = log?.actor_seat_id
      ? seatsById[log.actor_seat_id]
      : undefined;

    let approvedByLabel = '—';
    if (app.approved_by_seat_title) {
      approvedByLabel = app.approved_by_officer_name
        ? `${app.approved_by_seat_title} (${app.approved_by_officer_name})`
        : app.approved_by_seat_title;
    } else if (log) {
      const seatName = seatFromLog?.title_en ?? log.actor_name;
      approvedByLabel =
        log.actor_name && seatFromLog?.title_en
          ? `${seatName} (${log.actor_name})`
          : seatName;
    }

    return { application: app, approvedByLabel };
  });

  const lastLeave =
    items.find((row) => sanctionedStatuses.has(row.application.status)) ?? null;

  return {
    items,
    totalClYear,
    totalElYear,
    totalCclYear,
    totalMedicalYear,
    lastLeave,
  };
}

async function fetchPendingInboxData(
  userId: string,
  profileSeatId: string | null
): Promise<PendingInboxData> {
  const supabase = createClient();

  // Resolve officer's active primary seat + any Additional Charge (acting_user_id) seats
  const { data: heldSeatsData, error: heldSeatsError } = await supabase
    .from('seats')
    .select('id, seat_code, title_en, title_hi, authority_level, user_id, acting_user_id')
    .or(
      [
        profileSeatId ? `id.eq.${profileSeatId}` : null,
        `user_id.eq.${userId}`,
        `acting_user_id.eq.${userId}`,
      ]
        .filter(Boolean)
        .join(',')
    );

  if (heldSeatsError) throw heldSeatsError;

  const heldSeatsRaw = (heldSeatsData ?? []) as Array<
    SeatSnippet & { user_id: string | null; acting_user_id?: string | null }
  >;

  const primarySeat =
    heldSeatsRaw.find((s) => s.id === profileSeatId || s.user_id === userId) ??
    heldSeatsRaw[0] ??
    null;

  const actingSeatIds = heldSeatsRaw
    .filter((s) => s.acting_user_id === userId && s.user_id !== userId && s.id !== profileSeatId)
    .map((s) => s.id);

  const mySeats: SeatSnippet[] = heldSeatsRaw.map((s) => ({
    id: s.id,
    seat_code: s.seat_code,
    title_en: s.title_en,
    title_hi: s.title_hi,
    authority_level: s.authority_level,
  }));
  const mySeatIds = mySeats.map((s) => s.id);

  if (mySeatIds.length === 0) {
    return {
      seat: null,
      mySeats: [],
      actingSeatIds: [],
      applications: [],
      applicantsById: {},
      ranksById: {},
      unitsById: {},
      seatsById: {},
      routingByUnit: {},
      rules: [],
      logsByApp: {},
      slaConfig: DEFAULT_SLA_CONFIG,
      unitStaffTotalByUnit: {},
      activeLeavesByUnit: {},
    };
  }

  async function fetchAllPendingApps(): Promise<LeaveApplication[]> {
    const all: LeaveApplication[] = [];
    const pageSize = 1000;
    let from = 0;
    while (true) {
      const { data: pageData, error } = await supabase
        .from('leave_applications')
        .select('*')
        .eq('status', 'PENDING')
        .in('current_seat_id', mySeatIds)
        .order('stage_received_at', { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const batch = (pageData ?? []) as LeaveApplication[];
      all.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }
    return all;
  }

  const [pendingAppsAll, ranksRes, unitsRes, seatsRes, rulesRes, routingRes, settingsRes] =
    await Promise.all([
      fetchAllPendingApps(),
      supabase.from('ranks').select('id, name_en, name_hi, code'),
      supabase.from('units').select('id, name_en, name_hi, unit_type').range(0, 999),
      supabase
        .from('seats')
        .select('id, seat_code, title_en, title_hi, authority_level')
        .range(0, 999),
      supabase.from('leave_rules').select('*').eq('is_active', true),
      supabase.from('routing_matrix').select('*').range(0, 999),
      supabase
        .from('system_settings')
        .select('key, value')
        .in('key', [
          SLA_SETTING_KEYS.L1_HOURS,
          SLA_SETTING_KEYS.L2_HOURS,
          SLA_SETTING_KEYS.L3_HOURS,
          SLA_SETTING_KEYS.BREACH_ACTION,
        ]),
    ]);

  if (ranksRes.error) throw ranksRes.error;
  if (unitsRes.error) throw unitsRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (rulesRes.error) throw rulesRes.error;
  if (routingRes.error) throw routingRes.error;

  const applications = pendingAppsAll.filter((app) => app.applicant_id !== userId);

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const unitsById: Record<string, UnitSnippet> = {};
  ((unitsRes.data ?? []) as UnitSnippet[]).forEach((u) => {
    unitsById[u.id] = u;
  });

  const seatsById: Record<string, SeatSnippet> = {};
  ((seatsRes.data ?? []) as SeatSnippet[]).forEach((s) => {
    seatsById[s.id] = s;
  });

  const routingByUnit: Record<string, RoutingMatrix> = {};
  ((routingRes.data ?? []) as RoutingMatrix[]).forEach((rm) => {
    routingByUnit[rm.unit_id] = rm;
  });

  const applicantsById: Record<string, ApplicantSnippet> = {};
  const logsByApp: Record<string, ApprovalLog[]> = {};
  const unitStaffTotalByUnit: Record<string, number> = {};
  const activeLeavesByUnit: PendingInboxData['activeLeavesByUnit'] = {};

  if (applications.length > 0) {
    const applicantIds = Array.from(new Set(applications.map((a) => a.applicant_id)));
    const unitIds = Array.from(new Set(applications.map((a) => a.unit_id)));
    const appIds = applications.map((a) => a.id);
    const chunkIds = <T,>(arr: T[], size = 150): T[][] => {
      const out: T[][] = [];
      for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
      return out;
    };

    const fetchUnitLeaves = async () => {
      const rows: Array<{
        id: string;
        applicant_id: string;
        unit_id: string;
        start_date: string;
        end_date: string;
        status: string;
      }> = [];
      for (const uChunk of chunkIds(unitIds, 150)) {
        const pageSize = 1000;
        let from = 0;
        while (true) {
          const { data: ulData, error: ulErr } = await supabase
            .from('leave_applications')
            .select('id, applicant_id, unit_id, start_date, end_date, status')
            .in('unit_id', uChunk)
            .in('status', ['APPROVED', 'DEPARTED', 'OVERSTAY'])
            .range(from, from + pageSize - 1);
          if (ulErr) throw ulErr;
          const batch = (ulData ?? []) as typeof rows;
          rows.push(...batch);
          if (batch.length < pageSize) break;
          from += pageSize;
        }
      }
      return rows;
    };

    const [applicantBatches, logBatches, unitProfileBatches, unitLeaveRows] =
      await Promise.all([
        Promise.all(
          chunkIds(applicantIds).map(async (ids) => {
            const { data: d, error: e } = await supabase
              .from('profiles')
              .select('id, pno_number, full_name, rank_id, unit_id, mobile')
              .in('id', ids);
            if (e) throw e;
            return (d ?? []) as ApplicantSnippet[];
          })
        ),
        Promise.all(
          chunkIds(appIds).map(async (ids) => {
            const { data: d, error: e } = await supabase
              .from('approval_logs')
              .select('*')
              .in('application_id', ids)
              .order('created_at', { ascending: true });
            if (e) throw e;
            return (d ?? []) as ApprovalLog[];
          })
        ),
        Promise.all(
          chunkIds(unitIds).map((ids) =>
            fetchAllRange<{
              id: string;
              unit_id: string | null;
              rank_id: string | null;
            }>((from, to) =>
              supabase
                .from('profiles')
                .select('id, unit_id, rank_id')
                .in('unit_id', ids)
                .eq('is_active', true)
                .order('id', { ascending: true })
                .range(from, to)
            )
          )
        ),
        fetchUnitLeaves(),
      ]);

    applicantBatches.flat().forEach((p) => {
      applicantsById[p.id] = p;
    });

    logBatches.flat().forEach((log) => {
      if (!logsByApp[log.application_id]) {
        logsByApp[log.application_id] = [];
      }
      logsByApp[log.application_id].push(log);
    });

    const rankByProfileId: Record<string, string | null> = {};
    for (const up of unitProfileBatches.flat()) {
      rankByProfileId[up.id] = up.rank_id;
      if (up.unit_id) {
        unitStaffTotalByUnit[up.unit_id] = (unitStaffTotalByUnit[up.unit_id] ?? 0) + 1;
      }
    }

    for (const ul of unitLeaveRows) {
      if (!activeLeavesByUnit[ul.unit_id]) {
        activeLeavesByUnit[ul.unit_id] = [];
      }
      activeLeavesByUnit[ul.unit_id].push({
        id: ul.id,
        applicant_id: ul.applicant_id,
        start_date: ul.start_date,
        end_date: ul.end_date,
        status: ul.status,
        rank_id: rankByProfileId[ul.applicant_id] ?? null,
      });
    }
  }

  return {
    seat: primarySeat
      ? {
          id: primarySeat.id,
          seat_code: primarySeat.seat_code,
          title_en: primarySeat.title_en,
          title_hi: primarySeat.title_hi,
          authority_level: primarySeat.authority_level,
        }
      : null,
    mySeats,
    actingSeatIds,
    applications,
    applicantsById,
    ranksById,
    unitsById,
    seatsById,
    routingByUnit,
    rules: (rulesRes.data ?? []) as LeaveRule[],
    logsByApp,
    slaConfig: parseSlaSettingsRows(
      settingsRes.error
        ? null
        : ((settingsRes.data ?? []) as Array<{ key: string; value: string }>)
    ),
    unitStaffTotalByUnit,
    activeLeavesByUnit,
  };
}

interface PendingApprovalsInboxProps {
  initialSla?: string;
}

export function PendingApprovalsInbox({
  initialSla = '',
}: PendingApprovalsInboxProps = {}) {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const languageRef = useRef(language);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const [data, setData] = useState<PendingInboxData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [searchQuery, setSearchQuery] = useState('');
  const [chargeFilter, setChargeFilter] = useState<string>('ALL');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState<'ALL' | LeaveApplication['leave_type']>('ALL');
  const [slaFilter, setSlaFilter] = useState<'ALL' | 'OVER_12H' | 'OVER_24H'>(
    initialSla === 'OVER_12H' || initialSla === 'OVER_24H' ? initialSla : 'ALL'
  );
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [bulkRemark, setBulkRemark] = useState('');
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [isBulkConfirmOpen, setIsBulkConfirmOpen] = useState(false);

  // Review modal state
  const [reviewApp, setReviewApp] = useState<LeaveApplication | null>(null);
  const [daysInput, setDaysInput] = useState<string>('1');
  const [remarks, setRemarks] = useState<string>('');
  const [remarksError, setRemarksError] = useState<string | null>(null);
  const [actingAction, setActingAction] = useState<
    'APPROVE' | 'RECOMMEND' | 'NOT_RECOMMEND' | 'NOT_RECOMMENDED' | 'REJECT' | null
  >(null);
  const [autoAdvanceNext, setAutoAdvanceNext] = useState(true);
  const [showAllPastHistory, setShowAllPastHistory] = useState(false);
  const [lastApprovedPass, setLastApprovedPass] = useState<{
    id: string;
    applicantName: string;
  } | null>(null);
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);

  // Lightweight confirmation modal for fast direct card actions
  const [quickConfirm, setQuickConfirm] = useState<{
    app: LeaveApplication;
    action: 'APPROVE' | 'RECOMMEND' | 'NOT_RECOMMENDED' | 'REJECT';
  } | null>(null);
  const [quickRemarks, setQuickRemarks] = useState('');
  const [quickRemarksError, setQuickRemarksError] = useState<string | null>(null);
  const [isQuickSubmitting, setIsQuickSubmitting] = useState(false);

  const [pastHistoryState, setPastHistoryState] = useState<{
    forAppId: string;
    items: ApplicantPastLeaveRow[];
    totalClYear: number;
    totalElYear: number;
    totalCclYear: number;
    totalMedicalYear: number;
    lastLeave: ApplicantPastLeaveRow | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!reviewApp) return;
    let cancelled = false;
    fetchApplicantPastLeaves(
      reviewApp.applicant_id,
      reviewApp.id,
      data?.seatsById ?? {}
    )
      .then((res) => {
        if (!cancelled) {
          setPastHistoryState({ forAppId: reviewApp.id, ...res, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPastHistoryState({
            forAppId: reviewApp.id,
            items: [],
            totalClYear: 0,
            totalElYear: 0,
            totalCclYear: 0,
            totalMedicalYear: 0,
            lastLeave: null,
            error: err instanceof Error ? err.message : 'Unable to load history.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reviewApp, data?.seatsById]);

  const isPastHistoryLoading =
    Boolean(reviewApp) && pastHistoryState?.forAppId !== reviewApp?.id;
  const activePastHistory =
    reviewApp && pastHistoryState?.forAppId === reviewApp.id
      ? pastHistoryState
      : null;

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const profileId = profile?.id ?? null;
  const profileSeatId = profile?.seat_id ?? null;
  const reloadSeqRef = useRef(0);
  const actionLockRef = useRef(false);

  const reloadInbox = useCallback(async () => {
    if (!profileId) return;
    const seq = ++reloadSeqRef.current;
    try {
      setLoadError(null);
      const next = await fetchPendingInboxData(profileId, profileSeatId);
      if (seq !== reloadSeqRef.current) return;
      setData(next);
      setNowMs(Date.now());
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ayodhya:refresh-authority-badges'));
      }
    } catch (err) {
      if (seq !== reloadSeqRef.current) return;
      const msg = err instanceof Error ? err.message : undefined;
      setLoadError(msg ?? (languageRef.current === 'hi' ? 'डेटा लोड करने में त्रुटि' : 'Unable to load inbox data'));
      toast.error(
        languageRef.current === 'hi'
          ? 'लंबित आवेदन लोड करने में त्रुटि'
          : 'Failed to load pending approvals',
        msg
      );
    } finally {
      if (seq === reloadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [profileId, profileSeatId, toast]);

  async function handleRefreshInbox() {
    if (isRefreshing || isLoading) return;
    setIsRefreshing(true);
    try {
      await reloadInbox();
      toast.success(
        language === 'hi' ? 'इनबॉक्स रिफ्रेश हो गया' : 'Inbox refreshed'
      );
    } finally {
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchPendingInboxData(profileId, profileSeatId)
      .then((res) => {
        if (cancelled) return;
        setLoadError(null);
        setData(res);
        triggerBackgroundLeaveMaintenance({
          expire: true,
          escalate: true,
          onChanged: () => {
            if (!cancelled) void reloadInbox();
          },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : undefined;
          setLoadError(
            msg ??
              (languageRef.current === 'hi'
                ? 'डेटा लोड करने में त्रुटि'
                : 'Unable to load pending approvals')
          );
          toast.error(
            languageRef.current === 'hi'
              ? 'लंबित आवेदन लोड करने में त्रुटि'
              : 'Failed to load pending approvals',
            msg
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [profileId, profileSeatId, reloadInbox, toast]);

  function openReviewModal(app: LeaveApplication) {
    setReviewApp(app);
    setDaysInput(String(app.current_recommended_days));
    setRemarks('');
    setRemarksError(null);
    setShowAllPastHistory(false);
  }

  const parsedDays = useMemo(() => {
    const n = Number(daysInput);
    if (!Number.isInteger(n)) return NaN;
    return n;
  }, [daysInput]);

  const daysBoundaryError = useMemo(() => {
    if (!reviewApp) return null;
    if (!daysInput.trim() || Number.isNaN(parsedDays)) {
      return language === 'hi'
        ? 'कृपया दिनों की मान्य संख्या दर्ज करें।'
        : 'Enter a valid whole number of days.';
    }
    if (parsedDays < 1 || parsedDays > reviewApp.applied_days) {
      return language === 'hi'
        ? `दिन 1 से ${reviewApp.applied_days} (आवेदित दिन) के बीच होने चाहिए।`
        : `Days must be between 1 and ${reviewApp.applied_days} (applied days).`;
    }
    return null;
  }, [reviewApp, daysInput, parsedDays, language]);

  const activeReviewSeat = useMemo(() => {
    if (!reviewApp || !data) return data?.seat ?? null;
    return (
      data.mySeats.find((s) => s.id === reviewApp.current_seat_id) ??
      data.seat ??
      null
    );
  }, [reviewApp, data]);

  const authorityLimitInfo = useMemo(() => {
    if (!reviewApp || !data || !activeReviewSeat) {
      return { maxApprovalDays: 0, isSsp: false, hasRule: false };
    }
    const level: AuthorityLevel = activeReviewSeat.authority_level;
    if (level === 4) {
      return {
        maxApprovalDays: reviewApp.applied_days,
        isSsp: true,
        hasRule: true,
      };
    }

    const applicant = data.applicantsById[reviewApp.applicant_id];
    const rule = data.rules.find(
      (r) =>
        r.rank_id === applicant?.rank_id &&
        r.leave_type === reviewApp.leave_type &&
        r.is_active
    );

    if (!rule) {
      return { maxApprovalDays: 0, isSsp: false, hasRule: false };
    }

    const maxApprovalDays =
      level === 1
        ? rule.level_1_max_days
        : level === 2
          ? rule.level_2_max_days
          : rule.level_3_max_days;

    return { maxApprovalDays, isSsp: false, hasRule: true };
  }, [reviewApp, data, activeReviewSeat]);

  const nextForwardingSeat = useMemo(() => {
    if (!reviewApp || !data) return null;
    const routing =
      data.routingByUnit[reviewApp.routing_unit_id ?? reviewApp.unit_id];
    if (!routing) return null;
    const effectiveStage = Math.max(
      activeReviewSeat?.authority_level ?? 1,
      reviewApp.current_stage ?? 1
    );
    let nextId: string | null = null;
    if (effectiveStage < 2 && routing.level_2_seat_id) {
      nextId = routing.level_2_seat_id;
    } else if (effectiveStage < 3 && routing.level_3_seat_id) {
      nextId = routing.level_3_seat_id;
    } else if (effectiveStage < 4 && routing.level_4_seat_id) {
      nextId = routing.level_4_seat_id;
    }
    return nextId ? data.seatsById[nextId] ?? null : null;
  }, [reviewApp, data, activeReviewSeat]);

  const chargeFilterTabs = useMemo(() => {
    if (!data || data.mySeats.length <= 1) return [];
    const orderedSeats = [...data.mySeats].sort((a, b) => {
      if (a.id === data.seat?.id) return -1;
      if (b.id === data.seat?.id) return 1;
      return a.title_en.localeCompare(b.title_en);
    });
    return orderedSeats.map((seatItem) => ({
      seat: seatItem,
      isActing: data.actingSeatIds.includes(seatItem.id),
      count: data.applications.filter((a) => a.current_seat_id === seatItem.id).length,
    }));
  }, [data]);

  const activeChargeFilter = useMemo(() => {
    if (chargeFilter === 'ALL' || !data) return 'ALL';
    return data.mySeats.some((s) => s.id === chargeFilter) ? chargeFilter : 'ALL';
  }, [chargeFilter, data]);

  const filteredInboxApps = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.applications.filter((app) => {
      if (activeChargeFilter !== 'ALL' && app.current_seat_id !== activeChargeFilter) {
        return false;
      }
      if (unitFilter !== 'ALL' && app.unit_id !== unitFilter) return false;
      if (leaveTypeFilter !== 'ALL' && app.leave_type !== leaveTypeFilter) return false;
      if (slaFilter !== 'ALL') {
        const evaluated = evaluatePendingSla({
          currentStage: app.current_stage,
          assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
          nowMs,
          sla: data.slaConfig,
          language,
        });
        if (slaFilter === 'OVER_24H' && !evaluated.isOverdue) return false;
        if (
          slaFilter === 'OVER_12H' &&
          !evaluated.isOverdue &&
          !evaluated.isWarning
        ) {
          return false;
        }
      }
      if (q) {
        const applicant = data.applicantsById[app.applicant_id];
        const unit = data.unitsById[app.unit_id];
        return (
          (applicant?.full_name ?? '').toLowerCase().includes(q) ||
          (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
          (applicant?.mobile ?? '').toLowerCase().includes(q) ||
          (app.contact_mobile ?? '').toLowerCase().includes(q) ||
          (unit?.name_en ?? '').toLowerCase().includes(q) ||
          (unit?.name_hi ?? '').toLowerCase().includes(q) ||
          app.reason.toLowerCase().includes(q) ||
          app.leave_type.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, searchQuery, activeChargeFilter, unitFilter, leaveTypeFilter, slaFilter, nowMs, language]);

  const inboxUnitOptions = useMemo(() => {
    if (!data) return [];
    const ids = Array.from(new Set(data.applications.map((a) => a.unit_id)));
    return ids
      .map((id) => data.unitsById[id])
      .filter((u): u is UnitSnippet => Boolean(u))
      .sort((a, b) => a.name_en.localeCompare(b.name_en));
  }, [data]);

  const exceedsOfficerLimit =
    !authorityLimitInfo.isSsp &&
    !daysBoundaryError &&
    parsedDays > authorityLimitInfo.maxApprovalDays;

  const canApprove =
    Boolean(reviewApp) &&
    reviewApp?.applicant_id !== profile?.id &&
    !daysBoundaryError &&
    (authorityLimitInfo.isSsp ||
      (authorityLimitInfo.hasRule &&
        parsedDays <= authorityLimitInfo.maxApprovalDays));

  const hasNextLevel =
    Boolean(reviewApp && activeReviewSeat) &&
    (activeReviewSeat?.authority_level ?? 4) < 4 &&
    Boolean(nextForwardingSeat);

  const canForward =
    Boolean(reviewApp && activeReviewSeat) &&
    reviewApp?.applicant_id !== profile?.id &&
    hasNextLevel &&
    !daysBoundaryError;

  const canReject =
    Boolean(reviewApp) && reviewApp?.applicant_id !== profile?.id;

  async function executeAction(
    action: 'APPROVE' | 'RECOMMEND' | 'NOT_RECOMMEND' | 'NOT_RECOMMENDED' | 'REJECT'
  ) {
    if (!reviewApp || actionLockRef.current) return;
    if (reviewApp.applicant_id === profile?.id) {
      toast.error(
        language === 'hi' ? 'स्व-स्वीकृति प्रतिबंधित है' : 'Self-approval forbidden',
        language === 'hi'
          ? 'अधिकारी अपने स्वयं के अवकाश आवेदन पर कार्यवाही नहीं कर सकते।'
          : 'You cannot approve or act on your own leave application.'
      );
      return;
    }
    setRemarksError(null);

    if (daysBoundaryError) {
      toast.error('Invalid days', daysBoundaryError);
      return;
    }

    const trimmedRemarks = remarks.trim();
    if (
      (action === 'NOT_RECOMMEND' ||
        action === 'NOT_RECOMMENDED' ||
        action === 'REJECT') &&
      !trimmedRemarks
    ) {
      setRemarksError(
        language === 'hi'
          ? 'असंस्तुति या अस्वीकृति के लिए टिप्पणी अनिवार्य है।'
          : 'Remarks are mandatory for Not Recommend and Reject actions.'
      );
      return;
    }

    actionLockRef.current = true;
    setActingAction(action);
    try {
      const response = await fetch(`/api/leaves/${reviewApp.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          days: parsedDays,
          remarks: trimmedRemarks || null,
        }),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(json.error || 'Action failed');
      }

      const actionLabel =
        action === 'APPROVE'
          ? language === 'hi'
            ? 'अवकाश स्वीकृत'
            : 'Leave Approved'
          : action === 'REJECT'
            ? language === 'hi'
              ? 'अवकाश अस्वीकृत'
              : 'Leave Rejected'
            : action === 'RECOMMEND'
              ? language === 'hi'
                ? 'संस्तुति कर अग्रेषित'
                : 'Recommended & Forwarded'
              : language === 'hi'
                ? 'असंस्तुति कर अग्रेषित'
                : 'Not Recommended & Forwarded';

      const actedApplicantName =
        data?.applicantsById[reviewApp.applicant_id]?.full_name ?? 'Application';
      toast.success(actionLabel, `${actedApplicantName} (${parsedDays}d)`);

      const actedId = reviewApp.id;
      if (action === 'APPROVE') {
        setLastApprovedPass({ id: actedId, applicantName: actedApplicantName });
      }
      const nextApp = autoAdvanceNext
        ? filteredInboxApps.find((a) => a.id !== actedId) ?? null
        : null;

      if (nextApp) {
        openReviewModal(nextApp);
      } else {
        setReviewApp(null);
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              applications: prev.applications.filter((a) => a.id !== actedId),
            }
          : prev
      );
      setSelectedAppIds((prev) => prev.filter((id) => id !== actedId));
      await reloadInbox();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      const isStaleError =
        /already|no longer pending|not found|not assigned|permission/i.test(msg);
      if (isStaleError && reviewApp) {
        const staleId = reviewApp.id;
        setReviewApp(null);
        setData((prev) =>
          prev
            ? {
                ...prev,
                applications: prev.applications.filter((a) => a.id !== staleId),
              }
            : prev
        );
        setSelectedAppIds((prev) => prev.filter((id) => id !== staleId));
        void reloadInbox();
      }
      toast.error(
        language === 'hi' ? 'कार्यवाही असफल रही' : 'Action failed',
        msg
      );
    } finally {
      actionLockRef.current = false;
      setActingAction(null);
    }
  }

  function getCardPermissions(app: LeaveApplication) {
    if (!data || !profile) {
      return {
        seatForApp: null as SeatSnippet | null,
        canApprove: false,
        hasNextLevel: false,
        canReject: false,
        nextTargetSeat: null as SeatSnippet | null,
      };
    }

    const seatForApp =
      data.mySeats.find((s) => s.id === app.current_seat_id) ?? data.seat ?? null;
    const isSelf = app.applicant_id === profile.id;
    const applicant = data.applicantsById[app.applicant_id];
    const rule = applicant?.rank_id
      ? data.rules.find(
          (r) =>
            r.rank_id === applicant.rank_id &&
            r.leave_type === app.leave_type &&
            r.is_active
        )
      : undefined;

    let canApproveCard = false;
    if (!isSelf && seatForApp) {
      if (seatForApp.authority_level === 4) {
        canApproveCard = true;
      } else if (rule) {
        const maxDays =
          seatForApp.authority_level === 1
            ? rule.level_1_max_days
            : seatForApp.authority_level === 2
              ? rule.level_2_max_days
              : rule.level_3_max_days;
        canApproveCard = app.current_recommended_days <= maxDays;
      }
    }

    const routing = data.routingByUnit[app.routing_unit_id ?? app.unit_id];
    const effectiveStage = Math.max(
      seatForApp?.authority_level ?? 1,
      app.current_stage ?? 1
    );
    let nextTargetSeatId: string | null = null;
    if (seatForApp && routing && effectiveStage < 4) {
      if (effectiveStage < 2 && routing.level_2_seat_id) {
        nextTargetSeatId = routing.level_2_seat_id;
      } else if (effectiveStage < 3 && routing.level_3_seat_id) {
        nextTargetSeatId = routing.level_3_seat_id;
      } else if (routing.level_4_seat_id) {
        nextTargetSeatId = routing.level_4_seat_id;
      }
    }

    return {
      seatForApp,
      canApprove: canApproveCard,
      hasNextLevel: Boolean(nextTargetSeatId),
      canReject: !isSelf,
      nextTargetSeat: nextTargetSeatId
        ? data.seatsById[nextTargetSeatId] ?? null
        : null,
    };
  }

  function openQuickConfirm(
    app: LeaveApplication,
    action: 'APPROVE' | 'RECOMMEND' | 'NOT_RECOMMENDED' | 'REJECT'
  ) {
    setQuickConfirm({ app, action });
    setQuickRemarks('');
    setQuickRemarksError(null);
  }

  async function handleConfirmQuickAction() {
    if (!quickConfirm || !profile || actionLockRef.current) return;
    const { app, action } = quickConfirm;
    const trimmed = quickRemarks.trim();

    if ((action === 'NOT_RECOMMENDED' || action === 'REJECT') && !trimmed) {
      setQuickRemarksError(
        language === 'hi'
          ? 'असंस्तुति या अस्वीकृति के लिए कारण / टिप्पणी अनिवार्य है।'
          : 'Reason / remarks are mandatory for Not Recommend and Reject.'
      );
      return;
    }

    actionLockRef.current = true;
    setIsQuickSubmitting(true);
    try {
      const response = await fetch(`/api/leaves/${app.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          days: app.current_recommended_days,
          remarks: trimmed || null,
        }),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(json.error || 'Action failed');
      }

      const actionLabel =
        action === 'APPROVE'
          ? language === 'hi'
            ? 'अवकाश स्वीकृत'
            : 'Leave Approved'
          : action === 'REJECT'
            ? language === 'hi'
              ? 'अवकाश अस्वीकृत'
              : 'Leave Rejected'
            : action === 'RECOMMEND'
              ? language === 'hi'
                ? 'संस्तुति कर अग्रेषित'
                : 'Recommended & Forwarded'
              : language === 'hi'
                ? 'असंस्तुति कर अग्रेषित'
                : 'Not Recommended & Forwarded';

      const quickApplicantName =
        data?.applicantsById[app.applicant_id]?.full_name ?? 'Application';
      toast.success(
        actionLabel,
        `${quickApplicantName} (${app.current_recommended_days}d)`
      );
      if (action === 'APPROVE') {
        setLastApprovedPass({ id: app.id, applicantName: quickApplicantName });
      }

      setQuickConfirm(null);
      setQuickRemarks('');
      setQuickRemarksError(null);
      setData((prev) =>
        prev
          ? {
              ...prev,
              applications: prev.applications.filter((a) => a.id !== app.id),
            }
          : prev
      );
      setSelectedAppIds((prev) => prev.filter((id) => id !== app.id));
      void reloadInbox();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      const isStaleError =
        /already|no longer pending|not found|not assigned|permission/i.test(msg);
      if (isStaleError) {
        setQuickConfirm(null);
        setQuickRemarks('');
        setQuickRemarksError(null);
        setData((prev) =>
          prev
            ? {
                ...prev,
                applications: prev.applications.filter((a) => a.id !== app.id),
              }
            : prev
        );
        setSelectedAppIds((prev) => prev.filter((id) => id !== app.id));
        void reloadInbox();
      }
      toast.error(
        language === 'hi' ? 'कार्यवाही असफल रही' : 'Action failed',
        msg
      );
    } finally {
      actionLockRef.current = false;
      setIsQuickSubmitting(false);
    }
  }

  const getOverlapInfo = useCallback(
    (app: LeaveApplication) => {
      if (!data) return null;
      const totalStaff = data.unitStaffTotalByUnit[app.unit_id] ?? 0;
      const applicant = data.applicantsById[app.applicant_id];
      const unitLeaves = data.activeLeavesByUnit[app.unit_id] ?? [];
      const overlapping = unitLeaves.filter(
        (ul) =>
          ul.applicant_id !== app.applicant_id &&
          ul.start_date <= app.end_date &&
          ul.end_date >= app.start_date
      );
      const sameRankCount = applicant?.rank_id
        ? overlapping.filter((ul) => ul.rank_id === applicant.rank_id).length
        : 0;
      const pct = totalStaff > 0 ? Math.round((overlapping.length / totalStaff) * 100) : 0;
      const projectedCount = overlapping.length + 1;
      const projectedPct =
        totalStaff > 0 ? Math.round((projectedCount / totalStaff) * 100) : 0;
      return {
        totalStaff,
        overlapCount: overlapping.length,
        sameRankCount,
        pct,
        projectedCount,
        projectedPct,
      };
    },
    [data]
  );

  function toggleAppSelection(appId: string) {
    setSelectedAppIds((prev) =>
      prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
    );
  }

  async function handleBulkProcess(filteredApps: LeaveApplication[]) {
    if (!data || selectedAppIds.length === 0 || actionLockRef.current) return;
    const selectedSet = new Set(selectedAppIds);
    const targets = filteredApps.filter((a) => selectedSet.has(a.id));
    if (targets.length === 0) return;

    actionLockRef.current = true;
    setIsBulkProcessing(true);
    let approvedCount = 0;
    let forwardedCount = 0;
    let failedCount = 0;
    const supabase = createClient();

    try {
      await supabase.rpc('expire_unactioned_leaves');
      for (const app of targets) {
        const seatForApp =
          data.mySeats.find((s) => s.id === app.current_seat_id) ?? data.seat;
        if (!seatForApp) {
          failedCount += 1;
          continue;
        }
        const cardPerms = getCardPermissions(app);
        const canApproveDirectly = cardPerms.canApprove;
        if (!canApproveDirectly && !cardPerms.hasNextLevel) {
          failedCount += 1;
          continue;
        }
        const actionToRun: 'APPROVE' | 'RECOMMEND' = canApproveDirectly
          ? 'APPROVE'
          : 'RECOMMEND';

        const { error } = await supabase.rpc('process_leave_action', {
          p_application_id: app.id,
          p_action: actionToRun,
          p_days: app.current_recommended_days,
          p_remarks: bulkRemark.trim() || null,
        });

        if (error) {
          failedCount += 1;
        } else if (actionToRun === 'APPROVE') {
          approvedCount += 1;
        } else {
          forwardedCount += 1;
        }
      }

      if (approvedCount === 0 && forwardedCount === 0 && failedCount > 0) {
        toast.error(
          language === 'hi' ? 'बल्क कार्यवाही असफल' : 'Bulk Action Failed',
          language === 'hi'
            ? `सभी ${failedCount} आवेदन संसाधित नहीं हो सके। कृपया पुनः प्रयास करें।`
            : `All ${failedCount} selected applications failed or were already processed.`
        );
      } else {
        toast.success(
          language === 'hi' ? 'बल्क कार्यवाही पूर्ण' : 'Bulk Processing Complete',
          language === 'hi'
            ? `स्वीकृत: ${approvedCount}, अग्रेषित: ${forwardedCount}${failedCount > 0 ? `, त्रुटि: ${failedCount}` : ''}`
            : `Approved: ${approvedCount}, Forwarded: ${forwardedCount}${failedCount > 0 ? `, Skipped/Failed: ${failedCount}` : ''}`
        );
      }
      setSelectedAppIds([]);
      setBulkRemark('');
      await reloadInbox();
    } finally {
      actionLockRef.current = false;
      setIsBulkProcessing(false);
    }
  }

  if (!profile) return null;

  const reviewApplicant = reviewApp
    ? data?.applicantsById[reviewApp.applicant_id]
    : undefined;
  const reviewRank = reviewApplicant?.rank_id
    ? data?.ranksById[reviewApplicant.rank_id]
    : undefined;
  const reviewUnit = reviewApp ? data?.unitsById[reviewApp.unit_id] : undefined;
  const reviewLogs = reviewApp ? data?.logsByApp[reviewApp.id] ?? [] : [];

  const recalculatedEndDate =
    reviewApp && !daysBoundaryError
      ? calculateEndDate(reviewApp.start_date, parsedDays)
      : reviewApp?.end_date ?? '';
  const recalculatedReturnDay = recalculatedEndDate
    ? addDaysToYmd(recalculatedEndDate, 1)
    : '';

  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (unitFilter !== 'ALL' ? 1 : 0) +
    (leaveTypeFilter !== 'ALL' ? 1 : 0) +
    (slaFilter !== 'ALL' ? 1 : 0);

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-8 md:pb-0 sm:space-y-6">
      {lastApprovedPass && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>
              {language === 'hi'
                ? `${lastApprovedPass.applicantName} का अवकाश स्वीकृत हो गया है।`
                : `Leave approved for ${lastApprovedPass.applicantName}.`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPassAppId(lastApprovedPass.id)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'अवकाश पास देखें' : 'View / Print Pass'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLastApprovedPass(null)}
              aria-label="Dismiss"
              className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <ClipboardCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'लंबित स्वीकृतियाँ' : 'Pending Approvals'}
            </h1>
            <p className="text-xs text-slate-500">
              {data?.mySeats && data.mySeats.length > 1
                ? data.mySeats
                    .map((s) => (language === 'hi' ? s.title_hi : s.title_en))
                    .join(' · ')
                : data?.seat
                  ? `${language === 'hi' ? data.seat.title_hi : data.seat.title_en} (${data.seat.seat_code})`
                  : language === 'hi'
                    ? 'आपके पद पर लंबित अवकाश आवेदन'
                    : 'Leave applications awaiting action at your authority seat'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data?.mySeats && data.mySeats.length > 0 && (
            <>
              {data.mySeats.length > 1 && (
                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">
                  +{data.mySeats.length - 1}{' '}
                  {language === 'hi'
                    ? 'अतिरिक्त प्रभार'
                    : data.mySeats.length - 1 === 1
                      ? 'Addl. Charge'
                      : 'Addl. Charges'}
                </span>
              )}
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
                {data.applications.length}{' '}
                {language === 'hi' ? 'लंबित फ़ाइलें' : 'Pending in Inbox'}
              </span>
            </>
          )}

          <button
            type="button"
            onClick={handleRefreshInbox}
            disabled={isLoading || isRefreshing}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:border-[#0F2744]/30 hover:bg-slate-50 hover:text-[#0F2744] disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Multi-Seat Charge Filter Pill Bar */}
      {!isLoading && data && data.mySeats.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3 shadow-2xs">
          <span className="px-1 text-[11px] font-bold uppercase tracking-wider text-indigo-900">
            {language === 'hi' ? 'प्रभार:' : 'Charges:'}
          </span>
          <button
            type="button"
            onClick={() => setChargeFilter('ALL')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeChargeFilter === 'ALL'
                ? 'bg-[#0F2744] text-white shadow-2xs'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {language === 'hi' ? 'सभी प्रभार' : 'All Charges'} ({data.applications.length})
          </button>
          {chargeFilterTabs.map((tab) => {
            const active = activeChargeFilter === tab.seat.id;
            return (
              <button
                key={tab.seat.id}
                type="button"
                onClick={() => setChargeFilter(tab.seat.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#0F2744] text-white shadow-2xs'
                    : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {language === 'hi' ? tab.seat.title_hi : tab.seat.title_en}
                {tab.isActing ? (language === 'hi' ? ' (लिंक)' : ' (Acting)') : ''} ({tab.count})
              </button>
            );
          })}
        </div>
      )}

      {/* Collapsible Mobile Filter Toggle + Inbox Search & SLA Filters */}
      {!isLoading && data && data.applications.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 md:hidden">
            <button
              type="button"
              onClick={() => setIsMobileFiltersOpen((prev) => !prev)}
              aria-expanded={isMobileFiltersOpen}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#0F2744]" />
              <span>{language === 'hi' ? 'फ़िल्टर व खोज' : 'Filters'}</span>
              {activeFilterCount > 0 && (
                <span className="rounded-full bg-[#0F2744] px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
              {isMobileFiltersOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setUnitFilter('ALL');
                  setLeaveTypeFilter('ALL');
                  setSlaFilter('ALL');
                }}
                className="text-xs font-semibold text-[#0F2744] underline underline-offset-2"
              >
                {language === 'hi' ? 'साफ़ करें' : 'Clear'}
              </button>
            )}
          </div>

          <div
            className={`${
              isMobileFiltersOpen ? 'grid' : 'hidden'
            } gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs md:grid md:grid-cols-4`}
          >
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    language === 'hi'
                      ? 'नाम, पीएनओ, कारण या मोबाइल खोजें...'
                      : 'Search name, PNO, mobile, reason...'
                  }
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
                />
              </div>

              <select
                aria-label="Filter by Unit"
                value={unitFilter}
                onChange={(e) => setUnitFilter(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी इकाइयाँ / थाने' : 'All Units / Thanas'}
                </option>
                {inboxUnitOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {language === 'hi' ? u.name_hi : u.name_en}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by Leave Type"
                value={leaveTypeFilter}
                onChange={(e) =>
                  setLeaveTypeFilter(
                    e.target.value as 'ALL' | LeaveApplication['leave_type']
                  )
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी अवकाश प्रकार' : 'All Leave Types'}
                </option>
                <option value="CL">CL</option>
                <option value="EL">EL</option>
                <option value="CCL">CCL</option>
                <option value="MEDICAL">Medical</option>
              </select>

              <select
                aria-label="Filter by Pending Duration"
                value={slaFilter}
                onChange={(e) =>
                  setSlaFilter(e.target.value as 'ALL' | 'OVER_12H' | 'OVER_24H')
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              >
              <option value="ALL">
                {language === 'hi' ? 'सभी अवधि (All SLA)' : 'All Pending Durations'}
              </option>
              <option value="OVER_12H">
                {language === 'hi'
                  ? 'SLA चेतावनी / अतिदेय (L1–L3)'
                  : 'SLA Warning / Overdue (L1–L3)'}
              </option>
              <option value="OVER_24H">
                {language === 'hi'
                  ? 'SLA अतिदेय (समय-सीमा पार)'
                  : 'SLA Overdue Only (L1–L3)'}
              </option>
            </select>
          </div>
        </div>
      )}

      {/* Main Inbox */}
      {isLoading ? (
        <TableSkeleton rows={5} columns={6} />
      ) : loadError && !data ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {language === 'hi'
              ? 'इनबॉक्स लोड नहीं हो सका'
              : 'Could Not Load Inbox'}
          </h2>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => void handleRefreshInbox()}
            disabled={isRefreshing}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      ) : !data?.seat ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {language === 'hi'
              ? 'अधिकारी सीट आवंटित नहीं है'
              : 'No Authority Seat Assigned'}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {language === 'hi'
              ? 'सुपर एडमिन से अपने प्रोफ़ाइल को किसी Authority Seat से लिंक कराएं।'
              : 'Please ask Super Admin to assign an Authority Seat to your account in Authority Seats / User Management.'}
          </p>
        </div>
      ) : filteredInboxApps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {data.applications.length === 0
              ? language === 'hi'
                ? 'कोई लंबित आवेदन नहीं है'
                : 'All caught up — no pending approvals'
              : language === 'hi'
                ? 'फ़िल्टर से मेल खाती कोई फ़ाइल नहीं मिली'
                : 'No pending files match your filters'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {data.applications.length === 0
              ? language === 'hi'
                ? 'आपके पद पर इस समय कोई अवकाश आवेदन लंबित नहीं है।'
                : 'There are currently no leave files waiting at your seat.'
              : language === 'hi'
                ? 'कृपया खोज या यूनिट फ़िल्टर बदलकर देखें।'
                : 'Try adjusting your search or SLA filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Bulk Action Bar */}
          <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  const allIds = filteredInboxApps.map((a) => a.id);
                  const allSelected =
                    allIds.length > 0 &&
                    allIds.every((id) => selectedAppIds.includes(id));
                  setSelectedAppIds(allSelected ? [] : allIds);
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 sm:h-9 sm:min-h-0"
              >
                {filteredInboxApps.length > 0 &&
                filteredInboxApps.every((a) => selectedAppIds.includes(a.id)) ? (
                  <CheckSquare className="h-3.5 w-3.5 text-[#0F2744]" />
                ) : (
                  <Square className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>
                  {language === 'hi' ? 'सभी चुनें' : 'Select All Filtered'} (
                  {filteredInboxApps.length})
                </span>
              </button>

              {selectedAppIds.length > 0 && (
                <span className="rounded-full bg-[#0F2744]/10 px-2.5 py-1 font-semibold text-[#0F2744]">
                  {selectedAppIds.length}{' '}
                  {language === 'hi' ? 'चयनित' : 'selected'}
                </span>
              )}
            </div>

            {selectedAppIds.length > 0 && (
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={bulkRemark}
                  onChange={(e) => setBulkRemark(e.target.value)}
                  disabled={isBulkProcessing}
                  placeholder={
                    language === 'hi'
                      ? 'साझा टिप्पणी (वैकल्पिक)...'
                      : 'Shared bulk remark (optional)...'
                  }
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-56"
                />
                <button
                  type="button"
                  disabled={isBulkProcessing}
                  onClick={() => setIsBulkConfirmOpen(true)}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-3.5 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60 sm:h-9 sm:min-h-0 sm:w-auto"
                >
                  {isBulkProcessing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {language === 'hi'
                      ? 'चयनित स्वीकृत / संस्तुत करें'
                      : 'Approve / Recommend Selected'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {filteredInboxApps.map((app) => {
            const applicant = data.applicantsById[app.applicant_id];
            const rank = applicant?.rank_id ? data.ranksById[applicant.rank_id] : null;
            const unit = data.unitsById[app.unit_id];
            const appLogs = data.logsByApp[app.id] ?? [];
            const isActingCard =
              Boolean(app.current_seat_id) &&
              data.actingSeatIds.includes(app.current_seat_id as string);
            const actingSeat = app.current_seat_id
              ? data.seatsById[app.current_seat_id]
              : null;
            const overlap = getOverlapInfo(app);
            const isChecked = selectedAppIds.includes(app.id);
            const cardPerms = getCardPermissions(app);

            const stageShortLabel =
              app.current_stage === 4
                ? 'SSP'
                : app.current_stage === 3
                  ? 'Addl. SP'
                  : app.current_stage === 2
                    ? 'CO'
                    : actingSeat?.seat_code?.startsWith('SHO_')
                      ? 'SHO'
                      : actingSeat?.title_en || 'L1';

            const slaEval = evaluatePendingSla({
              currentStage: app.current_stage,
              assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
              nowMs,
              sla: data.slaConfig,
              language,
            });
            const compactElapsed =
              slaEval.hours < 1
                ? `${slaEval.minutes}${language === 'hi' ? 'मि' : 'm'}`
                : slaEval.hours >= 48
                  ? `${Math.floor(slaEval.hours / 24)}${language === 'hi' ? 'दि' : 'd'}`
                  : `${slaEval.hours}${language === 'hi' ? 'घं' : 'h'}`;
            const compactSlaText = slaEval.isUnlimited
              ? `SSP · ${compactElapsed}`
              : slaEval.isOverdue
                ? `${compactElapsed} · ${language === 'hi' ? 'अतिदेय' : 'Overdue'}`
                : `${compactElapsed} / ${slaEval.limitHours}${language === 'hi' ? 'घं' : 'h'}`;

            const permittedButtons: Array<{
              key: 'APPROVE' | 'RECOMMEND' | 'NOT_RECOMMENDED' | 'REJECT';
              label: string;
              className: string;
              icon: React.ReactNode;
            }> = [];

            if (cardPerms.canApprove) {
              permittedButtons.push({
                key: 'APPROVE',
                label: language === 'hi' ? 'स्वीकृत' : 'Approve',
                className: 'bg-emerald-600 hover:bg-emerald-700 text-white',
                icon: <CheckCircle2 className="h-4 w-4 shrink-0" />,
              });
            }
            if (cardPerms.hasNextLevel) {
              permittedButtons.push({
                key: 'RECOMMEND',
                label: language === 'hi' ? 'संस्तुति' : 'Recommend',
                className: 'bg-blue-600 hover:bg-blue-700 text-white',
                icon: <ThumbsUp className="h-4 w-4 shrink-0" />,
              });
              permittedButtons.push({
                key: 'NOT_RECOMMENDED',
                label: language === 'hi' ? 'असंस्तुत' : 'Not Rec.',
                className: 'bg-amber-500 hover:bg-amber-600 text-white',
                icon: <AlertTriangle className="h-4 w-4 shrink-0" />,
              });
            }
            if (cardPerms.canReject) {
              permittedButtons.push({
                key: 'REJECT',
                label: language === 'hi' ? 'अस्वीकृत' : 'Reject',
                className: 'bg-red-600 hover:bg-red-700 text-white',
                icon: <XCircle className="h-4 w-4 shrink-0" />,
              });
            }

            const lastLog =
              appLogs.length > 0 ? appLogs[appLogs.length - 1] : null;
            const lastWasNotRec =
              lastLog?.action === 'NOT_RECOMMEND' ||
              lastLog?.action === 'NOT_RECOMMENDED';

            return (
              <article
                key={app.id}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
              >
                {/* Section 1: Card Top Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-4 py-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleAppSelection(app.id)}
                        aria-label={`Select leave application for ${applicant?.full_name ?? 'applicant'}`}
                        className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
                      />
                    </label>

                    <span className="inline-flex items-center rounded-md border border-[#0F2744]/20 bg-[#0F2744]/5 px-2 py-0.5 text-xs font-bold text-[#0F2744]">
                      {app.leave_type} · {app.current_recommended_days}{' '}
                      {language === 'hi' ? 'दिन' : 'd'}
                    </span>

                    <span className="inline-flex items-center rounded-md bg-[#0F2744] px-2 py-0.5 text-[11px] font-semibold text-white">
                      {stageShortLabel}{' '}
                      {language === 'hi' ? '[वर्तमान]' : '[Current]'}
                    </span>

                    {isActingCard && actingSeat && (
                      <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                        {language === 'hi' ? 'अतिरिक्त:' : 'Acting:'}{' '}
                        {actingSeat.seat_code}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      title={language === 'hi' ? slaEval.labelHi : slaEval.labelEn}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${slaEval.badgeClass}`}
                    >
                      <Clock className="h-3 w-3 shrink-0" />
                      <span className="whitespace-nowrap">{compactSlaText}</span>
                    </span>

                    {app.attachment_path && (
                      <AttachmentViewButton
                        leaveId={app.id}
                        attachmentPath={app.attachment_path}
                        attachmentName={app.attachment_name}
                        iconOnly
                      />
                    )}
                  </div>
                </div>

                {/* Section 2: Applicant, Dates & Reason */}
                <div className="space-y-2.5 px-4 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold leading-snug text-slate-900">
                        {applicant?.full_name ?? 'Unknown Applicant'}
                      </h3>
                      {rank && (
                        <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          {language === 'hi' ? rank.name_hi : rank.name_en} ({rank.code})
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500">
                      <span className="font-mono text-slate-600">
                        PNO: {applicant?.pno_number || '—'}
                      </span>
                      <span>·</span>
                      <span>
                        {unit ? (language === 'hi' ? unit.name_hi : unit.name_en) : '—'}
                      </span>
                      {(app.contact_mobile || applicant?.mobile) && (
                        <>
                          <span>·</span>
                          <a
                            href={`tel:${app.contact_mobile || applicant?.mobile}`}
                            className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                          >
                            <Phone className="h-3 w-3 text-emerald-600" />
                            <span>{app.contact_mobile || applicant?.mobile}</span>
                          </a>
                        </>
                      )}
                      {app.routing_unit_id && app.routing_unit_id !== app.unit_id && (
                        <>
                          <span>·</span>
                          <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                            {language === 'hi' ? 'ड्यूटी रूटिंग:' : 'Routed via:'}{' '}
                            {data.unitsById[app.routing_unit_id]
                              ? language === 'hi'
                                ? data.unitsById[app.routing_unit_id].name_hi
                                : data.unitsById[app.routing_unit_id].name_en
                              : 'RJB Parisar'}
                          </span>
                        </>
                      )}
                      {overlap && overlap.totalStaff > 0 && (
                        <>
                          <span>·</span>
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                              overlap.projectedPct >= 20 || overlap.pct >= 20
                                ? 'border-red-300 bg-red-50 text-red-800'
                                : overlap.projectedPct >= 15 || overlap.pct >= 15
                                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                                  : overlap.overlapCount > 0
                                    ? 'border-sky-200 bg-sky-50 text-sky-800'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            }`}
                          >
                            <Users className="h-3 w-3" />
                            <span>
                              {overlap.overlapCount}/{overlap.totalStaff} ({overlap.pct}%)
                              {(overlap.projectedPct >= 20 || overlap.pct >= 20)
                                ? language === 'hi'
                                  ? ' · उच्च बल चेतावनी'
                                  : ' · ≥20% Load'
                                : (overlap.projectedPct >= 15 || overlap.pct >= 15)
                                  ? language === 'hi'
                                    ? ' · ≥15% सतर्कता'
                                    : ' · ≥15% Caution'
                                  : ''}
                            </span>
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Date & Days Box */}
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-sm">
                    <p className="font-semibold text-slate-900">
                      {formatDisplayDate(app.start_date, language)} →{' '}
                      {formatDisplayDate(app.end_date, language)}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      <span>
                        {language === 'hi' ? 'आवेदित:' : 'Applied:'}{' '}
                        <strong className="text-slate-900">
                          {app.applied_days} {language === 'hi' ? 'दिन' : 'd'}
                        </strong>
                      </span>
                      <span className="text-slate-300">|</span>
                      <span
                        className={
                          app.current_recommended_days < app.applied_days
                            ? 'font-semibold text-amber-700'
                            : 'font-semibold text-emerald-700'
                        }
                      >
                        {language === 'hi' ? 'अनुशंसित:' : 'Recommended:'}{' '}
                        {app.current_recommended_days} {language === 'hi' ? 'दिन' : 'd'}
                      </span>
                    </p>
                  </div>

                  {/* Compact 2-line Reason */}
                  <p className="line-clamp-2 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-sm text-slate-700">
                    {app.reason}
                  </p>

                  {/* Prior Officer Remark inside Card */}
                  {lastWasNotRec && lastLog ? (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <span className="line-clamp-2">
                        <strong>
                          {language === 'hi'
                            ? 'असंस्तुत टिप्पणी:'
                            : 'Not Recommended:'}
                        </strong>{' '}
                        {lastLog.remarks || lastLog.actor_name}
                      </span>
                    </div>
                  ) : lastLog?.remarks ? (
                    <div className="flex items-start gap-2 rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs text-sky-900">
                      <ThumbsUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" />
                      <span className="line-clamp-1">
                        <strong>{lastLog.actor_name}:</strong> {lastLog.remarks}
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Section 3: Well-Arranged Action Footer */}
                <div className="space-y-2.5 border-t border-slate-100 bg-slate-50/50 px-4 py-3">
                  {/* Row 1: Full-width Secondary Button */}
                  <button
                    type="button"
                    onClick={() => openReviewModal(app)}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-[#0F2744]"
                  >
                    <Eye className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {language === 'hi'
                        ? 'विवरण व इतिहास देखें'
                        : 'Review Details & History'}
                    </span>
                  </button>

                  {/* Row 2: Rule-Driven Color-Coded Action Grid */}
                  {permittedButtons.length > 0 && (
                    <div
                      className={`grid gap-2 ${
                        permittedButtons.length === 1
                          ? 'grid-cols-1'
                          : permittedButtons.length === 3
                            ? 'grid-cols-2 sm:grid-cols-3'
                            : permittedButtons.length === 4
                              ? 'grid-cols-2 lg:grid-cols-4'
                              : 'grid-cols-2'
                      }`}
                    >
                      {permittedButtons.map((btn, idx) => (
                        <button
                          key={btn.key}
                          type="button"
                          onClick={() => openQuickConfirm(app, btn.key)}
                          className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap shadow-2xs transition-colors sm:h-10 sm:min-h-0 ${
                            btn.className
                          } ${
                            permittedButtons.length === 3 && idx === 2
                              ? 'col-span-2 sm:col-span-1'
                              : ''
                          }`}
                        >
                          {btn.icon}
                          <span>{btn.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Lightweight 2-Tap Confirmation Modal for Direct Card Actions */}
      <Modal
        open={Boolean(quickConfirm)}
        onClose={() => {
          if (!isQuickSubmitting) {
            setQuickConfirm(null);
            setQuickRemarks('');
            setQuickRemarksError(null);
          }
        }}
        title={
          quickConfirm
            ? quickConfirm.action === 'APPROVE'
              ? language === 'hi'
                ? 'अवकाश स्वीकृत करें?'
                : 'Confirm Leave Approval'
              : quickConfirm.action === 'RECOMMEND'
                ? language === 'hi'
                  ? 'संस्तुति कर अग्रेषित करें?'
                  : 'Confirm Recommend & Forward'
                : quickConfirm.action === 'NOT_RECOMMENDED'
                  ? language === 'hi'
                    ? 'असंस्तुति कर अग्रेषित करें'
                    : 'Not Recommend & Forward'
                  : language === 'hi'
                    ? 'अवकाश आवेदन अस्वीकृत करें'
                    : 'Reject Leave Application'
            : ''
        }
        subtitle={
          quickConfirm
            ? `${
                data?.applicantsById[quickConfirm.app.applicant_id]?.full_name ??
                'Applicant'
              } · ${quickConfirm.app.leave_type} · ${
                quickConfirm.app.current_recommended_days
              } ${language === 'hi' ? 'दिन' : 'days'} (${formatDisplayDate(
                quickConfirm.app.start_date,
                language
              )} – ${formatDisplayDate(quickConfirm.app.end_date, language)})`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {quickConfirm && (
          <div className="space-y-4">
            {(() => {
              const perms = getCardPermissions(quickConfirm.app);
              const qApplicant = data?.applicantsById[quickConfirm.app.applicant_id];
              const qPhone = quickConfirm.app.contact_mobile || qApplicant?.mobile;
              const qOverlap = getOverlapInfo(quickConfirm.app);
              const qLogs = data?.logsByApp[quickConfirm.app.id] ?? [];
              const qLastLog = qLogs.length > 0 ? qLogs[qLogs.length - 1] : null;
              const isForwarding =
                quickConfirm.action === 'RECOMMEND' ||
                quickConfirm.action === 'NOT_RECOMMENDED';
              const requiresRemarks =
                quickConfirm.action === 'NOT_RECOMMENDED' ||
                quickConfirm.action === 'REJECT';
              const matchingChips = QUICK_REMARK_CHIPS.filter(
                (c) => !c.forActions || c.forActions.includes(quickConfirm.action)
              );

              return (
                <>
                  <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                    <p className="font-medium text-slate-800">{quickConfirm.app.reason}</p>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                      {qPhone && (
                        <a
                          href={`tel:${qPhone}`}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                        >
                          <Phone className="h-3 w-3 text-emerald-600" />
                          <span>{qPhone}</span>
                        </a>
                      )}
                      {qOverlap && qOverlap.totalStaff > 0 && (
                        <span
                          className={
                            qOverlap.projectedPct >= 15 ? 'font-semibold text-amber-800' : ''
                          }
                        >
                          {language === 'hi'
                            ? `इकाई बल: ${qOverlap.overlapCount}/${qOverlap.totalStaff} (${qOverlap.pct}%) अवकाश पर`
                            : `Unit leave: ${qOverlap.overlapCount}/${qOverlap.totalStaff} (${qOverlap.pct}%)`}
                        </span>
                      )}
                    </div>
                    {qLastLog?.remarks && (
                      <p className="border-t border-slate-200/70 pt-1 text-[11px] text-amber-900">
                        <strong>{qLastLog.actor_name}:</strong> {qLastLog.remarks}
                      </p>
                    )}
                  </div>

                  {isForwarding && perms.nextTargetSeat && (
                    <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900">
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-sky-700" />
                      <span>
                        {language === 'hi'
                          ? 'अगले अधिकारी को अग्रेषित होगा:'
                          : 'Forwarding to:'}{' '}
                        <strong>
                          {language === 'hi'
                            ? perms.nextTargetSeat.title_hi
                            : perms.nextTargetSeat.title_en}
                        </strong>
                      </span>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="quick_action_remarks"
                      className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                    >
                      {requiresRemarks
                        ? language === 'hi'
                          ? 'कारण / टिप्पणी (अनिवार्य)'
                          : 'Reason / Remarks (Mandatory)'
                        : language === 'hi'
                          ? 'टिप्पणी / निर्देश (वैकल्पिक)'
                          : 'Remarks / Instructions (Optional)'}
                    </label>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {matchingChips.map((chip) => {
                        const text = language === 'hi' ? chip.hi : chip.en;
                        return (
                          <button
                            key={chip.en}
                            type="button"
                            onClick={() => {
                              setQuickRemarks(text);
                              if (quickRemarksError) setQuickRemarksError(null);
                            }}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F2744]/40 hover:bg-slate-100"
                          >
                            + {text}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      id="quick_action_remarks"
                      rows={3}
                      value={quickRemarks}
                      onChange={(e) => {
                        setQuickRemarks(e.target.value);
                        if (quickRemarksError) setQuickRemarksError(null);
                      }}
                      disabled={isQuickSubmitting}
                      placeholder={
                        requiresRemarks
                          ? language === 'hi'
                            ? 'स्पष्ट कारण दर्ज करें...'
                            : 'Enter mandatory reason or remarks...'
                          : language === 'hi'
                            ? 'वैकल्पिक टिप्पणी लिखें या सीधे पुष्टि करें...'
                            : 'Optional remarks (or tap Confirm directly)...'
                      }
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                    />
                    {quickRemarksError && (
                      <p className="mt-1 flex items-center gap-1 text-xs font-medium text-red-600">
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>{quickRemarksError}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
                    <button
                      type="button"
                      disabled={isQuickSubmitting}
                      onClick={() => {
                        setQuickConfirm(null);
                        setQuickRemarks('');
                        setQuickRemarksError(null);
                      }}
                      className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {language === 'hi' ? 'रद्द करें' : 'Cancel'}
                    </button>

                    <button
                      type="button"
                      disabled={isQuickSubmitting}
                      onClick={handleConfirmQuickAction}
                      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors disabled:opacity-60 ${
                        quickConfirm.action === 'APPROVE'
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : quickConfirm.action === 'RECOMMEND'
                            ? 'bg-blue-600 hover:bg-blue-700'
                            : quickConfirm.action === 'NOT_RECOMMENDED'
                              ? 'bg-amber-500 hover:bg-amber-600'
                              : 'bg-red-600 hover:bg-red-700'
                      }`}
                    >
                      {isQuickSubmitting && (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      )}
                      <span>
                        {quickConfirm.action === 'APPROVE'
                          ? language === 'hi'
                            ? 'पुष्टि करें · स्वीकृत करें'
                            : 'Confirm Approve'
                          : quickConfirm.action === 'RECOMMEND'
                            ? language === 'hi'
                              ? 'पुष्टि करें · संस्तुति भेजें'
                              : 'Confirm Recommend'
                            : quickConfirm.action === 'NOT_RECOMMENDED'
                              ? language === 'hi'
                                ? 'पुष्टि करें · असंस्तुति भेजें'
                                : 'Confirm Not Recommend'
                              : language === 'hi'
                                ? 'पुष्टि करें · अस्वीकृत करें'
                                : 'Confirm Reject'}
                      </span>
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* Review & Take Action Modal */}
      <Modal
        open={Boolean(reviewApp)}
        onClose={() => !actingAction && setReviewApp(null)}
        title={
          reviewApp
            ? `${language === 'hi' ? 'अवकाश समीक्षा' : 'Review Application'} #${reviewApp.id
                .slice(0, 8)
                .toUpperCase()}`
            : ''
        }
        subtitle={
          reviewApplicant
            ? `${reviewApplicant.full_name}${
                reviewApplicant.pno_number ? ` (${reviewApplicant.pno_number})` : ''
              }${
                reviewRank
                  ? ` · ${language === 'hi' ? reviewRank.name_hi : reviewRank.name_en}`
                  : ''
              }`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {reviewApp && (
          <div className="space-y-5">
            {data?.mySeats && data.mySeats.length > 1 && activeReviewSeat && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs text-indigo-900">
                <span className="font-semibold">
                  {language === 'hi' ? 'निर्णयकर्ता पद:' : 'Acting as Seat:'}{' '}
                  {language === 'hi' ? activeReviewSeat.title_hi : activeReviewSeat.title_en}
                </span>
                <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-800 ring-1 ring-indigo-200">
                  {activeReviewSeat.seat_code}
                </span>
              </div>
            )}
            {/* Applicant & Leave Summary */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'इकाई / थाना' : 'Unit / Thana'}
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {reviewUnit
                    ? language === 'hi'
                      ? reviewUnit.name_hi
                      : reviewUnit.name_en
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'अवकाश प्रकार' : 'Leave Type'}
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {LEAVE_TYPE_NAMES[reviewApp.leave_type][language]}
                </p>
              </div>
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'आवेदित दिन' : 'Applied Days'}
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {reviewApp.applied_days} {language === 'hi' ? 'दिन' : 'days'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'आपकी स्वीकृति सीमा' : 'Your Limit'}
                </p>
                <p className="mt-0.5 font-semibold text-[#0F2744]">
                  {authorityLimitInfo.isSsp
                    ? language === 'hi'
                      ? 'पूर्ण अधिकार (SSP)'
                      : 'Full (SSP)'
                    : `${authorityLimitInfo.maxApprovalDays} ${
                        language === 'hi' ? 'दिन' : 'days'
                      }`}
                </p>
              </div>
            </div>

            {/* Reason & Contact */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-slate-500">
                  {language === 'hi' ? 'आवेदन का कारण' : 'Reason for Leave'}
                </p>
                {reviewApp.attachment_path && (
                  <AttachmentViewButton
                    leaveId={reviewApp.id}
                    attachmentPath={reviewApp.attachment_path}
                    attachmentName={reviewApp.attachment_name}
                    compact
                  />
                )}
              </div>
              <p className="leading-relaxed text-slate-800">{reviewApp.reason}</p>
              {(reviewApp.leave_address || reviewApp.contact_mobile || reviewApplicant?.mobile) && (
                <div className="flex flex-wrap gap-4 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                  {reviewApp.leave_address && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      {reviewApp.leave_address}
                    </span>
                  )}
                  {(reviewApp.contact_mobile || reviewApplicant?.mobile) && (
                    <a
                      href={`tel:${reviewApp.contact_mobile || reviewApplicant?.mobile}`}
                      className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5 text-emerald-600" />
                      {reviewApp.contact_mobile || reviewApplicant?.mobile}
                    </a>
                  )}
                </div>
              )}
            </div>

            {(() => {
              const overlap = getOverlapInfo(reviewApp);
              if (!overlap || overlap.totalStaff === 0) return null;
              const isCritical = overlap.projectedPct >= 20 || overlap.pct >= 20;
              const isCaution = !isCritical && (overlap.projectedPct >= 15 || overlap.pct >= 15);
              return (
                <div
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    isCritical
                      ? 'border-red-300 bg-red-50 text-red-900'
                      : isCaution
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-sky-200 bg-sky-50 text-sky-900'
                  }`}
                >
                  {isCritical || isCaution ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <Users className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div>
                    {(isCritical || isCaution) && (
                      <p className="font-bold">
                        {isCritical
                          ? language === 'hi'
                            ? `⚠️ इकाई बल सीमा चेतावनी (स्वीकृति पर ${overlap.projectedPct}% बल अवकाश पर)`
                            : `⚠️ Unit Strength Guardrail (${overlap.projectedPct}% on leave if sanctioned)`
                          : language === 'hi'
                            ? `⚠️ इकाई बल सतर्कता (स्वीकृति पर ${overlap.projectedPct}% बल अवकाश पर)`
                            : `⚠️ Unit Strength Caution (${overlap.projectedPct}% on leave if sanctioned)`}
                      </p>
                    )}
                    <p className={isCritical || isCaution ? 'mt-0.5' : ''}>
                      {language === 'hi'
                        ? `इकाई बल स्थिति (${formatDisplayDate(reviewApp.start_date, language)} – ${formatDisplayDate(reviewApp.end_date, language)}): कुल ${overlap.totalStaff} में से ${overlap.overlapCount} कार्मिक (${overlap.pct}%) पहले से अवकाश/स्वीकृत पर हैं (समान रैंक: ${overlap.sameRankCount})।`
                        : `Unit Deployment Check (${formatDisplayDate(reviewApp.start_date, language)} – ${formatDisplayDate(reviewApp.end_date, language)}): ${overlap.overlapCount} of ${overlap.totalStaff} staff (${overlap.pct}%) are already approved/on leave (same rank: ${overlap.sameRankCount}).`}
                    </p>
                  </div>
                </div>
              );
            })()}

            {/* Editable Days Input + Live Schedule Preview */}
            <div className="grid gap-4 rounded-xl border border-[#0F2744]/15 bg-[#0F2744]/[0.02] p-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="days_to_grant"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  {language === 'hi'
                    ? 'स्वीकृत / अनुशंसित दिन (Days to Grant)'
                    : 'Days to Grant / Recommend'}
                </label>
                <input
                  id="days_to_grant"
                  type="number"
                  min={1}
                  max={reviewApp.applied_days}
                  value={daysInput}
                  onChange={(e) => setDaysInput(e.target.value)}
                  disabled={Boolean(actingAction)}
                  className={`mt-1.5 w-full rounded-xl border px-3.5 py-2 text-sm font-semibold focus:outline-none ${
                    daysBoundaryError
                      ? 'border-red-400 bg-red-50 text-red-700'
                      : 'border-slate-300 bg-white text-slate-900 focus:border-[#0F2744]'
                  }`}
                />
                {reviewApp.applied_days > 1 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDaysInput(String(reviewApp.applied_days))}
                      className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      {language === 'hi' ? `आवेदित (${reviewApp.applied_days}d)` : `Applied (${reviewApp.applied_days}d)`}
                    </button>
                    {!authorityLimitInfo.isSsp &&
                      authorityLimitInfo.hasRule &&
                      authorityLimitInfo.maxApprovalDays > 0 &&
                      authorityLimitInfo.maxApprovalDays < reviewApp.applied_days && (
                        <button
                          type="button"
                          onClick={() => setDaysInput(String(authorityLimitInfo.maxApprovalDays))}
                          className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          {language === 'hi'
                            ? `मेरी सीमा (${authorityLimitInfo.maxApprovalDays}d)`
                            : `My Limit (${authorityLimitInfo.maxApprovalDays}d)`}
                        </button>
                      )}
                    {parsedDays > 1 && (
                      <button
                        type="button"
                        onClick={() => setDaysInput(String(parsedDays - 1))}
                        className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        -1d
                      </button>
                    )}
                  </div>
                )}
                <p className="mt-1 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? `न्यूनतम 1, अधिकतम ${reviewApp.applied_days} दिन (आवेदित सीमा)`
                    : `Allowed range: 1 to ${reviewApp.applied_days} days (applied days)`}
                </p>
                {daysBoundaryError && (
                  <p className="mt-1 text-xs font-medium text-red-600">
                    {daysBoundaryError}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3 text-xs">
                <p className="font-semibold text-slate-500">
                  {language === 'hi'
                    ? 'संशोधित अवकाश एवं आमद पूर्वावलोकन'
                    : 'Schedule Preview for Selected Days'}
                </p>
                <p className="text-slate-700">
                  <span className="font-medium">
                    {language === 'hi' ? 'रवानगी:' : 'Departure:'}
                  </span>{' '}
                  {formatShortDate(addDaysToYmd(reviewApp.start_date, -1), language)},{' '}
                  {language === 'hi' ? '12:00 PM के बाद' : 'after 12:00 PM'}
                </p>
                <p className="text-slate-900 font-semibold">
                  {formatDisplayDate(reviewApp.start_date, language)} –{' '}
                  {formatDisplayDate(recalculatedEndDate, language)}
                </p>
                <p className="text-amber-700">
                  <span className="font-medium">
                    {language === 'hi' ? 'आमद:' : 'Return:'}
                  </span>{' '}
                  {formatShortDate(recalculatedReturnDay, language)},{' '}
                  {language === 'hi' ? '12:00 PM से पहले' : 'before 12:00 PM'}
                </p>
              </div>
            </div>

            {/* Applicant Past Leave Profile & History Panel */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <History className="h-4 w-4 text-[#0F2744]" />
                  <span>
                    {language === 'hi'
                      ? 'आवेदक का पिछला अवकाश विवरण'
                      : 'Applicant Leave Profile & History'}
                  </span>
                </div>
                {isPastHistoryLoading && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                )}
              </div>

              {isPastHistoryLoading ? (
                <p className="text-xs text-slate-500">
                  {language === 'hi'
                    ? 'पिछला अवकाश इतिहास लोड हो रहा है...'
                    : 'Loading applicant past leave history...'}
                </p>
              ) : activePastHistory?.error ? (
                <p className="text-xs text-rose-600">{activePastHistory.error}</p>
              ) : (
                <>
                  {/* Quick Summary Pills (Current Year with Quota Balance) */}
                  {(() => {
                    const clQuota = data?.rules.find(
                      (r) =>
                        r.rank_id === reviewApplicant?.rank_id &&
                        r.leave_type === 'CL' &&
                        r.is_active
                    )?.annual_quota_days;
                    const elQuota = data?.rules.find(
                      (r) =>
                        r.rank_id === reviewApplicant?.rank_id &&
                        r.leave_type === 'EL' &&
                        r.is_active
                    )?.annual_quota_days;
                    const clTaken = activePastHistory?.totalClYear ?? 0;
                    const elTaken = activePastHistory?.totalElYear ?? 0;
                    const cclTaken = activePastHistory?.totalCclYear ?? 0;
                    const medTaken = activePastHistory?.totalMedicalYear ?? 0;
                    const clAvail = clQuota != null ? Math.max(0, clQuota - clTaken) : null;
                    const elAvail = elQuota != null ? Math.max(0, elQuota - elTaken) : null;

                    return (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-800">
                          CL ({getTodayIstYmd().slice(0, 4)}): {clTaken}
                          {clQuota != null ? ` / ${clQuota} (${language === 'hi' ? 'शेष' : 'Left'}: ${clAvail}d)` : ` ${language === 'hi' ? 'दिन' : 'd'}`}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-semibold text-emerald-800">
                          EL ({getTodayIstYmd().slice(0, 4)}): {elTaken}
                          {elQuota != null ? ` / ${elQuota} (${language === 'hi' ? 'शेष' : 'Left'}: ${elAvail}d)` : ` ${language === 'hi' ? 'दिन' : 'd'}`}
                        </span>
                        {(cclTaken > 0 || medTaken > 0) && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700">
                            CCL: {cclTaken}d · Med: {medTaken}d
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700">
                          {activePastHistory?.lastLeave
                            ? `${language === 'hi' ? 'पिछली छुट्टी:' : 'Last Leave:'} ${formatShortDate(
                                activePastHistory.lastLeave.application.start_date,
                                language
                              )} – ${formatShortDate(
                                activePastHistory.lastLeave.application.end_date,
                                language
                              )} (${activePastHistory.lastLeave.application.current_recommended_days}${
                                language === 'hi' ? ' दिन' : 'd'
                              }, ${activePastHistory.lastLeave.application.leave_type})`
                            : language === 'hi'
                              ? 'कोई पिछला रिकॉर्ड नहीं'
                              : 'No prior leave history'}
                        </span>
                      </div>
                    );
                  })()}

                  {/* Recent Leave History Table */}
                  {activePastHistory && activePastHistory.items.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="min-w-full divide-y divide-slate-200 text-left text-[11px]">
                          <thead className="sticky top-0 bg-slate-50 font-semibold uppercase text-slate-500">
                            <tr>
                              <th className="px-2.5 py-2">
                                {language === 'hi' ? 'प्रकार' : 'Type'}
                              </th>
                              <th className="px-2.5 py-2">
                                {language === 'hi' ? 'तिथि' : 'Dates'}
                              </th>
                              <th className="px-2.5 py-2">
                                {language === 'hi' ? 'दिन' : 'Days'}
                              </th>
                              <th className="px-2.5 py-2">
                                {language === 'hi' ? 'कारण' : 'Reason'}
                              </th>
                              <th className="px-2.5 py-2">
                                {language === 'hi' ? 'स्थिति' : 'Status'}
                              </th>
                              <th className="px-2.5 py-2">
                                {language === 'hi' ? 'निर्णयकर्ता' : 'Approved By'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(showAllPastHistory
                              ? activePastHistory.items
                              : activePastHistory.items.slice(0, 10)
                            ).map(
                              ({ application: pastApp, approvedByLabel }) => {
                              const isOverstayRow = pastApp.status === 'OVERSTAY';
                              return (
                                <tr
                                  key={pastApp.id}
                                  className={
                                    isOverstayRow ? 'bg-red-50/90' : 'hover:bg-slate-50'
                                  }
                                >
                                  <td className="px-2.5 py-2 font-semibold text-slate-900">
                                    {pastApp.leave_type}
                                  </td>
                                  <td className="whitespace-nowrap px-2.5 py-2 text-slate-700">
                                    {formatShortDate(pastApp.start_date, 'en')} –{' '}
                                    {formatShortDate(pastApp.end_date, 'en')}
                                  </td>
                                  <td className="px-2.5 py-2 font-semibold text-slate-800">
                                    {pastApp.current_recommended_days}d
                                  </td>
                                  <td className="max-w-[160px] truncate px-2.5 py-2 text-slate-600">
                                    {pastApp.reason}
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                        PAST_STATUS_BADGE[pastApp.status] ??
                                        'border-slate-200 bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {isOverstayRow && (
                                        <AlertTriangle className="h-2.5 w-2.5" />
                                      )}
                                      {pastApp.status}
                                    </span>
                                  </td>
                                  <td className="px-2.5 py-2 text-slate-600">
                                    {approvedByLabel}
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                      </table>
                    </div>
                      {activePastHistory.items.length > 10 && (
                        <button
                          type="button"
                          onClick={() => setShowAllPastHistory((prev) => !prev)}
                          className="text-[11px] font-semibold text-[#0F2744] hover:underline"
                        >
                          {showAllPastHistory
                            ? language === 'hi'
                              ? 'केवल हालिया 10 दिखाएँ'
                              : 'Show recent 10 only'
                            : language === 'hi'
                              ? `सभी ${activePastHistory.items.length} रिकॉर्ड देखें`
                              : `Show all ${activePastHistory.items.length} records`}
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Previous Approval Logs */}
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {language === 'hi'
                  ? 'पूर्व अधिकारी टिप्पणियाँ (Approval History)'
                  : 'Previous Approval History'}
              </p>
              {reviewLogs.length === 0 ? (
                <p className="mt-1.5 text-xs italic text-slate-400">
                  {language === 'hi'
                    ? 'अभी तक कोई पूर्व कार्यवाही दर्ज नहीं है।'
                    : 'First level review — no prior officer actions.'}
                </p>
              ) : (
                <div className="mt-2 space-y-2">
                  {reviewLogs.map((log) => {
                    const logSeat = log.actor_seat_id
                      ? data?.seatsById[log.actor_seat_id]
                      : null;
                    return (
                      <div
                        key={log.id}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {log.actor_name}
                            {logSeat
                              ? ` (${
                                  language === 'hi'
                                    ? logSeat.title_hi
                                    : logSeat.title_en
                                })`
                              : ''}
                          </span>
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                              ACTION_BADGE_STYLES[log.action]
                            }`}
                          >
                            {log.action === 'NOT_RECOMMEND' || log.action === 'NOT_RECOMMENDED'
                              ? language === 'hi'
                                ? 'असंस्तुत (Not Recommended)'
                                : 'Not Recommended'
                              : log.action}
                            {log.days_recommended ? ` · ${log.days_recommended}d` : ''}
                          </span>
                        </div>
                        {log.remarks && (
                          <p className="mt-1 text-slate-600">{log.remarks}</p>
                        )}
                        <p className="mt-1 text-[10px] text-slate-400">
                          {formatTimestampIst(log.created_at, language)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Remarks Input */}
            <div>
              <label
                htmlFor="action_remarks"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
              >
                {language === 'hi'
                  ? 'अभ्युक्ति / टिप्पणी (असंस्तुति व अस्वीकृति हेतु अनिवार्य)'
                  : 'Remarks (Mandatory for Not Recommend / Reject)'}
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {QUICK_REMARK_CHIPS.map((chip) => {
                  const text = language === 'hi' ? chip.hi : chip.en;
                  return (
                    <button
                      key={chip.en}
                      type="button"
                      onClick={() => {
                        setRemarks(text);
                        if (remarksError) setRemarksError(null);
                      }}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F2744]/40 hover:bg-slate-100"
                    >
                      + {text}
                    </button>
                  );
                })}
              </div>
              <textarea
                id="action_remarks"
                rows={2}
                value={remarks}
                onChange={(e) => {
                  setRemarks(e.target.value);
                  if (remarksError) setRemarksError(null);
                }}
                disabled={Boolean(actingAction)}
                placeholder={
                  language === 'hi'
                    ? 'अपनी टिप्पणी या निर्देश दर्ज करें...'
                    : 'Enter review remarks or instructions...'
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              {remarksError && (
                <p className="mt-1 flex items-center gap-1 text-xs font-medium text-red-600">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>{remarksError}</span>
                </p>
              )}
            </div>

            {/* Limit Exceeded Helper Notice */}
            {exceedsOfficerLimit && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  {language === 'hi'
                    ? `अधिकतम स्वीकृति सीमा (${authorityLimitInfo.maxApprovalDays} दिन) से अधिक। कृपया संस्तुति या असंस्तुति कर वरिष्ठ अधिकारी को अग्रेषित करें।`
                    : `Limit exceeded (Max ${authorityLimitInfo.maxApprovalDays} days). Please Recommend or Not Recommend & Forward to senior authority.`}
                </span>
              </div>
            )}

            {nextForwardingSeat && (activeReviewSeat?.authority_level ?? 4) < 4 && (
              <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-900">
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-sky-700" />
                <span>
                  {language === 'hi' ? 'अगला अग्रेषण अधिकारी:' : 'Forwarding Target:'}{' '}
                  <strong>
                    {language === 'hi'
                      ? nextForwardingSeat.title_hi
                      : nextForwardingSeat.title_en}
                  </strong>{' '}
                  ({nextForwardingSeat.seat_code})
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={autoAdvanceNext}
                  onChange={(e) => setAutoAdvanceNext(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#0F2744]"
                />
                <span>
                  {language === 'hi'
                    ? 'निर्णय के बाद अगली लंबित फ़ाइल अपने-आप खोलें'
                    : 'Auto-open next pending file after acting'}
                </span>
              </label>
            </div>

            {/* Rule-Based Color-Coded Action Buttons */}
            <div className="grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:flex lg:flex-wrap">
              {canApprove && (
                <button
                  type="button"
                  disabled={Boolean(actingAction)}
                  onClick={() => executeAction('APPROVE')}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 lg:flex-1"
                >
                  {actingAction === 'APPROVE' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>{language === 'hi' ? 'स्वीकृत करें' : 'Approve'}</span>
                </button>
              )}

              {hasNextLevel && (
                <button
                  type="button"
                  disabled={!canForward || Boolean(actingAction)}
                  onClick={() => executeAction('RECOMMEND')}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 lg:flex-1"
                >
                  {actingAction === 'RECOMMEND' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ThumbsUp className="h-4 w-4" />
                  )}
                  <span>
                    {language === 'hi' ? 'संस्तुति / अग्रसारित' : 'Recommend & Forward'}
                  </span>
                </button>
              )}

              {hasNextLevel && (
                <button
                  type="button"
                  disabled={!canForward || Boolean(actingAction)}
                  onClick={() => executeAction('NOT_RECOMMENDED')}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-amber-500 px-4 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50 lg:flex-1"
                >
                  {actingAction === 'NOT_RECOMMENDED' ||
                  actingAction === 'NOT_RECOMMEND' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <AlertTriangle className="h-4 w-4" />
                  )}
                  <span>
                    {language === 'hi' ? 'असंस्तुत / अग्रसारित' : 'Not Recommended'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={!canReject || Boolean(actingAction)}
                onClick={() => executeAction('REJECT')}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-red-600 px-4 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 lg:flex-1"
              >
                {actingAction === 'REJECT' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <XCircle className="h-4 w-4" />
                )}
                <span>{language === 'hi' ? 'अस्वीकृत करें' : 'Reject'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={isBulkConfirmOpen}
        onClose={() => !isBulkProcessing && setIsBulkConfirmOpen(false)}
        title={
          language === 'hi'
            ? 'बल्क कार्यवाही की पुष्टि करें'
            : 'Confirm Bulk Action'
        }
        subtitle={`${filteredInboxApps.filter((a) => selectedAppIds.includes(a.id)).length} ${
          language === 'hi' ? 'चयनित आवेदन' : 'selected application(s)'
        }`}
        maxWidthClass="max-w-md"
      >
        {(() => {
          const selectedSet = new Set(selectedAppIds);
          const targets = filteredInboxApps.filter((a) => selectedSet.has(a.id));
          let approveCount = 0;
          let forwardCount = 0;
          let unroutableCount = 0;
          let cautionCount = 0;
          let notRecCount = 0;
          for (const a of targets) {
            const p = getCardPermissions(a);
            if (p.canApprove) approveCount += 1;
            else if (p.hasNextLevel) forwardCount += 1;
            else unroutableCount += 1;
            const ov = getOverlapInfo(a);
            if (ov && ov.totalStaff > 0 && (ov.projectedPct >= 15 || ov.pct >= 15)) {
              cautionCount += 1;
            }
            const logs = data?.logsByApp[a.id] ?? [];
            const last = logs.length > 0 ? logs[logs.length - 1] : null;
            if (last?.action === 'NOT_RECOMMEND' || last?.action === 'NOT_RECOMMENDED') {
              notRecCount += 1;
            }
          }
          return (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1">
                <p>
                  • {language === 'hi' ? 'सीधे स्वीकृत (Approve):' : 'Will Approve:'}{' '}
                  <strong className="text-emerald-700">{approveCount}</strong>
                </p>
                <p>
                  • {language === 'hi' ? 'संस्तुति कर अग्रेषित (Forward):' : 'Will Recommend & Forward:'}{' '}
                  <strong className="text-blue-700">{forwardCount}</strong>
                </p>
                {cautionCount > 0 && (
                  <p className="font-semibold text-amber-800">
                    •{' '}
                    {language === 'hi'
                      ? `⚠️ ${cautionCount} आवेदन पर ≥15% इकाई बल चेतावनी है`
                      : `⚠️ ${cautionCount} file(s) have ≥15% unit strength caution`}
                  </p>
                )}
                {notRecCount > 0 && (
                  <p className="font-semibold text-rose-700">
                    •{' '}
                    {language === 'hi'
                      ? `⚠️ ${notRecCount} आवेदन पूर्व अधिकारी द्वारा "असंस्तुत" थे`
                      : `⚠️ ${notRecCount} file(s) were previously marked Not Recommended`}
                  </p>
                )}
                {unroutableCount > 0 && (
                  <p className="text-amber-700">
                    • {language === 'hi' ? 'अगली सीट अनुपलब्ध (छोड़े जाएँगे):' : 'No next level configured (will skip):'}{' '}
                    <strong>{unroutableCount}</strong>
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isBulkProcessing}
                  onClick={() => setIsBulkConfirmOpen(false)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {language === 'hi' ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isBulkProcessing || approveCount + forwardCount === 0}
                  onClick={() => {
                    setIsBulkConfirmOpen(false);
                    void handleBulkProcess(filteredInboxApps);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
                >
                  {isBulkProcessing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{language === 'hi' ? 'पुष्टि करें' : 'Confirm & Process'}</span>
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {passAppId && (
        <LeavePassModal
          applicationId={passAppId}
          onClose={() => setPassAppId(null)}
        />
      )}
    </div>
  );
}
