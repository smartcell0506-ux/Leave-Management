'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  MapPin,
  Phone,
  PlaneTakeoff,
  Printer,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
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
} from '@/components/applicant/applicant-leave-utils';
import { formatDisplayDate, formatTimestampIst } from '@/lib/leave-schedule';
import type { Language } from '@/lib/i18n/translations';
import type {
  ApprovalLog,
  LeaveApplication,
  LeaveRule,
  RoutingMatrix,
} from '@/types/database';

interface ActiveLeaveTrackerCardProps {
  application: LeaveApplication;
  logs: ApprovalLog[];
  seatsById: Record<string, SeatSummary>;
  routing?: RoutingMatrix | null;
  rules: LeaveRule[];
  nowMs: number;
  language: Language;
  isMinisterial?: boolean;
  onOpenPass: (applicationId: string) => void;
  onRequestWithdraw: (application: LeaveApplication) => void;
  onRequestCancel: (application: LeaveApplication) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

const LIVE_STATUS_LABELS: Record<
  'PENDING' | 'APPROVED' | 'DEPARTED' | 'OVERSTAY',
  {
    en: string;
    hi: string;
    pillClass: string;
    cardBorderClass: string;
  }
> = {
  PENDING: {
    en: 'Pending',
    hi: 'विचाराधीन',
    pillClass: 'border-amber-300 bg-amber-50 text-amber-800',
    cardBorderClass: 'border-amber-300',
  },
  APPROVED: {
    en: 'Approved',
    hi: 'स्वीकृत',
    pillClass: 'border-emerald-300 bg-emerald-50 text-emerald-700',
    cardBorderClass: 'border-emerald-300',
  },
  DEPARTED: {
    en: 'On Leave',
    hi: 'अवकाश पर',
    pillClass: 'border-sky-300 bg-sky-50 text-sky-700',
    cardBorderClass: 'border-sky-300',
  },
  OVERSTAY: {
    en: 'Overstay',
    hi: 'ओवरस्टे',
    pillClass: 'border-rose-400 bg-rose-50 text-rose-800',
    cardBorderClass: 'border-rose-400',
  },
};

export function ActiveLeaveTrackerCard({
  application,
  logs,
  seatsById,
  routing,
  rules,
  nowMs,
  language,
  isMinisterial = false,
  onOpenPass,
  onRequestWithdraw,
  onRequestCancel,
  onRefresh,
  isRefreshing = false,
}: ActiveLeaveTrackerCardProps) {
  const [isTimelineExpanded, setIsTimelineExpanded] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const refCode = `#${application.id.slice(0, 8).toUpperCase()}`;

  function handleCopyRef() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(refCode);
      setCopiedRef(true);
      window.setTimeout(() => setCopiedRef(false), 1800);
    }
  }

  const steps = useMemo(
    () =>
      buildLiveProgressSteps({
        app: application,
        routing,
        logs,
        seatsById,
        rules,
        language,
        isMinisterial,
      }),
    [application, routing, logs, seatsById, rules, language, isMinisterial]
  );

  const statusMeta =
    LIVE_STATUS_LABELS[
      application.status as 'PENDING' | 'APPROVED' | 'DEPARTED' | 'OVERSTAY'
    ] ?? LIVE_STATUS_LABELS.PENDING;

  const daysCount = application.current_recommended_days || application.applied_days;
  const seatTitle = getApplicantSeatLabel(
    seatsById,
    application.current_seat_id,
    language
  );
  const pendingSince = formatPendingSinceLabel(
    application.stage_received_at,
    nowMs,
    language
  );
  const returnDeadlineLabel = application.return_deadline_at
    ? formatTimestampIst(application.return_deadline_at, language)
    : formatDisplayDate(application.end_date, language);

  const canPrintPass = ['APPROVED', 'DEPARTED', 'OVERSTAY'].includes(
    application.status
  );
  const withdrawable = canWithdrawApplication(application, {
    [application.id]: logs,
  });
  const cancellableApproved =
    application.status === 'APPROVED' && !application.departed_at;
  const showCancelButton =
    application.status === 'PENDING' || application.status === 'APPROVED';

  return (
    <section
      aria-label={
        language === 'hi'
          ? 'सक्रिय अवकाश लाइव स्थिति ट्रैकर'
          : 'Active Leave Live Status Tracker'
      }
      className={`rounded-2xl border-2 bg-white p-5 shadow-sm sm:p-6 ${statusMeta.cardBorderClass}`}
    >
      {/* Card Header */}
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 py-1 text-xs font-bold text-[#0F2744]">
            {application.leave_type} · {daysCount}{' '}
            {language === 'hi' ? 'दिन' : daysCount === 1 ? 'Day' : 'Days'}
          </span>

          <span className="text-sm font-semibold text-slate-900">
            {formatDisplayDate(application.start_date, language)}
            <span className="mx-1.5 text-slate-400">–</span>
            {formatDisplayDate(application.end_date, language)}
          </span>

          <button
            type="button"
            onClick={handleCopyRef}
            title={language === 'hi' ? 'रेफ आईडी कॉपी करें' : 'Copy Ref ID'}
            className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900"
          >
            <span>{refCode}</span>
            {copiedRef ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3 opacity-60" />
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${statusMeta.pillClass}`}
          >
            <span className="h-2 w-2 rounded-full bg-current" />
            <span>{language === 'hi' ? statusMeta.hi : statusMeta.en}</span>
          </span>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:border-[#0F2744]/30 hover:bg-slate-50 hover:text-[#0F2744] disabled:opacity-60 sm:h-8 sm:min-h-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live "Currently At" Banner */}
      <div className="mt-4">
        {application.status === 'PENDING' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-950 sm:items-center">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 sm:mt-0" />
            <span>
              {language === 'hi'
                ? `${seatTitle} के पास विचाराधीन · ${pendingSince}`
                : `Pending with ${seatTitle} · ${pendingSince}`}
            </span>
          </div>
        )}

        {application.status === 'APPROVED' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs font-medium text-emerald-950 sm:items-center">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 sm:mt-0" />
            <span>
              {isMinisterial
                ? language === 'hi'
                  ? `अवकाश स्वीकृत (${formatDisplayDate(application.start_date, 'hi')} को सुबह स्वतः प्रारंभ — बिना जीडी)`
                  : `Leave Approved (Auto-starts morning of ${formatDisplayDate(application.start_date, 'en')} — Non-GD)`
                : language === 'hi'
                  ? 'रवानगी के लिए मुंशी जीडी डेस्क पर संपर्क करें'
                  : 'Visit Unit Munshi GD Desk for departure (Ravanagi)'}
            </span>
          </div>
        )}

        {application.status === 'DEPARTED' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-3 text-xs font-medium text-sky-950 sm:items-center">
            <PlaneTakeoff className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 sm:mt-0" />
            <span>
              {isMinisterial
                ? language === 'hi'
                  ? `अवकाश पर (${formatDisplayDate(application.end_date, 'hi')} की समाप्ति के बाद ड्यूटी पर स्वतः आमद)`
                  : `On Leave (Auto-returns to duty after ${formatDisplayDate(application.end_date, 'en')})`
                : language === 'hi'
                  ? `आमद अंतिम समय-सीमा: ${returnDeadlineLabel}`
                  : `Return Deadline: ${returnDeadlineLabel}`}
            </span>
          </div>
        )}

        {application.status === 'OVERSTAY' && !isMinisterial && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 sm:items-center">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 sm:mt-0" />
            <span>
              {language === 'hi'
                ? `आमद समय-सीमा (${returnDeadlineLabel}) पार। तुरंत मुंशी जीडी डेस्क पर आमद दर्ज कराएं।`
                : `Past Return Deadline (${returnDeadlineLabel}). Report to Munshi GD Desk immediately.`}
            </span>
          </div>
        )}
      </div>

      {/* Horizontal (Desktop) / Vertical (Mobile) Step-by-Step Progress Bar */}
      <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50/60 p-4 sm:p-5">
        <LeaveLiveStepper steps={steps} />
      </div>

      {/* Action Buttons */}
      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => setIsTimelineExpanded((prev) => !prev)}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0 sm:w-auto"
          >
            {isTimelineExpanded ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
            <span>
              {language === 'hi'
                ? isTimelineExpanded
                  ? 'विवरण छुपाएं'
                  : 'पूरा टाइमलाइन विवरण देखें'
                : isTimelineExpanded
                  ? 'Hide Timeline'
                  : 'View Full Timeline'}
            </span>
            {logs.length > 0 && (
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                {logs.length}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={!canPrintPass}
            title={
              !canPrintPass
                ? language === 'hi'
                  ? 'स्वीकृति के बाद अवकाश पास सक्रिय होगा'
                  : 'Leave Pass activates once approved'
                : undefined
            }
            onClick={() => canPrintPass && onOpenPass(application.id)}
            className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 sm:w-auto ${
              canPrintPass
                ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'cursor-not-allowed border border-slate-200 bg-slate-50 text-slate-400'
            }`}
          >
            <Printer className="h-4 w-4" />
            <span>
              {language === 'hi' ? 'अवकाश पास (PDF)' : 'Leave Pass (PDF)'}
            </span>
          </button>
        </div>

        {showCancelButton && (
          <div className="w-full sm:w-auto">
            {withdrawable ? (
              <button
                type="button"
                onClick={() => onRequestWithdraw(application)}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-red-200 bg-white px-3.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 sm:h-9 sm:min-h-0 sm:w-auto"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {language === 'hi' ? 'अवकाश रद्द करें' : 'Cancel Leave'}
                </span>
              </button>
            ) : cancellableApproved ? (
              <button
                type="button"
                onClick={() => onRequestCancel(application)}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 sm:h-9 sm:min-h-0 sm:w-auto"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>
                  {language === 'hi' ? 'अवकाश निरस्त करें' : 'Cancel Leave'}
                </span>
              </button>
            ) : (
              <span className="inline-flex min-h-[40px] w-full cursor-not-allowed items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-slate-50 px-3 text-[11px] font-medium text-slate-500 sm:h-9 sm:min-h-0 sm:w-auto">
                <XCircle className="h-3.5 w-3.5" />
                <span>
                  {language === 'hi' ? 'समीक्षा में (लॉक)' : 'In Review (Locked)'}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Expandable Full Timeline Panel */}
      {isTimelineExpanded && (
        <div className="mt-5 space-y-4 border-t border-slate-100 pt-4">
          {(application.gd_departure_no ||
            application.gd_return_no ||
            application.leave_address ||
            application.contact_mobile) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-700">
              {application.gd_departure_no && (
                <span className="font-mono font-semibold text-slate-800">
                  Dep GD: {application.gd_departure_no}
                </span>
              )}
              {application.gd_return_no && (
                <span className="font-mono font-semibold text-emerald-800">
                  Ret GD: {application.gd_return_no}
                </span>
              )}
              {application.leave_address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                  <span>{application.leave_address}</span>
                </span>
              )}
              {application.contact_mobile && (
                <span className="inline-flex items-center gap-1 font-mono">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  <span>{application.contact_mobile}</span>
                </span>
              )}
            </div>
          )}

          {(application.departure_eligible_at ||
            application.return_deadline_at ||
            application.attachment_path) && (
            <div className="grid gap-3 sm:grid-cols-3">
              {application.departure_eligible_at && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                  <p className="font-semibold text-slate-500">
                    {isMinisterial
                      ? language === 'hi'
                        ? 'अवकाश प्रारंभ (IST) · बिना जीडी'
                        : 'Leave Starts (IST) · Non-GD'
                      : language === 'hi'
                        ? 'रवानगी पात्रता (IST)'
                        : 'Departure Eligible (IST)'}
                  </p>
                  <p className="mt-0.5 font-medium text-emerald-700">
                    {isMinisterial
                      ? `${formatDisplayDate(application.start_date, language)}, ${language === 'hi' ? 'सुबह' : 'Morning'}`
                      : formatTimestampIst(application.departure_eligible_at, language)}
                  </p>
                </div>
              )}

              {application.return_deadline_at && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                  <p className="font-semibold text-slate-500">
                    {isMinisterial
                      ? language === 'hi'
                        ? 'ड्यूटी पर स्वतः आमद'
                        : 'Auto Duty Return'
                      : language === 'hi'
                        ? 'आमद समय-सीमा (IST)'
                        : 'Return Deadline (IST)'}
                  </p>
                  <p className="mt-0.5 font-medium text-amber-700">
                    {isMinisterial
                      ? formatTimestampIst(application.return_deadline_at, language)
                      : formatTimestampIst(application.return_deadline_at, language)}
                  </p>
                </div>
              )}

              {application.attachment_path && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 text-xs">
                  <span className="truncate font-medium text-indigo-900">
                    {application.attachment_name || 'Document'}
                  </span>
                  <AttachmentViewButton
                    leaveId={application.id}
                    attachmentPath={application.attachment_path}
                    attachmentName={application.attachment_name}
                    compact
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              {language === 'hi'
                ? 'अधिकारी कार्यवाही एवं टिप्पणी लॉग (IST)'
                : 'Approval & Officer Action Timeline (IST)'}
            </h3>
            <ApprovalLogsTimeline
              application={application}
              logs={logs}
              seatsById={seatsById}
              language={language}
            />
          </div>
        </div>
      )}
    </section>
  );
}
