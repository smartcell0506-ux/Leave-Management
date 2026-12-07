'use client';

import React from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Minus,
  X,
} from 'lucide-react';
import { formatTimestampIst } from '@/lib/leave-schedule';
import type { Language } from '@/lib/i18n/translations';
import type { ApprovalLog, LeaveApplication } from '@/types/database';
import {
  ACTION_BADGE_STYLES,
  getApplicantSeatLabel,
  type LiveProgressStep,
  type LiveStepStatus,
  type SeatSummary,
} from '@/components/applicant/applicant-leave-utils';

function StepCircle({
  status,
  stepNumber,
}: {
  status: LiveStepStatus;
  stepNumber: number;
}) {
  if (status === 'completed') {
    return (
      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-emerald-500 bg-emerald-500 text-white shadow-2xs">
        <Check className="h-4 w-4 stroke-[2.5]" />
      </span>
    );
  }
  if (status === 'current') {
    return (
      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-sky-600 bg-sky-50 text-sky-700 ring-4 ring-sky-500/20">
        <span
          className="absolute inset-0 animate-ping rounded-full bg-sky-400/30"
          aria-hidden="true"
        />
        <span className="relative h-2.5 w-2.5 rounded-full bg-sky-600" />
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-red-500 bg-red-500 text-white shadow-2xs">
        <X className="h-4 w-4 stroke-[2.5]" />
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-rose-500 bg-rose-500 text-white shadow-2xs">
        <AlertTriangle className="h-4 w-4" />
      </span>
    );
  }
  if (status === 'skipped') {
    return (
      <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-dashed border-slate-300 bg-slate-50 text-slate-400">
        <Minus className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-slate-200 bg-white text-xs font-bold text-slate-400">
      {stepNumber}
    </span>
  );
}

export function LeaveLiveStepper({
  steps,
}: {
  steps: LiveProgressStep[];
}) {
  return (
    <div className="w-full">
      {/* Desktop Horizontal Step-by-Step Progress Bar */}
      <div className="hidden md:flex md:items-start md:justify-between">
        {steps.map((step, idx) => {
          const isLast = idx === steps.length - 1;
          const nextCompleted =
            idx < steps.length - 1 &&
            step.status === 'completed' &&
            steps[idx + 1]?.status !== 'pending' &&
            steps[idx + 1]?.status !== 'skipped';

          return (
            <div
              key={step.key}
              className="relative flex flex-1 flex-col items-center px-1 text-center"
            >
              {/* Left & Right Connector Bars */}
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-4 right-1/2 left-0 h-0.5 -translate-y-1/2 ${
                    step.status === 'completed' ||
                    step.status === 'current' ||
                    step.status === 'rejected' ||
                    step.status === 'warning'
                      ? 'bg-emerald-400'
                      : 'bg-slate-200'
                  }`}
                />
              )}
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`absolute top-4 right-0 left-1/2 h-0.5 -translate-y-1/2 ${
                    nextCompleted ? 'bg-emerald-400' : 'bg-slate-200'
                  }`}
                />
              )}

              <StepCircle status={step.status} stepNumber={idx + 1} />

              <p
                className={`mt-2 text-xs font-semibold leading-snug ${
                  step.status === 'current'
                    ? 'text-sky-800'
                    : step.status === 'rejected' || step.status === 'warning'
                      ? 'text-red-700'
                      : step.status === 'completed'
                        ? 'text-slate-900'
                        : 'text-slate-500'
                }`}
              >
                {step.label}
              </p>

              {step.badgeText && (
                <span className="mt-1 inline-flex rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                  {step.badgeText}
                </span>
              )}

              <p className="mt-0.5 line-clamp-2 max-w-[160px] text-[11px] leading-tight text-slate-500">
                {step.sublabel}
              </p>
            </div>
          );
        })}
      </div>

      {/* Mobile Vertical Stepper */}
      <ol className="space-y-3 md:hidden">
        {steps.map((step, idx) => {
          const isLast = idx === steps.length - 1;
          return (
            <li key={step.key} className="relative flex items-start gap-3">
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`absolute top-8 left-4 -bottom-3 w-0.5 -translate-x-1/2 ${
                    step.status === 'completed' ? 'bg-emerald-400' : 'bg-slate-200'
                  }`}
                />
              )}
              <StepCircle status={step.status} stepNumber={idx + 1} />
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p
                    className={`text-xs font-semibold ${
                      step.status === 'current'
                        ? 'text-sky-800'
                        : step.status === 'rejected' || step.status === 'warning'
                          ? 'text-red-700'
                          : step.status === 'completed'
                            ? 'text-slate-900'
                            : 'text-slate-500'
                    }`}
                  >
                    {step.label}
                  </p>
                  {step.badgeText && (
                    <span className="inline-flex rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      {step.badgeText}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">{step.sublabel}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ApprovalLogsTimeline({
  application,
  logs,
  seatsById,
  language,
}: {
  application: LeaveApplication;
  logs: ApprovalLog[];
  seatsById: Record<string, SeatSummary>;
  language: Language;
}) {
  if (logs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-4 text-center text-xs text-slate-500">
        <Clock className="mx-auto mb-1.5 h-4 w-4 text-slate-400" />
        {language === 'hi'
          ? 'अभी तक किसी अधिकारी द्वारा कोई कार्यवाही दर्ज नहीं हुई है।'
          : 'No officer actions logged yet. Awaiting initial review.'}
      </div>
    );
  }

  return (
    <ol className="space-y-2.5">
      {logs.map((log, idx) => {
        const prevWithDays = logs
          .slice(0, idx)
          .reverse()
          .find((prevLog) => prevLog.days_recommended !== null);
        const previousDays =
          prevWithDays?.days_recommended ?? application.applied_days;
        const hasDaysChange =
          log.days_recommended !== null && log.days_recommended !== previousDays;

        return (
          <li
            key={log.id}
            className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-slate-900">
                  {log.actor_name}
                </span>
                <span className="text-slate-300">·</span>
                <span className="font-medium text-slate-600">
                  {getApplicantSeatLabel(seatsById, log.actor_seat_id, language)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {hasDaysChange && (
                  <span className="inline-flex rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    {language === 'hi'
                      ? `दिन संशोधित: ${previousDays} → ${log.days_recommended} दिन`
                      : `Modified Days: ${previousDays}d → ${log.days_recommended}d`}
                  </span>
                )}
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                    ACTION_BADGE_STYLES[log.action]
                  }`}
                >
                  {log.action === 'NOT_RECOMMEND' || log.action === 'NOT_RECOMMENDED'
                    ? language === 'hi'
                      ? 'असंस्तुत (Not Recommended)'
                      : 'Not Recommended'
                    : log.action}
                </span>
              </div>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>
                {log.days_recommended !== null
                  ? `${
                      language === 'hi'
                        ? 'अनुशंसित / स्वीकृत दिन:'
                        : 'Recommended / Sanctioned:'
                    } ${log.days_recommended} ${language === 'hi' ? 'दिन' : 'days'}`
                  : ''}
              </span>
              <span>{formatTimestampIst(log.created_at, language)}</span>
            </div>

            {log.remarks && (
              <p className="mt-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-slate-700">
                <span className="font-semibold text-slate-600">
                  {language === 'hi' ? 'टिप्पणी: ' : 'Remarks: '}
                </span>
                {log.remarks}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
