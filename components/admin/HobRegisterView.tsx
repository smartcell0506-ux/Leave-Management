'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  FileSpreadsheet,
  Phone,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { formatDisplayDate, formatTimestampIst, getTodayIstYmd } from '@/lib/leave-schedule';
import type {
  ApprovalLog,
  LeaveApplication,
  Profile,
  Rank,
  Seat,
  Unit,
} from '@/types/database';

type ProfileSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'unit_id' | 'mobile'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;
type SeatSnippet = Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'>;

type HobStatusFilter = 'ALL' | 'APPROVED' | 'DEPARTED' | 'RETURNED' | 'OVERSTAY';

const HOB_STATUS_STYLES: Record<Exclude<HobStatusFilter, 'ALL'>, { en: string; hi: string; cls: string }> = {
  APPROVED: {
    en: 'Approved',
    hi: 'स्वीकृत',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  DEPARTED: {
    en: 'On EL / Departed',
    hi: 'रवाना',
    cls: 'border-blue-200 bg-blue-50 text-blue-700',
  },
  RETURNED: {
    en: 'Returned',
    hi: 'आमद पूर्ण',
    cls: 'border-slate-200 bg-slate-100 text-slate-700',
  },
  OVERSTAY: {
    en: 'Overstay',
    hi: 'विलंबित आमद',
    cls: 'border-red-200 bg-red-50 text-red-700',
  },
};

interface HobRegisterData {
  applications: LeaveApplication[];
  pendingElCount: number;
  units: Unit[];
  profilesById: Record<string, ProfileSnippet>;
  ranksById: Record<string, RankSnippet>;
  seatsById: Record<string, SeatSnippet>;
  approveLogsByApp: Record<string, ApprovalLog>;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

async function fetchHobRegisterData(): Promise<HobRegisterData> {
  const res = await fetch('/api/admin/hob-register', { cache: 'no-store' });
  const json = (await res.json()) as {
    applications?: LeaveApplication[];
    pendingElCount?: number;
    units?: Unit[];
    ranks?: RankSnippet[];
    seats?: SeatSnippet[];
    profilesById?: Record<string, ProfileSnippet>;
    approveLogsByApp?: Record<string, ApprovalLog>;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(json.error || 'Failed to load HOB register.');
  }

  const ranksById: Record<string, RankSnippet> = {};
  for (const r of json.ranks ?? []) ranksById[r.id] = r;

  const seatsById: Record<string, SeatSnippet> = {};
  for (const s of json.seats ?? []) seatsById[s.id] = s;

  return {
    applications: json.applications ?? [],
    pendingElCount: json.pendingElCount ?? 0,
    units: json.units ?? [],
    profilesById: json.profilesById ?? {},
    ranksById,
    seatsById,
    approveLogsByApp: json.approveLogsByApp ?? {},
  };
}

export interface HobRegisterViewProps {
  initialUnit?: string;
  initialSearch?: string;
}

export function HobRegisterView({
  initialUnit,
  initialSearch,
}: HobRegisterViewProps = {}) {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const isSuperAdmin = profile?.role === 'SUPER_ADMIN';

  const [data, setData] = useState<HobRegisterData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [unitFilter, setUnitFilter] = useState(initialUnit || 'ALL');
  const [statusFilter, setStatusFilter] = useState<HobStatusFilter>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [profileDrawerTarget, setProfileDrawerTarget] =
    useState<DrawerPersonnelProfile | null>(null);
  const languageRef = useRef(language);

  useEffect(() => {
    queueMicrotask(() => {
      if (initialUnit !== undefined) setUnitFilter(initialUnit || 'ALL');
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
    });
  }, [initialUnit, initialSearch]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const reloadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const next = await fetchHobRegisterData();
      setData(next);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to fetch HOB Register.';
      setLoadError(message);
      toast.error(
        languageRef.current === 'hi'
          ? 'एचओबी रजिस्टर लोड करने में त्रुटि'
          : 'Failed to load HOB Register',
        message
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchHobRegisterData()
      .then((next) => {
        if (!cancelled) {
          setData(next);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const message =
            err instanceof Error ? err.message : 'Unable to fetch HOB Register.';
          setLoadError(message);
          toast.error(
            languageRef.current === 'hi'
              ? 'एचओबी रजिस्टर लोड करने में त्रुटि'
              : 'Failed to load HOB Register',
            message
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [toast]);

  const unitsById = useMemo(() => {
    const map: Record<string, Unit> = {};
    for (const u of data?.units ?? []) {
      map[u.id] = u;
    }
    return map;
  }, [data]);

  const summaryCounts = useMemo(() => {
    const apps = data?.applications ?? [];
    let approved = 0;
    let departed = 0;
    let returned = 0;
    let overstay = 0;
    for (const app of apps) {
      if (app.status === 'APPROVED') approved += 1;
      else if (app.status === 'DEPARTED') departed += 1;
      else if (app.status === 'RETURNED') returned += 1;
      else if (app.status === 'OVERSTAY') overstay += 1;
    }
    return {
      total: apps.length,
      approved,
      departed,
      returned,
      overstay,
      pendingEl: data?.pendingElCount ?? 0,
    };
  }, [data]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();

    return data.applications.filter((app) => {
      if (
        unitFilter !== 'ALL' &&
        app.unit_id !== unitFilter &&
        app.routing_unit_id !== unitFilter
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && app.status !== statusFilter) return false;
      // Overlap check: include leaves spanning any portion of the chosen date window
      if (fromDate && app.end_date < fromDate) return false;
      if (toDate && app.start_date > toDate) return false;

      if (!q) return true;
      const applicant = data.profilesById[app.applicant_id];
      const unit = unitsById[app.unit_id];
      const routedUnit = app.routing_unit_id
        ? unitsById[app.routing_unit_id]
        : undefined;
      return (
        (applicant?.full_name ?? '').toLowerCase().includes(q) ||
        (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
        (applicant?.mobile ?? '').toLowerCase().includes(q) ||
        (app.gd_departure_no ?? '').toLowerCase().includes(q) ||
        (app.gd_return_no ?? '').toLowerCase().includes(q) ||
        (unit?.name_en ?? '').toLowerCase().includes(q) ||
        (unit?.name_hi ?? '').toLowerCase().includes(q) ||
        (routedUnit?.name_en ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, unitsById, searchQuery, unitFilter, statusFilter, fromDate, toDate]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    unitFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    fromDate !== '' ||
    toDate !== '';

  function getApproverSummary(app: LeaveApplication): {
    approverLabel: string;
    approvalDateIso: string | null;
  } {
    const log = data?.approveLogsByApp[app.id];
    const seatFromLog = log?.actor_seat_id
      ? data?.seatsById[log.actor_seat_id]
      : undefined;

    const seatTitle =
      app.approved_by_seat_title ||
      (seatFromLog
        ? seatFromLog.title_hi
          ? `${seatFromLog.title_en} / ${seatFromLog.title_hi}`
          : seatFromLog.title_en
        : '—');

    const officerName = app.approved_by_officer_name || log?.actor_name || '';
    const approverLabel = officerName ? `${seatTitle} (${officerName})` : seatTitle;
    const approvalDateIso = app.approved_at || log?.created_at || null;

    return { approverLabel, approvalDateIso };
  }

  function handleExportCsv() {
    if (!data || filteredRows.length === 0) {
      toast.error(
        language === 'hi' ? 'निर्यात के लिए कोई डेटा नहीं' : 'No records to export',
        language === 'hi'
          ? 'चयनित फ़िल्टर के लिए कोई ईएल प्रविष्टि उपलब्ध नहीं है।'
          : 'No matching EL records found for the selected filters.'
      );
      return;
    }

    const headers = [
      'S.No.',
      'Name (नाम)',
      'PNO',
      'Rank (रैंक)',
      'Mobile (मोबाइल नं०)',
      'Unit/Thana (थाना/शाखा)',
      'Routed Unit (Out-Duty)',
      'From Date (कब से)',
      'To Date (कब तक)',
      'Approved Days (कुल दिन)',
      'Status (स्थिति)',
      'Approved By (स्वीकृतकर्ता अधिकारी)',
      'Approval Date (स्वीकृति दिनांक)',
      'Departure GD No.',
      'Return GD No.',
    ];

    const csvRows = filteredRows.map((app, index) => {
      const applicant = data.profilesById[app.applicant_id];
      const rank = applicant?.rank_id ? data.ranksById[applicant.rank_id] : null;
      const unit = unitsById[app.unit_id];
      const routedUnit = app.routing_unit_id ? unitsById[app.routing_unit_id] : null;
      const { approverLabel, approvalDateIso } = getApproverSummary(app);

      return [
        index + 1,
        applicant?.full_name ?? '—',
        applicant?.pno_number ?? '—',
        rank ? `${rank.name_en} (${rank.code})` : '—',
        applicant?.mobile ?? app.contact_mobile ?? '—',
        unit ? `${unit.name_en} (${unit.name_hi})` : '—',
        routedUnit ? `${routedUnit.name_en} (${routedUnit.name_hi})` : '—',
        app.start_date,
        app.end_date,
        app.current_recommended_days,
        app.status,
        approverLabel,
        approvalDateIso ? formatTimestampIst(approvalDateIso, 'en') : '—',
        app.gd_departure_no ?? '—',
        app.gd_return_no ?? '—',
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const csvContent = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...csvRows].join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ayodhya_police_hob_el_register_${getTodayIstYmd()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast.success(
      language === 'hi' ? 'HOB रजिस्टर CSV डाउनलोड पूर्ण' : 'HOB Register Exported',
      `${filteredRows.length} EL record(s) exported with UTF-8 BOM.`
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="no-print flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'एचओबी / उपार्जित अवकाश (EL) रजिस्टर'
                : 'HOB / Earned Leave (EL) Register'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'स्वीकृत, रवाना एवं आमद उपार्जित अवकाश (EL) का आधिकारिक अभिलेख'
                : 'Official register of sanctioned, departed, returned, and overstay Earned Leave (EL) records'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={reloadData}
            disabled={isLoading}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'ताज़ा करें' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={isLoading || filteredRows.length === 0}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <Printer className="h-3.5 w-3.5 text-[#0F2744]" />
            <span className="hidden sm:inline">
              {language === 'hi' ? 'HOB रजिस्टर प्रिंट करें' : 'Print HOB Register'}
            </span>
            <span className="sm:hidden">
              {language === 'hi' ? 'रजिस्टर प्रिंट' : 'Print'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={isLoading || filteredRows.length === 0}
            className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#16365C] disabled:opacity-60 sm:col-span-1 sm:h-9 sm:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>
              {language === 'hi'
                ? 'HOB Excel निर्यात (CSV UTF-8)'
                : 'Export HOB Excel (CSV)'}
            </span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="no-print grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {language === 'hi' ? 'कुल स्वीकृत EL' : 'Total Sanctioned EL'}
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{summaryCounts.total}</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-white p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            {language === 'hi' ? 'स्वीकृत (रवानगी शेष)' : 'Approved / Ready'}
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">{summaryCounts.approved}</p>
        </div>
        <div className="rounded-2xl border border-blue-200 bg-white p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700">
            {language === 'hi' ? 'वर्तमान में EL पर' : 'On EL / Departed'}
          </p>
          <p className="mt-1 text-2xl font-bold text-blue-700">{summaryCounts.departed}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {language === 'hi' ? 'आमद पूर्ण / ओवरस्टे' : 'Returned / Overstay'}
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {summaryCounts.returned}
            {summaryCounts.overstay > 0 && (
              <span className="ml-2 text-xs font-bold text-red-600">
                · {summaryCounts.overstay} {language === 'hi' ? 'विलंबित' : 'Overstay'}
              </span>
            )}
          </p>
        </div>
        <div className="col-span-2 rounded-2xl border border-amber-200 bg-amber-50/50 p-3.5 shadow-2xs sm:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
              {language === 'hi' ? 'लंबित EL आवेदन' : 'Pending EL Pipeline'}
            </p>
            {isSuperAdmin && summaryCounts.pendingEl > 0 && (
              <Link
                href="/admin/master-leaves?status=PENDING"
                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#0F2744] hover:underline"
              >
                <span>{language === 'hi' ? 'देखें' : 'View'}</span>
                <ArrowUpRight className="h-3 w-3" />
              </Link>
            )}
          </div>
          <p className="mt-1 text-2xl font-bold text-amber-900">{summaryCounts.pendingEl}</p>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="no-print space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="sm:col-span-2">
            <label
              htmlFor="hob-search-input"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'खोजें' : 'Search'}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="hob-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'नाम, PNO, मोबाइल, थाना या GD नं०...'
                    : 'Search Name, PNO, Mobile, Unit, or GD No...'
                }
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:text-sm"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="hob-unit-filter"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'थाना / इकाई' : 'Unit / Thana'}
            </label>
            <select
              id="hob-unit-filter"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी थाने / इकाइयाँ' : 'All Units / Thanas'}
              </option>
              {(data?.units ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name_en}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="hob-status-filter"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'स्थिति' : 'Status'}
            </label>
            <select
              id="hob-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as HobStatusFilter)}
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}
              </option>
              {(Object.keys(HOB_STATUS_STYLES) as Exclude<HobStatusFilter, 'ALL'>[]).map(
                (st) => (
                  <option key={st} value={st}>
                    {language === 'hi'
                      ? HOB_STATUS_STYLES[st].hi
                      : HOB_STATUS_STYLES[st].en}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="hob-from-date"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'कब से (दिनांक)' : 'From Date'}
            </label>
            <input
              id="hob-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="hob-to-date"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'कब तक (दिनांक)' : 'To Date'}
            </label>
            <input
              id="hob-to-date"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
          <span>
            {language === 'hi'
              ? `प्रदर्शित अभिलेख: ${filteredRows.length} / ${summaryCounts.total}`
              : `Showing ${filteredRows.length} of ${summaryCounts.total} sanctioned EL record(s)`}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setUnitFilter('ALL');
                setStatusFilter('ALL');
                setFromDate('');
                setToDate('');
                router.replace('/admin/hob-register', { scroll: false });
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Register Table (Printable Root) */}
      {loadError ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-red-200 bg-red-50/70 px-6 py-10 text-center">
          <AlertTriangle className="h-7 w-7 text-red-600" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-red-950">
              {language === 'hi'
                ? 'एचओबी / EL रजिस्टर लोड नहीं हो सका'
                : 'Unable to load HOB / EL Register'}
            </p>
            <p className="text-xs text-red-700">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void reloadData()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      ) : isLoading ? (
        <TableSkeleton rows={8} columns={10} />
      ) : filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {hasActiveFilters
              ? language === 'hi'
                ? 'चयनित फ़िल्टर के लिए कोई EL रिकॉर्ड नहीं मिला'
                : 'No Earned Leave (EL) records match your filters'
              : language === 'hi'
                ? 'अभी तक कोई उपार्जित अवकाश (EL) स्वीकृत नहीं हुआ है'
                : 'No Sanctioned Earned Leave (EL) Records Yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {hasActiveFilters
              ? language === 'hi'
                ? 'सही रिकॉर्ड देखने के लिए फ़िल्टर रीसेट करें।'
                : 'Reset or adjust the unit, status, or date-range filters.'
              : summaryCounts.pendingEl > 0
                ? language === 'hi'
                  ? `वर्तमान में ${summaryCounts.pendingEl} EL आवेदन अधिकारियों के पास स्वीकृति हेतु लंबित हैं — स्वीकृत होते ही वे यहाँ HOB रजिस्टर में दर्ज हो जाएँगे।`
                  : `${summaryCounts.pendingEl} EL application(s) are currently PENDING officer action — records appear here automatically once sanctioned.`
                : language === 'hi'
                  ? 'जब किसी कार्मिक की EL स्वीकृत होगी (या रवाना/आमद होगी), वह स्वतः यहाँ दर्ज हो जाएगी।'
                  : 'Sanctioned, departed, returned, and overstay Earned Leave (EL) applications appear here automatically.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setUnitFilter('ALL');
                setStatusFilter('ALL');
                setFromDate('');
                setToDate('');
                router.replace('/admin/hob-register', { scroll: false });
              }}
              className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="print-hob-register-root overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          {/* Print-only Header */}
          <div className="hidden items-center justify-center gap-3 border-b border-slate-300 px-4 py-3 text-center print:flex">
            <EmblemPlaceholder
              size="md"
              label="Uttar Pradesh Police — Ayodhya Police Emblem"
            />
            <div className="text-left">
              <p className="text-base font-bold text-[#0F2744]">
                उत्तर प्रदेश पुलिस — अयोध्या पुलिस (HOB / उपार्जित अवकाश रजिस्टर)
              </p>
              <p className="text-xs text-slate-600">
                Official Earned Leave (EL) Register · Total Records: {filteredRows.length}
              </p>
            </div>
          </div>

          {/* Mobile EL Cards (< 768px) */}
          <div className="no-print space-y-3 p-3 md:hidden">
            {filteredRows.map((app, index) => {
              const applicant = data?.profilesById[app.applicant_id];
              const rank = applicant?.rank_id
                ? data?.ranksById[applicant.rank_id]
                : null;
              const unit = unitsById[app.unit_id];
              const { approverLabel } = getApproverSummary(app);
              return (
                <div
                  key={app.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      {applicant ? (
                        <button
                          type="button"
                          onClick={() =>
                            setProfileDrawerTarget({
                              id: applicant.id,
                              full_name: applicant.full_name,
                              pno_number: applicant.pno_number,
                              mobile: applicant.mobile ?? app.contact_mobile ?? null,
                              cug_number: null,
                              rank,
                              unit,
                            })
                          }
                          className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {index + 1}. {applicant.full_name}
                        </button>
                      ) : (
                        <p className="text-sm font-semibold text-slate-900">
                          {index + 1}. —
                        </p>
                      )}
                      <p className="font-mono text-[11px] text-slate-500">
                        {applicant?.pno_number || 'Gazetted'}
                        {rank ? ` · ${rank.code}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="rounded bg-[#0F2744]/10 px-2 py-0.5 font-bold text-[#0F2744]">
                        {app.current_recommended_days}d EL
                      </span>
                      {HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>] && (
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>].cls
                          }`}
                        >
                          {language === 'hi'
                            ? HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>].hi
                            : HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>].en}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-slate-700">
                    {unit ? (language === 'hi' ? unit.name_hi : unit.name_en) : '—'} ·{' '}
                    {formatDisplayDate(app.start_date, language)} –{' '}
                    {formatDisplayDate(app.end_date, language)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Approved By: {approverLabel}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    Dep GD: {app.gd_departure_no ?? '—'} · Ret GD: {app.gd_return_no ?? '—'}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto md:block print:block">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="px-3 py-3">S.No.</th>
                  <th className="px-3 py-3">Name (नाम)</th>
                  <th className="px-3 py-3">PNO</th>
                  <th className="px-3 py-3">Rank (रैंक)</th>
                  <th className="px-3 py-3">Mobile (मोबाइल नं०)</th>
                  <th className="px-3 py-3">Unit/Thana (थाना/शाखा)</th>
                  <th className="px-3 py-3">From Date (कब से)</th>
                  <th className="px-3 py-3">To Date (कब तक)</th>
                  <th className="px-3 py-3 text-center">Approved Days (कुल दिन)</th>
                  <th className="px-3 py-3">Status (स्थिति)</th>
                  <th className="px-3 py-3">Approved By (स्वीकृतकर्ता अधिकारी)</th>
                  <th className="px-3 py-3">Approval Date (स्वीकृति दिनांक)</th>
                  <th className="px-3 py-3">Departure GD No.</th>
                  <th className="px-3 py-3">Return GD No.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((app, index) => {
                  const applicant = data?.profilesById[app.applicant_id];
                  const rank = applicant?.rank_id
                    ? data?.ranksById[applicant.rank_id]
                    : null;
                  const unit = unitsById[app.unit_id];
                  const { approverLabel, approvalDateIso } = getApproverSummary(app);

                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-3 font-mono text-slate-500">
                        {index + 1}
                      </td>
                      <td className="px-3 py-3 font-semibold text-slate-900">
                        {applicant ? (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileDrawerTarget({
                                id: applicant.id,
                                full_name: applicant.full_name,
                                pno_number: applicant.pno_number,
                                mobile: applicant.mobile ?? app.contact_mobile ?? null,
                                cug_number: null,
                                rank,
                                unit,
                              })
                            }
                            className="text-left font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            {applicant.full_name}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-800">
                        {applicant?.pno_number ?? '—'}
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {rank ? `${rank.name_en} (${rank.code})` : '—'}
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-700">
                        {applicant?.mobile || app.contact_mobile ? (
                          <a
                            href={`tel:${(applicant?.mobile ?? app.contact_mobile ?? '').replace(/[^\d+]/g, '')}`}
                            className="inline-flex items-center gap-1 text-[#0F2744] hover:underline"
                          >
                            <Phone className="h-3 w-3 print:hidden" />
                            <span>{applicant?.mobile ?? app.contact_mobile}</span>
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {unit
                          ? language === 'hi'
                            ? unit.name_hi
                            : unit.name_en
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-800">
                        {formatDisplayDate(app.start_date, language)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-800">
                        {formatDisplayDate(app.end_date, language)}
                      </td>
                      <td className="px-3 py-3 text-center font-bold text-[#0F2744]">
                        {app.current_recommended_days}
                      </td>
                      <td className="px-3 py-3">
                        {HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>] ? (
                          <span
                            className={`inline-flex whitespace-nowrap rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>].cls
                            }`}
                          >
                            {language === 'hi'
                              ? HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>].hi
                              : HOB_STATUS_STYLES[app.status as Exclude<HobStatusFilter, 'ALL'>].en}
                          </span>
                        ) : (
                          app.status
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-800">{approverLabel}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-700">
                        {approvalDateIso
                          ? formatTimestampIst(approvalDateIso, language)
                          : '—'}
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-800">
                        {app.gd_departure_no ?? '—'}
                      </td>
                      <td className="px-3 py-3 font-mono text-slate-800">
                        {app.gd_return_no ?? '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {profileDrawerTarget && (
        <PersonnelLeaveProfileDrawer
          profile={profileDrawerTarget}
          showAdminUserMgmtLink={isSuperAdmin}
          onClose={() => setProfileDrawerTarget(null)}
        />
      )}
    </div>
  );
}
