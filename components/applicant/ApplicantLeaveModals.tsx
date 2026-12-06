'use client';

import React, { useMemo } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import {
  formatDisplayDate,
  formatTimestampIst,
  getPendingDuration,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type { Language } from '@/lib/i18n/translations';
import type { ApprovalLog, LeaveApplication, RoutingMatrix } from '@/types/database';
import {
  ACTION_BADGE_STYLES,
  buildApplicantTrackingSteps,
  getApplicantSeatLabel,
  type SeatSummary,
  STATUS_BADGE_STYLES,
} from '@/components/applicant/applicant-leave-utils';

interface ApplicantLeaveModalsProps {
  language: Language;
  nowMs: number;
  seatsById: Record<string, SeatSummary>;
  routingByUnitId: Record<string, RoutingMatrix>;
  logsByApp: Record<string, ApprovalLog[]>;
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
}

export function ApplicantLeaveModals({
  language,
  nowMs,
  seatsById,
  routingByUnitId,
  logsByApp,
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
}: ApplicantLeaveModalsProps) {
  const trackingSteps = useMemo(
    () =>
      buildApplicantTrackingSteps(
        trackingApp,
        routingByUnitId,
        logsByApp,
        seatsById
      ),
    [trackingApp, routingByUnitId, logsByApp, seatsById]
  );

  return (
    <>
      {/* Track File / View Journey Modal */}
      <Modal
        open={Boolean(trackingApp)}
        onClose={onCloseTracking}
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
            {(trackingApp.departure_eligible_at ||
              trackingApp.return_deadline_at) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {trackingApp.departure_eligible_at && (
                  <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                    <p className="font-semibold text-slate-500">
                      रवानगी पात्रता / Departure Eligible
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
                      : getApplicantSeatLabel(seatsById, step.seatId, language);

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
                              {formatTimestampIst(
                                trackingApp.stage_received_at,
                                language
                              )}
                              )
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
                            {getApplicantSeatLabel(
                              seatsById,
                              log.actor_seat_id,
                              language
                            )}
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
