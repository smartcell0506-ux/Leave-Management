'use client';

import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  XCircle,
} from 'lucide-react';
import { formatDisplayDate } from '@/lib/leave-schedule';
import {
  DEFAULT_SLA_CONFIG,
  evaluatePendingSla,
  type SlaConfig,
} from '@/lib/sla';
import type { Language } from '@/lib/i18n/translations';
import type {
  ApprovalLog,
  AuthorityLevel,
  LeaveApplication,
  Rank,
  RoutingMatrix,
  Unit,
} from '@/types/database';

export interface LeaveMotionSeatSnippet {
  id: string;
  seat_code: string;
  title_en: string;
  title_hi: string;
  authority_level: AuthorityLevel;
}

export interface LeaveMotionCardProps {
  application: LeaveApplication;
  applicantName: string;
  pnoNumber?: string | null;
  rank?: Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'> | null;
  unit?: Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'> | null;
  routing?: RoutingMatrix | null;
  seatsById: Record<string, LeaveMotionSeatSnippet>;
  logs: ApprovalLog[];
  nowMs: number;
  language: Language;
  slaConfig?: Pick<SlaConfig, 'l1Hours' | 'l2Hours' | 'l3Hours'>;
  onSelect?: () => void;
  actionLabel?: string;
  footerActions?: React.ReactNode;
}

function getShortRoleLabel(
  seat: LeaveMotionSeatSnippet | undefined,
  stage: AuthorityLevel
): string {
  if (stage === 4) return 'SSP';
  if (stage === 3) return 'Addl. SP';
  if (stage === 2) return 'CO';
  if (seat?.seat_code?.startsWith('SHO_')) return 'SHO';
  return seat?.title_en || 'Incharge';
}

