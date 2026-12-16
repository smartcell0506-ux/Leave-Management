'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Eye,
  FilePlus2,
  History,
  Printer,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { ApplicantLeaveModals } from '@/components/applicant/ApplicantLeaveModals';
import {
  cancelApprovedApplication,
  canWithdrawApplication,
  getApplicantSeatLabel,
  STATUS_BADGE_STYLES,
  withdrawPendingApplication,
} from '@/components/applicant/applicant-leave-utils';
import { useApplicantLeaveSync } from '@/components/applicant/useApplicantLeaveSync';
import {
  formatDisplayDate,
  formatTimestampIst,
  getPendingDuration,
} from '@/lib/leave-schedule';
import type { LeaveApplication } from '@/types/database';

export function LeaveHistoryView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [trackingApp, setTrackingApp] = useState<LeaveApplication | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<LeaveApplication | null>(null);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<LeaveApplication | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const profileId = profile?.id ?? null;
  const profileRankId = profile?.rank_id ?? null;

  const handleSyncApplications = useCallback((latestApps: LeaveApplication[]) => {
    setTrackingApp((prev) =>
      prev ? latestApps.find((a) => a.id === prev.id) ?? prev : null
    );
  }, []);

  const {
    applications,
    setApplications,
    logsByApp,
    seatsById,
    routingByUnitId,
    rules,
    isLoading,
    isRefreshing,
    loadError,
    handleManualRefresh,
  } = useApplicantLeaveSync({
    profileId,
    profileRankId,
    language,
    loadErrorTitleEn: 'Failed to load leave history',
    loadErrorTitleHi: 'अवकाश इतिहास लोड करने में त्रुटि',
    onSyncApplications: handleSyncApplications,
  });

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'hidden') {
        setNowMs(Date.now());
      }
    };
    const timer = window.setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  const summary = useMemo(() => {
    const total = applications.length;
    const pending = applications.filter((a) => a.status === 'PENDING').length;
    const rejected = applications.filter((a) => a.status === 'REJECTED').length;
    const approved = applications.filter((a) =>
      ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(a.status)
    ).length;
    return { total, approved, pending, rejected };
  }, [applications]);

  async function handleConfirmWithdraw() {
    if (!withdrawTarget) return;
    setIsWithdrawing(true);
    try {
      await withdrawPendingApplication(withdrawTarget.id);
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
      const updatedRow = await cancelApprovedApplication(
        cancelTarget.id,
        cancelReason,
        cancelTarget
      );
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
    return getApplicantSeatLabel(seatsById, seatId, language);
  }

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

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isLoading || isRefreshing}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:border-[#0F2744]/30 hover:bg-slate-50 hover:text-[#0F2744] disabled:opacity-60 sm:h-10 sm:min-h-0 sm:text-sm"
          >
            <RefreshCw
              className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
          </button>

          <Link
            href="/applicant/apply"
            className="inline-flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-10 sm:min-h-0 sm:text-sm"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>{language === 'hi' ? 'नया आवेदन' : 'Apply for Leave'}</span>
          </Link>
        </div>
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
      ) : loadError && applications.length === 0 ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-2xs"
        >
          <p className="text-sm font-semibold text-red-900">
            {language === 'hi'
              ? 'अवकाश इतिहास लोड करने में त्रुटि'
              : 'Unable to Load Leave History'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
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
        <>
          {/* Mobile Card View (< 768px) */}
          <div className="space-y-3 md:hidden">
            {applications.map((app) => {
              const refId = `#${app.id.slice(0, 8).toUpperCase()}`;
              const withdrawable = canWithdrawApplication(app, logsByApp);
              const pendingInfo =
                app.status === 'PENDING'
                  ? getPendingDuration(app.stage_received_at, nowMs, language)
                  : null;

              return (
                <div
                  key={app.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800">
                          {app.leave_type}
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-800">
                          {refId}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-slate-700">
                        {formatDisplayDate(app.start_date, language)} –{' '}
                        {formatDisplayDate(app.end_date, language)} ·{' '}
                        <span className="font-semibold text-slate-900">
                          {app.applied_days}d / {app.current_recommended_days}d
                        </span>
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        STATUS_BADGE_STYLES[app.status]
                      }`}
                    >
                      {app.status}
                    </span>
                  </div>

                  <div className="mt-2.5 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                    <p className="font-medium text-slate-800">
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

                  <div
                    className={`mt-3 grid gap-2 border-t border-slate-100 pt-2.5 ${
                      ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(app.status) ||
                      withdrawable
                        ? 'grid-cols-2'
                        : 'grid-cols-1'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setTrackingApp(app)}
                      className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#0F2744]/20 bg-[#0F2744]/5 px-3 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#0F2744]/10 ${
                        app.status === 'APPROVED' && !app.departed_at ? 'col-span-2' : ''
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>
                        {language === 'hi' ? 'ट्रैक / विवरण' : 'Track / Details'}
                      </span>
                    </button>

                    {['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                      app.status
                    ) && (
                      <button
                        type="button"
                        onClick={() => setPassAppId(app.id)}
                        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>
                          {language === 'hi' ? 'अवकाश प्रमाण-पत्र' : 'Leave Pass'}
                        </span>
                      </button>
                    )}

                    {withdrawable && (
                      <button
                        type="button"
                        onClick={() => setWithdrawTarget(app)}
                        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-red-200 bg-white px-3 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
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
                        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>
                          {language === 'hi' ? 'अवकाश निरस्त' : 'Cancel Leave'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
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
                  const withdrawable = canWithdrawApplication(app, logsByApp);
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
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setTrackingApp(app)}
                            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#0F2744]/10"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>
                              {language === 'hi'
                                ? 'ट्रैक / विवरण'
                                : 'Track / Details'}
                            </span>
                          </button>

                          {['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                            app.status
                          ) && (
                            <button
                              type="button"
                              onClick={() => setPassAppId(app.id)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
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
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-red-200 bg-white px-2.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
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
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100"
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
        </>
      )}

      <ApplicantLeaveModals
        language={language}
        nowMs={nowMs}
        seatsById={seatsById}
        routingByUnitId={routingByUnitId}
        logsByApp={logsByApp}
        rules={rules}
        trackingApp={trackingApp}
        onCloseTracking={() => setTrackingApp(null)}
        withdrawTarget={withdrawTarget}
        isWithdrawing={isWithdrawing}
        onCloseWithdraw={() => setWithdrawTarget(null)}
        onConfirmWithdraw={handleConfirmWithdraw}
        cancelTarget={cancelTarget}
        cancelReason={cancelReason}
        onCancelReasonChange={setCancelReason}
        isCancelling={isCancelling}
        onCloseCancel={() => setCancelTarget(null)}
        onConfirmCancel={handleConfirmCancelApproved}
        passAppId={passAppId}
        onClosePass={() => setPassAppId(null)}
      />
    </div>
  );
}
