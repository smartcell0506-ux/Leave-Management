'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Gauge,
  LayoutDashboard,
  ListChecks,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Tv,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { triggerBackgroundLeaveMaintenance } from '@/lib/supabase/background-sync';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import {
  addDaysToYmd,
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
  ApprovalLog,
  LeaveApplication,
  LeaveType,
  Profile,
  Rank,
  Seat,
  Unit,
} from '@/types/database';

type UnitLoadFilter = 'ALL' | 'THANA' | 'OFFICES';

type ProfileSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'unit_id' | 'is_active' | 'role' | 'mobile' | 'cug_number'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;
type SeatSnippet = Pick<
  Seat,
  'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level' | 'user_id' | 'acting_user_id' | 'current_officer_mobile' | 'cug_number'
>;

type DashboardAppSnippet = Pick<
  LeaveApplication,
  | 'id'
  | 'applicant_id'
  | 'unit_id'
  | 'routing_unit_id'
  | 'leave_type'
  | 'applied_days'
  | 'current_recommended_days'
  | 'start_date'
  | 'end_date'
  | 'status'
  | 'current_stage'
  | 'current_seat_id'
  | 'stage_received_at'
  | 'current_level_assigned_at'
  | 'return_deadline_at'
  | 'gd_departure_no'
  | 'gd_return_no'
  | 'created_at'
>;

