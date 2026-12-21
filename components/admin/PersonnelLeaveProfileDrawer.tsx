'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Phone,
  Printer,
  Shield,
  User,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { downloadCsv, formatDisplayDate, getTodayIstYmd } from '@/lib/leave-schedule';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';
import type {
  ApplicationStatus,
  ApprovalLog,
  LeaveApplication,
  Profile,
  Rank,
  Seat,
  Unit,
} from '@/types/database';

export type DrawerPersonnelProfile = Pick<
  Profile,
  'id' | 'full_name' | 'pno_number' | 'mobile' | 'cug_number' | 'duty_post_code' | 'duty_post_note'
> & {
  rank?: Pick<Rank, 'name_en' | 'name_hi' | 'code'> | null;
  unit?: Pick<Unit, 'name_en' | 'name_hi'> | null;
  duty_post?: {
    code: string;
    name_en: string;
    name_hi: string;
    short_label: string;
  } | null;
};

type DrawerSeat = Pick<Seat, 'id' | 'title_en' | 'title_hi' | 'seat_code'>;

interface PersonnelLeaveProfileDrawerProps {
  profile: DrawerPersonnelProfile;
  seats?: DrawerSeat[];
  showAdminUserMgmtLink?: boolean;
  onClose: () => void;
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

const SANCTIONED_STATUSES = new Set<ApplicationStatus>([
  'APPROVED',
  'DEPARTED',
  'RETURNED',
  'OVERSTAY',
]);

async function fetchPersonnelLeaveRecord(
  applicantId: string,
  needsSeats: boolean
): Promise<{
  applications: LeaveApplication[];
  approveLogByApp: Record<string, ApprovalLog>;
  fetchedSeats: DrawerSeat[];
}> {
  const supabase = createClient();
  const [appsRes, seatsRes] = await Promise.all([
    supabase
      .from('leave_applications')
      .select('*')
      .eq('applicant_id', applicantId)
      .order('created_at', { ascending: false }),
    needsSeats
      ? supabase.from('seats').select('id, title_en, title_hi, seat_code')
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (appsRes.error) throw appsRes.error;
  const applications = (appsRes.data ?? []) as LeaveApplication[];
  const fetchedSeats = (seatsRes.data ?? []) as DrawerSeat[];

  if (applications.length === 0) {
    return { applications: [], approveLogByApp: {}, fetchedSeats };
  }

  const appIds = applications.map((a) => a.id);
  const { data: logsData, error: logsErr } = await supabase
    .from('approval_logs')
    .select('*')
    .in('application_id', appIds)
    .eq('action', 'APPROVE')
    .order('created_at', { ascending: false });

  if (logsErr) throw logsErr;

  const approveLogByApp: Record<string, ApprovalLog> = {};
  ((logsData ?? []) as ApprovalLog[]).forEach((log) => {
    if (!approveLogByApp[log.application_id]) {
      approveLogByApp[log.application_id] = log;
    }
  });

  return { applications, approveLogByApp, fetchedSeats };
}

export function PersonnelLeaveProfileDrawer({
  profile,
  seats,
  showAdminUserMgmtLink = false,
  onClose,
}: PersonnelLeaveProfileDrawerProps) {
  const { language } = useLanguage();
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [approveLogByApp, setApproveLogByApp] = useState<
    Record<string, ApprovalLog>
  >({});
  const [fetchedSeats, setFetchedSeats] = useState<DrawerSeat[]>([]);
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    return registerEscapeHandler(onClose);
  }, [onClose]);

  const hasPassedSeats = Boolean(seats && seats.length > 0);

  useEffect(() => {
    let cancelled = false;
    fetchPersonnelLeaveRecord(profile.id, !hasPassedSeats)
      .then((res) => {
        if (!cancelled) {
          setApplications(res.applications);
          setApproveLogByApp(res.approveLogByApp);
          if (res.fetchedSeats.length > 0) {
            setFetchedSeats(res.fetchedSeats);
          }
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load leave history.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile.id, hasPassedSeats]);

  const seatsById = useMemo(() => {
    const map: Record<string, DrawerSeat> = {};
    (hasPassedSeats ? seats ?? [] : fetchedSeats).forEach((s) => {
      map[s.id] = s;
    });
    return map;
  }, [hasPassedSeats, seats, fetchedSeats]);

  const currentYear = useMemo(
    () => Number(getTodayIstYmd().slice(0, 4)) || new Date().getFullYear(),
    []
  );

  const summary = useMemo(() => {
    const yearPrefix = `${currentYear}-`;
    let clDays = 0;
    let elDays = 0;
    let otherDays = 0;
    let totalYearApps = 0;
    let overstayCount = 0;

    for (const app of applications) {
      if (!app.start_date.startsWith(yearPrefix)) continue;
      totalYearApps += 1;

      if (app.status === 'OVERSTAY') {
        overstayCount += 1;
      }

      if (SANCTIONED_STATUSES.has(app.status)) {
        if (app.leave_type === 'CL') {
          clDays += app.current_recommended_days;
        } else if (app.leave_type === 'EL') {
          elDays += app.current_recommended_days;
        } else {
          otherDays += app.current_recommended_days;
        }
      }
    }

    return { clDays, elDays, otherDays, totalYearApps, overstayCount };
  }, [applications, currentYear]);

  const rawPhone = profile.mobile || profile.cug_number || '';
  const displayPhone = rawPhone || '—';

  return (
    <div
      className="sp-modal-backdrop fixed inset-0 z-[80] flex justify-end bg-slate-900/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="leave-profile-drawer-title"
      onClick={onClose}
    >
      <div
        className="sp-drawer-right flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/80 px-6 py-5">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F2744] text-white">
                <User className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2
                  id="leave-profile-drawer-title"
                  className="truncate text-lg font-bold text-slate-900"
                >
                  {profile.full_name}
                </h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="rounded bg-slate-200/80 px-2 py-0.5 font-mono font-semibold text-slate-800">
                    PNO: {profile.pno_number || 'Gazetted'}
                  </span>
                  {profile.rank && (
                    <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                      <Shield className="h-3 w-3" />
                      {profile.rank.name_en} ({profile.rank.code})
                    </span>
                  )}
                  <span className="font-medium text-slate-700">
                    · {profile.unit ? (language === 'hi' ? profile.unit.name_hi : profile.unit.name_en) : 'Unassigned Unit'}
                  </span>
                  {(profile.duty_post || profile.duty_post_code) && (
                    <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      {profile.duty_post
                        ? language === 'hi'
                          ? profile.duty_post.name_hi
                          : profile.duty_post.name_en
                        : profile.duty_post_code}
                      {profile.duty_post_note ? ` (${profile.duty_post_note})` : ''}
                    </span>
                  )}
                  {rawPhone ? (
                    <a
                      href={`tel:${rawPhone}`}
                      className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                    >
                      · <Phone className="h-3 w-3 text-emerald-600" />
                      {displayPhone}
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-mono text-slate-500">
                      · <Phone className="h-3 w-3 text-slate-400" />—
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {showAdminUserMgmtLink && (
              <Link
                href={`/admin/users?search=${encodeURIComponent(profile.pno_number || profile.full_name)}`}
                onClick={onClose}
                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{language === 'hi' ? 'प्रोफ़ाइल / यूज़र' : 'User Mgmt'}</span>
              </Link>
            )}
            {applications.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const headers = [
                      'PNO',
                      'Name',
                      'Leave Type',
                      'Start Date',
                      'End Date',
                      'Applied Days',
                      'Approved / Rec Days',
                      'Status',
                      'Reason',
                    ];
                    const rows = applications.map((a) => [
                      profile.pno_number || 'Gazetted',
                      profile.full_name,
                      a.leave_type,
                      a.start_date,
                      a.end_date,
                      a.applied_days,
                      a.current_recommended_days,
                      a.status,
                      a.reason,
                    ]);
                    downloadCsv(
                      `leave-record-${profile.pno_number || 'gazetted'}-${getTodayIstYmd()}.csv`,
                      headers,
                      rows
                    );
                  }}
                  title="Export Leave History CSV"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  title="Print Service Leave Summary"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Print</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close leave profile drawer"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="print-personnel-summary-root flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Current Year Summary Cards */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {currentYear} Leave Summary
              </h3>
              <span className="text-[11px] text-slate-500">
                All-time applications: {applications.length}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  CL Taken (Days)
                </p>
                <p className="mt-1 text-2xl font-bold text-[#0F2744]">
                  {summary.clDays}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  EL / CCL / Med (Days)
                </p>
                <p className="mt-1 text-2xl font-bold text-indigo-700">
                  {summary.elDays}
                  {summary.otherDays > 0 && (
                    <span className="ml-1.5 text-xs font-semibold text-slate-500">
                      +{summary.otherDays}d
                    </span>
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Total Applications
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {summary.totalYearApps}
                </p>
              </div>

              <div
                className={`rounded-xl border p-3.5 shadow-2xs ${
                  summary.overstayCount > 0
                    ? 'border-rose-200 bg-rose-50/70'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <p
                  className={`text-[11px] font-semibold uppercase tracking-wide ${
                    summary.overstayCount > 0 ? 'text-rose-700' : 'text-slate-500'
                  }`}
                >
                  Overstay Count
                </p>
                <p
                  className={`mt-1 text-2xl font-bold ${
                    summary.overstayCount > 0 ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {summary.overstayCount}
                </p>
              </div>
            </div>
          </div>

          {/* Complete Leave History Table */}
          <div>
            <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <FileText className="h-3.5 w-3.5" />
              <span>Complete Leave History</span>
            </h3>

            {isLoading ? (
              <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-14 text-sm text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0F2744]" />
                <span>Loading leave record...</span>
              </div>
            ) : loadError ? (
              <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{loadError}</span>
              </div>
            ) : applications.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-6 py-12 text-center">
                <Calendar className="mx-auto h-7 w-7 text-slate-400" />
                <p className="mt-2.5 text-sm font-semibold text-slate-800">
                  No Leave Applications Found
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3.5 py-2.5">Type</th>
                        <th className="px-3.5 py-2.5">From – To Dates</th>
                        <th className="px-3.5 py-2.5">Applied / Approved</th>
                        <th className="px-3.5 py-2.5">Reason</th>
                        <th className="px-3.5 py-2.5">Status</th>
                        <th className="px-3.5 py-2.5">Pending At / Approved By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {applications.map((app) => {
                        const pendingSeat = app.current_seat_id
                          ? seatsById[app.current_seat_id]
                          : undefined;
                        const approveLog = approveLogByApp[app.id];
                        const approverSeat = approveLog?.actor_seat_id
                          ? seatsById[approveLog.actor_seat_id]
                          : undefined;

                        const isPending = app.status === 'PENDING';
                        const isSanctioned = SANCTIONED_STATUSES.has(app.status);
                        const approvedSeatTitle =
                          app.approved_by_seat_title ||
                          (approverSeat ? approverSeat.title_en : null) ||
                          (pendingSeat ? pendingSeat.title_en : null);
                        const approvedDateIso =
                          app.approved_at || approveLog?.created_at || null;
                        const approvedDateYmd = approvedDateIso
                          ? approvedDateIso.slice(0, 10)
                          : null;

                        return (
                          <tr
                            key={app.id}
                            className="align-top transition-colors hover:bg-slate-50/70"
                          >
                            <td className="px-3.5 py-3">
                              <span className="inline-flex rounded border border-[#0F2744]/20 bg-[#0F2744]/5 px-2 py-0.5 font-bold text-[#0F2744]">
                                {app.leave_type}
                              </span>
                            </td>

                            <td className="px-3.5 py-3 whitespace-nowrap text-slate-800">
                              <p className="font-medium">
                                {formatDisplayDate(app.start_date, language)}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                to {formatDisplayDate(app.end_date, language)}
                              </p>
                            </td>

                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <p className="text-slate-700">
                                Applied: <strong>{app.applied_days}d</strong>
                              </p>
                              <p
                                className={`text-[11px] font-semibold ${
                                  isSanctioned
                                    ? 'text-emerald-700'
                                    : app.status === 'REJECTED' ||
                                        app.status === 'EXPIRED'
                                      ? 'text-slate-400'
                                      : 'text-amber-700'
                                }`}
                              >
                                {isSanctioned ? 'Approved' : 'Rec.'}:{' '}
                                {app.current_recommended_days}d
                              </p>
                            </td>

                            <td className="max-w-[200px] px-3.5 py-3 text-slate-700">
                              <p className="line-clamp-2" title={app.reason}>
                                {app.reason}
                              </p>
                            </td>

                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                  STATUS_BADGE_STYLES[app.status]
                                }`}
                              >
                                {app.status}
                              </span>
                            </td>

                            <td className="px-3.5 py-3 text-slate-700">
                              {isPending ? (
                                <p className="font-semibold text-amber-800">
                                  {pendingSeat
                                    ? pendingSeat.title_en
                                    : `Level ${app.current_stage}`}
                                </p>
                              ) : isSanctioned ? (
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="font-semibold text-slate-900">
                                      {approvedSeatTitle || 'Sanctioning Authority'}
                                    </p>
                                    {approvedDateYmd && (
                                      <p className="text-[11px] text-slate-500">
                                        {formatDisplayDate(approvedDateYmd, language)}
                                      </p>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setPassAppId(app.id)}
                                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                  >
                                    <Printer className="h-3 w-3" />
                                    <span>Pass</span>
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-400">
                                  {pendingSeat ? pendingSeat.title_en : '—'}
                                </span>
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
          </div>
        </div>
      </div>

      {passAppId && (
        <LeavePassModal
          applicationId={passAppId}
          onClose={() => setPassAppId(null)}
        />
      )}
    </div>
  );
}
