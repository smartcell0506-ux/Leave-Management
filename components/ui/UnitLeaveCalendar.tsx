'use client';

import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { formatDisplayDate, getTodayIstYmd } from '@/lib/leave-schedule';
import type { LeaveApplication, Profile, Rank } from '@/types/database';

export interface CalendarLeaveEntry {
  application: Pick<
    LeaveApplication,
    'id' | 'applicant_id' | 'leave_type' | 'start_date' | 'end_date' | 'status'
  >;
  applicant?: Pick<Profile, 'full_name' | 'pno_number' | 'rank_id'> | null;
  rank?: Pick<Rank, 'code' | 'name_en' | 'name_hi'> | null;
  unitLabel?: string | null;
}

interface UnitLeaveCalendarProps {
  entries: CalendarLeaveEntry[];
}

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_HI = ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'];

function toYmd(year: number, month0: number, day: number): string {
  return `${year}-${String(month0 + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function UnitLeaveCalendar({ entries }: UnitLeaveCalendarProps) {
  const { language } = useLanguage();
  const todayYmd = getTodayIstYmd();

  const [cursor, setCursor] = useState(() => {
    const [y, m] = todayYmd.split('-').map(Number);
    return { year: y || 2026, month0: (m || 1) - 1 };
  });
  const [selectedYmd, setSelectedYmd] = useState<string>(todayYmd);

  const monthLabel = useMemo(() => {
    const dt = new Date(Date.UTC(cursor.year, cursor.month0, 1));
    return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
  }, [cursor.year, cursor.month0, language]);

  const calendarCells = useMemo(() => {
    const firstDayOfWeek = new Date(
      Date.UTC(cursor.year, cursor.month0, 1)
    ).getUTCDay();
    const daysInMonth = new Date(
      Date.UTC(cursor.year, cursor.month0 + 1, 0)
    ).getUTCDate();

    const cells: { day: number | null; ymd: string | null }[] = [];
    for (let i = 0; i < firstDayOfWeek; i += 1) {
      cells.push({ day: null, ymd: null });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({ day: d, ymd: toYmd(cursor.year, cursor.month0, d) });
    }
    return cells;
  }, [cursor.year, cursor.month0]);

  const entriesByDate = useMemo(() => {
    const map: Record<string, CalendarLeaveEntry[]> = {};
    for (const cell of calendarCells) {
      if (!cell.ymd) continue;
      const ymd = cell.ymd;
      const matching = entries.filter(
        ({ application }) =>
          application.start_date <= ymd && application.end_date >= ymd
      );
      if (matching.length > 0) {
        map[ymd] = matching;
      }
    }
    return map;
  }, [calendarCells, entries]);

  const selectedEntries = entries.filter(
    ({ application }) =>
      application.start_date <= selectedYmd && application.end_date >= selectedYmd
  );

  function goMonth(delta: number) {
    setCursor((prev) => {
      const next = new Date(Date.UTC(prev.year, prev.month0 + delta, 1));
      return { year: next.getUTCFullYear(), month0: next.getUTCMonth() };
    });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {/* Month Grid */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs lg:col-span-2">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-[#0F2744]" />
            <h3 className="text-sm font-semibold text-slate-900">{monthLabel}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => goMonth(-1)}
              aria-label="Previous month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const [y, m] = todayYmd.split('-').map(Number);
                setCursor({ year: y || 2026, month0: (m || 1) - 1 });
                setSelectedYmd(todayYmd);
              }}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              {language === 'hi' ? 'आज' : 'Today'}
            </button>
            <button
              type="button"
              onClick={() => goMonth(1)}
              aria-label="Next month"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase text-slate-400">
          {(language === 'hi' ? WEEKDAYS_HI : WEEKDAYS_EN).map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>

        <div className="mt-1 grid grid-cols-7 gap-1.5">
          {calendarCells.map((cell, idx) => {
            if (!cell.day || !cell.ymd) {
              return <div key={`empty-${idx}`} className="h-16 rounded-xl bg-slate-50/40" />;
            }

            const ymd = cell.ymd;
            const dayItems = entriesByDate[ymd] ?? [];
            const hasOverstay = dayItems.some(
              (item) => item.application.status === 'OVERSTAY'
            );
            const isSelected = selectedYmd === ymd;
            const isToday = todayYmd === ymd;

            return (
              <button
                key={ymd}
                type="button"
                onClick={() => setSelectedYmd(ymd)}
                className={`flex h-16 flex-col items-start justify-between rounded-xl border p-1.5 text-left transition-all ${
                  isSelected
                    ? 'border-[#0F2744] bg-[#0F2744]/5 ring-2 ring-[#0F2744]/15'
                    : isToday
                      ? 'border-sky-300 bg-sky-50/40 hover:border-sky-400'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <span
                  className={`text-xs font-semibold ${
                    isToday ? 'text-sky-700' : 'text-slate-800'
                  }`}
                >
                  {cell.day}
                </span>

                {dayItems.length > 0 && (
                  <span
                    className={`w-full truncate rounded px-1 py-0.5 text-center text-[10px] font-bold ${
                      hasOverstay
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    <span className="sm:hidden">{dayItems.length}</span>
                    <span className="hidden sm:inline">
                      {dayItems.length} {language === 'hi' ? 'अवकाश' : 'away'}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Personnel Panel */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <h3 className="text-sm font-semibold text-slate-900">
          {formatDisplayDate(selectedYmd, language)}
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          {selectedEntries.length}{' '}
          {language === 'hi'
            ? 'कार्मिक इस तिथि को अवकाश / रवानगी पर'
            : 'personnel on / approved for leave'}
        </p>

        {selectedEntries.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-8 text-center text-xs text-slate-500">
            {language === 'hi'
              ? 'इस तिथि को कोई कार्मिक अवकाश पर नहीं है।'
              : 'No personnel away on this date.'}
          </div>
        ) : (
          <div className="mt-3 max-h-[380px] space-y-2 overflow-y-auto pr-1">
            {selectedEntries.map(({ application, applicant, rank, unitLabel }) => (
              <div
                key={application.id}
                className={`rounded-xl border p-2.5 text-xs ${
                  application.status === 'OVERSTAY'
                    ? 'border-rose-200 bg-rose-50/60'
                    : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {applicant?.full_name ?? '—'}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {applicant?.pno_number ?? '—'}
                      {rank ? ` · ${rank.code}` : ''}
                      {unitLabel ? ` · ${unitLabel}` : ''}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                      application.status === 'OVERSTAY'
                        ? 'border-rose-300 bg-rose-100 text-rose-800'
                        : application.status === 'DEPARTED'
                          ? 'border-sky-200 bg-sky-100 text-sky-800'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {application.status}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  <strong>{application.leave_type}</strong> ·{' '}
                  {formatDisplayDate(application.start_date, language)} –{' '}
                  {formatDisplayDate(application.end_date, language)}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
