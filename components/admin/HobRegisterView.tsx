'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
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

interface HobRegisterData {
  applications: LeaveApplication[];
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
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [unitFilter, setUnitFilter] = useState(initialUnit || 'ALL');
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
    try {
      const next = await fetchHobRegisterData();
      setData(next);
    } catch (err) {
      toast.error(
        languageRef.current === 'hi'
          ? 'एचओबी रजिस्टर लोड करने में त्रुटि'
          : 'Failed to load HOB Register',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchHobRegisterData()
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            languageRef.current === 'hi'
              ? 'एचओबी रजिस्टर लोड करने में त्रुटि'
              : 'Failed to load HOB Register',
            err instanceof Error ? err.message : undefined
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
      if (fromDate && app.start_date < fromDate) return false;
      if (toDate && app.start_date > toDate) return false;

      if (!q) return true;
      const applicant = data.profilesById[app.applicant_id];
      return (
        (applicant?.full_name ?? '').toLowerCase().includes(q) ||
        (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
        (applicant?.mobile ?? '').toLowerCase().includes(q) ||
        (app.gd_departure_no ?? '').toLowerCase().includes(q) ||
        (app.gd_return_no ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery, unitFilter, fromDate, toDate]);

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

      {/* Filters Bar */}
      <div className="no-print grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative sm:col-span-2 lg:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Name, PNO, Mobile, or GD No..."
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:text-sm"
          />
        </div>

        <div>
          <select
            aria-label="Filter by Unit"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          >
            <option value="ALL">All Units / Thanas</option>
            {(data?.units ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name_en}
              </option>
            ))}
          </select>
        </div>

        <div>
          <input
            type="date"
            aria-label="From Date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>

        <div>
          <input
            type="date"
            aria-label="To Date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>

        {(searchQuery.trim() !== '' ||
          unitFilter !== 'ALL' ||
          fromDate !== '' ||
          toDate !== '') && (
          <div className="sm:col-span-2 lg:col-span-5 flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setUnitFilter('ALL');
                setFromDate('');
                setToDate('');
                router.replace('/admin/hob-register', { scroll: false });
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Register Table (Printable Root) */}
      {isLoading ? (
        <TableSkeleton rows={8} columns={10} />
      ) : filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई उपार्जित अवकाश (EL) रिकॉर्ड नहीं मिला'
              : 'No Earned Leave (EL) records found'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {language === 'hi'
              ? 'फ़िल्टर बदलकर पुनः जांचें।'
              : 'Try adjusting the unit or date-range filters.'}
          </p>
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
                    <span className="rounded bg-[#0F2744]/10 px-2 py-0.5 font-bold text-[#0F2744]">
                      {app.current_recommended_days}d EL
                    </span>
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