interface ExecutiveDashboardData {
  units: Unit[];
  profiles: ProfileSnippet[];
  ranksById: Record<string, RankSnippet>;
  seatsById: Record<string, SeatSnippet>;
  applications: DashboardAppSnippet[];
  approvalLogs: Pick<
    ApprovalLog,
    'id' | 'application_id' | 'actor_seat_id' | 'action' | 'created_at'
  >[];
  activeDeployments: Array<{ id: string; unit_id: string; duty_type_code: string }>;
  routedUnitIds: string[];
  slaConfig: SlaConfig;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

async function fetchExecutiveDashboardData(
  includeAllHistory: boolean = false
): Promise<ExecutiveDashboardData> {
  const supabase = createClient();

  const cutoffYmd = addDaysToYmd(getTodayIstYmd(), -180);
  const cutoffIso = `${cutoffYmd}T00:00:00+05:30`;

  const [
    unitsRes,
    profiles,
    ranksRes,
    seatsRes,
    routingRes,
    applications,
    approvalLogs,
    settingsRes,
    activeDeployments,
  ] = await Promise.all([
    supabase
      .from('units')
      .select('id, name_en, name_hi, unit_type, is_active, created_at, gd_unit_id, munshi_user_id')
      .eq('is_active', true)
      .order('unit_type', { ascending: true })
      .order('name_en', { ascending: true })
      .range(0, 999),
    fetchAllRange<ProfileSnippet>((from, to) =>
      supabase
        .from('profiles')
        .select('id, pno_number, full_name, rank_id, unit_id, is_active, role, mobile, cug_number')
        .order('id', { ascending: true })
        .range(from, to)
    ),
    supabase.from('ranks').select('id, name_en, name_hi, code'),
    supabase
      .from('seats')
      .select('id, seat_code, title_en, title_hi, authority_level, user_id, acting_user_id, current_officer_mobile, cug_number')
      .range(0, 999),
    supabase.from('routing_matrix').select('unit_id').range(0, 999),
    fetchAllRange<DashboardAppSnippet>((from, to) => {
      let q = supabase
        .from('leave_applications')
        .select(
          'id, applicant_id, unit_id, routing_unit_id, leave_type, applied_days, current_recommended_days, start_date, end_date, status, current_stage, current_seat_id, stage_received_at, current_level_assigned_at, return_deadline_at, gd_departure_no, gd_return_no, created_at'
        );
      if (!includeAllHistory) {
        q = q.or(
          `status.in.(PENDING,APPROVED,DEPARTED,OVERSTAY),start_date.gte.${cutoffYmd}`
        );
      }
      return q.order('created_at', { ascending: false }).range(from, to);
    }),
    fetchAllRange<
      Pick<ApprovalLog, 'id' | 'application_id' | 'actor_seat_id' | 'action' | 'created_at'>
    >((from, to) => {
      let lq = supabase
        .from('approval_logs')
        .select('id, application_id, actor_seat_id, action, created_at')
        .in('action', [
          'APPROVE',
          'RECOMMEND',
          'NOT_RECOMMEND',
          'NOT_RECOMMENDED',
          'REJECT',
          'AUTO_ESCALATE',
        ]);
      if (!includeAllHistory) {
        lq = lq.gte('created_at', cutoffIso);
      }
      return lq.order('created_at', { ascending: true }).range(from, to);
    }),
    supabase
      .from('system_settings')
      .select('key, value')
      .in('key', [
        SLA_SETTING_KEYS.L1_HOURS,
        SLA_SETTING_KEYS.L2_HOURS,
        SLA_SETTING_KEYS.L3_HOURS,
        SLA_SETTING_KEYS.BREACH_ACTION,
      ]),
    fetchAllRange<{ id: string; unit_id: string; duty_type_code: string }>((from, to) =>
      supabase
        .from('external_duty_deployments')
        .select('id, unit_id, duty_type_code')
        .eq('status', 'ACTIVE')
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (ranksRes.error) throw ranksRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (routingRes.error) throw routingRes.error;

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const seatsById: Record<string, SeatSnippet> = {};
  ((seatsRes.data ?? []) as SeatSnippet[]).forEach((s) => {
    seatsById[s.id] = s;
  });

  return {
    units: (unitsRes.data ?? []) as Unit[],
    profiles,
    ranksById,
    seatsById,
    applications,
    approvalLogs,
    activeDeployments,
    routedUnitIds: ((routingRes.data ?? []) as Array<{ unit_id: string }>).map(
      (r) => r.unit_id
    ),
    slaConfig: parseSlaSettingsRows(
      settingsRes.error
        ? null
        : ((settingsRes.data ?? []) as Array<{ key: string; value: string }>)
    ),
  };
}

export function AdminDashboardView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const isSuperAdmin = profile?.role === 'SUPER_ADMIN';

  const [data, setData] = useState<ExecutiveDashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [includeAllHistory, setIncludeAllHistory] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const languageRef = useRef(language);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  // Unit-wise table filters
  const [unitFilter, setUnitFilter] = useState<UnitLoadFilter>('ALL');
  const [unitSearch, setUnitSearch] = useState('');

  // CSV Export Modal state
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [exportFromDate, setExportFromDate] = useState('');
  const [exportToDate, setExportToDate] = useState('');
  const [exportUnitId, setExportUnitId] = useState('ALL');
  const [exportLeaveType, setExportLeaveType] = useState<'ALL' | LeaveType>('ALL');
  const [exportStatus, setExportStatus] = useState<'ALL' | ApplicationStatus>('ALL');
  const [leaveProfileTarget, setLeaveProfileTarget] =
    useState<DrawerPersonnelProfile | null>(null);

  function openLeaveProfileForApplicant(applicantId: string, fallbackUnitId?: string) {
    if (!data) return;
    const person = data.profiles.find((p) => p.id === applicantId);
    if (!person) return;
    const rank = person.rank_id ? data.ranksById[person.rank_id] ?? null : null;
    const targetUnitId = person.unit_id ?? fallbackUnitId ?? null;
    const unit = targetUnitId
      ? data.units.find((u) => u.id === targetUnitId) ?? null
      : null;
    setLeaveProfileTarget({
      id: person.id,
      full_name: person.full_name,
      pno_number: person.pno_number,
      mobile: person.mobile,
      cug_number: person.cug_number,
      rank,
      unit,
    });
  }

  function openMonthExport(monthIndex: number, yearStr: string) {
    const mStr = String(monthIndex + 1).padStart(2, '0');
    const lastDay = new Date(Number(yearStr), monthIndex + 1, 0).getDate();
    setExportFromDate(`${yearStr}-${mStr}-01`);
    setExportToDate(`${yearStr}-${mStr}-${String(lastDay).padStart(2, '0')}`);
    setExportUnitId('ALL');
    setExportLeaveType('ALL');
    setExportStatus('ALL');
    setIsExportOpen(true);
  }

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const reloadData = useCallback(async () => {
    try {
      const next = await fetchExecutiveDashboardData(includeAllHistory);
      setLoadError(null);
      setData(next);
      setNowMs(Date.now());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load dashboard.';
      setLoadError(msg);
      toast.error(
        languageRef.current === 'hi'
          ? 'डैशबोर्ड लोड करने में त्रुटि'
          : 'Failed to load dashboard',
        msg
      );
    } finally {
      setIsLoading(false);
    }
  }, [includeAllHistory, toast]);

  useEffect(() => {
    let cancelled = false;
    fetchExecutiveDashboardData(includeAllHistory)
      .then((next) => {
        if (!cancelled) {
          setLoadError(null);
          setData(next);
          triggerBackgroundLeaveMaintenance({
            expire: true,
            overstay: true,
            escalate: true,
            onChanged: () => {
              if (!cancelled) void reloadData();
            },
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Unable to load dashboard.';
          setLoadError(msg);
          toast.error(
            languageRef.current === 'hi'
              ? 'डैशबोर्ड लोड करने में त्रुटि'
              : 'Failed to load dashboard',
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
  }, [includeAllHistory, reloadData, toast]);

  async function handleRunSync() {
    setIsSyncing(true);
    try {
      const [overstayRes, escalateRes, expireRes] = await Promise.all([
        fetch('/api/cron/overstay', { method: 'POST' }),
        fetch('/api/cron/escalate', { method: 'POST' }),
        fetch('/api/cron/expire-leaves', { method: 'POST' }),
      ]);

      const overstayJson = (await overstayRes.json()) as {
        flagged_count?: number;
        error?: string;
      };
      const escalateJson = (await escalateRes.json()) as {
        escalated_count?: number;
        error?: string;
      };
      const expireJson = (await expireRes.json()) as {
        expired_count?: number;
        error?: string;
      };

      if (!overstayRes.ok) {
        throw new Error(overstayJson.error || 'Overstay sync failed');
      }
      if (!escalateRes.ok) {
        throw new Error(escalateJson.error || '24h escalation sync failed');
      }
      if (!expireRes.ok) {
        throw new Error(expireJson.error || 'Midnight expiry sync failed');
      }

      const flagged = overstayJson.flagged_count ?? 0;
      const escalated = escalateJson.escalated_count ?? 0;
      const expired = expireJson.expired_count ?? 0;

      toast.success(
        language === 'hi'
          ? 'सिंक पूर्ण (एस्केलेशन, ओवरस्टे व स्वतः निरस्तीकरण)'
          : '24h Escalation, Overstay & Expiry Sync Complete',
        language === 'hi'
          ? `एस्केलेट: ${escalated} · ओवरस्टे: ${flagged} · स्वतः निरस्त: ${expired}`
          : `Escalated: ${escalated} · Overstay: ${flagged} · Auto-Expired: ${expired}`
      );
      await reloadData();
    } catch (err) {
      toast.error(
        language === 'hi' ? 'सिंक असफल रहा' : 'Sync failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSyncing(false);
    }
  }

  const profilesById = useMemo(() => {
    const map: Record<string, ProfileSnippet> = {};
    (data?.profiles ?? []).forEach((p) => {
      map[p.id] = p;
    });
    return map;
  }, [data]);

  const unitsById = useMemo(() => {
    const map: Record<string, Unit> = {};
    (data?.units ?? []).forEach((u) => {
      map[u.id] = u;
    });
    return map;
  }, [data]);

  const todayYmd = getTodayIstYmd();
  const tomorrowYmd = addDaysToYmd(todayYmd, 1);

  const kpis = useMemo(() => {
    const apps = data?.applications ?? [];
    const sla = data?.slaConfig ?? DEFAULT_SLA_CONFIG;
    const onLeave = apps.filter(
      (a) => a.status === 'DEPARTED' || a.status === 'OVERSTAY'
    ).length;
    const departedOnly = apps.filter((a) => a.status === 'DEPARTED').length;
    const overstay = apps.filter((a) => a.status === 'OVERSTAY').length;
    const pendingApps = apps.filter((a) => a.status === 'PENDING');
    const overduePending = pendingApps.filter(
      (a) =>
        evaluatePendingSla({
          currentStage: a.current_stage,
          assignedAtIso: a.current_level_assigned_at || a.stage_received_at,
          nowMs,
          sla,
          language,
        }).isOverdue
    );
    const departingToday = apps.filter(
      (a) =>
        a.status === 'APPROVED' &&
        a.end_date >= todayYmd &&
        a.start_date <= tomorrowYmd
    ).length;
    const returningToday = apps.filter(
      (a) => a.status === 'DEPARTED' && addDaysToYmd(a.end_date, 1) === todayYmd
    ).length;

    return {
      onLeave,
      departedOnly,
      overstay,
      pending: pendingApps.length,
      overduePendingCount: overduePending.length,
      departingToday,
      returningToday,
      movementsToday: departingToday + returningToday,
    };
  }, [data, nowMs, todayYmd, tomorrowYmd, language]);

  const readinessStats = useMemo(() => {
    if (!data) return null;
    const routedSet = new Set(data.routedUnitIds);
    const unitsMissingRouting = data.units.filter((u) => !routedSet.has(u.id)).length;
    const allSeats = Object.values(data.seatsById);
    const vacantSeats = allSeats.filter(
      (s) => !s.user_id && !s.acting_user_id
    ).length;
    const seatsMissingPhone = allSeats.filter(
      (s) => !s.current_officer_mobile?.trim() && !s.cug_number?.trim()
    ).length;

    const unitMunshiSet = new Set(
      data.profiles
        .filter((p) => p.is_active && p.role === 'MUNSHI' && p.unit_id)
        .map((p) => p.unit_id as string)
    );
    const ownGdMissingMunshi = data.units.filter(
      (u) => !u.gd_unit_id && !u.munshi_user_id && !unitMunshiSet.has(u.id)
    ).length;
    const staffMissingPhone = data.profiles.filter(
      (p) => p.is_active && !p.mobile?.trim() && !p.cug_number?.trim()
    ).length;

    const totalAttention =
      unitsMissingRouting + vacantSeats + ownGdMissingMunshi;

    return {
      unitsMissingRouting,
      vacantSeats,
      seatsMissingPhone,
      ownGdMissingMunshi,
      staffMissingPhone,
      totalAttention,
    };
  }, [data]);

  const overstayItems = useMemo(() => {
    return (data?.applications ?? [])
      .filter((a) => a.status === 'OVERSTAY')
      .map((app) => {
        const deadlineMs = app.return_deadline_at
          ? new Date(app.return_deadline_at).getTime()
          : NaN;
        const hoursLate = Number.isNaN(deadlineMs)
          ? 0
          : Math.max(1, Math.floor((nowMs - deadlineMs) / 3600000));
        return { app, hoursLate };
      })
      .sort((a, b) => b.hoursLate - a.hoursLate);
  }, [data, nowMs]);

  const slaScorecard = useMemo(() => {
    if (!data) return [];
    const appCreatedById: Record<string, number> = {};
    data.applications.forEach((a) => {
      const ms = new Date(a.created_at).getTime();
      if (!Number.isNaN(ms)) appCreatedById[a.id] = ms;
    });

    const prevTsByApp: Record<string, number> = {};
    const statsBySeat: Record<
      string,
      {
        seatId: string;
        totalActions: number;
        approvedOrRec: number;
        rejected: number;
        escalatedOut: number;
        sumHours: number;
      }
    > = {};

    for (const log of data.approvalLogs) {
      if (!log.actor_seat_id) continue;
      const logMs = new Date(log.created_at).getTime();
      if (Number.isNaN(logMs)) continue;

      const startMs =
        prevTsByApp[log.application_id] ?? appCreatedById[log.application_id];
      prevTsByApp[log.application_id] = logMs;

      if (!statsBySeat[log.actor_seat_id]) {
        statsBySeat[log.actor_seat_id] = {
          seatId: log.actor_seat_id,
          totalActions: 0,
          approvedOrRec: 0,
          rejected: 0,
          escalatedOut: 0,
          sumHours: 0,
        };
      }

      const st = statsBySeat[log.actor_seat_id];
      if (log.action === 'AUTO_ESCALATE') {
        st.escalatedOut += 1;
        continue;
      }

      st.totalActions += 1;
      if (log.action === 'APPROVE' || log.action === 'RECOMMEND') {
        st.approvedOrRec += 1;
      } else if (log.action === 'REJECT') {
        st.rejected += 1;
      }
      if (startMs && logMs >= startMs) {
        st.sumHours += (logMs - startMs) / 3600000;
      }
    }

    return Object.values(statsBySeat)
      .filter((s) => s.totalActions > 0 || s.escalatedOut > 0)
      .map((s) => ({
        ...s,
        seat: data.seatsById[s.seatId],
        avgHours:
          s.totalActions > 0
            ? Math.round((s.sumHours / s.totalActions) * 10) / 10
            : 0,
      }))
      .sort((a, b) => b.avgHours - a.avgHours)
      .slice(0, 12);
  }, [data]);

  const monthlyTrends = useMemo(() => {
    const yearStr = todayYmd.slice(0, 4);
    const months = Array.from({ length: 12 }, (_, idx) => ({
      monthIndex: idx,
      label: new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(Number(yearStr) || 2026, idx, 1))),
      CL: 0,
      EL: 0,
      CCL: 0,
      MEDICAL: 0,
      total: 0,
    }));

    for (const app of data?.applications ?? []) {
      if (!app.start_date.startsWith(yearStr)) continue;
      if (!['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(app.status)) {
        continue;
      }
      const mIdx = Number(app.start_date.slice(5, 7)) - 1;
      if (mIdx < 0 || mIdx > 11) continue;
      months[mIdx][app.leave_type] += 1;
      months[mIdx].total += 1;
    }

    const maxTotal = Math.max(1, ...months.map((m) => m.total));
    return { months, maxTotal, yearStr };
  }, [data, todayYmd, language]);

  const overduePendingItems = useMemo(() => {
    const sla = data?.slaConfig ?? DEFAULT_SLA_CONFIG;
    return (data?.applications ?? [])
      .filter((a) => a.status === 'PENDING')
      .map((app) => {
        const slaEval = evaluatePendingSla({
          currentStage: app.current_stage,
          assignedAtIso: app.current_level_assigned_at || app.stage_received_at,
          nowMs,
          sla,
          language,
        });
        return {
          app,
          hoursHeld: slaEval.hours,
          exactHours: slaEval.exactHours,
          limitHours: slaEval.limitHours,
          isOverdue: slaEval.isOverdue,
        };
      })
      .filter((item) => item.isOverdue)
      .sort((a, b) => b.exactHours - a.exactHours);
  }, [data, nowMs, language]);

  const unitRows = useMemo(() => {
    const units = data?.units ?? [];
    const profiles = data?.profiles ?? [];
    const apps = data?.applications ?? [];
    const q = unitSearch.trim().toLowerCase();

    const personnelCountByUnit: Record<string, number> = {};
    for (const p of profiles) {
      if (p.is_active && p.unit_id) {
        personnelCountByUnit[p.unit_id] = (personnelCountByUnit[p.unit_id] ?? 0) + 1;
      }
    }

    const countsByUnit: Record<
      string,
      { onLeave: number; outDuty: number; pending: number; overstay: number }
    > = {};
    for (const a of apps) {
      let bucket = countsByUnit[a.unit_id];
      if (!bucket) {
        bucket = { onLeave: 0, outDuty: 0, pending: 0, overstay: 0 };
        countsByUnit[a.unit_id] = bucket;
      }
      if (a.status === 'DEPARTED') bucket.onLeave += 1;
      else if (a.status === 'PENDING') bucket.pending += 1;
      else if (a.status === 'OVERSTAY') bucket.overstay += 1;
    }
    for (const dep of data?.activeDeployments ?? []) {
      if (!countsByUnit[dep.unit_id]) {
        countsByUnit[dep.unit_id] = { onLeave: 0, outDuty: 0, pending: 0, overstay: 0 };
      }
      countsByUnit[dep.unit_id].outDuty += 1;
    }

    const unitTypeOrder: Record<string, number> = {
      THANA: 0,
      OFFICE: 1,
      SSP_OFFICE: 2,
    };

    return units
      .filter((u) => {
        if (unitFilter === 'THANA' && u.unit_type !== 'THANA') return false;
        if (
          unitFilter === 'OFFICES' &&
          u.unit_type !== 'OFFICE' &&
          u.unit_type !== 'SSP_OFFICE'
        ) {
          return false;
        }
        if (!q) return true;
        return (
          u.name_en.toLowerCase().includes(q) ||
          u.name_hi.toLowerCase().includes(q)
        );
      })
      .map((unit) => {
        const counts = countsByUnit[unit.id];
        return {
          unit,
          totalPersonnel: personnelCountByUnit[unit.id] ?? 0,
          onLeave: counts?.onLeave ?? 0,
          outDuty: counts?.outDuty ?? 0,
          pending: counts?.pending ?? 0,
          overstay: counts?.overstay ?? 0,
        };
      })
      .sort((a, b) => {
        const loadA = a.onLeave + a.overstay + a.outDuty + a.pending;
        const loadB = b.onLeave + b.overstay + b.outDuty + b.pending;
        if ((loadB > 0) !== (loadA > 0)) {
          return loadB > 0 ? 1 : -1;
        }
        const typeA = unitTypeOrder[a.unit.unit_type] ?? 9;
        const typeB = unitTypeOrder[b.unit.unit_type] ?? 9;
        if (typeA !== typeB) return typeA - typeB;
        if (loadB !== loadA) return loadB - loadA;
        if (b.totalPersonnel !== a.totalPersonnel) {
          return b.totalPersonnel - a.totalPersonnel;
        }
        return a.unit.name_en.localeCompare(b.unit.name_en);
      });
  }, [data, unitFilter, unitSearch]);

  const filteredExportApps = useMemo(() => {
    return (data?.applications ?? []).filter((app) => {
      if (exportFromDate && app.start_date < exportFromDate) return false;
      if (exportToDate && app.start_date > exportToDate) return false;
      if (
        exportUnitId !== 'ALL' &&
        app.unit_id !== exportUnitId &&
        app.routing_unit_id !== exportUnitId
      ) {
        return false;
      }
      if (exportLeaveType !== 'ALL' && app.leave_type !== exportLeaveType) return false;
      if (exportStatus !== 'ALL' && app.status !== exportStatus) return false;
      return true;
    });
  }, [
    data,
    exportFromDate,
    exportToDate,
    exportUnitId,
    exportLeaveType,
    exportStatus,
  ]);

  function handleDownloadCsv() {
    if (!data) return;

    const headers = [
      'Application Ref',
      'Applicant Name',
      'PNO Number',
      'Rank (EN)',
      'Rank (HI)',
      'Unit (EN)',
      'Unit (HI)',
      'Unit Type',
      'Routed Unit (Out-Duty)',
      'Leave Type',
      'Applied Days',
      'Approved / Rec. Days',
      'Start Date',
      'End Date',
      'Status',
      'Current Stage',
      'Current Holding Seat',
      'GD Departure No',
      'GD Return No',
      'Submitted At (IST)',
    ];

    const rows = filteredExportApps.map((app) => {
      const applicant = profilesById[app.applicant_id];
      const rank = applicant?.rank_id ? data.ranksById[applicant.rank_id] : null;
      const unit = unitsById[app.unit_id];
      const routedUnit = app.routing_unit_id ? unitsById[app.routing_unit_id] : null;
      const seat = app.current_seat_id ? data.seatsById[app.current_seat_id] : null;

      return [
        `#${app.id.slice(0, 8).toUpperCase()}`,
        applicant?.full_name ?? '',
        applicant?.pno_number ?? '',
        rank?.name_en ?? '',
        rank?.name_hi ?? '',
        unit?.name_en ?? '',
        unit?.name_hi ?? '',
        unit?.unit_type ?? '',
        routedUnit?.name_en ?? '',
        app.leave_type,
        app.applied_days,
        app.current_recommended_days,
        app.start_date,
        app.end_date,
        app.status,
        `L${app.current_stage}`,
        seat ? `${seat.title_en} (${seat.seat_code})` : '',
        app.gd_departure_no ?? '',
        app.gd_return_no ?? '',
        formatTimestampIst(app.created_at, 'en'),
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const csvContent = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `ayodhya-police-leave-report-${todayYmd}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast.success(
      language === 'hi' ? 'रिपोर्ट डाउनलोड हो गई' : 'CSV Report Downloaded',
      `${filteredExportApps.length} record(s) exported.`
    );
    setIsExportOpen(false);
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header & Executive Controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <LayoutDashboard className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'प्रशासनिक डैशबोर्ड' : 'Executive Dashboard'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'अयोध्या पुलिस लाइव अवकाश स्थिति, ओवरस्टे निगरानी एवं रिपोर्ट निर्यात'
                : 'Live district leave overview, SLA escalation, and official report export'}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:items-end">
          {/* Primary Executive Actions */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={() => {
                setIsLoading(true);
                setIncludeAllHistory((prev) => !prev);
              }}
              disabled={isLoading}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap shadow-2xs transition-colors disabled:opacity-60 sm:h-9 sm:min-h-0 ${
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
              onClick={handleRunSync}
              disabled={isSyncing}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#0F2744]/20 bg-white px-3 text-xs font-semibold whitespace-nowrap text-[#0F2744] shadow-2xs transition-colors hover:bg-[#0F2744]/5 disabled:opacity-60 sm:h-9 sm:min-h-0"
            >
              {isSyncing ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4 shrink-0" />
              )}
              <span className="hidden sm:inline">
                {language === 'hi'
                  ? 'SLA एस्केलेशन व ओवरस्टे सिंक'
                  : 'Run SLA & Overstay Sync'}
              </span>
              <span className="sm:hidden">
                {language === 'hi' ? 'SLA सिंक' : 'SLA Sync'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              disabled={isLoading}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold whitespace-nowrap text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
            >
              <Printer className="h-4 w-4 shrink-0 text-[#0F2744]" />
              <span className="hidden sm:inline">
                {language === 'hi' ? 'जनशक्ति रिपोर्ट प्रिंट' : 'Print Strength Report'}
              </span>
              <span className="sm:hidden">
                {language === 'hi' ? 'प्रिंट' : 'Print'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsExportOpen(true)}
              disabled={isLoading}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 text-xs font-semibold whitespace-nowrap text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-60 sm:h-9 sm:min-h-0"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>
                {language === 'hi' ? 'रिपोर्ट निर्यात (CSV)' : 'Export CSV'}
              </span>
            </button>
          </div>

          {/* Quick Command Links */}
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
            <Link
              href="/admin/tv-board"
              className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 text-[11px] font-semibold whitespace-nowrap text-[#0F2744] transition-colors hover:bg-[#0F2744]/10 sm:h-7 sm:min-h-0"
            >
              <Tv className="h-3.5 w-3.5 shrink-0" />
              <span>{language === 'hi' ? 'लाइव टीवी बोर्ड' : 'Live TV Board'}</span>
            </Link>

            <Link
              href="/admin/force-strength"
              className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold whitespace-nowrap text-emerald-900 transition-colors hover:bg-emerald-100 sm:h-7 sm:min-h-0"
            >
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span>
                {language === 'hi' ? 'बल एवं ड्यूटी बोर्ड' : 'Force & Out-Duty'}
              </span>
            </Link>

            {isSuperAdmin && (
              <>
                <Link
                  href="/admin/master-leaves"
                  className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-[11px] font-semibold whitespace-nowrap text-indigo-900 transition-colors hover:bg-indigo-100 sm:h-7 sm:min-h-0"
                >
                  <ListChecks className="h-3.5 w-3.5 shrink-0" />
                  <span>{language === 'hi' ? 'मास्टर ट्रैकर' : 'Master Tracker'}</span>
                </Link>
                <Link
                  href="/admin/transfer-requests"
                  className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-semibold whitespace-nowrap text-amber-900 transition-colors hover:bg-amber-100 sm:h-7 sm:min-h-0"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                  <span>{language === 'hi' ? 'अनुरोध / रीसेट' : 'Requests / Resets'}</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      {/* District Setup Readiness Banner */}
      {!isLoading && readinessStats && readinessStats.totalAttention > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-700" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-amber-950">
                {language === 'hi'
                  ? 'जिला सेटअप तैयारी चेतावनी (Setup Readiness)'
                  : 'District Setup Readiness Check'}
              </h2>
            </div>
            <span className="text-[11px] font-medium text-amber-800">
              {language === 'hi'
                ? 'सुचारू संचालन के लिए नीचे दिए गए अधूरे सेटअप पूर्ण करें'
                : 'Resolve pending configurations below for seamless district workflow'}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Link
              href="/admin/routing?filter=unconfigured"
              className="rounded-xl border border-amber-200/80 bg-white px-3 py-2 text-xs transition-colors hover:border-[#0F2744]/40"
            >
              <p className="text-[11px] text-slate-500">
                {language === 'hi' ? 'रूटिंग शेष (Units)' : 'Missing Routing'}
              </p>
              <p className="mt-0.5 text-base font-bold text-[#0F2744]">
                {readinessStats.unitsMissingRouting}
              </p>
            </Link>
            <div className="rounded-xl border border-amber-200/80 bg-white px-3 py-2 text-xs transition-colors hover:border-[#0F2744]/40">
              <Link
                href={
                  readinessStats.vacantSeats > 0
                    ? '/admin/seats?filter=vacant'
                    : '/admin/seats?filter=missing_phone'
                }
                className="block"
              >
                <p className="text-[11px] text-slate-500">
                  {language === 'hi' ? 'रिक्त अधिकारी सीटें' : 'Vacant / No-CUG Seats'}
                </p>
              </Link>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
                <Link
                  href="/admin/seats?filter=vacant"
                  className="text-base font-bold text-amber-700 hover:underline"
                >
                  {readinessStats.vacantSeats}
                </Link>
                {readinessStats.seatsMissingPhone > 0 && (
                  <Link
                    href="/admin/seats?filter=missing_phone"
                    className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 underline-offset-2 hover:bg-amber-100 hover:underline"
                  >
                    ({readinessStats.seatsMissingPhone}{' '}
                    {language === 'hi' ? 'बिना फोन' : 'no phone'})
                  </Link>
                )}
              </div>
            </div>
            <Link
              href="/admin/units?filter=missing_munshi"
              className="rounded-xl border border-amber-200/80 bg-white px-3 py-2 text-xs transition-colors hover:border-[#0F2744]/40"
            >
              <p className="text-[11px] text-slate-500">
                {language === 'hi' ? 'बिना मुंशी GD इकाइयाँ' : 'Own-GD Missing Munshi'}
              </p>
              <p className="mt-0.5 text-base font-bold text-rose-700">
                {readinessStats.ownGdMissingMunshi}
              </p>
            </Link>
            <Link
              href="/admin/users?filter=missing_mobile"
              className="rounded-xl border border-amber-200/80 bg-white px-3 py-2 text-xs transition-colors hover:border-[#0F2744]/40"
            >
              <p className="text-[11px] text-slate-500">
                {language === 'hi' ? 'बिना मोबाइल कार्मिक' : 'Staff Missing Mobile'}
              </p>
              <p className="mt-0.5 text-base font-bold text-slate-800">
                {readinessStats.staffMissingPhone}
              </p>
            </Link>
          </div>
        </section>
      )}

      {/* Top 4 KPI Summary Cards */}
      {loadError && !data && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
        >
          <span>
            {language === 'hi'
              ? 'डैशबोर्ड डेटा लोड करने में त्रुटि: '
              : 'Error loading dashboard: '}
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              void reloadData();
            }}
            className="rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800"
          >
            {language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href={
            isSuperAdmin
              ? '/admin/master-leaves?status=DEPARTED'
              : '/authority/unit-status?status=DEPARTED'
          }
          className="block rounded-2xl border border-sky-200/80 bg-white p-5 shadow-2xs transition-all hover:border-sky-400 hover:shadow-sm"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-sky-800">
              {language === 'hi' ? 'कुल अवकाश पर' : 'Currently On Leave'}
            </p>
            <Users className="h-4 w-4 text-sky-600" />
          </div>
          <p className="mt-2.5 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : kpis.onLeave}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {language === 'hi'
              ? kpis.overstay > 0
                ? `जीडी रवानगी: ${kpis.departedOnly} + ओवरस्टे: ${kpis.overstay}`
                : 'जीडी रवानगी (DEPARTED)'
              : kpis.overstay > 0
                ? `Departed: ${kpis.departedOnly} + Overstay: ${kpis.overstay}`
                : 'Active DEPARTED personnel'}
          </p>
        </Link>

        <Link
          href={
            isSuperAdmin
              ? '/admin/master-leaves?status=OVERSTAY'
              : '/authority/unit-status?status=OVERSTAY'
          }
          className={`block rounded-2xl border p-5 shadow-2xs transition-all hover:shadow-sm ${
            kpis.overstay > 0
              ? 'border-red-300 bg-red-50/50 hover:border-red-400'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <p
              className={`text-xs font-semibold ${
                kpis.overstay > 0 ? 'text-red-800' : 'text-slate-600'
              }`}
            >
              {language === 'hi' ? 'विलंब / ओवरस्टे अलर्ट' : 'Overstay Alert'}
            </p>
            <AlertTriangle
              className={`h-4 w-4 ${
                kpis.overstay > 0 ? 'text-red-600' : 'text-slate-400'
              }`}
            />
          </div>
          <p
            className={`mt-2.5 text-3xl font-bold ${
              kpis.overstay > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {isLoading ? '—' : kpis.overstay}
          </p>
          <p
            className={`mt-1 text-[11px] ${
              kpis.overstay > 0 ? 'text-red-700/80' : 'text-slate-500'
            }`}
          >
            {language === 'hi'
              ? 'आमद समय-सीमा से अधिक (OVERSTAY)'
              : 'Past 12:00 PM return deadline'}
          </p>
        </Link>

        <Link
          href={
            isSuperAdmin
              ? '/admin/master-leaves?status=PENDING'
              : '/authority/pending'
          }
          className="block rounded-2xl border border-amber-200/80 bg-white p-5 shadow-2xs transition-all hover:border-amber-400 hover:shadow-sm"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-amber-800">
              {language === 'hi' ? 'लंबित आवेदन' : 'Pending Approvals'}
            </p>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2.5 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : kpis.pending}
          </p>
          <p className="mt-1 text-[11px] font-medium text-amber-700">
            {isLoading
              ? '—'
              : language === 'hi'
                ? `SLA अतिदेय (L1–L3): ${kpis.overduePendingCount}`
                : `SLA Overdue (L1–L3): ${kpis.overduePendingCount}`}
          </p>
        </Link>

        <Link
          href={
            isSuperAdmin
              ? '/admin/master-leaves?slice=TODAY_MOVEMENTS'
              : '/authority/unit-status'
          }
          className="block rounded-2xl border border-emerald-200/80 bg-white p-5 shadow-2xs transition-all hover:border-emerald-400 hover:shadow-sm"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-emerald-800">
              {language === 'hi'
                ? 'आज रवानगी / आमद'
                : 'Departing / Returning Today'}
            </p>
            <CalendarClock className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2.5 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : kpis.movementsToday}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {isLoading
              ? '—'
              : language === 'hi'
                ? `रवानगी: ${kpis.departingToday} · आमद: ${kpis.returningToday}`
                : `Departing: ${kpis.departingToday} · Returning: ${kpis.returningToday}`}
          </p>
        </Link>
      </div>

      {/* Unit-wise / Thana-wise Leave Load Table */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {language === 'hi'
                ? 'इकाई / थाना-वार अवकाश भार'
                : 'Unit-wise / Thana-wise Leave Load'}
            </h2>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'प्रत्येक सक्रिय इकाई में कुल बल एवं वर्तमान अवकाश संख्या'
                : 'Personnel strength and active leave counts per unit'}
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="grid grid-cols-3 rounded-xl border border-slate-200 bg-slate-100 p-0.5 sm:inline-flex">
              {[
                { key: 'ALL' as const, labelEn: 'All', labelHi: 'सभी' },
                { key: 'THANA' as const, labelEn: 'Thana', labelHi: 'थाना' },
                {
                  key: 'OFFICES' as const,
                  labelEn: 'Office / SSP',
                  labelHi: 'कार्यालय',
                },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setUnitFilter(tab.key)}
                  className={`min-h-[36px] truncate rounded-lg px-2.5 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                    unitFilter === tab.key
                      ? 'bg-[#0F2744] text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {language === 'hi' ? tab.labelHi : tab.labelEn}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={unitSearch}
                onChange={(e) => setUnitSearch(e.target.value)}
                placeholder={language === 'hi' ? 'इकाई खोजें...' : 'Search unit...'}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              />
            </div>
          </div>
        </div>

        {isLoading ? (
          <TableSkeleton rows={5} columns={6} />
        ) : unitRows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-xs text-slate-500">
            {language === 'hi'
              ? 'कोई सक्रिय इकाई नहीं मिली।'
              : 'No active units found for the selected filter.'}
          </div>
        ) : (
          <div className="print-dashboard-report-root overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
            {/* Print-Only Official Daily Parade & Strength Header */}
            <div className="hidden items-center justify-between border-b border-slate-300 px-5 py-4 print:flex">
              <div className="flex items-center gap-3">
                <EmblemPlaceholder
                  size="md"
                  label="Uttar Pradesh Police — Ayodhya Police Emblem"
                />
                <div>
                  <p className="text-base font-bold text-[#0F2744]">
                    उत्तर प्रदेश पुलिस — अयोध्या पुलिस (दैनिक जनशक्ति एवं अवकाश रिपोर्ट)
                  </p>
                  <p className="text-xs text-slate-600">
                    Daily Morning Strength &amp; Leave Status · Active Personnel:{' '}
                    {(data?.profiles ?? []).filter((p) => p.is_active).length} · On Leave:{' '}
                    {kpis.onLeave} · Pending: {kpis.pending} · Overstay: {kpis.overstay}
                  </p>
                </div>
              </div>
              <p className="text-[11px] font-medium text-slate-500">
                {formatTimestampIst(new Date(nowMs).toISOString(), language)}
              </p>
            </div>

            {/* Mobile Card View (< 768px) */}
            <div className="divide-y divide-slate-100 md:hidden print:hidden">
              {unitRows.map((row) => {
                const totalOutOnLeave = row.onLeave + row.overstay;
                const availableStrength = Math.max(
                  0,
                  row.totalPersonnel - totalOutOnLeave - row.outDuty
                );
                return (
                  <div key={row.unit.id} className="space-y-1.5 p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      {isSuperAdmin ? (
                        <Link
                          href={`/admin/master-leaves?unit=${encodeURIComponent(row.unit.id)}`}
                          className="font-semibold text-[#0F2744] hover:underline"
                        >
                          {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                        </Link>
                      ) : (
                        <p className="font-semibold text-slate-900">
                          {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                        </p>
                      )}
                      <div className="flex items-center gap-1.5">
                        {isSuperAdmin && (
                          <Link
                            href={`/admin/users?unit=${encodeURIComponent(row.unit.id)}`}
                            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#0F2744] hover:bg-slate-50"
                          >
                            {language === 'hi' ? 'स्टाफ' : 'Staff'}
                          </Link>
                        )}
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {row.unit.unit_type === 'THANA'
                            ? language === 'hi'
                              ? 'थाना'
                              : 'Thana'
                            : row.unit.unit_type === 'SSP_OFFICE'
                              ? language === 'hi'
                                ? 'एसएसपी शाखा'
                                : 'SSP Cell'
                              : language === 'hi'
                                ? 'कार्यालय'
                                : 'Office'}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                      <div className="rounded bg-slate-50 p-1.5">
                        <p className="text-[10px] text-slate-500">
                          {language === 'hi' ? 'कुल' : 'Total'}
                        </p>
                        <p className="font-bold text-slate-800">{row.totalPersonnel}</p>
                      </div>
                      <div className="rounded bg-sky-50 p-1.5">
                        <p className="text-[10px] text-sky-700">
                          {language === 'hi' ? 'अवकाश' : 'Leave'}
                        </p>
                        <p className="font-bold text-sky-800">{totalOutOnLeave}</p>
                      </div>
                      <div className="rounded bg-emerald-50 p-1.5">
                        <p className="text-[10px] text-emerald-700">
                          {language === 'hi' ? 'उपलब्ध' : 'Present'}
                        </p>
                        <p className="font-bold text-emerald-800">{availableStrength}</p>
                      </div>
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-600">
                      <span>
                        {language === 'hi' ? 'बाहरी ड्यूटी:' : 'Out-Duty:'}{' '}
                        <strong className="text-amber-700">{row.outDuty}</strong>
                      </span>
                      <span>
                        {language === 'hi' ? 'लंबित:' : 'Pending:'}{' '}
                        <strong>{row.pending}</strong> ·{' '}
                        {language === 'hi' ? 'ओवरस्टे:' : 'Overstay:'}{' '}
                        <strong className={row.overstay > 0 ? 'text-red-600' : ''}>
                          {row.overstay}
                        </strong>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto md:block print:block">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'इकाई / थाना' : 'Unit / Thana'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'प्रकार' : 'Type'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'कुल कार्मिक' : 'Total Personnel'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'अवकाश पर' : 'On Leave'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'बाहरी ड्यूटी' : 'Out-Duty'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'उपलब्ध बल' : 'Present Strength'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'लंबित' : 'Pending'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'ओवरस्टे' : 'Overstay'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {unitRows.map((row) => {
                    const totalOutOnLeave = row.onLeave + row.overstay;
                    const availableStrength = Math.max(
                      0,
                      row.totalPersonnel - totalOutOnLeave - row.outDuty
                    );
                    return (
                      <tr key={row.unit.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {isSuperAdmin ? (
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/admin/master-leaves?unit=${encodeURIComponent(row.unit.id)}`}
                                className="font-semibold text-[#0F2744] hover:underline"
                              >
                                {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                              </Link>
                              <Link
                                href={`/admin/users?unit=${encodeURIComponent(row.unit.id)}`}
                                title={language === 'hi' ? 'इस इकाई के कार्मिक देखें' : 'View Unit Staff'}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-100"
                              >
                                {language === 'hi' ? 'स्टाफ' : 'Staff'}
                              </Link>
                            </div>
                          ) : (
                            language === 'hi' ? row.unit.name_hi : row.unit.name_en
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold">
                            {row.unit.unit_type === 'THANA'
                              ? language === 'hi'
                                ? 'थाना'
                                : 'Thana'
                              : row.unit.unit_type === 'SSP_OFFICE'
                                ? language === 'hi'
                                  ? 'एसएसपी शाखा'
                                  : 'SSP Cell'
                                : language === 'hi'
                                  ? 'कार्यालय'
                                  : 'Office'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-slate-800">
                          {row.totalPersonnel}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-sky-700">
                          {totalOutOnLeave}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-amber-700">
                          {row.outDuty}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-emerald-700">
                          {availableStrength}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-amber-700">
                          {isSuperAdmin && row.pending > 0 ? (
                            <Link
                              href={`/admin/master-leaves?unit=${encodeURIComponent(row.unit.id)}&status=PENDING`}
                              className="underline-offset-2 hover:underline"
                            >
                              {row.pending}
                            </Link>
                          ) : (
                            row.pending
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs font-bold">
                          {row.overstay > 0 ? (
                            isSuperAdmin ? (
                              <Link
                                href={`/admin/master-leaves?unit=${encodeURIComponent(row.unit.id)}&status=OVERSTAY`}
                                className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-red-700 hover:bg-red-200"
                              >
                                {row.overstay}
                              </Link>
                            ) : (
                              <span className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-red-700">
                                {row.overstay}
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Overdue & Overstay Action Panel */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Overstay List */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-200 bg-red-50/50 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'ओवरस्टे कार्मिक सूची'
                  : 'Overstay Personnel'}
              </h2>
            </div>
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-700">
              {overstayItems.length}
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {isLoading ? (
              <div className="p-5 text-xs text-slate-400">Loading...</div>
            ) : overstayItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-5 py-10 text-xs text-slate-500">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>
                  {language === 'hi'
                    ? 'कोई ओवरस्टे कार्मिक नहीं है।'
                    : 'No overstay personnel at this time.'}
                </span>
              </div>
            ) : (
              overstayItems.map(({ app, hoursLate }) => {
                const person = profilesById[app.applicant_id];
                const unit = unitsById[app.unit_id];
                return (
                  <div
                    key={app.id}
                    className="flex items-center justify-between gap-3 px-5 py-3.5 text-xs"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => openLeaveProfileForApplicant(app.applicant_id, app.unit_id)}
                        className="text-left font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                      >
                        {person?.full_name ?? '—'}{' '}
                        <span className="font-mono text-slate-500">
                          ({person ? person.pno_number || 'Gazetted' : '—'})
                        </span>
                      </button>
                      <p className="mt-0.5 text-slate-500">
                        {unit
                          ? language === 'hi'
                            ? unit.name_hi
                            : unit.name_en
                          : '—'}{' '}
                        · Deadline:{' '}
                        {app.return_deadline_at
                          ? formatTimestampIst(app.return_deadline_at, language)
                          : '—'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isSuperAdmin && (
                        <Link
                          href={`/admin/master-leaves?status=OVERSTAY&search=${encodeURIComponent(person?.pno_number || person?.full_name || '')}`}
                          title={language === 'hi' ? 'मास्टर ट्रैकर में देखें' : 'Open in Master Tracker'}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#0F2744] hover:bg-slate-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      )}
                      <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 font-bold text-red-700">
                        +{hoursLate}h late
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* >24h Overdue Pending Files */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-200 bg-amber-50/50 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'SLA सीमा से अधिक लंबित फ़ाइलें (L1–L3)'
                  : 'Pending Files Exceeding SLA (L1–L3)'}
              </h2>
            </div>
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
              {overduePendingItems.length}
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {isLoading ? (
              <div className="p-5 text-xs text-slate-400">Loading...</div>
            ) : overduePendingItems.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-5 py-10 text-xs text-slate-500">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>
                  {language === 'hi'
                    ? 'L1–L3 स्तर पर कोई फ़ाइल निर्धारित SLA सीमा से अधिक लंबित नहीं है (SSP स्तर असीमित है)।'
                    : 'No L1–L3 pending applications exceed configured SLA limits (L4 SSP is unlimited).'}
                </span>
              </div>
            ) : (
              overduePendingItems.map(({ app, hoursHeld, limitHours }) => {
                const person = profilesById[app.applicant_id];
                const unit = unitsById[app.unit_id];
                const seat = app.current_seat_id
                  ? data?.seatsById[app.current_seat_id]
                  : null;
                const autoEscalateActive =
                  data?.slaConfig.breachAction === 'AUTO_ESCALATE';

                return (
                  <div
                    key={app.id}
                    className="flex items-center justify-between gap-3 px-5 py-3.5 text-xs"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => openLeaveProfileForApplicant(app.applicant_id, app.unit_id)}
                        className="text-left font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                      >
                        {person?.full_name ?? '—'}{' '}
                        <span className="font-mono text-slate-500">
                          ({person ? person.pno_number || 'Gazetted' : '—'})
                        </span>{' '}
                        · {app.leave_type}
                      </button>
                      <p className="mt-0.5 text-slate-500">
                        {unit
                          ? language === 'hi'
                            ? unit.name_hi
                            : unit.name_en
                          : '—'}{' '}
                        · Held at:{' '}
                        {isSuperAdmin && seat ? (
                          <Link
                            href={`/admin/seats?search=${encodeURIComponent(seat.seat_code)}`}
                            className="font-semibold text-slate-800 hover:text-[#0F2744] hover:underline"
                          >
                            {language === 'hi' ? seat.title_hi : seat.title_en} ({seat.seat_code})
                          </Link>
                        ) : (
                          <strong className="text-slate-800">
                            {seat
                              ? `${language === 'hi' ? seat.title_hi : seat.title_en} (${seat.seat_code})`
                              : '—'}
                          </strong>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {isSuperAdmin && (
                        <Link
                          href={`/admin/master-leaves?slice=PENDING_24H&search=${encodeURIComponent(person?.pno_number || person?.full_name || '')}`}
                          title={language === 'hi' ? 'मास्टर कंट्रोल रूम में खोलें' : 'Open in Master Tracker'}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#0F2744] hover:bg-slate-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      )}
                      <div className="flex flex-col items-end gap-1">
                        <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 font-bold text-red-700">
                          {hoursHeld}h / {limitHours ?? '∞'}h SLA
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            autoEscalateActive
                              ? 'bg-sky-50 text-sky-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {autoEscalateActive
                            ? language === 'hi'
                              ? 'एस्केलेशन पात्र'
                              : 'Auto-Escalate Eligible'
                            : language === 'hi'
                              ? 'केवल अलर्ट मोड'
                              : 'Alert Only Mode'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Authority SLA Turnaround Scorecard & Monthly Leave Trends */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* SLA Scorecard */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-[#0F2744]" />
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'अधिकारी निस्तारण गति (SLA Scorecard)'
                  : 'Authority Turnaround & SLA Scorecard'}
              </h2>
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              {language === 'hi' ? 'औसत निर्णय समय' : 'Avg Response Time'}
            </span>
          </div>

          {slaScorecard.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-slate-500">
              {language === 'hi'
                ? 'स्कोरकार्ड हेतु पर्याप्त निर्णय डेटा उपलब्ध नहीं है।'
                : 'No completed authority actions recorded yet.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                <thead className="bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">
                      {language === 'hi' ? 'अधिकारी सीट' : 'Authority Seat'}
                    </th>
                    <th className="px-4 py-2.5">
                      {language === 'hi' ? 'निर्णय' : 'Decided'}
                    </th>
                    <th className="px-4 py-2.5">
                      {language === 'hi' ? 'औसत समय' : 'Avg Hrs'}
                    </th>
                    <th className="px-4 py-2.5">
                      {language === 'hi' ? '24h एस्केलेशन' : 'Escalated'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slaScorecard.map((row) => (
                    <tr key={row.seatId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {isSuperAdmin ? (
                          <Link
                            href={`/admin/master-leaves?seat=${encodeURIComponent(row.seatId)}`}
                            className="font-semibold text-[#0F2744] hover:underline"
                          >
                            {row.seat
                              ? language === 'hi'
                                ? row.seat.title_hi
                                : row.seat.title_en
                              : row.seatId.slice(0, 8)}
                          </Link>
                        ) : row.seat ? (
                          language === 'hi' ? (
                            row.seat.title_hi
                          ) : (
                            row.seat.title_en
                          )
                        ) : (
                          row.seatId.slice(0, 8)
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-700">
                        {row.totalActions}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                            row.avgHours >= 24
                              ? 'border-red-200 bg-red-50 text-red-700'
                              : row.avgHours >= 12
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {row.avgHours}h
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-purple-700">
                        {row.escalatedOut}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Monthly Leave Trends */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#0F2744]" />
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? `मासिक अवकाश प्रवृत्ति (${monthlyTrends.yearStr})`
                  : `Monthly Sanctioned Leave Trends (${monthlyTrends.yearStr})`}
              </h2>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-semibold">
              <span className="inline-flex items-center gap-1 text-[#0F2744]">
                <span className="h-2 w-2 rounded-xs bg-[#0F2744]" /> CL
              </span>
              <span className="inline-flex items-center gap-1 text-sky-600">
                <span className="h-2 w-2 rounded-xs bg-sky-500" /> EL
              </span>
              <span className="inline-flex items-center gap-1 text-indigo-600">
                <span className="h-2 w-2 rounded-xs bg-indigo-500" /> CCL
              </span>
              <span className="inline-flex items-center gap-1 text-rose-600">
                <span className="h-2 w-2 rounded-xs bg-rose-500" /> MED
              </span>
            </div>
          </div>

          <div className="space-y-2 p-5">
            {monthlyTrends.months.map((m) => {
              const clPct = (m.CL / monthlyTrends.maxTotal) * 100;
              const elPct = (m.EL / monthlyTrends.maxTotal) * 100;
              const cclPct = (m.CCL / monthlyTrends.maxTotal) * 100;
              const medPct = (m.MEDICAL / monthlyTrends.maxTotal) * 100;
              return (
                <button
                  key={m.monthIndex}
                  type="button"
                  onClick={() => openMonthExport(m.monthIndex, monthlyTrends.yearStr)}
                  title={
                    language === 'hi'
                      ? `${m.label} का CSV निर्यात खोलें`
                      : `Export ${m.label} CSV`
                  }
                  className="flex w-full items-center gap-3 rounded-lg px-1.5 py-1 text-left text-xs transition-colors hover:bg-slate-50"
                >
                  <span className="w-10 shrink-0 font-semibold text-slate-600">
                    {m.label}
                  </span>
                  <div className="flex h-3.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    {clPct > 0 && (
                      <div
                        style={{ width: `${clPct}%` }}
                        className="bg-[#0F2744]"
                        title={`CL: ${m.CL}`}
                      />
                    )}
                    {elPct > 0 && (
                      <div
                        style={{ width: `${elPct}%` }}
                        className="bg-sky-500"
                        title={`EL: ${m.EL}`}
                      />
                    )}
                    {cclPct > 0 && (
                      <div
                        style={{ width: `${cclPct}%` }}
                        className="bg-indigo-500"
                        title={`CCL: ${m.CCL}`}
                      />
                    )}
                    {medPct > 0 && (
                      <div
                        style={{ width: `${medPct}%` }}
                        className="bg-rose-500"
                        title={`Medical: ${m.MEDICAL}`}
                      />
                    )}
                  </div>
                  <span className="w-8 shrink-0 text-right font-mono font-bold text-slate-700">
                    {m.total}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Export Report (CSV / Excel) Modal */}
      <Modal
        open={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        title={
          language === 'hi'
            ? 'अवकाश रिपोर्ट निर्यात (CSV / Excel)'
            : 'Export Official Leave Report (CSV)'
        }
        subtitle={
          language === 'hi'
            ? 'Microsoft Excel में हिंदी व अंग्रेज़ी सही दिखने हेतु UTF-8 (BOM) फ़ॉर्मेट'
            : 'UTF-8 with BOM encoding for clean Hindi & English display in Microsoft Excel'
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'प्रारंभ तिथि से (From Date)' : 'From Date (Start Date)'}
              </label>
              <input
                type="date"
                value={exportFromDate}
                onChange={(e) => setExportFromDate(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'अंतिम तिथि तक (To Date)' : 'To Date (Start Date)'}
              </label>
              <input
                type="date"
                value={exportToDate}
                onChange={(e) => setExportToDate(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'इकाई / थाना' : 'Unit / Thana'}
            </label>
            <select
              value={exportUnitId}
              onChange={(e) => setExportUnitId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी इकाइयाँ (All Units)' : 'All Units'}
              </option>
              {(data?.units ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {language === 'hi' ? u.name_hi : u.name_en} ({u.unit_type})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'अवकाश प्रकार' : 'Leave Type'}
              </label>
              <select
                value={exportLeaveType}
                onChange={(e) =>
                  setExportLeaveType(e.target.value as 'ALL' | LeaveType)
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी प्रकार' : 'All Leave Types'}
                </option>
                <option value="CL">CL</option>
                <option value="EL">EL</option>
                <option value="CCL">CCL</option>
                <option value="MEDICAL">MEDICAL</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'स्थिति' : 'Status'}
              </label>
              <select
                value={exportStatus}
                onChange={(e) =>
                  setExportStatus(e.target.value as 'ALL' | ApplicationStatus)
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}
                </option>
                <option value="PENDING">PENDING</option>
                <option value="APPROVED">APPROVED</option>
                <option value="REJECTED">REJECTED</option>
                <option value="DEPARTED">DEPARTED</option>
                <option value="RETURNED">RETURNED</option>
                <option value="OVERSTAY">OVERSTAY</option>
                <option value="EXPIRED">EXPIRED</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
            <span className="inline-flex items-center gap-2 font-medium text-slate-700">
              <FileSpreadsheet className="h-4 w-4 text-[#0F2744]" />
              {language === 'hi' ? 'कुल प्रविष्टियाँ' : 'Matching Records'}
            </span>
            <span className="font-bold text-slate-900">
              {filteredExportApps.length}
            </span>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setIsExportOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C]"
            >
              <Download className="h-4 w-4" />
              <span>
                {language === 'hi'
                  ? `CSV डाउनलोड करें (${filteredExportApps.length})`
                  : `Download CSV (${filteredExportApps.length})`}
              </span>
            </button>
          </div>
        </div>
      </Modal>

      {leaveProfileTarget && (
        <PersonnelLeaveProfileDrawer
          profile={leaveProfileTarget}
          seats={Object.values(data?.seatsById ?? {}) as Seat[]}
          showAdminUserMgmtLink={isSuperAdmin}
          onClose={() => setLeaveProfileTarget(null)}
        />
      )}
    </div>
  );
}
