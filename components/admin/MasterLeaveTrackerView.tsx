'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BellRing,
  Building2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  ListChecks,
  Loader2,
  MessageCircle,
  Phone,
  PlaneTakeoff,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  runForcedSlaSync,
  triggerBackgroundLeaveMaintenance,
} from '@/lib/supabase/background-sync';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { LeaveMotionCard } from '@/components/LeaveMotionCard';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import {
  addDaysToYmd,
  downloadCsv,
  formatDisplayDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import {
  DEFAULT_SLA_CONFIG,
  evaluatePendingSla,
  parseSlaSettingsRows,
  SLA_SETTING_KEYS,
  type SlaConfig,
} from '@/lib/sla';
import type {
  ApplicationStatus,
  ApprovalAction,
  ApprovalLog,
  AuthorityLevel,
  LeaveApplication,
  Profile,
  Rank,
  RoutingMatrix,
  Seat,
  Unit,
} from '@/types/database';

type StatusFilter = 'ALL' | ApplicationStatus;
type LevelFilter = 'ALL' | AuthorityLevel;
type SortMode = 'PRIORITY' | 'NEWEST';
type KpiSlice =
  | 'NONE'
  | 'PENDING'
  | 'PENDING_12H'
  | 'PENDING_24H'
  | 'DEPARTED'
  | 'OVERSTAY'
  | 'TODAY_MOVEMENTS'
  | 'APPROVED_READY';

type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'unit_id' | 'mobile' | 'cug_number'
>;

type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;

interface MasterLeaveData {
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  units: Unit[];
  unitsById: Record<string, Unit>;
  ranksById: Record<string, RankSnippet>;
  seats: Seat[];
  seatsById: Record<string, Seat>;
  routingByUnitId: Record<string, RoutingMatrix>;
  logsByApp: Record<string, ApprovalLog[]>;
  slaConfig: SlaConfig;
}

const STATUS_BADGE_STYLES: Record<ApplicationStatus, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-800',
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REJECTED: 'border-red-200 bg-red-50 text-red-700',
  DEPARTED: 'border-sky-200 bg-sky-50 text-sky-700',
  RETURNED: 'border-slate-200 bg-slate-100 text-slate-700',
  OVERSTAY: 'border-rose-300 bg-rose-50 text-rose-800',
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

const LEVEL_SHORT_LABELS: Record<AuthorityLevel, string> = {
  1: 'Level 1: SHO / Incharge',
  2: 'Level 2: CO',
  3: 'Level 3: Addl. SP',
  4: 'Level 4: SSP',
};

function normalizeTenDigitIndianMobile(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

async function fetchMasterLeaveData(
  includeAllHistory: boolean = false
): Promise<MasterLeaveData> {
  const supabase = createClient();

  const cutoffYmd = addDaysToYmd(getTodayIstYmd(), -180);

  const [applications, unitsRes, ranksRes, seatsRes, routingRes, settingsRes] =
    await Promise.all([
      fetchAllRange<LeaveApplication>((from, to) => {
        let q = supabase.from('leave_applications').select('*');
        if (!includeAllHistory) {
          q = q.or(
            `status.in.(PENDING,APPROVED,DEPARTED,OVERSTAY),start_date.gte.${cutoffYmd}`
          );
        }
        return q.order('created_at', { ascending: false }).range(from, to);
      }),
      supabase
        .from('units')
        .select('id, name_en, name_hi, unit_type, is_active, created_at')
        .eq('is_active', true)
        .order('unit_type', { ascending: true })
        .order('name_en', { ascending: true })
        .range(0, 999),
      supabase.from('ranks').select('id, name_en, name_hi, code'),
      supabase
        .from('seats')
        .select('id, seat_code, title_en, title_hi, authority_level, current_officer_name, current_officer_mobile, cug_number, user_id, acting_user_id, created_at, updated_at')
        .order('authority_level', { ascending: true })
        .order('seat_code', { ascending: true })
        .range(0, 999),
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

  if (unitsRes.error) throw unitsRes.error;
  if (ranksRes.error) throw ranksRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (routingRes.error) throw routingRes.error;

  const units = (unitsRes.data ?? []) as Unit[];
  const seats = (seatsRes.data ?? []) as Seat[];

  const applicantIds = Array.from(new Set(applications.map((a) => a.applicant_id)));
  const pendingAppIds = applications
    .filter((a) => a.status === 'PENDING')
    .map((a) => a.id);

  const profileChunks: string[][] = [];
  for (let i = 0; i < applicantIds.length; i += 150) {
    profileChunks.push(applicantIds.slice(i, i + 150));
  }

  const reminderLogChunks: string[][] = [];
  for (let i = 0; i < pendingAppIds.length; i += 150) {
    reminderLogChunks.push(pendingAppIds.slice(i, i + 150));
  }

  const [profileChunkResults, logChunkResults] = await Promise.all([
    Promise.all(
      profileChunks.map((chunk) =>
        supabase
          .from('profiles')
          .select('id, pno_number, full_name, rank_id, unit_id, mobile, cug_number')
          .in('id', chunk)
      )
    ),
    Promise.all(
      reminderLogChunks.map((chunk) =>
        supabase
          .from('approval_logs')
          .select('*')
          .eq('action', 'REMINDER_SENT')
          .in('application_id', chunk)
          .order('created_at', { ascending: true })
      )
    ),
  ]);

  const applicantsById: Record<string, ApplicantSnippet> = {};
  for (const res of profileChunkResults) {
    if (res.error) throw res.error;
    ((res.data ?? []) as ApplicantSnippet[]).forEach((p) => {
      applicantsById[p.id] = p;
    });
  }

  const logsByApp: Record<string, ApprovalLog[]> = {};
  for (const res of logChunkResults) {
    if (res.error) throw res.error;
    ((res.data ?? []) as ApprovalLog[]).forEach((log) => {
      if (!logsByApp[log.application_id]) {
        logsByApp[log.application_id] = [];
      }
      logsByApp[log.application_id].push(log);
    });
  }

  const unitsById: Record<string, Unit> = {};
  units.forEach((u) => {
    unitsById[u.id] = u;
  });

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const seatsById: Record<string, Seat> = {};
  seats.forEach((s) => {
    seatsById[s.id] = s;
  });

  const routingByUnitId: Record<string, RoutingMatrix> = {};
  ((routingRes.data ?? []) as RoutingMatrix[]).forEach((rm) => {
    routingByUnitId[rm.unit_id] = rm;
  });

  return {
    applications,
    applicantsById,
    units,
    unitsById,
    ranksById,
    seats,
    seatsById,
    routingByUnitId,
    logsByApp,
    slaConfig: parseSlaSettingsRows(
      settingsRes.error
        ? null
        : ((settingsRes.data ?? []) as Array<{ key: string; value: string }>)
    ),
  };
}

export interface MasterLeaveTrackerViewProps {
  initialStatus?: string;
  initialSlice?: string;
  initialUnit?: string;
  initialSeat?: string;
  initialSearch?: string;
}

function parseStatusFilterParam(val?: string): StatusFilter {
  const upper = (val ?? '').trim().toUpperCase();
  if (
    upper === 'PENDING' ||
    upper === 'APPROVED' ||
    upper === 'DEPARTED' ||
    upper === 'RETURNED' ||
    upper === 'OVERSTAY' ||
    upper === 'EXPIRED' ||
    upper === 'REJECTED' ||
    upper === 'CANCELLED'
  ) {
    return upper;
  }
  return 'ALL';
}

function parseKpiSliceParam(val?: string): KpiSlice {
  const upper = (val ?? '').trim().toUpperCase();
  if (
    upper === 'PENDING' ||
    upper === 'PENDING_12H' ||
    upper === 'PENDING_24H' ||
    upper === 'DEPARTED' ||
    upper === 'OVERSTAY' ||
    upper === 'TODAY_MOVEMENTS' ||
    upper === 'APPROVED_READY'
  ) {
    return upper;
  }
  return 'NONE';
}

export function MasterLeaveTrackerView({
  initialStatus,
  initialSlice,
  initialUnit,
  initialSeat,
  initialSearch,
}: MasterLeaveTrackerViewProps = {}) {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const router = useRouter();

  const [data, setData] = useState<MasterLeaveData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [includeAllHistory, setIncludeAllHistory] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSyncingSla, setIsSyncingSla] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const actionLockRef = useRef(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() =>
    parseStatusFilterParam(initialStatus)
  );
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');
  const [seatFilter, setSeatFilter] = useState<string>(initialSeat || 'ALL');
  const [unitFilter, setUnitFilter] = useState<string>(initialUnit || 'ALL');
  const [kpiSlice, setKpiSlice] = useState<KpiSlice>(() =>
    parseKpiSliceParam(initialSlice)
  );
  const [sortMode, setSortMode] = useState<SortMode>('PRIORITY');
  const [displayLimit, setDisplayLimit] = useState(100);
  const [profileDrawerTarget, setProfileDrawerTarget] =
    useState<DrawerPersonnelProfile | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      if (initialStatus !== undefined) {
        setStatusFilter(parseStatusFilterParam(initialStatus));
      }
      if (initialSlice !== undefined) {
        setKpiSlice(parseKpiSliceParam(initialSlice));
      }
      if (initialUnit !== undefined) {
        setUnitFilter(initialUnit || 'ALL');
      }
      if (initialSeat !== undefined) {
        setSeatFilter(initialSeat || 'ALL');
      }
      if (initialSearch !== undefined) {
        setSearchQuery(initialSearch);
      }
    });
  }, [initialStatus, initialSlice, initialUnit, initialSeat, initialSearch]);

  // Journey Modal, Reminder & Duty Recall state
  const [journeyApp, setJourneyApp] = useState<LeaveApplication | null>(null);
  const [loadedJourneyLogs, setLoadedJourneyLogs] = useState<Record<string, ApprovalLog[]>>({});
  const [journeyFetchError, setJourneyFetchError] = useState<{
    appId: string;
    message: string;
  } | null>(null);
  const loadedJourneyIdsRef = useRef<Set<string>>(new Set());
  const [remindingAppId, setRemindingAppId] = useState<string | null>(null);
  const [recallTarget, setRecallTarget] = useState<LeaveApplication | null>(null);
  const [recallGdNo, setRecallGdNo] = useState('');
  const [recallReason, setRecallReason] = useState('');
  const [isRecalling, setIsRecalling] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const nextData = await fetchMasterLeaveData(includeAllHistory);
      loadedJourneyIdsRef.current.clear();
      setLoadedJourneyLogs({});
      setJourneyFetchError(null);
      setLoadError(null);
      setData(nextData);
      setNowMs(Date.now());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      setLoadError(msg);
      toast.error('Failed to load Master Leave Tracker', msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [includeAllHistory, toast]);

  useEffect(() => {
    let cancelled = false;
    fetchMasterLeaveData(includeAllHistory)
      .then((nextData) => {
        if (!cancelled) {
          setLoadError(null);
          setData(nextData);
          setNowMs(Date.now());
          triggerBackgroundLeaveMaintenance({
            expire: true,
            overstay: true,
            escalate: true,
            onChanged: () => {
              if (!cancelled) void loadData();
            },
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg =
            err instanceof Error
              ? err.message
              : typeof err === 'object' && err !== null && 'message' in err
                ? String((err as { message: unknown }).message)
                : 'Please try again.';
          setLoadError(msg);
          toast.error('Failed to load Master Leave Tracker', msg);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [includeAllHistory, loadData, toast]);

  const journeyAppId = journeyApp?.id ?? null;

  useEffect(() => {
    const loadedIds = loadedJourneyIdsRef.current;
    if (!journeyAppId || loadedIds.has(journeyAppId)) return;
    let cancelled = false;
    let completed = false;
    loadedIds.add(journeyAppId);

    const supabase = createClient();
    void supabase
      .from('approval_logs')
      .select('*')
      .eq('application_id', journeyAppId)
      .order('created_at', { ascending: true })
      .then(({ data: rows, error }) => {
        if (cancelled) return;
        if (error) {
          loadedIds.delete(journeyAppId);
          setJourneyFetchError({
            appId: journeyAppId,
            message: error.message || 'Unable to load journey logs.',
          });
          return;
        }
        completed = true;
        setJourneyFetchError((prev) =>
          prev?.appId === journeyAppId ? null : prev
        );
        setLoadedJourneyLogs((prev) => ({
          ...prev,
          [journeyAppId]: (rows ?? []) as ApprovalLog[],
        }));
      });

    return () => {
      cancelled = true;
      if (!completed) {
        loadedIds.delete(journeyAppId);
      }
    };
  }, [journeyAppId]);

  const activeSla = data?.slaConfig ?? DEFAULT_SLA_CONFIG;
  const todayYmd = getTodayIstYmd();
  const tomorrowYmd = addDaysToYmd(todayYmd, 1);

  const summary = useMemo(() => {
    const apps = data?.applications ?? [];
    let totalPending = 0;
    let pendingWarning = 0;
    let pendingOverdue = 0;
    let departed = 0;
    let overstay = 0;
    let approvedReady = 0;

    for (const app of apps) {
      if (app.status === 'PENDING') {
        totalPending += 1;
        const slaEval = evaluatePendingSla({
          currentStage: app.current_stage,
          assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
          nowMs,
          sla: activeSla,
          language,
        });
        if (slaEval.isOverdue) {
          pendingOverdue += 1;
        } else if (slaEval.isWarning) {
          pendingWarning += 1;
        }
      } else if (app.status === 'DEPARTED') {
        departed += 1;
      } else if (app.status === 'OVERSTAY') {
        overstay += 1;
      } else if (app.status === 'APPROVED' && app.start_date <= tomorrowYmd) {
        approvedReady += 1;
      }
    }

    return {
      totalPending,
      pendingOver12h: pendingWarning,
      pendingOver24h: pendingOverdue,
      departed,
      overstay,
      approvedReady,
    };
  }, [data, nowMs, activeSla, language, tomorrowYmd]);

  const filteredApplications = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();

    const filtered = data.applications.filter((app) => {
      if (kpiSlice === 'PENDING' && app.status !== 'PENDING') return false;
      if (kpiSlice === 'PENDING_12H') {
        if (app.status !== 'PENDING') return false;
        const slaEval = evaluatePendingSla({
          currentStage: app.current_stage,
          assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
          nowMs,
          sla: data.slaConfig,
          language,
        });
        if (!slaEval.isWarning) return false;
      }
      if (kpiSlice === 'PENDING_24H') {
        if (app.status !== 'PENDING') return false;
        const slaEval = evaluatePendingSla({
          currentStage: app.current_stage,
          assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
          nowMs,
          sla: data.slaConfig,
          language,
        });
        if (!slaEval.isOverdue) return false;
      }
      if (kpiSlice === 'DEPARTED' && app.status !== 'DEPARTED') return false;
      if (kpiSlice === 'OVERSTAY' && app.status !== 'OVERSTAY') return false;
      if (
        kpiSlice === 'APPROVED_READY' &&
        !(app.status === 'APPROVED' && app.start_date <= tomorrowYmd)
      ) {
        return false;
      }
      if (kpiSlice === 'TODAY_MOVEMENTS') {
        const isDepartingToday =
          app.status === 'APPROVED' &&
          app.end_date >= todayYmd &&
          app.start_date <= tomorrowYmd;
        const isReturningToday =
          app.status === 'DEPARTED' &&
          addDaysToYmd(app.end_date, 1) === todayYmd;
        if (!isDepartingToday && !isReturningToday) return false;
      }

      if (statusFilter !== 'ALL' && app.status !== statusFilter) return false;
      if (levelFilter !== 'ALL' && app.current_stage !== levelFilter) return false;
      if (seatFilter !== 'ALL' && app.current_seat_id !== seatFilter) return false;
      if (
        unitFilter !== 'ALL' &&
        app.unit_id !== unitFilter &&
        app.routing_unit_id !== unitFilter
      ) {
        return false;
      }

      if (q) {
        const applicant = data.applicantsById[app.applicant_id];
        const unit = data.unitsById[app.unit_id];
        const routedUnit = app.routing_unit_id
          ? data.unitsById[app.routing_unit_id]
          : undefined;
        const matchesSearch =
          (applicant?.full_name ?? '').toLowerCase().includes(q) ||
          (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
          (unit?.name_en ?? '').toLowerCase().includes(q) ||
          (routedUnit?.name_en ?? '').toLowerCase().includes(q) ||
          app.reason.toLowerCase().includes(q);
        if (!matchesSearch) return false;
      }

      return true;
    });

    if (sortMode === 'NEWEST') {
      return filtered;
    }

    const slaCache = new Map<string, ReturnType<typeof evaluatePendingSla>>();
    const getSla = (app: LeaveApplication) => {
      let cached = slaCache.get(app.id);
      if (!cached) {
        cached = evaluatePendingSla({
          currentStage: app.current_stage,
          assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
          nowMs,
          sla: data.slaConfig,
          language,
        });
        slaCache.set(app.id, cached);
      }
      return cached;
    };

    const getPriorityRank = (app: LeaveApplication): number => {
      if (app.status === 'OVERSTAY') return 0;
      if (app.status === 'PENDING') {
        const s = getSla(app);
        if (s.isOverdue) return 1;
        if (s.isWarning) return 2;
        return 3;
      }
      if (app.status === 'APPROVED') return 4;
      if (app.status === 'DEPARTED') return 5;
      return 6;
    };

    return [...filtered].sort((a, b) => {
      const pa = getPriorityRank(a);
      const pb = getPriorityRank(b);
      if (pa !== pb) return pa - pb;
      if (pa >= 1 && pa <= 3) {
        return getSla(b).exactHours - getSla(a).exactHours;
      }
      if (pa === 4) {
        return a.start_date.localeCompare(b.start_date);
      }
      if (pa === 5) {
        return a.end_date.localeCompare(b.end_date);
      }
      return b.created_at.localeCompare(a.created_at);
    });
  }, [
    data,
    kpiSlice,
    sortMode,
    nowMs,
    todayYmd,
    tomorrowYmd,
    language,
    statusFilter,
    levelFilter,
    seatFilter,
    unitFilter,
    searchQuery,
  ]);

  async function handleRunSlaSync() {
    if (isSyncingSla) return;
    setIsSyncingSla(true);
    try {
      const res = await runForcedSlaSync();
      await loadData();
      toast.success(
        language === 'hi'
          ? 'SLA एस्केलेशन व एक्सपायरी सिंक पूर्ण'
          : '24h SLA Escalation & Sync Complete',
        language === 'hi'
          ? `एस्केलेट: ${res.escalated_count} · स्वतः निरस्त: ${res.expired_count} · ओवरस्टे: ${res.overstay_count}`
          : `Escalated: ${res.escalated_count} · Auto-Expired: ${res.expired_count} · Overstay: ${res.overstay_count}`
      );
    } catch (err) {
      toast.error(
        language === 'hi' ? 'SLA सिंक असफल रहा' : 'SLA sync failed',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsSyncingSla(false);
    }
  }

  async function handleRemindOfficer(app: LeaveApplication) {
    if (!data || actionLockRef.current) return;
    const seat = app.current_seat_id ? data.seatsById[app.current_seat_id] : undefined;
    if (!seat) {
      toast.error(
        'No seat assigned',
        'Cannot send reminder because this application has no active seat.'
      );
      return;
    }

    const phone10 =
      normalizeTenDigitIndianMobile(seat.current_officer_mobile) ||
      normalizeTenDigitIndianMobile(seat.cug_number);

    if (!phone10) {
      toast.error(
        'Officer mobile / CUG missing',
        `Add a mobile or CUG number for ${seat.title_en} (${seat.seat_code}) in Authority Seats first.`
      );
      return;
    }

    const applicant = data.applicantsById[app.applicant_id];
    const unit = data.unitsById[app.unit_id];
    const metrics = evaluatePendingSla({
      currentStage: app.current_stage,
      assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
      nowMs,
      sla: data.slaConfig,
      language: 'en',
    });
    const addressee = seat.current_officer_name
      ? `${seat.current_officer_name} (${seat.title_en})`
      : seat.title_en;

    const message = [
      `Ayodhya Police Leave Management — Official Reminder`,
      `To: ${addressee}`,
      `Applicant: ${applicant?.full_name || 'Personnel'} (PNO: ${applicant?.pno_number || 'N/A'})`,
      `Unit/Thana: ${unit?.name_en || 'N/A'}`,
      `Leave: ${app.leave_type} (${formatDisplayDate(app.start_date, 'en')} to ${formatDisplayDate(app.end_date, 'en')}, ${app.applied_days}d)`,
      `Pending Duration: ${metrics.hours} hours at ${seat.title_en}`,
      `Kindly review and take action on leave.ayodhyapolice.in.`,
    ].join('\n');

    const whatsappUrl = `https://wa.me/91${phone10}?text=${encodeURIComponent(message)}`;

    // Open WhatsApp synchronously during the click gesture so mobile/desktop browsers never block it as an async popup
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');

    actionLockRef.current = true;
    setRemindingAppId(app.id);
    try {
      const supabase = createClient();
      const actorName = profile?.full_name || 'Super Admin';
      const remarks = `WhatsApp reminder sent to ${addressee} (+91${phone10}) after ${metrics.hours}h pending.`;

      const { data: insertedLog, error: logError } = await supabase
        .from('approval_logs')
        .insert({
          application_id: app.id,
          actor_seat_id: seat.id,
          actor_name: actorName,
          action: 'REMINDER_SENT',
          days_recommended: null,
          remarks,
        })
        .select('*')
        .single();

      if (logError) throw logError;

      if (insertedLog) {
        const savedLog = insertedLog as ApprovalLog;
        setData((prev) => {
          if (!prev) return prev;
          const prevLogs = prev.logsByApp[app.id] ?? [];
          return {
            ...prev,
            logsByApp: {
              ...prev.logsByApp,
              [app.id]: [...prevLogs, savedLog],
            },
          };
        });
        setLoadedJourneyLogs((prev) => {
          if (!prev[app.id]) return prev;
          return {
            ...prev,
            [app.id]: [...prev[app.id], savedLog],
          };
        });
      }

      toast.success(
        'WhatsApp reminder opened & logged',
        `Recorded REMINDER_SENT follow-up for ${seat.title_en}.`
      );
    } catch (err) {
      toast.error(
        'WhatsApp opened, but audit log failed',
        err instanceof Error
          ? `${err.message} (Run supabase/migration_protect_super_admin.sql in Supabase SQL Editor if REMINDER_SENT constraint is missing.)`
          : 'Unable to save REMINDER_SENT log.'
      );
    } finally {
      actionLockRef.current = false;
      setRemindingAppId(null);
    }
  }

  async function handleConfirmRecall(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!recallTarget || actionLockRef.current) return;
    if (!recallGdNo.trim() || !recallReason.trim()) {
      toast.error(
        'Validation error',
        'GD Recall / Return Number and Reason are required.'
      );
      return;
    }

    actionLockRef.current = true;
    setIsRecalling(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc('recall_from_leave', {
        p_application_id: recallTarget.id,
        p_gd_recall_no: recallGdNo.trim(),
        p_reason: recallReason.trim(),
      });
      if (error) throw error;

      toast.success(
        'Emergency Duty Recall recorded',
        `GD No: ${recallGdNo.trim()} — Personnel marked RETURNED.`
      );
      setRecallTarget(null);
      setRecallGdNo('');
      setRecallReason('');
      await loadData();
    } catch (err) {
      toast.error(
        'Duty Recall failed',
        err instanceof Error ? err.message : 'Unable to recall personnel.'
      );
    } finally {
      actionLockRef.current = false;
      setIsRecalling(false);
    }
  }

  function handleResetFilters() {
    setSearchQuery('');
    setStatusFilter('ALL');
    setLevelFilter('ALL');
    setSeatFilter('ALL');
    setUnitFilter('ALL');
    setKpiSlice('NONE');
    setDisplayLimit(100);
    router.replace('/admin/master-leaves', { scroll: false });
  }

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'ALL' ||
    levelFilter !== 'ALL' ||
    seatFilter !== 'ALL' ||
    unitFilter !== 'ALL' ||
    kpiSlice !== 'NONE';

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <ListChecks className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'मास्टर अवकाश ट्रैकर'
                : 'Master Leave Control Room'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'सभी थानों एवं शाखाओं के प्रत्येक अवकाश आवेदन की लाइव निगरानी एवं अनुवर्ती कार्यवाही'
                : 'Real-time visibility across every leave application, holding seat, SLA breach, and officer follow-up'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            disabled={isLoading || filteredApplications.length === 0}
            onClick={() => {
              const headers = [
                'PNO',
                'Applicant Name',
                'Rank',
                'Unit',
                'Routed Unit (Out-Duty)',
                'Leave Type',
                'Start Date',
                'End Date',
                'Applied Days',
                'Recommended/Approved Days',
                'Status',
                'Current Stage',
                'Current Holding Seat',
                'Officer Name',
                'Pending Since (IST)',
                'Reason',
              ];
              const rows = filteredApplications.map((app) => {
                const applicant = data?.applicantsById[app.applicant_id];
                const rank = applicant?.rank_id
                  ? data?.ranksById[applicant.rank_id]
                  : undefined;
                const unit = data?.unitsById[app.unit_id];
                const routedUnit = app.routing_unit_id
                  ? data?.unitsById[app.routing_unit_id]
                  : undefined;
                const seat = app.current_seat_id
                  ? data?.seatsById[app.current_seat_id]
                  : undefined;
                return [
                  applicant?.pno_number ?? '',
                  applicant?.full_name ?? '',
                  rank?.code ?? '',
                  unit?.name_en ?? '',
                  routedUnit?.name_en ?? '',
                  app.leave_type,
                  app.start_date,
                  app.end_date,
                  app.applied_days,
                  app.current_recommended_days,
                  app.status,
                  `L${app.current_stage}`,
                  seat?.title_en ?? '',
                  seat?.current_officer_name ?? '',
                  formatTimestampIst(app.stage_received_at, 'en'),
                  app.reason,
                ];
              });
              downloadCsv(
                `master-leave-tracker-${getTodayIstYmd()}.csv`,
                headers,
                rows
              );
            }}
            className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-50 sm:col-span-1 sm:h-9 sm:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'CSV निर्यात' : 'Export Filtered CSV'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              setIncludeAllHistory((prev) => !prev);
            }}
            disabled={isLoading || isRefreshing}
            className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-semibold shadow-2xs transition-colors disabled:opacity-60 sm:h-9 sm:min-h-0 ${
              includeAllHistory
                ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>
              {includeAllHistory
                ? language === 'hi'
                  ? 'पूर्ण इतिहास सक्रिय'
                  : 'Archive: All'
                : language === 'hi'
                  ? 'अंतिम 180 दिन + सक्रिय'
                  : 'Scope: 180d + Active'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleRunSlaSync()}
            disabled={isLoading || isRefreshing || isSyncingSla}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-amber-200 bg-amber-50 px-3.5 text-xs font-semibold text-amber-800 shadow-2xs transition-colors hover:bg-amber-100 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <Clock className={`h-3.5 w-3.5 ${isSyncingSla ? 'animate-spin' : ''}`} />
            <span className="sm:hidden">{language === 'hi' ? 'SLA सिंक' : 'SLA Sync'}</span>
            <span className="hidden sm:inline">
              {isSyncingSla
                ? language === 'hi'
                  ? 'सिंक हो रहा है...'
                  : 'Syncing SLA...'
                : language === 'hi'
                  ? 'SLA / ऑटो-एस्केलेट सिंक'
                  : 'Run SLA & Escalate Sync'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsRefreshing(true);
              void loadData();
            }}
            disabled={isLoading || isRefreshing || isSyncingSla}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="sm:hidden">{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
            <span className="hidden sm:inline">{language === 'hi' ? 'ताज़ा करें' : 'Refresh Live Status'}</span>
          </button>
        </div>
      </div>

      {/* Top Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <button
          type="button"
          onClick={() =>
            setKpiSlice((prev) => (prev === 'PENDING' ? 'NONE' : 'PENDING'))
          }
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            kpiSlice === 'PENDING'
              ? 'border-[#0F2744] bg-[#0F2744]/5 ring-2 ring-[#0F2744]/15'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Pending
            </span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {summary.totalPending}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Awaiting seat action</p>
        </button>

        <button
          type="button"
          onClick={() =>
            setKpiSlice((prev) => (prev === 'PENDING_12H' ? 'NONE' : 'PENDING_12H'))
          }
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            kpiSlice === 'PENDING_12H'
              ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/20'
              : 'border-amber-200 bg-amber-50/40 hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
              {language === 'hi' ? 'SLA चेतावनी (L1–L3)' : 'SLA Warning (L1–L3)'}
            </span>
            <BellRing className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-900">
            {summary.pendingOver12h}
          </p>
          <p className="mt-0.5 text-[11px] text-amber-700">
            {language === 'hi'
              ? 'समय-सीमा के निकट (L4 असीमित)'
              : 'Approaching limit (75%+)'}
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            setKpiSlice((prev) => (prev === 'PENDING_24H' ? 'NONE' : 'PENDING_24H'))
          }
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            kpiSlice === 'PENDING_24H'
              ? 'border-red-500 bg-red-50 ring-2 ring-red-500/20'
              : 'border-red-200 bg-red-50/40 hover:border-red-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-red-800">
              {language === 'hi' ? 'SLA अतिदेय (L1–L3)' : 'SLA Overdue (L1–L3)'}
            </span>
            <AlertTriangle className="h-4 w-4 text-red-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-red-700">
            {summary.pendingOver24h}
          </p>
          <p className="mt-0.5 text-[11px] text-red-600">
            L1:{activeSla.l1Hours}h · L2:{activeSla.l2Hours}h · L3:{activeSla.l3Hours}h (L4: ∞)
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            setKpiSlice((prev) => (prev === 'DEPARTED' ? 'NONE' : 'DEPARTED'))
          }
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            kpiSlice === 'DEPARTED'
              ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {language === 'hi' ? 'वर्तमान में अवकाश पर' : 'Currently On Leave'}
            </span>
            <PlaneTakeoff className="h-4 w-4 text-sky-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-sky-700">
            {summary.departed}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'जीडी रवानगी दर्ज' : 'GD Departed'}
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            setKpiSlice((prev) => (prev === 'OVERSTAY' ? 'NONE' : 'OVERSTAY'))
          }
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            kpiSlice === 'OVERSTAY'
              ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-500/20'
              : summary.overstay > 0
                ? 'border-rose-200 bg-rose-50/50 hover:border-rose-300'
                : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-700">
              {language === 'hi' ? 'ओवरस्टे' : 'Overstay'}
            </span>
            <ShieldAlert className="h-4 w-4 text-rose-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">
            {summary.overstay}
          </p>
          <p className="mt-0.5 text-[11px] text-rose-600">
            {language === 'hi' ? 'वापसी समय सीमा समाप्त' : 'Past return deadline'}
          </p>
        </button>
      </div>

      {/* Filters Bar */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setDisplayLimit(100);
              }}
              placeholder={
                language === 'hi'
                  ? 'पीएनओ, नाम, इकाई या कारण खोजें...'
                  : 'Search PNO, Name, Unit, Reason...'
              }
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            />
          </div>

          <select
            aria-label="Filter by Status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as StatusFilter);
              setKpiSlice('NONE');
              setDisplayLimit(100);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="APPROVED">APPROVED</option>
            <option value="DEPARTED">DEPARTED</option>
            <option value="OVERSTAY">OVERSTAY</option>
            <option value="RETURNED">RETURNED</option>
            <option value="EXPIRED">EXPIRED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="CANCELLED">CANCELLED</option>
          </select>

          <select
            aria-label="Filter by Pending At Level"
            value={levelFilter}
            onChange={(e) => {
              const val = e.target.value;
              setLevelFilter(val === 'ALL' ? 'ALL' : (Number(val) as AuthorityLevel));
              setDisplayLimit(100);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          >
            <option value="ALL">All Authority Levels</option>
            <option value={1}>Level 1: SHO / Incharge</option>
            <option value={2}>Level 2: CO</option>
            <option value={3}>Level 3: Addl. SP</option>
            <option value={4}>Level 4: SSP</option>
          </select>

          <select
            aria-label="Filter by Specific Authority Seat"
            value={seatFilter}
            onChange={(e) => {
              setSeatFilter(e.target.value);
              setDisplayLimit(100);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          >
            <option value="ALL">All Authority Seats</option>
            {(data?.seats ?? []).map((seat) => (
              <option key={seat.id} value={seat.id}>
                L{seat.authority_level} · {seat.title_en} ({seat.seat_code})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Unit or Thana"
            value={unitFilter}
            onChange={(e) => {
              setUnitFilter(e.target.value);
              setDisplayLimit(100);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          >
            <option value="ALL">All Units / Thanas</option>
            {(data?.units ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name_en} ({u.unit_type})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              Showing{' '}
              <strong className="text-slate-800">
                {Math.min(displayLimit, filteredApplications.length)}
              </strong>{' '}
              of{' '}
              <strong className="text-slate-800">
                {filteredApplications.length}
              </strong>{' '}
              matching applications (Total: {data?.applications.length ?? 0})
            </span>
            {kpiSlice === 'TODAY_MOVEMENTS' && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                {language === 'hi'
                  ? 'फ़िल्टर: आज रवानगी / आमद'
                  : 'Slice: Departing / Returning Today'}
              </span>
            )}
            {summary.approvedReady > 0 && (
              <button
                type="button"
                onClick={() =>
                  setKpiSlice((prev) =>
                    prev === 'APPROVED_READY' ? 'NONE' : 'APPROVED_READY'
                  )
                }
                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  kpiSlice === 'APPROVED_READY'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                {language === 'hi'
                  ? `स्वीकृत / रवानगी शेष (${summary.approvedReady})`
                  : `Approved Ready (${summary.approvedReady})`}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSortMode('PRIORITY')}
                className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                  sortMode === 'PRIORITY'
                    ? 'bg-white text-[#0F2744] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {language === 'hi' ? 'SLA प्राथमिकता' : 'Urgency First'}
              </button>
              <button
                type="button"
                onClick={() => setSortMode('NEWEST')}
                className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                  sortMode === 'NEWEST'
                    ? 'bg-white text-[#0F2744] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {language === 'hi' ? 'नवीनतम पहले' : 'Newest First'}
              </button>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 sm:h-8 sm:min-h-0"
              >
                {language === 'hi' ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Master Leave Applications Table */}
      {isLoading ? (
        <TableSkeleton rows={8} columns={4} />
      ) : loadError && !data ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-2xs"
        >
          <AlertTriangle className="mx-auto h-7 w-7 text-red-600" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'मास्टर कंट्रोल रूम लोड करने में त्रुटि'
              : 'Failed to Load Master Tracker'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              void loadData();
            }}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
          >
            {language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
          </button>
        </div>
      ) : filteredApplications.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <ListChecks className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'फ़िल्टर से मेल खाने वाला कोई आवेदन नहीं मिला'
              : 'No Leave Applications Match Filters'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {language === 'hi'
              ? 'लाइव गतिविधि देखने के लिए फ़िल्टर साफ़ करें या रीफ़्रेश करें।'
              : 'Try clearing filters or refreshing to view live unit activity.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 pb-24 md:pb-8">
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredApplications.slice(0, displayLimit).map((app) => {
              const applicant = data?.applicantsById[app.applicant_id];
              const rank = applicant?.rank_id
                ? data?.ranksById[applicant.rank_id]
                : undefined;
              const unit = data?.unitsById[app.unit_id];
              const seat = app.current_seat_id
                ? data?.seatsById[app.current_seat_id]
                : undefined;
              const isPending = app.status === 'PENDING';
              const pendingSla = isPending
                ? evaluatePendingSla({
                    currentStage: app.current_stage,
                    assignedAtIso:
                      app.current_level_assigned_at || app.stage_received_at,
                    nowMs,
                    sla: data?.slaConfig ?? DEFAULT_SLA_CONFIG,
                    language,
                  })
                : null;
              const seatPhone =
                seat?.current_officer_mobile || seat?.cug_number || null;

              return (
                <div
                  key={app.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {applicant ? (
                        <button
                          type="button"
                          onClick={() =>
                            setProfileDrawerTarget({
                              id: applicant.id,
                              full_name: applicant.full_name,
                              pno_number: applicant.pno_number,
                              mobile: applicant.mobile,
                              cug_number: applicant.cug_number,
                              rank,
                              unit,
                            })
                          }
                          className="block max-w-full truncate text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {applicant.full_name}
                        </button>
                      ) : (
                        <p className="truncate text-sm font-semibold text-slate-900">
                          Unknown Personnel
                        </p>
                      )}
                      <p className="font-mono text-[11px] text-slate-500">
                        {applicant
                          ? `PNO: ${applicant.pno_number || 'Gazetted'}`
                          : '—'}
                        {rank ? ` · ${rank.code}` : ''}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        STATUS_BADGE_STYLES[app.status]
                      }`}
                    >
                      {app.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 space-y-1">
                    <p>
                      <span className="font-semibold text-slate-800">
                        {app.leave_type}
                      </span>{' '}
                      ({app.current_recommended_days}d) ·{' '}
                      {formatDisplayDate(app.start_date, language)} –{' '}
                      {formatDisplayDate(app.end_date, language)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {unit ? (language === 'hi' ? unit.name_hi : unit.name_en) : '—'}
                      {seat
                        ? ` · ${language === 'hi' ? seat.title_hi : seat.title_en}`
                        : ''}
                    </p>
                    {isPending && pendingSla && (
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${pendingSla.badgeClass}`}
                      >
                        {language === 'hi' ? pendingSla.labelHi : pendingSla.labelEn}
                      </span>
                    )}
                  </div>
                  <div
                    className={`grid gap-2 border-t border-slate-100 pt-2.5 ${
                      (isPending && seat && seatPhone) || app.status === 'DEPARTED'
                        ? 'grid-cols-2'
                        : 'grid-cols-1'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setJourneyApp(app)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#0F2744]" />
                      <span>{language === 'hi' ? 'प्रगति देखें' : 'View Journey'}</span>
                    </button>
                    {isPending && seat && seatPhone && (
                      <button
                        type="button"
                        disabled={remindingAppId === app.id}
                        onClick={() => void handleRemindOfficer(app)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 disabled:opacity-60"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'रिमाइंडर' : 'Remind'}</span>
                      </button>
                    )}
                    {app.status === 'DEPARTED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecallTarget(app);
                          setRecallGdNo('');
                          setRecallReason('');
                        }}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'वापसी (Recall)' : 'Duty Recall'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden -mx-3.5 overflow-x-auto px-3.5 sm:mx-0 sm:px-0 md:block">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="overflow-x-auto">
                <table className="min-w-[740px] w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="sticky left-0 z-10 bg-slate-50 px-4 py-3.5 md:static">
                      {language === 'hi' ? 'आवेदक' : 'Applicant'}
                    </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अवकाश विवरण' : 'Leave Details'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi'
                      ? 'वर्तमान में किसके पास / स्थिति'
                      : 'Currently Pending At / Status'}
                  </th>
                  <th className="px-4 py-3.5 text-right">
                    {language === 'hi' ? 'कार्यवाही' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApplications.slice(0, displayLimit).map((app) => {
                  const applicant = data?.applicantsById[app.applicant_id];
                  const rank = applicant?.rank_id
                    ? data?.ranksById[applicant.rank_id]
                    : undefined;
                  const unit = data?.unitsById[app.unit_id];
                  const seat = app.current_seat_id
                    ? data?.seatsById[app.current_seat_id]
                    : undefined;
                  const logs = data?.logsByApp[app.id] ?? [];
                  const reminderCount = logs.filter(
                    (l) => l.action === 'REMINDER_SENT'
                  ).length;

                  const isPending = app.status === 'PENDING';
                  const pendingSla = isPending
                    ? evaluatePendingSla({
                        currentStage: app.current_stage,
                        assignedAtIso:
                          app.current_level_assigned_at || app.stage_received_at,
                        nowMs,
                        sla: data?.slaConfig ?? DEFAULT_SLA_CONFIG,
                        language,
                      })
                    : null;
                  const seatPhone =
                    seat?.current_officer_mobile || seat?.cug_number || null;

                  return (
                    <tr
                      key={app.id}
                      className={`align-top transition-colors hover:bg-slate-50/70 ${
                        isPending && pendingSla?.isOverdue
                          ? 'bg-red-50/25'
                          : app.status === 'OVERSTAY'
                            ? 'bg-rose-50/25'
                            : ''
                      }`}
                    >
                      {/* Applicant */}
                      <td className="sticky left-0 z-10 bg-white px-4 py-3.5 md:static md:bg-transparent">
                        {applicant ? (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileDrawerTarget({
                                id: applicant.id,
                                full_name: applicant.full_name,
                                pno_number: applicant.pno_number,
                                mobile: applicant.mobile,
                                cug_number: applicant.cug_number,
                                rank,
                                unit,
                              })
                            }
                            className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            {applicant.full_name}
                          </button>
                        ) : (
                          <p className="text-sm font-semibold text-slate-900">
                            Unknown Personnel
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                            {applicant
                              ? `PNO: ${applicant.pno_number || 'Gazetted'}`
                              : '—'}
                          </span>
                          {rank && (
                            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                              {rank.code}
                            </span>
                          )}
                        </div>
                        {unit ? (
                          <Link
                            href={`/admin/units?search=${encodeURIComponent(unit.name_en)}`}
                            className="mt-1 inline-block text-[11px] font-medium text-slate-600 underline-offset-2 hover:text-[#0F2744] hover:underline"
                          >
                            {unit.name_en}
                          </Link>
                        ) : (
                          <p className="mt-1 text-[11px] font-medium text-slate-600">
                            —
                          </p>
                        )}
                      </td>

                      {/* Leave Details */}
                      <td className="max-w-xs px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-[#0F2744]/20 bg-[#0F2744]/5 px-2 py-0.5 font-bold text-[#0F2744]">
                            {app.leave_type}
                          </span>
                          <span className="font-medium text-slate-800">
                            {formatDisplayDate(app.start_date, language)} –{' '}
                            {formatDisplayDate(app.end_date, language)}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600">
                          Applied: <strong>{app.applied_days}d</strong>
                          <span className="mx-1.5 text-slate-300">|</span>
                          Rec / App:{' '}
                          <strong className="text-slate-900">
                            {app.current_recommended_days}d
                          </strong>
                        </p>
                        <p
                          className="mt-1 line-clamp-2 text-[11px] text-slate-600"
                          title={app.reason}
                        >
                          {app.reason}
                        </p>
                      </td>

                      {/* Currently Pending At */}
                      <td className="px-4 py-3.5">
                        {isPending ? (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                                  pendingSla?.badgeClass ??
                                  'border-slate-200 bg-slate-100 text-slate-700'
                                }`}
                              >
                                <Clock className="h-3 w-3" />
                                <span>{pendingSla?.compactText}</span>
                              </span>
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                {LEVEL_SHORT_LABELS[app.current_stage]}
                              </span>
                            </div>

                            {seat ? (
                              <div>
                                <Link
                                  href={`/admin/seats?search=${encodeURIComponent(seat.seat_code)}`}
                                  className="font-semibold text-slate-900 underline-offset-2 hover:text-[#0F2744] hover:underline"
                                >
                                  {seat.title_en}
                                </Link>
                                <p className="text-[11px] text-slate-600">
                                  {seat.current_officer_name || 'Officer Vacant / Unassigned'}
                                  {seatPhone && (
                                    <a
                                      href={`tel:${seatPhone.replace(/[^\d+]/g, '')}`}
                                      className="ml-1.5 inline-flex items-center gap-0.5 font-mono text-[#0F2744] hover:underline"
                                    >
                                      · {seatPhone}
                                    </a>
                                  )}
                                </p>
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-500">
                                Seat unassigned
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                STATUS_BADGE_STYLES[app.status]
                              }`}
                            >
                              {app.status}
                            </span>
                            {(app.approved_by_seat_title || seat) && (
                              <p className="text-[11px] text-slate-600">
                                {app.approved_by_seat_title || seat?.title_en}
                              </p>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setJourneyApp(app)}
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5 text-[#0F2744]" />
                            <span>
                              {language === 'hi' ? 'प्रगति देखें' : 'View Journey'}
                            </span>
                          </button>

                          {isPending && (
                            <button
                              type="button"
                              disabled={remindingAppId === app.id}
                              onClick={() => handleRemindOfficer(app)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-60"
                            >
                              {remindingAppId === app.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <MessageCircle className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {language === 'hi' ? 'रिमाइंडर भेजें' : 'Remind Officer'}
                                {reminderCount > 0 ? ` (${reminderCount})` : ''}
                              </span>
                            </button>
                          )}

                          {app.status === 'DEPARTED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setRecallTarget(app);
                                setRecallGdNo('');
                                setRecallReason('');
                              }}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-800 transition-colors hover:bg-rose-100"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi' ? 'ड्यूटी पर वापसी (Recall)' : 'Duty Recall'}
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            </div>
          </div>
          {filteredApplications.length > displayLimit && (
            <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
              <button
                type="button"
                onClick={() => setDisplayLimit((prev) => prev + 100)}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Load More ({filteredApplications.length - displayLimit} remaining)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Journey & Approval Logs Modal */}
      <Modal
        open={Boolean(journeyApp)}
        onClose={() => setJourneyApp(null)}
        title="Application Journey & Follow-Up Log"
        subtitle={
          journeyApp
            ? `Ref #${journeyApp.id.slice(0, 8).toUpperCase()} · Submitted ${formatTimestampIst(journeyApp.created_at, language)}`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {journeyApp && data && (
          <div className="space-y-5">
            {(() => {
              const applicant = data.applicantsById[journeyApp.applicant_id];
              const rank = applicant?.rank_id
                ? data.ranksById[applicant.rank_id]
                : null;
              const unit = data.unitsById[journeyApp.unit_id] ?? null;
              const routing =
                data.routingByUnitId[
                  journeyApp.routing_unit_id ?? journeyApp.unit_id
                ] ?? null;
              const fetchedLogs = loadedJourneyLogs[journeyApp.id];
              const isJourneyLoading =
                fetchedLogs === undefined &&
                journeyFetchError?.appId !== journeyApp.id;
              const logs = fetchedLogs ?? data.logsByApp[journeyApp.id] ?? [];

              return (
                <>
                  <LeaveMotionCard
                    application={journeyApp}
                    applicantName={applicant?.full_name || 'Personnel'}
                    pnoNumber={applicant?.pno_number}
                    rank={rank}
                    unit={unit}
                    routing={routing}
                    seatsById={data.seatsById}
                    logs={logs}
                    nowMs={nowMs}
                    language={language}
                    slaConfig={data.slaConfig}
                  />

                  {journeyApp.attachment_path && (
                    <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 text-xs">
                      <span className="truncate font-medium text-indigo-900">
                        {journeyApp.attachment_name || 'Supporting Document'}
                      </span>
                      <AttachmentViewButton
                        leaveId={journeyApp.id}
                        attachmentPath={journeyApp.attachment_path}
                        attachmentName={journeyApp.attachment_name}
                        compact
                      />
                    </div>
                  )}

                  <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
                      <UserCheck className="h-3.5 w-3.5 text-[#0F2744]" />
                      <span>Complete Approval & Reminder Audit Trail</span>
                    </h3>

                    {isJourneyLoading ? (
                      <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F2744]" />
                        <span>Loading approval & follow-up trail...</span>
                      </div>
                    ) : journeyFetchError?.appId === journeyApp.id ? (
                      <p className="mt-3 text-xs text-red-600">
                        {journeyFetchError.message}
                      </p>
                    ) : logs.length === 0 ? (
                      <p className="mt-3 text-xs text-slate-500">
                        No seat actions or reminders logged yet. Currently waiting at{' '}
                        <strong>
                          {journeyApp.current_seat_id
                            ? data.seatsById[journeyApp.current_seat_id]?.title_en ||
                              'Assigned Seat'
                            : 'Assigned Seat'}
                        </strong>
                        .
                      </p>
                    ) : (
                      <ol className="mt-3 space-y-2.5">
                        {logs.map((log) => {
                          const actorSeat = log.actor_seat_id
                            ? data.seatsById[log.actor_seat_id]
                            : undefined;
                          return (
                            <li
                              key={log.id}
                              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                                      ACTION_BADGE_STYLES[log.action]
                                    }`}
                                  >
                                    {log.action === 'NOT_RECOMMEND' ||
                                    log.action === 'NOT_RECOMMENDED'
                                      ? language === 'hi'
                                        ? 'असंस्तुत / Not Recommended'
                                        : 'Not Recommended'
                                      : log.action}
                                  </span>
                                  <span className="font-semibold text-slate-900">
                                    {log.actor_name}
                                  </span>
                                  {actorSeat && (
                                    <span className="text-slate-500">
                                      ({actorSeat.title_en})
                                    </span>
                                  )}
                                  {log.days_recommended !== null && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                                      {log.days_recommended}d
                                    </span>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-500">
                                  {formatTimestampIst(log.created_at, language)}
                                </span>
                              </div>
                              {log.remarks && (
                                <p className="mt-1.5 text-slate-600">{log.remarks}</p>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>

                  {/* Quick Actions Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {applicant && (
                        <button
                          type="button"
                          onClick={() => {
                            setJourneyApp(null);
                            setProfileDrawerTarget({
                              id: applicant.id,
                              full_name: applicant.full_name,
                              pno_number: applicant.pno_number,
                              mobile: applicant.mobile,
                              cug_number: applicant.cug_number,
                              rank,
                              unit,
                            });
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 font-semibold text-indigo-800 hover:bg-indigo-100"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>Leave Profile</span>
                        </button>
                      )}
                      {applicant?.mobile && (
                        <a
                          href={`tel:${applicant.mobile.replace(/[^\d+]/g, '')}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>Call Applicant ({applicant.mobile})</span>
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {unit && (
                        <Link
                          href={`/admin/units?search=${encodeURIComponent(unit.name_en)}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Building2 className="h-3.5 w-3.5" />
                          <span>{unit.name_en}</span>
                          <ExternalLink className="h-3 w-3 opacity-60" />
                        </Link>
                      )}
                      {journeyApp.current_seat_id &&
                        data.seatsById[journeyApp.current_seat_id] && (
                          <Link
                            href={`/admin/seats?search=${encodeURIComponent(
                              data.seatsById[journeyApp.current_seat_id].seat_code
                            )}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            <span>
                              {data.seatsById[journeyApp.current_seat_id].title_en}
                            </span>
                            <ExternalLink className="h-3 w-3 opacity-60" />
                          </Link>
                        )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </Modal>

      {profileDrawerTarget && (
        <PersonnelLeaveProfileDrawer
          profile={profileDrawerTarget}
          seats={data?.seats}
          showAdminUserMgmtLink
          onClose={() => setProfileDrawerTarget(null)}
        />
      )}

      {/* Emergency Duty Recall Modal */}
      <Modal
        open={Boolean(recallTarget)}
        onClose={() => !isRecalling && setRecallTarget(null)}
        title="Emergency Duty Recall"
        subtitle={
          recallTarget && data
            ? `${data.applicantsById[recallTarget.applicant_id]?.full_name || 'Personnel'} (PNO: ${data.applicantsById[recallTarget.applicant_id]?.pno_number || '—'})`
            : undefined
        }
      >
        <form onSubmit={handleConfirmRecall} className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            Recording an Emergency Duty Recall closes the active leave as <strong>RETURNED</strong> and logs an official <strong>RECALL</strong> entry in the audit trail.
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              GD Recall / Return Number <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={recallGdNo}
              onChange={(e) => setRecallGdNo(e.target.value)}
              placeholder="e.g. GD-42/2026"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Recall Reason / Law &amp; Order Order <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={2}
              required
              value={recallReason}
              onChange={(e) => setRecallReason(e.target.value)}
              placeholder="e.g. Recalled for VVIP / Law & Order emergency duty..."
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isRecalling}
              onClick={() => setRecallTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isRecalling}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
            >
              {isRecalling && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Confirm Duty Recall</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