export function LeaveMotionCard({
  application,
  applicantName,
  pnoNumber,
  rank,
  unit,
  routing,
  seatsById,
  logs,
  nowMs,
  language,
  slaConfig,
  onSelect,
  actionLabel,
  footerActions,
}: LeaveMotionCardProps) {
  const sla = evaluatePendingSla({
    currentStage: application.current_stage,
    assignedAtIso:
      application.current_level_assigned_at || application.stage_received_at,
    nowMs,
    sla: slaConfig ?? DEFAULT_SLA_CONFIG,
    language,
  });

  const journeyLevels: { stage: AuthorityLevel; seatId: string }[] = [];
  if (routing) {
    const candidates: { stage: AuthorityLevel; seatId: string | null }[] = [
      { stage: 1, seatId: routing.level_1_seat_id },
      { stage: 2, seatId: routing.level_2_seat_id },
      { stage: 3, seatId: routing.level_3_seat_id },
      { stage: 4, seatId: routing.level_4_seat_id },
    ];
    for (const c of candidates) {
      if (c.seatId) {
        journeyLevels.push({ stage: c.stage, seatId: c.seatId });
      }
    }
  } else if (application.current_seat_id) {
    journeyLevels.push({
      stage: application.current_stage,
      seatId: application.current_seat_id,
    });
  }

  const isPending = application.status === 'PENDING';

  return (
    <div
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect}
      onKeyDown={
        onSelect
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect();
              }
            }
          : undefined
      }
      className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition-[border-color,box-shadow] duration-150 ${
        onSelect
          ? 'cursor-pointer hover:border-[#0F2744]/40 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-[#0F2744]/20'
          : ''
      }`}
    >
      {/* Card Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-900 sm:text-base">
            {applicantName}
          </h3>
          {pnoNumber && (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
              PNO: {pnoNumber}
            </span>
          )}
          {rank && (
            <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
              {language === 'hi' ? rank.name_hi : rank.name_en} ({rank.code})
            </span>
          )}
          <span className="text-xs font-medium text-slate-600">
            · {unit ? (language === 'hi' ? unit.name_hi : unit.name_en) : '—'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isPending ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${sla.badgeClass}`}
            >
              <Clock className="h-3 w-3" />
              <span>{language === 'hi' ? sla.labelHi : sla.labelEn}</span>
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                application.status === 'REJECTED'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : application.status === 'OVERSTAY'
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
            >
              {application.status}
            </span>
          )}
        </div>
      </div>

      {/* Leave Summary Strip */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2.5 text-xs">
        <span className="inline-flex rounded-md border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 py-0.5 font-bold text-[#0F2744]">
          {application.leave_type}
        </span>

        <span className="rounded-md border border-slate-200 bg-white px-2.5 py-0.5 text-slate-700">
          <strong className="text-slate-900">
            {formatDisplayDate(application.start_date, language)}
          </strong>{' '}
          {language === 'hi' ? 'से' : 'to'}{' '}
          <strong className="text-slate-900">
            {formatDisplayDate(application.end_date, language)}
          </strong>
        </span>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-medium text-slate-700">
          <span>
            {language === 'hi' ? 'आवेदित:' : 'Applied:'}{' '}
            <strong>
              {application.applied_days} {language === 'hi' ? 'दिन' : 'd'}
            </strong>
          </span>
          <span className="text-slate-300">|</span>
          <span
            className={
              application.current_recommended_days < application.applied_days
                ? 'font-semibold text-amber-700'
                : 'font-semibold text-emerald-700'
            }
          >
            {language === 'hi' ? 'अनुशंसित:' : 'Recommended:'}{' '}
            {application.current_recommended_days} {language === 'hi' ? 'दिन' : 'd'}
          </span>
        </span>
      </div>

      {/* Reason Box */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 text-xs">
        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <p className="line-clamp-2 text-slate-700">
          <span className="font-semibold text-slate-800">
            {language === 'hi' ? 'कारण: ' : 'Reason: '}
          </span>
          {application.reason}
        </p>
      </div>

      {/* Live Movement Trail (Card Journey Stepper) */}
      <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {journeyLevels.map((step, idx) => {
            const seat = seatsById[step.seatId];
            const shortLabel = getShortRoleLabel(seat, step.stage);
            const matchingLog = [...logs]
              .reverse()
              .find((l) => l.actor_seat_id === step.seatId);

            const isCurrent =
              isPending && application.current_seat_id === step.seatId;
            const isApproved = matchingLog?.action === 'APPROVE';
            const isRejected = matchingLog?.action === 'REJECT';
            const isRec = matchingLog?.action === 'RECOMMEND';
            const isNotRec =
              matchingLog?.action === 'NOT_RECOMMEND' ||
              matchingLog?.action === 'NOT_RECOMMENDED';
            const isAutoEsc = matchingLog?.action === 'AUTO_ESCALATE';
            const isSkipped =
              isAutoEsc ||
              (!matchingLog && !isCurrent && step.stage < application.current_stage);

            let pillStyle = 'border-slate-200 bg-slate-50 text-slate-500';
            let statusTag = '';

            if (isCurrent) {
              pillStyle =
                'border-[#0F2744] bg-[#0F2744] text-white shadow-2xs ring-2 ring-[#0F2744]/15';
              statusTag = language === 'hi' ? '[वर्तमान]' : '[Current]';
            } else if (isApproved) {
              pillStyle = 'border-emerald-300 bg-emerald-50 text-emerald-800';
              statusTag = `[Approved ${matchingLog.days_recommended ?? application.current_recommended_days}d]`;
            } else if (isRejected) {
              pillStyle = 'border-red-300 bg-red-50 text-red-700';
              statusTag = '[Rejected]';
            } else if (isRec) {
              pillStyle = 'border-sky-300 bg-sky-50 text-sky-800';
              statusTag = `[Recommended ${matchingLog.days_recommended ?? application.current_recommended_days}d]`;
            } else if (isNotRec) {
              pillStyle = 'border-amber-300 bg-amber-50 text-amber-800';
              statusTag =
                language === 'hi'
                  ? `[असंस्तुत ${matchingLog.days_recommended ?? application.current_recommended_days}d]`
                  : `[Not Recommended ${matchingLog.days_recommended ?? application.current_recommended_days}d]`;
            } else if (isSkipped) {
              pillStyle = 'border-purple-200 bg-purple-50 text-purple-700';
              statusTag = '[Skipped/Esc]';
            }

            return (
              <React.Fragment key={step.seatId}>
                <span
                  title={
                    seat
                      ? `${seat.title_en} (${seat.seat_code})`
                      : `Level ${step.stage}`
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${pillStyle}`}
                >
                  {isApproved && <CheckCircle2 className="h-3 w-3" />}
                  {isNotRec && <AlertTriangle className="h-3 w-3" />}
                  {isRejected && <XCircle className="h-3 w-3" />}
                  <span>{shortLabel}</span>
                  {statusTag && <span className="font-medium">{statusTag}</span>}
                </span>
                {idx < journeyLevels.length - 1 && (
                  <span className="px-0.5 font-bold text-slate-300">──►</span>
                )}
              </React.Fragment>
            );
          })}
        </div>

        {!footerActions && onSelect && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
            }}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 self-end rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] lg:self-auto"
          >
            <span>
              {actionLabel ||
                (language === 'hi' ? 'समीक्षा करें' : 'Review')}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {footerActions && (
        <div
          className="mt-3.5 border-t border-slate-100 pt-3.5"
          onClick={(e) => e.stopPropagation()}
        >
          {footerActions}
        </div>
      )}
    </div>
  );
}
