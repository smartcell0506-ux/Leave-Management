'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FilePlus2,
  History,
  Loader2,
  Printer,
  Trash2,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import {
  formatDisplayDate,
  formatTimestampIst,
  getPendingDuration,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type {
  ApplicationStatus,
  ApprovalAction,
  ApprovalLog,
  AuthorityLevel,
  LeaveApplication,
  RoutingMatrix,
  Seat,
} from '@/types/database';

type SeatSummary = Pick<
  Seat,
  'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'
>;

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
  APPROVE: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REJECT: 'border-red-200 bg-red-50 text-red-700',
  AUTO_ESCALATE: 'border-purple-200 bg-purple-50 text-purple-700',
  AUTO_EXPIRE: 'border-orange-200 bg-orange-50 text-orange-800',
  REMINDER_SENT: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  CANCEL: 'border-slate-300 bg-slate-100 text-slate-600',
  RECALL: 'border-rose-200 bg-rose-50 text-rose-700',
};

async function fetchApplicantHistoryData(applicantId: string): Promise<{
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
    supabase
      .from('routing_matrix')
      .select('*')
      .in('unit_id', unitIds),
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

export function LeaveHistoryView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [logsByApp, setLogsByApp] = useState<Record<string, ApprovalLog[]>>({});
  const [seatsById, setSeatsById] = useState<Record<string, SeatSummary>>({});
  const [routingByUnitId, setRoutingByUnitId] = useState<Record<string, RoutingMatrix>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [trackingApp, setTrackingApp] = useState<LeaveApplication | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<LeaveApplication | null>(null);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<LeaveApplication | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);
  const [passAppId, setPassAppId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;

    fetchApplicantHistoryData(profile.id)
      .then((res) => {
        if (cancelled) return;
        setApplications(res.applications);
        setLogsByApp(res.logsByApp);
        setSeatsById(res.seatsById);
        setRoutingByUnitId(res.routingByUnitId);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            language === 'hi'
              ? 'अवकाश इतिहास लोड करने में त्रुटि'
              : 'Failed to load leave history',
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
  }, [profile, toast, language]);

  const summary = useMemo(() => {
    const total = applications.length;
    const pending = applications.filter((a) => a.status === 'PENDING').length;
    const rejected = applications.filter((a) => a.status === 'REJECTED').length;
    const approved = applications.filter((a) =>
      ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(a.status)
    ).length;
    return { total, approved, pending, rejected };
  }, [applications]);

  function canWithdraw(app: LeaveApplication): boolean {
    const appLogs = logsByApp[app.id] ?? [];
    return app.status === 'PENDING' && appLogs.length === 0;
  }

  async function handleConfirmWithdraw() {
    if (!withdrawTarget) return;
    setIsWithdrawing(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('leave_applications')
        .delete()
        .eq('id', withdrawTarget.id);

      if (error) throw error;

      setApplications((prev) => prev.filter((a) => a.id !== withdrawTarget.id));
      toast.success(
        language === 'hi' ? 'आवेदन वापस लिया गया' : 'Application withdrawn',
        language === 'hi'
          ? 'लंबित अवकाश आवेदन सफलतापूर्वक हटा दिया गया।'
          : 'Your pending leave application has been deleted.'
      );
      setWithdrawTarget(null);
    } catch (err) {
      toast.error(
        language === 'hi' ? 'आवेदन वापस नहीं लिया जा सका' : 'Withdraw failed',
        err instanceof Error
          ? err.message
          : 'Application may have already received an authority action.'
      );
    } finally {
      setIsWithdrawing(false);
    }
  }

  async function handleConfirmCancelApproved(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!cancelTarget) return;
    setIsCancelling(true);
    try {
      const supabase = createClient();
      const { data: updatedApp, error } = await supabase.rpc('cancel_approved_leave', {
        p_application_id: cancelTarget.id,
        p_reason: cancelReason.trim() || null,
      });
      if (error) throw error;

      const updatedRow = (updatedApp ?? {
        ...cancelTarget,
        status: 'CANCELLED',
      }) as LeaveApplication;
      setApplications((prev) =>
        prev.map((a) => (a.id === cancelTarget.id ? updatedRow : a))
      );
      toast.success(
        language === 'hi' ? 'स्वीकृत अवकाश निरस्त' : 'Approved leave cancelled',
        language === 'hi'
          ? 'रवानगी से पूर्व अवकाश सफलतापूर्वक निरस्त किया गया।'
          : 'Your sanctioned leave was cancelled before departure.'
      );
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      toast.error(
        language === 'hi' ? 'निरस्त करने में त्रुटि' : 'Cancellation failed',
        err instanceof Error ? err.message : 'Unable to cancel leave.'
      );
    } finally {
      setIsCancelling(false);
    }
  }

  function getSeatLabel(seatId: string | null): string {
    if (!seatId) return '—';
    const seat = seatsById[seatId];
    if (!seat) return '—';
    return language === 'hi' ? seat.title_hi : seat.title_en;
  }

  const trackingSteps = useMemo(() => {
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
  }, [trackingApp, routingByUnitId, logsByApp, seatsById]);

  if (!profile) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <History className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'मेरा अवकाश इतिहास' : 'My Leave History'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'अपने सभी अवकाश आवेदनों की लाइव स्थिति एवं ट्रैकिंग देखें'
                : 'Track live routing status, officer remarks, and approval audit logs'}
            </p>
          </div>
        </div>

        <Link
          href="/applicant/apply"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C]"
        >
          <FilePlus2 className="h-4 w-4" />
          <span>{language === 'hi' ? 'नया आवेदन' : 'Apply for Leave'}</span>
        </Link>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">
            {language === 'hi' ? 'कुल आवेदन' : 'Total Applied'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">{summary.total}</p>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-emerald-700">
            {language === 'hi' ? 'स्वीकृत' : 'Approved'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-emerald-700">
            {summary.approved}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200/80 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-amber-700">
            {language === 'hi' ? 'लंबित' : 'Pending'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-amber-700">
            {summary.pending}
          </p>
        </div>

        <div className="rounded-2xl border border-red-200/80 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-red-700">
            {language === 'hi' ? 'अस्वीकृत' : 'Rejected'}
          </p>
          <p className="mt-1.5 text-2xl font-bold text-red-700">
            {summary.rejected}
          </p>
        </div>
      </div>

      {/* Applications List */}
      {isLoading ? (
        <TableSkeleton rows={5} columns={6} />
      ) : applications.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <History className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'अभी तक कोई अवकाश आवेदन नहीं है'
              : 'No leave applications yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {language === 'hi'
              ? 'नया अवकाश आवेदन करने के लिए ऊपर "नया आवेदन" बटन पर क्लिक करें।'
              : 'Click "Apply for Leave" above to submit your first application.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'आवेदन आईडी' : 'Application ID'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'प्रकार' : 'Leave Type'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'तिथियाँ' : 'Dates'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'आवेदित / अनुशंसित' : 'Applied / Rec.'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'वर्तमान अधिकारी सीट' : 'Current Seat'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'स्थिति' : 'Status'}
                  </th>
                  <th className="px-4 py-3.5 text-right">
                    {language === 'hi' ? 'कार्रवाई' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {applications.map((app) => {
                  const refId = `#${app.id.slice(0, 8).toUpperCase()}`;
                  const withdrawable = canWithdraw(app);
                  const pendingInfo =
                    app.status === 'PENDING'
                      ? getPendingDuration(app.stage_received_at, nowMs, language)
                      : null;

                  return (
                    <tr key={app.id} className="transition-colors hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        <span className="font-mono text-xs font-semibold text-slate-800">
                          {refId}
                        </span>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {formatTimestampIst(app.created_at, language)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800">
                          {app.leave_type}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        {formatDisplayDate(app.start_date, language)}
                        <span className="mx-1 text-slate-400">–</span>
                        {formatDisplayDate(app.end_date, language)}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span className="font-semibold text-slate-900">
                          {app.applied_days}d
                        </span>
                        <span className="mx-1 text-slate-400">/</span>
                        <span
                          className={`font-semibold ${
                            app.current_recommended_days < app.applied_days
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {app.current_recommended_days}d
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        {app.status === 'PENDING' ? (
                          <div>
                            <p className="font-medium text-slate-900">
                              {getSeatLabel(app.current_seat_id)}
                            </p>
                            {pendingInfo && (
                              <p
                                className={`mt-0.5 text-[11px] ${
                                  pendingInfo.isOver24h
                                    ? 'font-semibold text-amber-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {pendingInfo.label}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">
                            {getSeatLabel(app.current_seat_id)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            STATUS_BADGE_STYLES[app.status]
                          }`}
                        >
                          {app.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setTrackingApp(app)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 py-1.5 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#0F2744]/10"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>
                              {language === 'hi' ? 'फ़ाइल ट्रैक करें' : 'Track File'}
                            </span>
                          </button>

                          {['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                            app.status
                          ) && (
                            <button
                              type="button"
                              onClick={() => setPassAppId(app.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi'
                                  ? 'अवकाश प्रमाण-पत्र'
                                  : 'Leave Pass'}
                              </span>
                            </button>
                          )}

                          {withdrawable && (
                            <button
                              type="button"
                              onClick={() => setWithdrawTarget(app)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi' ? 'वापस लें' : 'Withdraw'}
                              </span>
                            </button>
                          )}

                          {app.status === 'APPROVED' && !app.departed_at && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(app);
                                setCancelReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi' ? 'अवकाश निरस्त' : 'Cancel Leave'}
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
      )}

      {/* Track File Modal */}
      <Modal
        open={Boolean(trackingApp)}
        onClose={() => setTrackingApp(null)}
        title={
          trackingApp
            ? `${language === 'hi' ? 'फ़ाइल ट्रैकिंग' : 'Track Application'} #${trackingApp.id
                .slice(0, 8)
                .toUpperCase()}`
            : ''
        }
        subtitle={
          trackingApp
            ? `${LEAVE_TYPE_NAMES[trackingApp.leave_type][language]} · ${formatDisplayDate(
                trackingApp.start_date,
                language
              )} – ${formatDisplayDate(trackingApp.end_date, language)}`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {trackingApp && (
          <div className="space-y-6">
            {/* Application Overview Banner */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'स्थिति' : 'Status'}
                </p>
                <span
                  className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    STATUS_BADGE_STYLES[trackingApp.status]
                  }`}
                >
                  {trackingApp.status}
                </span>
              </div>
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'आवेदित दिन' : 'Applied Days'}
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  {trackingApp.applied_days}
                </p>
              </div>
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'अनुशंसित दिन' : 'Recommended'}
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  {trackingApp.current_recommended_days}
                </p>
              </div>
              <div>
                <p className="text-slate-500">
                  {language === 'hi' ? 'वर्तमान स्तर' : 'Stage'}
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  Level {trackingApp.current_stage}
                </p>
              </div>
            </div>

            {trackingApp.attachment_path && (
              <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 text-xs">
                <span className="truncate font-medium text-indigo-900">
                  {trackingApp.attachment_name || 'Supporting Document'}
                </span>
                <AttachmentViewButton
                  attachmentPath={trackingApp.attachment_path}
                  attachmentName={trackingApp.attachment_name}
                  compact
                />
              </div>
            )}

            {/* Schedule Timestamps */}
            {(trackingApp.departure_eligible_at || trackingApp.return_deadline_at) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {trackingApp.departure_eligible_at && (
                  <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                    <p className="font-semibold text-slate-500">
                      रवानगी पात्रता / Departure Eligible
                    </p>
                    <p className="mt-0.5 font-medium text-emerald-700">
                      {formatTimestampIst(trackingApp.departure_eligible_at, language)}
                    </p>
                  </div>
                )}
                {trackingApp.return_deadline_at && (
                  <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                    <p className="font-semibold text-slate-500">
                      आमद अंतिम समय-सीमा / Return Deadline
                    </p>
                    <p className="mt-0.5 font-medium text-amber-700">
                      {formatTimestampIst(trackingApp.return_deadline_at, language)}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Visual Vertical Routing Stepper */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {language === 'hi'
                  ? 'अधिकारी अनुमोदन श्रृंखला (Routing Stepper)'
                  : 'Authority Routing Chain'}
              </h3>

              {trackingSteps.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  {language === 'hi'
                    ? 'रूटिंग विवरण उपलब्ध नहीं है।'
                    : 'Routing details unavailable for this unit.'}
                </p>
              ) : (
                <ol className="mt-3 space-y-3">
                  {trackingSteps.map((step, index) => {
                    const seatTitle = step.seat
                      ? language === 'hi'
                        ? step.seat.title_hi
                        : step.seat.title_en
                      : getSeatLabel(step.seatId);

                    const durationInfo = step.isCurrent
                      ? getPendingDuration(
                          trackingApp.stage_received_at,
                          nowMs,
                          language
                        )
                      : null;

                    const isRejectedHere =
                      trackingApp.status === 'REJECTED' &&
                      (step.matchingLog?.action === 'REJECT' ||
                        trackingApp.current_seat_id === step.seatId);

                    return (
                      <li key={step.seatId} className="relative flex gap-3.5">
                        {index < trackingSteps.length - 1 && (
                          <span
                            className="absolute top-7 left-3.5 -bottom-3 w-px bg-slate-200"
                            aria-hidden="true"
                          />
                        )}

                        <div
                          className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                            isRejectedHere
                              ? 'border-red-300 bg-red-50 text-red-700'
                              : step.isCurrent
                                ? 'border-[#0F2744] bg-[#0F2744] text-white ring-4 ring-[#0F2744]/10'
                                : step.isPassed
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-white text-slate-400'
                          }`}
                        >
                          {isRejectedHere ? (
                            <XCircle className="h-4 w-4" />
                          ) : step.isPassed && !step.isCurrent ? (
                            <CheckCircle2 className="h-4 w-4" />
                          ) : (
                            step.stage
                          )}
                        </div>

                        <div
                          className={`flex-1 rounded-xl border px-3.5 py-2.5 text-xs ${
                            step.isCurrent
                              ? 'border-[#0F2744]/30 bg-[#0F2744]/[0.03]'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-slate-900">
                                {seatTitle}
                              </span>{' '}
                              {step.seat && (
                                <span className="font-mono text-[11px] text-slate-400">
                                  ({step.seat.seat_code})
                                </span>
                              )}
                            </div>

                            {step.isCurrent && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                <Clock className="h-3 w-3" />
                                {language === 'hi' ? 'फ़ाइल यहाँ लंबित' : 'Holding File'}
                              </span>
                            )}
                          </div>

                          {durationInfo && (
                            <p
                              className={`mt-1 text-[11px] ${
                                durationInfo.isOver24h
                                  ? 'font-semibold text-amber-700'
                                  : 'text-slate-600'
                              }`}
                            >
                              {durationInfo.label} (
                              {formatTimestampIst(trackingApp.stage_received_at, language)})
                            </p>
                          )}

                          {step.matchingLog && (
                            <p className="mt-1 text-[11px] text-slate-500">
                              {step.matchingLog.actor_name} ·{' '}
                              <span className="font-semibold">
                                {step.matchingLog.action}
                              </span>{' '}
                              ({formatTimestampIst(step.matchingLog.created_at, language)})
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {/* Full Approval Audit Trail */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {language === 'hi'
                  ? 'कार्यवाही विवरण (Approval Logs)'
                  : 'Approval Audit Trail'}
              </h3>

              {(logsByApp[trackingApp.id] ?? []).length === 0 ? (
                <div className="mt-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-4 text-center text-xs text-slate-500">
                  {language === 'hi'
                    ? 'अभी तक किसी अधिकारी द्वारा कोई कार्यवाही दर्ज नहीं हुई है।'
                    : 'No officer actions recorded yet. Awaiting initial review.'}
                </div>
              ) : (
                <div className="mt-2.5 space-y-2.5">
                  {(logsByApp[trackingApp.id] ?? []).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {log.actor_name}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-600">
                            {getSeatLabel(log.actor_seat_id)}
                          </span>
                        </div>
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                            ACTION_BADGE_STYLES[log.action]
                          }`}
                        >
                          {log.action}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>
                          {log.days_recommended !== null
                            ? `${
                                language === 'hi'
                                  ? 'अनुशंसित दिन:'
                                  : 'Days recommended:'
                              } ${log.days_recommended}`
                            : ''}
                        </span>
                        <span>{formatTimestampIst(log.created_at, language)}</span>
                      </div>

                      {log.remarks && (
                        <p className="mt-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-slate-700">
                          {log.remarks}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Withdraw Confirmation Modal */}
      <Modal
        open={Boolean(withdrawTarget)}
        onClose={() => !isWithdrawing && setWithdrawTarget(null)}
        title={
          language === 'hi'
            ? 'अवकाश आवेदन वापस लें?'
            : 'Withdraw Leave Application?'
        }
        subtitle={
          withdrawTarget
            ? `#${withdrawTarget.id.slice(0, 8).toUpperCase()} · ${
                withdrawTarget.leave_type
              } (${formatDisplayDate(withdrawTarget.start_date, language)})`
            : undefined
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <p>
              {language === 'hi'
                ? 'यह लंबित आवेदन स्थायी रूप से हटा दिया जाएगा। यदि किसी अधिकारी ने कार्यवाही शुरू कर दी है, तो आवेदन वापस नहीं लिया जा सकेगा।'
                : 'This pending application will be permanently deleted. Once an authority logs an action, withdrawal is no longer permitted.'}
            </p>
          </div>

          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isWithdrawing}
              onClick={() => setWithdrawTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={isWithdrawing}
              onClick={handleConfirmWithdraw}
              className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-70"
            >
              {isWithdrawing && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'हाँ, वापस लें' : 'Confirm Withdraw'}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Cancel Approved Leave Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => !isCancelling && setCancelTarget(null)}
        title={
          language === 'hi'
            ? 'स्वीकृत अवकाश निरस्त करें?'
            : 'Cancel Approved Leave?'
        }
        subtitle={
          cancelTarget
            ? `#${cancelTarget.id.slice(0, 8).toUpperCase()} · ${cancelTarget.leave_type} (${formatDisplayDate(cancelTarget.start_date, language)})`
            : undefined
        }
      >
        <form onSubmit={handleConfirmCancelApproved} className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <p>
              {language === 'hi'
                ? 'रवानगी (GD Departure) से पूर्व स्वीकृत अवकाश निरस्त होने पर यह स्वतः निष्क्रिय (CANCELLED) हो जाएगा।'
                : 'Cancelling an approved leave before GD departure marks it CANCELLED and frees you to apply again later.'}
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'निरस्त करने का कारण (वैकल्पिक)' : 'Cancellation Reason (Optional)'}
            </label>
            <textarea
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'उदा. पारिवारिक कार्यक्रम स्थगित होने के कारण...'
                  : 'e.g. Personal plans changed...'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isCancelling}
              onClick={() => setCancelTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'बंद करें' : 'Keep Leave'}
            </button>
            <button
              type="submit"
              disabled={isCancelling}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-70"
            >
              {isCancelling && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'हाँ, निरस्त करें' : 'Confirm Cancel'}</span>
            </button>
          </div>
        </form>
      </Modal>

      <LeavePassModal
        applicationId={passAppId}
        onClose={() => setPassAppId(null)}
      />
    </div>
  );
}
