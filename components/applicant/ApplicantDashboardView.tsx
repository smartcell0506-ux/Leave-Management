'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Clock,
  Eye,
  FilePlus2,
  History,
  LayoutDashboard,
  Printer,
  RefreshCw,
  RotateCcw,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { ActiveLeaveTrackerCard } from '@/components/applicant/ActiveLeaveTrackerCard';
import { ApplicantLeaveModals } from '@/components/applicant/ApplicantLeaveModals';
import {
  cancelApprovedApplication,
  canWithdrawApplication,
  computeAnnualQuotaMetrics,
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

export function ApplicantDashboardView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [trackingApp, setTrackingApp] = useState<LeaveApplication | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<LeaveApplication | null>(
    null
  );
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
    loadErrorTitleEn: 'Failed to load dashboard',
    loadErrorTitleHi: 'डैशबोर्ड लोड करने में त्रुटि',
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

  const quota = useMemo(
    () => computeAnnualQuotaMetrics(applications, rules),
    [applications, rules]
  );

  const recentApplications = useMemo(
    () => applications.slice(0, 15),
    [applications]
  );

  const activeApplication = useMemo(
    () =>
      applications.find((a) =>
        ['PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY'].includes(a.status)
      ) ?? null,
    [applications]
  );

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

  function renderPendingOrApprovedBy(app: LeaveApplication) {
    if (app.status === 'PENDING') {
      const pendingInfo = getPendingDuration(
        app.stage_received_at,
        nowMs,
        language
      );
      return (
        <div>
          <p className="font-medium text-slate-900">
            {getApplicantSeatLabel(seatsById, app.current_seat_id, language)}
          </p>
          <p
            className={`mt-0.5 text-[11px] ${
              pendingInfo.isOver24h
                ? 'font-semibold text-amber-700'
                : 'text-slate-500'
            }`}
          >
            {pendingInfo.label}
          </p>
        </div>
      );
    }

    const appLogs = logsByApp[app.id] ?? [];
    if (['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(app.status)) {
      const approveLog = [...appLogs]
        .reverse()
        .find((l) => l.action === 'APPROVE');
      return (
        <div>
          <p className="font-medium text-emerald-800">
            {approveLog
              ? approveLog.actor_name
              : getApplicantSeatLabel(seatsById, app.current_seat_id, language)}
          </p>
          {approveLog?.actor_seat_id && (
            <p className="mt-0.5 text-[11px] text-slate-500">
              {getApplicantSeatLabel(seatsById, approveLog.actor_seat_id, language)}
            </p>
          )}
        </div>
      );
    }

    if (app.status === 'REJECTED') {
      const rejectLog = [...appLogs]
        .reverse()
        .find((l) => l.action === 'REJECT');
      return (
        <div>
          <p className="font-medium text-red-700">
            {rejectLog
              ? rejectLog.actor_name
              : getApplicantSeatLabel(seatsById, app.current_seat_id, language)}
          </p>
          {rejectLog?.actor_seat_id && (
            <p className="mt-0.5 text-[11px] text-slate-500">
              {getApplicantSeatLabel(seatsById, rejectLog.actor_seat_id, language)}
            </p>
          )}
        </div>
      );
    }

    return (
      <span className="text-slate-400">
        {getApplicantSeatLabel(seatsById, app.current_seat_id, language)}
      </span>
    );
  }

  if (!profile) return null;

  const rankDisplay = profile.rank
    ? language === 'hi'
      ? `${profile.rank.name_hi} (${profile.rank.code})`
      : `${profile.rank.name_en} (${profile.rank.code})`
    : language === 'hi'
      ? 'अनिर्धारित'
      : 'Unassigned';

  const unitDisplay = profile.unit
    ? language === 'hi'
      ? profile.unit.name_hi
      : profile.unit.name_en
    : language === 'hi'
      ? 'अनिर्धारित'
      : 'Unassigned';

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Top Header Bar */}
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-3.5 sm:items-center">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#0F2744]/15 bg-[#0F2744]/5 text-[#0F2744]">
            <LayoutDashboard className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'कार्मिक अवकाश डैशबोर्ड' : 'Personnel Dashboard'}
            </p>
            <h1 className="mt-0.5 text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? `नमस्ते, ${profile.full_name}`
                : `Welcome, ${profile.full_name}`}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              {rankDisplay} · {unitDisplay}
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
            className="inline-flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-10 sm:min-h-0 sm:px-5 sm:text-sm"
          >
            <FilePlus2 className="h-4 w-4" />
            <span className="sm:hidden">
              {language === 'hi' ? '+ आवेदन करें' : '+ Apply Leave'}
            </span>
            <span className="hidden sm:inline">
              {language === 'hi'
                ? '+ अवकाश आवेदन करें'
                : '+ Apply for Leave'}
            </span>
          </Link>
        </div>
      </header>

      {loadError && applications.length === 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
        >
          <span>
            {language === 'hi'
              ? 'डैशबोर्ड लोड करने में त्रुटि: '
              : 'Error loading dashboard: '}
            {loadError}
          </span>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800"
          >
            {language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
          </button>
        </div>
      )}

      {/* Active Leave Live Tracker Card */}
      {!isLoading && activeApplication && (
        <ActiveLeaveTrackerCard
          application={activeApplication}
          logs={logsByApp[activeApplication.id] ?? []}
          seatsById={seatsById}
          routing={
            routingByUnitId[
              activeApplication.routing_unit_id ?? activeApplication.unit_id
            ] ?? null
          }
          rules={rules}
          nowMs={nowMs}
          language={language}
          onRefresh={handleManualRefresh}
          isRefreshing={isRefreshing}
          onOpenPass={(id) => setPassAppId(id)}
          onRequestWithdraw={(app) => setWithdrawTarget(app)}
          onRequestCancel={(app) => {
            setCancelTarget(app);
            setCancelReason('');
          }}
        />
      )}

      {/* User Details & Leave Quota Strip */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        {/* Compact Profile Details Row */}
        <div className="grid grid-cols-2 gap-4 border-b border-slate-100 pb-4 sm:grid-cols-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'पूरा नाम / Full Name' : 'Full Name'}
            </p>
            <p className="mt-0.5 truncate text-sm font-semibold text-slate-900">
              {profile.full_name}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'पीएनओ / PNO Number' : 'PNO Number'}
            </p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-slate-800">
              {profile.pno_number}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'पद / Rank' : 'Rank'}
            </p>
            <p className="mt-0.5 truncate text-sm font-medium text-slate-800">
              {rankDisplay}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'थाना / इकाई' : 'Unit / Thana'}
            </p>
            <p className="mt-0.5 truncate text-sm font-medium text-slate-800">
              {unitDisplay}
            </p>
          </div>
        </div>

        {/* 4 Clean Metric Pills */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[#0F2744]/15 bg-[#0F2744]/[0.03] px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2744]/80">
              {language === 'hi'
                ? `${quota.year} CL उपयोग / शेष`
                : `${quota.year} CL Taken / Remaining`}
            </p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-bold text-[#0F2744]">
                {quota.clTaken}d
              </span>
              <span className="text-xs font-medium text-slate-500">
                /{' '}
                {quota.clRemaining !== null
                  ? `${quota.clRemaining}d ${language === 'hi' ? 'शेष' : 'left'}`
                  : language === 'hi'
                    ? 'असीमित'
                    : 'No cap'}
              </span>
            </div>
            {quota.clPending > 0 && (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                +{quota.clPending}d {language === 'hi' ? 'लंबित' : 'pending'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700">
              {language === 'hi' ? 'EL उपयोग / शेष' : 'EL Taken / Remaining'}
            </p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-bold text-indigo-900">
                {quota.elTaken}d
              </span>
              <span className="text-xs font-medium text-indigo-700/80">
                /{' '}
                {quota.elRemaining !== null
                  ? `${quota.elRemaining}d ${language === 'hi' ? 'शेष' : 'left'}`
                  : language === 'hi'
                    ? 'असीमित'
                    : 'No cap'}
              </span>
            </div>
            {quota.elPending > 0 && (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                +{quota.elPending}d {language === 'hi' ? 'लंबित' : 'pending'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-sky-200/80 bg-sky-50/50 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-700">
              {language === 'hi' ? 'CCL उपयोग / शेष' : 'CCL Taken / Remaining'}
            </p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-bold text-sky-900">
                {quota.cclTaken}d
              </span>
              <span className="text-xs font-medium text-sky-700/80">
                /{' '}
                {quota.cclRemaining !== null
                  ? `${quota.cclRemaining}d ${language === 'hi' ? 'शेष' : 'left'}`
                  : language === 'hi'
                    ? 'असीमित'
                    : 'No cap'}
              </span>
            </div>
            {quota.cclPending > 0 && (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                +{quota.cclPending}d {language === 'hi' ? 'लंबित' : 'pending'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              {language === 'hi' ? 'चिकित्सा उपयोग / शेष' : 'Medical Taken / Rem.'}
            </p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-bold text-emerald-900">
                {quota.medicalTaken}d
              </span>
              <span className="text-xs font-medium text-emerald-700/80">
                /{' '}
                {quota.medicalRemaining !== null
                  ? `${quota.medicalRemaining}d ${language === 'hi' ? 'शेष' : 'left'}`
                  : language === 'hi'
                    ? 'असीमित'
                    : 'No cap'}
              </span>
            </div>
            {quota.medicalPending > 0 && (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                +{quota.medicalPending}d {language === 'hi' ? 'लंबित' : 'pending'}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Active & Recent Leave History Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#0F2744]" />
            <h2 className="text-base font-semibold text-slate-900">
              {language === 'hi'
                ? 'सक्रिय एवं हालिया अवकाश आवेदन'
                : 'Active & Recent Leave History'}
            </h2>
            {!isLoading && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                {applications.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/applicant/profile"
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#0F2744]"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'कोटा नियम देखें' : 'Quota & Rules'}</span>
            </Link>
            <Link
              href="/applicant/history"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2744] hover:underline"
            >
              <span>{language === 'hi' ? 'पूरा इतिहास देखें' : 'Full History'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {isLoading ? (
          <TableSkeleton rows={4} columns={5} />
        ) : applications.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
            <Clock className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {language === 'hi'
                ? 'अभी तक कोई अवकाश आवेदन दर्ज नहीं है'
                : 'No leave applications yet'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {language === 'hi'
                ? 'नया अवकाश आवेदन करने के लिए नीचे दिए गए बटन पर क्लिक करें।'
                : 'Click the button below to submit your first leave request.'}
            </p>
            <Link
              href="/applicant/apply"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              <span>
                {language === 'hi' ? '+ अवकाश आवेदन करें' : '+ Apply for Leave'}
              </span>
            </Link>
          </div>
        ) : (
          <>
            {/* Mobile Card View (< 768px) */}
            <div className="space-y-3 md:hidden">
              {recentApplications.map((app) => {
                const refId = `#${app.id.slice(0, 8).toUpperCase()}`;
                const withdrawable = canWithdrawApplication(app, logsByApp);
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
                          <span className="font-mono text-xs font-medium text-slate-500">
                            {refId}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs font-semibold text-slate-900">
                          {formatDisplayDate(app.start_date, language)} –{' '}
                          {formatDisplayDate(app.end_date, language)} ·{' '}
                          {app.current_recommended_days}{' '}
                          {language === 'hi'
                            ? 'दिन'
                            : app.current_recommended_days === 1
                              ? 'day'
                              : 'days'}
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
                      {renderPendingOrApprovedBy(app)}
                    </div>

                    <div
                      className={`mt-3 grid gap-2 border-t border-slate-100 pt-2.5 ${
                        ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(app.status) ||
                        withdrawable ||
                        (!activeApplication &&
                          ['RETURNED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(
                            app.status
                          ))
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

                      {[
                        'APPROVED',
                        'DEPARTED',
                        'RETURNED',
                        'OVERSTAY',
                      ].includes(app.status) && (
                        <button
                          type="button"
                          onClick={() => setPassAppId(app.id)}
                          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>
                            {language === 'hi' ? 'पास प्रिंट' : 'Print Pass'}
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
                            {language === 'hi' ? 'निरस्त करें' : 'Cancel'}
                          </span>
                        </button>
                      )}

                      {!activeApplication &&
                        ['RETURNED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(
                          app.status
                        ) && (
                          <Link
                            href={`/applicant/apply?leaveType=${encodeURIComponent(app.leave_type)}&days=${app.applied_days}&reason=${encodeURIComponent(app.reason)}${app.leave_address ? `&address=${encodeURIComponent(app.leave_address)}` : ''}`}
                            className={`${app.status === 'RETURNED' ? 'col-span-2 ' : ''}inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100`}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>{language === 'hi' ? 'पुनः आवेदन' : 'Re-apply'}</span>
                          </Link>
                        )}
                    </div>
                  </div>
                );
              })}

              {applications.length > recentApplications.length && (
                <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                  <span>
                    {language === 'hi'
                      ? `नवीनतम ${recentApplications.length} / ${applications.length}`
                      : `Latest ${recentApplications.length} of ${applications.length}`}
                  </span>
                  <Link
                    href="/applicant/history"
                    className="font-semibold text-[#0F2744] hover:underline"
                  >
                    {language === 'hi' ? 'सभी देखें →' : 'View All →'}
                  </Link>
                </div>
              )}
            </div>

            {/* Desktop Table View */}
            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'अवकाश प्रकार' : 'Leave Type'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'तिथियाँ व दिन' : 'Dates & Days'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'स्थिति' : 'Status'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi'
                        ? 'लंबित सीट / स्वीकृतकर्ता'
                        : 'Pending At / Approved By'}
                    </th>
                    <th className="px-4 py-3.5 text-right">
                      {language === 'hi' ? 'त्वरित कार्रवाई' : 'Quick Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentApplications.map((app) => {
                    const refId = `#${app.id.slice(0, 8).toUpperCase()}`;
                    const withdrawable = canWithdrawApplication(app, logsByApp);

                    return (
                      <tr
                        key={app.id}
                        className="transition-colors hover:bg-slate-50/70"
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800">
                              {app.leave_type}
                            </span>
                            <span className="font-mono text-[11px] font-medium text-slate-500">
                              {refId}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-400">
                            {formatTimestampIst(app.created_at, language)}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 text-xs text-slate-700">
                          <p className="font-medium text-slate-900">
                            {formatDisplayDate(app.start_date, language)}
                            <span className="mx-1 text-slate-400">–</span>
                            {formatDisplayDate(app.end_date, language)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {app.current_recommended_days}{' '}
                            {language === 'hi'
                              ? 'दिन'
                              : app.current_recommended_days === 1
                                ? 'day'
                                : 'days'}
                            {app.current_recommended_days !== app.applied_days && (
                              <span className="ml-1 text-amber-700">
                                ({language === 'hi' ? 'आवेदित' : 'applied'}{' '}
                                {app.applied_days}d)
                              </span>
                            )}
                          </p>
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

                        <td className="px-4 py-3.5 text-xs">
                          {renderPendingOrApprovedBy(app)}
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

                            {[
                              'APPROVED',
                              'DEPARTED',
                              'RETURNED',
                              'OVERSTAY',
                            ].includes(app.status) && (
                              <button
                                type="button"
                                onClick={() => setPassAppId(app.id)}
                                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
                              >
                                <Printer className="h-3.5 w-3.5" />
                                <span>
                                  {language === 'hi' ? 'पास प्रिंट' : 'Print Pass'}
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
                                  {language === 'hi' ? 'निरस्त करें' : 'Cancel'}
                                </span>
                              </button>
                            )}

                            {!activeApplication &&
                              ['RETURNED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(
                                app.status
                              ) && (
                                <Link
                                  href={`/applicant/apply?leaveType=${encodeURIComponent(app.leave_type)}&days=${app.applied_days}&reason=${encodeURIComponent(app.reason)}${app.leave_address ? `&address=${encodeURIComponent(app.leave_address)}` : ''}`}
                                  className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  <span>{language === 'hi' ? 'पुनः आवेदन' : 'Re-apply'}</span>
                                </Link>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {applications.length > recentApplications.length && (
              <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
                <span>
                  {language === 'hi'
                    ? `नवीनतम ${recentApplications.length} / ${applications.length} आवेदन प्रदर्शित`
                    : `Showing latest ${recentApplications.length} of ${applications.length} applications`}
                </span>
                <Link
                  href="/applicant/history"
                  className="font-semibold text-[#0F2744] hover:underline"
                >
                  {language === 'hi' ? 'सभी देखें →' : 'View all →'}
                </Link>
              </div>
            )}
          </div>
          </>
        )}
      </section>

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
        onOpenPass={(id) => setPassAppId(id)}
        onRequestWithdraw={(app) => setWithdrawTarget(app)}
        onRequestCancel={(app) => {
          setCancelTarget(app);
          setCancelReason('');
        }}
      />
    </div>
  );
}
