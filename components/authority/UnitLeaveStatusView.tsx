'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  Download,
  Eye,
  List,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { triggerBackgroundLeaveMaintenance } from '@/lib/supabase/background-sync';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { UnitLeaveCalendar } from '@/components/ui/UnitLeaveCalendar';
import { LeaveMotionCard, type LeaveMotionSeatSnippet } from '@/components/LeaveMotionCard';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import {
  addDaysToYmd,
  downloadCsv,
  formatDisplayDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import type {
  ApplicationStatus,
  ApprovalLog,
  LeaveApplication,
  Profile,
  Rank,
  RoutingMatrix,
  Seat,
  Unit,
} from '@/types/database';

type StatusFilter =
  | 'ALL'
  | 'APPROVED'
  | 'REJECTED'
  | 'DEPARTED'
  | 'OVERSTAY'
  | 'RETURNED';

type UnitSnippet = Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>;
type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'mobile'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;

const STATUS_BADGE_STYLES: Record<string, string> = {
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REJECTED: 'border-red-200 bg-red-50 text-red-700',
  DEPARTED: 'border-sky-200 bg-sky-50 text-sky-700',
  RETURNED: 'border-slate-200 bg-slate-100 text-slate-700',
  OVERSTAY: 'border-rose-300 bg-rose-50 text-rose-800',
};

async function fetchUnitLeaveStatusData(
  userId: string,
  profileSeatId: string | null
): Promise<{
  seat: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> | null;
  mappedUnits: UnitSnippet[];
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  ranksById: Record<string, RankSnippet>;
  unitsById: Record<string, UnitSnippet>;
  seatsById: Record<string, LeaveMotionSeatSnippet>;
  routingByUnit: Record<string, RoutingMatrix>;
  logsByApp: Record<string, ApprovalLog[]>;
}> {
  const supabase = createClient();

  const seatFilter = profileSeatId
    ? `id.eq.${profileSeatId},user_id.eq.${userId},acting_user_id.eq.${userId}`
    : `user_id.eq.${userId},acting_user_id.eq.${userId}`;

  const { data: seatsData, error: seatsError } = await supabase
    .from('seats')
    .select('id, seat_code, title_en, title_hi')
    .or(seatFilter);

  if (seatsError) throw seatsError;

  const heldSeats = (seatsData ?? []) as Pick<
    Seat,
    'id' | 'seat_code' | 'title_en' | 'title_hi'
  >[];
  const seatIds = heldSeats.map((s) => s.id);
  const primarySeat =
    heldSeats.find((s) => s.id === profileSeatId) ?? heldSeats[0] ?? null;
  const seatInfo: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> | null =
    heldSeats.length <= 1
      ? primarySeat
      : {
          id: primarySeat!.id,
          seat_code: heldSeats.map((s) => s.seat_code).join(', '),
          title_en: heldSeats.map((s) => s.title_en).join(' + '),
          title_hi: heldSeats.map((s) => s.title_hi).join(' + '),
        };

  if (!seatInfo) {
    return {
      seat: null,
      mappedUnits: [],
      applications: [],
      applicantsById: {},
      ranksById: {},
      unitsById: {},
      seatsById: {},
      routingByUnit: {},
      logsByApp: {},
    };
  }

  const routingOrFilter = seatIds
    .flatMap((id) => [
      `level_1_seat_id.eq.${id}`,
      `level_2_seat_id.eq.${id}`,
      `level_3_seat_id.eq.${id}`,
      `level_4_seat_id.eq.${id}`,
    ])
    .join(',');

  const { data: routingRows, error: routingError } = await supabase
    .from('routing_matrix')
    .select('*')
    .or(routingOrFilter);

  if (routingError) throw routingError;

  const typedRouting = (routingRows ?? []) as RoutingMatrix[];
  const mappedUnitIds = Array.from(new Set(typedRouting.map((r) => r.unit_id)));

  const routingByUnit: Record<string, RoutingMatrix> = {};
  typedRouting.forEach((r) => {
    routingByUnit[r.unit_id] = r;
  });

  if (mappedUnitIds.length === 0) {
    return {
      seat: seatInfo,
      mappedUnits: [],
      applications: [],
      applicantsById: {},
      ranksById: {},
      unitsById: {},
      seatsById: {},
      routingByUnit: {},
      logsByApp: {},
    };
  }

  async function fetchAllApplications(): Promise<LeaveApplication[]> {
    const cutoffYmd = addDaysToYmd(getTodayIstYmd(), -180);
    const rows: LeaveApplication[] = [];
    const seenIds = new Set<string>();
    const pageSize = 1000;

    async function fetchByColumn(col: 'unit_id' | 'routing_unit_id') {
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('leave_applications')
          .select('*')
          .in(col, mappedUnitIds)
          .or(
            `status.in.(APPROVED,DEPARTED,OVERSTAY),and(status.in.(REJECTED,RETURNED),start_date.gte.${cutoffYmd})`
          )
          .order('updated_at', { ascending: false })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = (data ?? []) as LeaveApplication[];
        for (const item of batch) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            rows.push(item);
          }
        }
        if (batch.length < pageSize) break;
        from += pageSize;
      }
    }

    await Promise.all([fetchByColumn('unit_id'), fetchByColumn('routing_unit_id')]);
    rows.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
    return rows;
  }

  const [unitsRes, applications, ranksRes, seatsRes] = await Promise.all([
    supabase
      .from('units')
      .select('id, name_en, name_hi, unit_type')
      .eq('is_active', true)
      .order('name_en', { ascending: true })
      .range(0, 999),
    fetchAllApplications(),
    supabase.from('ranks').select('id, name_en, name_hi, code'),
    supabase
      .from('seats')
      .select('id, seat_code, title_en, title_hi, authority_level')
      .range(0, 999),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (ranksRes.error) throw ranksRes.error;
  if (seatsRes.error) throw seatsRes.error;

  const allActiveUnits = (unitsRes.data ?? []) as UnitSnippet[];
  const mappedIdSet = new Set(mappedUnitIds);
  const mappedUnits = allActiveUnits.filter((u) => mappedIdSet.has(u.id));

  const unitsById: Record<string, UnitSnippet> = {};
  allActiveUnits.forEach((u) => {
    unitsById[u.id] = u;
  });

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const seatsById: Record<string, LeaveMotionSeatSnippet> = {};
  ((seatsRes.data ?? []) as LeaveMotionSeatSnippet[]).forEach((s) => {
    seatsById[s.id] = s;
  });

  const applicantsById: Record<string, ApplicantSnippet> = {};
  const logsByApp: Record<string, ApprovalLog[]> = {};

  if (applications.length > 0) {
    const applicantIds = Array.from(new Set(applications.map((a) => a.applicant_id)));
    const appIds = applications.map((a) => a.id);
    const chunk = <T,>(arr: T[], size = 250): T[][] => {
      const out: T[][] = [];
      for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
      return out;
    };

    const applicantBatches = await Promise.all(
      chunk(applicantIds).map(async (ids) => {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, pno_number, full_name, rank_id, mobile')
          .in('id', ids);
        if (error) throw error;
        return (data ?? []) as ApplicantSnippet[];
      })
    );

    const logBatches = await Promise.all(
      chunk(appIds).map(async (ids) => {
        const { data, error } = await supabase
          .from('approval_logs')
          .select('*')
          .in('application_id', ids)
          .order('created_at', { ascending: true });
        if (error) throw error;
        return (data ?? []) as ApprovalLog[];
      })
    );

    applicantBatches.flat().forEach((p) => {
      applicantsById[p.id] = p;
    });

    logBatches.flat().forEach((log) => {
      if (!logsByApp[log.application_id]) {
        logsByApp[log.application_id] = [];
      }
      logsByApp[log.application_id].push(log);
    });
  }

  return {
    seat: seatInfo,
    mappedUnits,
    applications,
    applicantsById,
    ranksById,
    unitsById,
    seatsById,
    routingByUnit,
    logsByApp,
  };
}

interface UnitLeaveStatusViewProps {
  initialStatus?: string;
  initialSearch?: string;
}

const VALID_UNIT_STATUSES = new Set<StatusFilter>([
  'ALL',
  'APPROVED',
  'REJECTED',
  'DEPARTED',
  'OVERSTAY',
  'RETURNED',
]);

export function UnitLeaveStatusView({
  initialStatus = '',
  initialSearch = '',
}: UnitLeaveStatusViewProps = {}) {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [seat, setSeat] = useState<Pick<
    Seat,
    'id' | 'seat_code' | 'title_en' | 'title_hi'
  > | null>(null);
  const [mappedUnits, setMappedUnits] = useState<UnitSnippet[]>([]);
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [applicantsById, setApplicantsById] = useState<
    Record<string, ApplicantSnippet>
  >({});
  const [ranksById, setRanksById] = useState<Record<string, RankSnippet>>({});
  const [unitsById, setUnitsById] = useState<Record<string, UnitSnippet>>({});
  const [seatsById, setSeatsById] = useState<Record<string, LeaveMotionSeatSnippet>>(
    {}
  );
  const [routingByUnit, setRoutingByUnit] = useState<Record<string, RoutingMatrix>>(
    {}
  );
  const [logsByApp, setLogsByApp] = useState<Record<string, ApprovalLog[]>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [unitFilter, setUnitFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    VALID_UNIT_STATUSES.has(initialStatus as StatusFilter)
      ? (initialStatus as StatusFilter)
      : 'ALL'
  );
  const [viewMode, setViewMode] = useState<'LIST' | 'CALENDAR'>('LIST');
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const [detailApp, setDetailApp] = useState<LeaveApplication | null>(null);
  const [leaveProfileTarget, setLeaveProfileTarget] =
    useState<DrawerPersonnelProfile | null>(null);
  const languageRef = useRef(language);
  const profileId = profile?.id ?? null;
  const profileSeatId = profile?.seat_id ?? null;

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const reloadStatus = useCallback(async () => {
    if (!profileId) return;
    setLoadError(null);
    const res = await fetchUnitLeaveStatusData(profileId, profileSeatId);
    setSeat(res.seat);
    setMappedUnits(res.mappedUnits);
    setApplications(res.applications);
    setApplicantsById(res.applicantsById);
    setRanksById(res.ranksById);
    setUnitsById(res.unitsById);
    setSeatsById(res.seatsById);
    setRoutingByUnit(res.routingByUnit);
    setLogsByApp(res.logsByApp);
    setNowMs(Date.now());
  }, [profileId, profileSeatId]);

  async function handleRefreshStatus() {
    if (isRefreshing || isLoading) return;
    setIsRefreshing(true);
    try {
      await reloadStatus();
      toast.success(
        language === 'hi' ? 'स्थिति रिफ्रेश हो गई' : 'Unit status refreshed'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : undefined;
      setLoadError(
        msg ??
          (language === 'hi'
            ? 'इकाई अवकाश स्थिति लोड नहीं हो सकी'
            : 'Unable to load unit leave status')
      );
      toast.error(
        language === 'hi' ? 'रिफ्रेश असफल रहा' : 'Refresh failed',
        msg
      );
    } finally {
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchUnitLeaveStatusData(profileId, profileSeatId)
      .then((res) => {
        if (cancelled) return;
        setLoadError(null);
        setSeat(res.seat);
        setMappedUnits(res.mappedUnits);
        setApplications(res.applications);
        setApplicantsById(res.applicantsById);
        setRanksById(res.ranksById);
        setUnitsById(res.unitsById);
        setSeatsById(res.seatsById);
        setRoutingByUnit(res.routingByUnit);
        setLogsByApp(res.logsByApp);
        setNowMs(Date.now());
        triggerBackgroundLeaveMaintenance({
          expire: true,
          overstay: true,
          escalate: true,
          onChanged: () => {
            if (!cancelled) void reloadStatus().catch(() => {});
          },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : undefined;
          setLoadError(
            msg ??
              (languageRef.current === 'hi'
                ? 'इकाई अवकाश स्थिति लोड नहीं हो सकी'
                : 'Unable to load unit leave status')
          );
          toast.error(
            languageRef.current === 'hi'
              ? 'इकाई अवकाश स्थिति लोड करने में त्रुटि'
              : 'Failed to load unit leave status',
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
  }, [profileId, profileSeatId, reloadStatus, toast]);

  const counts = useMemo(() => {
    const unitScoped =
      unitFilter === 'ALL'
        ? applications
        : applications.filter((a) => a.unit_id === unitFilter);
    return {
      all: unitScoped.length,
      approved: unitScoped.filter((a) => a.status === 'APPROVED').length,
      rejected: unitScoped.filter((a) => a.status === 'REJECTED').length,
      departed: unitScoped.filter((a) => a.status === 'DEPARTED').length,
      overstay: unitScoped.filter((a) => a.status === 'OVERSTAY').length,
      returned: unitScoped.filter((a) => a.status === 'RETURNED').length,
    };
  }, [applications, unitFilter]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((app) => {
      if (unitFilter !== 'ALL' && app.unit_id !== unitFilter) return false;
      if (statusFilter !== 'ALL' && app.status !== statusFilter) return false;
      if (!q) return true;
      const applicant = applicantsById[app.applicant_id];
      const unit = unitsById[app.unit_id];
      return (
        (applicant?.full_name ?? '').toLowerCase().includes(q) ||
        (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
        (applicant?.mobile ?? '').toLowerCase().includes(q) ||
        (app.contact_mobile ?? '').toLowerCase().includes(q) ||
        (unit?.name_en ?? '').toLowerCase().includes(q) ||
        (unit?.name_hi ?? '').toLowerCase().includes(q) ||
        app.leave_type.toLowerCase().includes(q) ||
        (app.gd_departure_no ?? '').toLowerCase().includes(q)
      );
    });
  }, [applications, applicantsById, unitsById, unitFilter, statusFilter, searchQuery]);

  function openLeaveProfileForApp(app: LeaveApplication) {
    const applicant = applicantsById[app.applicant_id];
    if (!applicant) return;
    setLeaveProfileTarget({
      id: applicant.id,
      full_name: applicant.full_name,
      pno_number: applicant.pno_number,
      mobile: applicant.mobile,
      cug_number: null,
      rank: applicant.rank_id ? ranksById[applicant.rank_id] ?? null : null,
      unit: unitsById[app.unit_id] ?? null,
    });
  }

  function getDecisionMeta(app: LeaveApplication) {
    const logs = logsByApp[app.id] ?? [];
    const decisionLog = [...logs]
      .reverse()
      .find((l) => l.action === 'APPROVE' || l.action === 'REJECT');

    const seatFromLog = decisionLog?.actor_seat_id
      ? seatsById[decisionLog.actor_seat_id]
      : undefined;

    const isRejected = app.status === 'REJECTED';
    const seatLabel = isRejected
      ? seatFromLog
        ? `${seatFromLog.title_en} (${seatFromLog.title_hi})`
        : decisionLog?.actor_name || 'Senior Authority'
      : app.approved_by_seat_title ||
        (seatFromLog
          ? `${seatFromLog.title_en} (${seatFromLog.title_hi})`
          : decisionLog?.actor_name || 'Approving Authority');

    const officerName = isRejected
      ? decisionLog?.actor_name ?? null
      : app.approved_by_officer_name ?? decisionLog?.actor_name ?? null;
    const decidedAt = isRejected
      ? decisionLog?.created_at ?? app.updated_at
      : app.approved_at ?? decisionLog?.created_at ?? null;
    const remarks = decisionLog?.remarks ?? null;

    return { isRejected, seatLabel, officerName, decidedAt, remarks };
  }

  if (!profile) return null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-24 md:pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'थाना/शाखा अवकाश स्थिति व स्वीकृतियां'
                : 'Unit Leave Status & Decisions'}
            </h1>
            <p className="text-xs text-slate-500">
              {seat
                ? `${language === 'hi' ? seat.title_hi : seat.title_en} · ${mappedUnits.length} ${
                    language === 'hi' ? 'संबद्ध इकाइयाँ' : 'mapped unit(s)'
                  }`
                : language === 'hi'
                  ? 'उच्चाधिकारियों द्वारा स्वीकृत/अस्वीकृत, रवाना एवं ओवरस्टे अवकाश विवरण'
                  : 'Downward visibility of senior authority decisions, departed, and overstay personnel'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLoading || filteredApps.length === 0}
            onClick={() => {
              const headers = [
                'PNO',
                'Full Name',
                'Unit',
                'Leave Type',
                'Start Date',
                'End Date',
                'Days',
                'Status',
                'GD Departure No',
                'GD Return No',
              ];
              const rows = filteredApps.map((app) => [
                applicantsById[app.applicant_id]?.pno_number ?? '',
                applicantsById[app.applicant_id]?.full_name ?? '',
                unitsById[app.unit_id]?.name_en ?? '',
                app.leave_type,
                app.start_date,
                app.end_date,
                app.current_recommended_days,
                app.status,
                app.gd_departure_no ?? '',
                app.gd_return_no ?? '',
              ]);
              downloadCsv(`unit-leave-status-${getTodayIstYmd()}.csv`, headers, rows);
            }}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'CSV' : 'Export CSV'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRefreshStatus()}
            disabled={isRefreshing || isLoading}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-[#0F2744]' : ''}`}
            />
            <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'APPROVED' ? 'ALL' : 'APPROVED'))}
          className={`rounded-2xl border bg-white p-4 text-left shadow-2xs transition-all ${
            statusFilter === 'APPROVED'
              ? 'border-emerald-500 ring-2 ring-emerald-500/20'
              : 'border-emerald-200/80 hover:border-emerald-300'
          }`}
        >
          <p className="text-xs font-medium text-emerald-700">
            {language === 'hi' ? 'ऊपर से स्वीकृत' : 'Approved by Senior Authority'}
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            {counts.approved}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'REJECTED' ? 'ALL' : 'REJECTED'))}
          className={`rounded-2xl border bg-white p-4 text-left shadow-2xs transition-all ${
            statusFilter === 'REJECTED'
              ? 'border-red-500 ring-2 ring-red-500/20'
              : 'border-red-200/80 hover:border-red-300'
          }`}
        >
          <p className="text-xs font-medium text-red-700">
            {language === 'hi' ? 'अस्वीकृत' : 'Rejected'}
          </p>
          <p className="mt-1 text-2xl font-bold text-red-700">{counts.rejected}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'DEPARTED' ? 'ALL' : 'DEPARTED'))}
          className={`rounded-2xl border bg-white p-4 text-left shadow-2xs transition-all ${
            statusFilter === 'DEPARTED'
              ? 'border-sky-500 ring-2 ring-sky-500/20'
              : 'border-sky-200/80 hover:border-sky-300'
          }`}
        >
          <p className="text-xs font-medium text-sky-700">
            {language === 'hi' ? 'वर्तमान में अवकाश पर' : 'On Leave / Departed'}
          </p>
          <p className="mt-1 text-2xl font-bold text-sky-700">{counts.departed}</p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'OVERSTAY' ? 'ALL' : 'OVERSTAY'))}
          className={`rounded-2xl border bg-white p-4 text-left shadow-2xs transition-all ${
            statusFilter === 'OVERSTAY'
              ? 'border-rose-500 ring-2 ring-rose-500/20'
              : 'border-rose-200/80 hover:border-rose-300'
          }`}
        >
          <p className="text-xs font-medium text-rose-700">
            {language === 'hi' ? 'विलंब / ओवरस्टे' : 'Overstay'}
          </p>
          <p className="mt-1 text-2xl font-bold text-rose-700">{counts.overstay}</p>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <select
            aria-label="Filter by Unit or Thana"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-auto"
          >
            <option value="ALL">
              {language === 'hi' ? 'सभी संबद्ध इकाइयाँ' : 'All Mapped Units'}
            </option>
            {mappedUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {language === 'hi' ? u.name_hi : u.name_en} ({u.unit_type})
              </option>
            ))}
          </select>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                {
                  key: 'ALL',
                  en: 'All',
                  hi: 'सभी',
                  count: counts.all,
                },
                {
                  key: 'APPROVED',
                  en: 'Approved',
                  hi: 'ऊपर से स्वीकृत',
                  count: counts.approved,
                },
                {
                  key: 'REJECTED',
                  en: 'Rejected',
                  hi: 'अस्वीकृत',
                  count: counts.rejected,
                },
                {
                  key: 'DEPARTED',
                  en: 'On Leave',
                  hi: 'अवकाश पर',
                  count: counts.departed,
                },
                {
                  key: 'OVERSTAY',
                  en: 'Overstay',
                  hi: 'ओवरस्टे',
                  count: counts.overstay,
                },
                {
                  key: 'RETURNED',
                  en: 'Returned (180d)',
                  hi: 'आमद दर्ज (180 दिन)',
                  count: counts.returned,
                },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                    active
                      ? 'bg-[#0F2744] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>{language === 'hi' ? tab.hi : tab.en}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-white text-slate-700'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs sm:inline-flex">
            <button
              type="button"
              onClick={() => setViewMode('LIST')}
              className={`inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                viewMode === 'LIST'
                  ? 'bg-white text-[#0F2744] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'सूची' : 'List'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('CALENDAR')}
              className={`inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                viewMode === 'CALENDAR'
                  ? 'bg-white text-[#0F2744] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'कैलेंडर' : 'Calendar'}</span>
            </button>
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={language === 'hi' ? 'नाम या पीएनओ...' : 'Search Name or PNO...'}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            />
          </div>
        </div>
      </div>

      {/* Table or Calendar */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={7} />
      ) : loadError && !seat ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'इकाई अवकाश स्थिति लोड नहीं हो सकी'
              : 'Could Not Load Unit Leave Status'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => void handleRefreshStatus()}
            disabled={isRefreshing}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      ) : !seat ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई Authority Seat आवंटित नहीं है'
              : 'No Authority Seat Assigned'}
          </p>
        </div>
      ) : viewMode === 'CALENDAR' ? (
        <UnitLeaveCalendar
          entries={filteredApps
            .filter((a) =>
              ['APPROVED', 'DEPARTED', 'OVERSTAY', 'RETURNED'].includes(a.status)
            )
            .map((app) => {
              const applicant = applicantsById[app.applicant_id] ?? null;
              const rank = applicant?.rank_id
                ? ranksById[applicant.rank_id] ?? null
                : null;
              const u = unitsById[app.unit_id] ?? null;
              return {
                application: app,
                applicant,
                rank,
                unitLabel: u ? (language === 'hi' ? u.name_hi : u.name_en) : null,
              };
            })}
        />
      ) : filteredApps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Activity className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई अवकाश निर्णय रिकॉर्ड नहीं मिला'
              : 'No leave decision records found'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {mappedUnits.length === 0
              ? language === 'hi'
                ? 'आपकी सीट से कोई यूनिट रूटिंग मैट्रिक्स में संबद्ध नहीं है।'
                : 'No units are currently mapped to your seat in the Routing Matrix.'
              : language === 'hi'
                ? 'चयनित फ़िल्टर के लिए कोई रिकॉर्ड उपलब्ध नहीं है।'
                : 'Try adjusting the unit or status filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredApps.map((app) => {
              const applicant = applicantsById[app.applicant_id];
              const rank = applicant?.rank_id ? ranksById[applicant.rank_id] : null;
              const unit = unitsById[app.unit_id];
              const decision = getDecisionMeta(app);
              return (
                <div
                  key={app.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => openLeaveProfileForApp(app)}
                        className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                      >
                        {applicant?.full_name ?? '—'}
                      </button>
                      <p className="font-mono text-[11px] text-slate-500">
                        {applicant ? applicant.pno_number || 'Gazetted' : '—'}
                        {rank ? ` · ${rank.code}` : ''}
                      </p>
                      {(app.contact_mobile || applicant?.mobile) && (
                        <a
                          href={`tel:${app.contact_mobile || applicant?.mobile}`}
                          className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] hover:underline"
                        >
                          <Phone className="h-3 w-3 text-emerald-600" />
                          <span>{app.contact_mobile || applicant?.mobile}</span>
                        </a>
                      )}
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        STATUS_BADGE_STYLES[app.status as ApplicationStatus] ??
                        'border-slate-200 bg-slate-100 text-slate-700'
                      }`}
                    >
                      {app.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 space-y-1">
                    <p className="font-medium text-slate-800">
                      {unit ? (language === 'hi' ? unit.name_hi : unit.name_en) : '—'}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-800">{app.leave_type}</span> (
                      {decision.isRejected
                        ? language === 'hi'
                          ? 'अस्वीकृत'
                          : 'Rejected'
                        : `${app.current_recommended_days}${language === 'hi' ? ' दिन' : 'd'}`}
                      ) · {formatDisplayDate(app.start_date, language)} –{' '}
                      {formatDisplayDate(app.end_date, language)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {decision.isRejected ? 'Rejected by ' : 'Approved by '}
                      <strong>{decision.seatLabel}</strong>
                    </p>
                  </div>
                  <div
                    className={`grid gap-2 border-t border-slate-100 pt-2.5 ${
                      app.status !== 'REJECTED' ? 'grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDetailApp(app)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{language === 'hi' ? 'कार्ड देखें' : 'View Card'}</span>
                    </button>
                    {app.status !== 'REJECTED' && (
                      <button
                        type="button"
                        onClick={() => setPassAppId(app.id)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#0F2744]/20 bg-[#0F2744]/5 px-3 text-xs font-semibold text-[#0F2744]"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'पास प्रिंट' : 'Print Pass'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'कार्मिक / पीएनओ' : 'Personnel / PNO'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'इकाई / अवधि' : 'Unit & Dates'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi'
                      ? 'आवेदित बनाम स्वीकृत दिन'
                      : 'Applied vs Final Days'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi'
                      ? 'कहाँ से स्वीकृत/अस्वीकृत'
                      : 'Decided By (Decision Source)'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'स्थिति' : 'Status'}
                  </th>
                  <th className="px-4 py-3.5 text-right">
                    {language === 'hi' ? 'कार्रवाई' : 'View / Pass'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApps.map((app) => {
                  const applicant = applicantsById[app.applicant_id];
                  const rank = applicant?.rank_id
                    ? ranksById[applicant.rank_id]
                    : null;
                  const unit = unitsById[app.unit_id];
                  const decision = getDecisionMeta(app);

                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => openLeaveProfileForApp(app)}
                          className="text-left font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {applicant?.full_name ?? '—'}
                        </button>
                        <p className="font-mono text-[11px] text-slate-500">
                          {applicant?.pno_number ?? '—'}
                          {rank
                            ? ` · ${
                                language === 'hi' ? rank.name_hi : rank.name_en
                              } (${rank.code})`
                            : ''}
                        </p>
                        {(app.contact_mobile || applicant?.mobile) && (
                          <a
                            href={`tel:${app.contact_mobile || applicant?.mobile}`}
                            className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] hover:underline"
                          >
                            <Phone className="h-3 w-3 text-emerald-600" />
                            <span>{app.contact_mobile || applicant?.mobile}</span>
                          </a>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <p className="font-medium text-slate-800">
                          {unit
                            ? language === 'hi'
                              ? unit.name_hi
                              : unit.name_en
                            : '—'}
                        </p>
                        <p className="mt-0.5 text-slate-600">
                          {formatDisplayDate(app.start_date, language)} –{' '}
                          {formatDisplayDate(app.end_date, language)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-800">
                            {app.leave_type}
                          </span>
                          <span className="text-slate-600">
                            {language === 'hi' ? 'आवेदित:' : 'Applied:'}{' '}
                            <strong>
                              {app.applied_days}
                              {language === 'hi' ? ' दिन' : 'd'}
                            </strong>
                          </span>
                          <span className="text-slate-300">→</span>
                          <span
                            className={`font-bold ${
                              decision.isRejected
                                ? 'text-red-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {decision.isRejected
                              ? language === 'hi'
                                ? 'अस्वीकृत'
                                : 'Rejected'
                              : `${language === 'hi' ? 'अंतिम:' : 'Final:'} ${
                                  app.current_recommended_days
                                }${language === 'hi' ? ' दिन' : 'd'}`}
                          </span>
                        </div>
                      </td>
                      <td className="max-w-xs px-4 py-3.5 text-xs">
                        <div className="inline-flex items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                          {decision.isRejected ? (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                          ) : (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          )}
                          <div>
                            <p className="font-semibold text-slate-900">
                              {decision.isRejected ? 'Rejected by ' : 'Approved by '}
                              {decision.seatLabel}
                            </p>
                            {(decision.officerName || decision.decidedAt) && (
                              <p className="text-[11px] text-slate-500">
                                {decision.officerName ?? ''}
                                {decision.officerName && decision.decidedAt
                                  ? ' · '
                                  : ''}
                                {decision.decidedAt
                                  ? formatTimestampIst(decision.decidedAt, language)
                                  : ''}
                              </p>
                            )}
                            {decision.remarks && (
                              <p className="mt-0.5 text-[11px] italic text-slate-600">
                                “{decision.remarks}”
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            STATUS_BADGE_STYLES[app.status as ApplicationStatus] ??
                            'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        >
                          {app.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailApp(app)}
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>
                              {language === 'hi' ? 'कार्ड देखें' : 'View Card'}
                            </span>
                          </button>
                          {app.status !== 'REJECTED' && (
                            <button
                              type="button"
                              onClick={() => setPassAppId(app.id)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 text-xs font-semibold text-[#0F2744] hover:bg-[#0F2744]/10"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi' ? 'पास प्रिंट' : 'Print Pass'}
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
      )}

      {/* Card Movement Trail & Decision Details Modal */}
      <Modal
        open={Boolean(detailApp)}
        onClose={() => setDetailApp(null)}
        title={
          detailApp
            ? `${
                language === 'hi'
                  ? 'अवकाश कार्ड एवं कार्यवाही विवरण'
                  : 'Leave Card Movement & Decision'
              } #${detailApp.id.slice(0, 8).toUpperCase()}`
            : ''
        }
        maxWidthClass="max-w-3xl"
      >
        {detailApp && (
          <div className="space-y-4">
            <LeaveMotionCard
              application={detailApp}
              applicantName={
                applicantsById[detailApp.applicant_id]?.full_name ?? '—'
              }
              pnoNumber={applicantsById[detailApp.applicant_id]?.pno_number}
              rank={
                applicantsById[detailApp.applicant_id]?.rank_id
                  ? ranksById[applicantsById[detailApp.applicant_id].rank_id as string]
                  : null
              }
              unit={unitsById[detailApp.unit_id]}
              routing={
                routingByUnit[detailApp.routing_unit_id ?? detailApp.unit_id] ??
                null
              }
              seatsById={seatsById}
              logs={logsByApp[detailApp.id] ?? []}
              nowMs={nowMs}
              language={language}
            />

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs space-y-2">
              <p className="font-semibold text-slate-800">{detailApp.reason}</p>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                {detailApp.leave_address && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{detailApp.leave_address}</span>
                  </span>
                )}
                {(detailApp.contact_mobile || applicantsById[detailApp.applicant_id]?.mobile) && (
                  <a
                    href={`tel:${detailApp.contact_mobile || applicantsById[detailApp.applicant_id]?.mobile}`}
                    className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                  >
                    <Phone className="h-3.5 w-3.5 text-emerald-600" />
                    <span>{detailApp.contact_mobile || applicantsById[detailApp.applicant_id]?.mobile}</span>
                  </a>
                )}
                {detailApp.gd_departure_no && (
                  <span className="font-mono">
                    {language === 'hi' ? 'रवानगी जीडी:' : 'Dep GD:'} {detailApp.gd_departure_no}
                  </span>
                )}
                {detailApp.gd_return_no && (
                  <span className="font-mono">
                    {language === 'hi' ? 'आमद जीडी:' : 'Ret GD:'} {detailApp.gd_return_no}
                  </span>
                )}
              </div>
              {detailApp.attachment_path && (
                <div className="pt-1">
                  <AttachmentViewButton
                    leaveId={detailApp.id}
                    attachmentPath={detailApp.attachment_path}
                    attachmentName={detailApp.attachment_name}
                    compact
                  />
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {language === 'hi'
                  ? 'पूर्ण अनुमोदन / कार्यवाही लॉग'
                  : 'Full Approval Audit Trail'}
              </p>
              <div className="mt-2 space-y-2">
                {(logsByApp[detailApp.id] ?? []).map((log) => {
                  const logSeat = log.actor_seat_id
                    ? seatsById[log.actor_seat_id]
                    : null;
                  return (
                    <div
                      key={log.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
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
                        <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          {log.action}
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
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              {detailApp.status !== 'REJECTED' && (
                <button
                  type="button"
                  onClick={() => {
                    const id = detailApp.id;
                    setDetailApp(null);
                    setPassAppId(id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>
                    {language === 'hi'
                      ? 'अवकाश पास प्रिंट / डाउनलोड करें'
                      : 'Print / Download Leave Pass'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailApp(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'बंद करें' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <LeavePassModal
        applicationId={passAppId}
        onClose={() => setPassAppId(null)}
      />

      {leaveProfileTarget && (
        <PersonnelLeaveProfileDrawer
          profile={leaveProfileTarget}
          onClose={() => setLeaveProfileTarget(null)}
        />
      )}
    </div>
  );
}
