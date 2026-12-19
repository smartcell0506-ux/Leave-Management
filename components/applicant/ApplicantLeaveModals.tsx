'use client';

import React, { useEffect, useMemo } from 'react';
import {
  AlertCircle,
  Clock,
  Loader2,
  MapPin,
  Phone,
  Printer,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';
import {
  ApprovalLogsTimeline,
  LeaveLiveStepper,
} from '@/components/applicant/LeaveLiveStepper';
import {
  buildLiveProgressSteps,
  canWithdrawApplication,
  formatPendingSinceLabel,
  getApplicantSeatLabel,
  type SeatSummary,
  STATUS_BADGE_STYLES,
} from '@/components/applicant/applicant-leave-utils';
import {
  formatDisplayDate,
  formatTimestampIst,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type { Language } from '@/lib/i18n/translations';
import type {
  ApprovalLog,
  LeaveApplication,
  LeaveRule,
  RoutingMatrix,
} from '@/types/database';

interface ApplicantLeaveModalsProps {
  language: Language;
  nowMs: number;
  seatsById: Record<string, SeatSummary>;
  routingByUnitId: Record<string, RoutingMatrix>;
  logsByApp: Record<string, ApprovalLog[]>;
  rules?: LeaveRule[];
  trackingApp: LeaveApplication | null;
  onCloseTracking: () => void;
  withdrawTarget: LeaveApplication | null;
  isWithdrawing: boolean;
  onCloseWithdraw: () => void;
  onConfirmWithdraw: () => void;
  cancelTarget: LeaveApplication | null;
  cancelReason: string;
  onCancelReasonChange: (value: string) => void;
  isCancelling: boolean;
  onCloseCancel: () => void;
  onConfirmCancel: (e: React.FormEvent<HTMLFormElement>) => void;
  passAppId: string | null;
  onClosePass: () => void;
  onOpenPass?: (applicationId: string) => void;
  onRequestWithdraw?: (application: LeaveApplication) => void;
  onRequestCancel?: (application: LeaveApplication) => void;
}

export function ApplicantLeaveModals({
  language,
  nowMs,
  seatsById,
  routingByUnitId,
  logsByApp,
  rules = [],
  trackingApp,
  onCloseTracking,
  withdrawTarget,
  isWithdrawing,
  onCloseWithdraw,
  onConfirmWithdraw,
  cancelTarget,
  cancelReason,
  onCancelReasonChange,
  isCancelling,
  onCloseCancel,
  onConfirmCancel,
  passAppId,
  onClosePass,
  onOpenPass,
  onRequestWithdraw,
  onRequestCancel,
}: ApplicantLeaveModalsProps) {
  useEffect(() => {
    if (!trackingApp) return;
    return registerEscapeHandler(onCloseTracking);
  }, [trackingApp, onCloseTracking]);

  const progressSteps = useMemo(() => {
    if (!trackingApp) return [];
    return buildLiveProgressSteps({
      app: trackingApp,
      routing:
        routingByUnitId[trackingApp.routing_unit_id ?? trackingApp.unit_id] ??
        null,
      logs: logsByApp[trackingApp.id] ?? [],
      seatsById,
      rules,
      language,
    });
  }, [trackingApp, routingByUnitId, logsByApp, seatsById, rules, language]);

  return (
    <>
      {/* Track / Details Slide-Over Drawer */}
      {trackingApp && (
        <div
          className="sp-modal-backdrop fixed inset-0 z-[80] flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label={
            language === 'hi'
              ? 'अवकाश लाइव ट्रैकिंग विवरण'
              : 'Leave Live Tracking Details'
          }
          onClick={onCloseTracking}
        >
          <div
            className="sp-drawer-right flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0F2744]">
                    #{trackingApp.id.slice(0, 8).toUpperCase()}
                  </span>
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      STATUS_BADGE_STYLES[trackingApp.status]
                    }`}
                  >
                    {trackingApp.status}
                  </span>
                </div>
                <h2 className="mt-1 text-base font-semibold text-slate-900 sm:text-lg">
                  {LEAVE_TYPE_NAMES[trackingApp.leave_type][language]}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {formatDisplayDate(trackingApp.start_date, language)} –{' '}
                  {formatDisplayDate(trackingApp.end_date, language)} ·{' '}
                  {trackingApp.current_recommended_days}{' '}
                  {language === 'hi'
                    ? 'दिन'
                    : trackingApp.current_recommended_days === 1
                      ? 'day'
                      : 'days'}
                </p>
              </div>

              <button
                type="button"
                onClick={onCloseTracking}
                aria-label="Close drawer"
                className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-6 overflow-y-auto p-5 sm:p-6">
              {/* Live Current Position Strip */}
              {trackingApp.status === 'PENDING' && (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
                  <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {language === 'hi'
                      ? `वर्तमान स्थिति: ${getApplicantSeatLabel(
                          seatsById,
                          trackingApp.current_seat_id,
                          language
                        )} के पास विचाराधीन · ${formatPendingSinceLabel(
                          trackingApp.stage_received_at,
                          nowMs,
                          language
                        )} से`
                      : `Currently with ${getApplicantSeatLabel(
                          seatsById,
                          trackingApp.current_seat_id,
                          language
                        )} · Pending for ${formatPendingSinceLabel(
                          trackingApp.stage_received_at,
                          nowMs,
                          language
                        )}`}
                  </span>
                </div>
              )}

              {/* Overview Banner */}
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
                    {language === 'hi' ? 'अनुशंसित दिन' : 'Sanctioned / Rec.'}
                  </p>
                  <p
                    className={`mt-1 font-semibold ${
                      trackingApp.current_recommended_days <
                      trackingApp.applied_days
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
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

              {/* Reason Box */}
              <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 space-y-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {language === 'hi' ? 'अवकाश कारण' : 'Reason'}
                  </p>
                  <p className="mt-1 leading-relaxed">{trackingApp.reason}</p>
                </div>
                {(trackingApp.leave_address ||
                  trackingApp.contact_mobile ||
                  trackingApp.gd_departure_no ||
                  trackingApp.gd_return_no) && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                    {trackingApp.gd_departure_no && (
                      <span className="font-mono font-semibold text-slate-800">
                        Dep GD: {trackingApp.gd_departure_no}
                      </span>
                    )}
                    {trackingApp.gd_return_no && (
                      <span className="font-mono font-semibold text-emerald-800">
                        Ret GD: {trackingApp.gd_return_no}
                      </span>
                    )}
                    {trackingApp.leave_address && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3 text-slate-400" />
                        <span>{trackingApp.leave_address}</span>
                      </span>
                    )}
                    {trackingApp.contact_mobile && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="h-3 w-3 text-slate-400" />
                        <span>{trackingApp.contact_mobile}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Step-by-Step Progress Bar */}
              <div>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {language === 'hi'
                    ? 'लाइव चरण-दर-चरण प्रगति (Progress Tracker)'
                    : 'Live Step-by-Step Progress'}
                </h3>
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <LeaveLiveStepper steps={progressSteps} />
                </div>
              </div>

              {/* Schedule Timestamps & Attachment */}
              {(trackingApp.departure_eligible_at ||
                trackingApp.return_deadline_at ||
                trackingApp.attachment_path) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {trackingApp.departure_eligible_at && (
                    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                      <p className="font-semibold text-slate-500">
                        {language === 'hi'
                          ? 'रवानगी पात्रता (IST)'
                          : 'Departure Eligible (IST)'}
                      </p>
                      <p className="mt-0.5 font-medium text-emerald-700">
                        {formatTimestampIst(
                          trackingApp.departure_eligible_at,
                          language
                        )}
                      </p>
                    </div>
                  )}
                  {trackingApp.return_deadline_at && (
                    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                      <p className="font-semibold text-slate-500">
                        {language === 'hi'
                          ? 'आमद अंतिम समय-सीमा (IST)'
                          : 'Return Deadline (IST)'}
                      </p>
                      <p className="mt-0.5 font-medium text-amber-700">
                        {formatTimestampIst(
                          trackingApp.return_deadline_at,
                          language
                        )}
                      </p>
                    </div>
                  )}
                  {trackingApp.attachment_path && (
                    <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 text-xs sm:col-span-2">
                      <span className="truncate font-medium text-indigo-900">
                        {trackingApp.attachment_name || 'Supporting Document'}
                      </span>
                      <AttachmentViewButton
                        leaveId={trackingApp.id}
                        attachmentPath={trackingApp.attachment_path}
                        attachmentName={trackingApp.attachment_name}
                        compact
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Complete Approval Audit Trail */}
              <div>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {language === 'hi'
                    ? 'अधिकारी कार्यवाही एवं टिप्पणी विवरण (Approval Logs)'
                    : 'Complete Approval & Action Timeline'}
                </h3>
                <ApprovalLogsTimeline
                  application={trackingApp}
                  logs={logsByApp[trackingApp.id] ?? []}
                  seatsById={seatsById}
                  language={language}
                />
              </div>
            </div>

            {/* Drawer Footer Actions */}
            {(onOpenPass || onRequestWithdraw || onRequestCancel) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 sm:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenPass &&
                    ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                      trackingApp.status
                    ) && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetId = trackingApp.id;
                          onCloseTracking();
                          onOpenPass(targetId);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'अवकाश पास (PDF)' : 'Leave Pass'}</span>
                      </button>
                    )}

                  {onRequestWithdraw &&
                    canWithdrawApplication(trackingApp, logsByApp) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = trackingApp;
                          onCloseTracking();
                          onRequestWithdraw(target);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'वापस लें' : 'Withdraw'}</span>
                      </button>
                    )}

                  {onRequestCancel &&
                    trackingApp.status === 'APPROVED' &&
                    !trackingApp.departed_at && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = trackingApp;
                          onCloseTracking();
                          onRequestCancel(target);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'अवकाश निरस्त करें' : 'Cancel Leave'}</span>
                      </button>
                    )}
                </div>
                <button
                  type="button"
                  onClick={onCloseTracking}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {language === 'hi' ? 'बंद करें' : 'Close'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Withdraw Confirmation Modal */}
      <Modal
        open={Boolean(withdrawTarget)}
        onClose={() => !isWithdrawing && onCloseWithdraw()}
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
              onClick={onCloseWithdraw}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={isWithdrawing}
              onClick={onConfirmWithdraw}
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
        onClose={() => !isCancelling && onCloseCancel()}
        title={
          language === 'hi'
            ? 'स्वीकृत अवकाश निरस्त करें?'
            : 'Cancel Approved Leave?'
        }
        subtitle={
          cancelTarget
            ? `#${cancelTarget.id.slice(0, 8).toUpperCase()} · ${
                cancelTarget.leave_type
              } (${formatDisplayDate(cancelTarget.start_date, language)})`
            : undefined
        }
      >
        <form onSubmit={onConfirmCancel} className="space-y-4">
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
              {language === 'hi'
                ? 'निरस्त करने का कारण (वैकल्पिक)'
                : 'Cancellation Reason (Optional)'}
            </label>
            <textarea
              rows={2}
              value={cancelReason}
              onChange={(e) => onCancelReasonChange(e.target.value)}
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
              onClick={onCloseCancel}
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

      <LeavePassModal applicationId={passAppId} onClose={onClosePass} />
    </>
  );
}
