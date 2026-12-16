'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarCheck,
  CalendarDays,
  List,
  Loader2,
  Printer,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { UnitLeaveCalendar } from '@/components/ui/UnitLeaveCalendar';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { formatDisplayDate, formatTimestampIst } from '@/lib/leave-schedule';
import {
  resolveMunshiCoveredUnits,
  type CoveredUnitSnippet,
} from '@/lib/munshi/covered-units';
import type { LeaveApplication, Profile, Rank } from '@/types/database';

type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'mobile'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;

async function fetchActiveLeavesForUnit(
  userId: string,
  profileUnitId: string | null
): Promise<{
  coveredUnits: CoveredUnitSnippet[];
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  ranksById: Record<string, RankSnippet>;
}> {
  const supabase = createClient();
  const { error: overstayErr } = await supabase.rpc('flag_overstay_leaves');
  if (overstayErr) throw overstayErr;

  const { coveredUnits, coveredUnitIds } = await resolveMunshiCoveredUnits(
    userId,
    profileUnitId
  );

  if (coveredUnitIds.length === 0) {
    return {
      coveredUnits: [],
      applications: [],
      applicantsById: {},
      ranksById: {},
    };
  }

  async function fetchActiveApplications(): Promise<LeaveApplication[]> {
    const appMap = new Map<string, LeaveApplication>();
    const pageSize = 1000;

    async function fetchByColumn(col: 'unit_id' | 'routing_unit_id') {
      let from = 0;
      while (true) {
        let query = supabase
          .from('leave_applications')
          .select('*')
          .in(col, coveredUnitIds)
          .in('status', ['DEPARTED', 'OVERSTAY']);
        if (col === 'unit_id') {
          query = query.is('routing_unit_id', null);
        }
        const { data, error } = await query
          .order('return_deadline_at', { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = (data ?? []) as LeaveApplication[];
        for (const row of batch) appMap.set(row.id, row);
        if (batch.length < pageSize) break;
        from += pageSize;
      }
    }

    await Promise.all([fetchByColumn('unit_id'), fetchByColumn('routing_unit_id')]);
    return Array.from(appMap.values()).sort((a, b) =>
      (a.return_deadline_at ?? '').localeCompare(b.return_deadline_at ?? '')
    );
  }

  const [applications, ranksRes] = await Promise.all([
    fetchActiveApplications(),
    supabase.from('ranks').select('id, name_en, name_hi, code'),
  ]);

  if (ranksRes.error) throw ranksRes.error;

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const applicantsById: Record<string, ApplicantSnippet> = {};
  if (applications.length > 0) {
    const applicantIds = Array.from(new Set(applications.map((a) => a.applicant_id)));
    for (let i = 0; i < applicantIds.length; i += 250) {
      const batchIds = applicantIds.slice(i, i + 250);
      const { data: profilesData, error: profilesError } = await supabase
        .from('profiles')
        .select('id, pno_number, full_name, rank_id, mobile')
        .in('id', batchIds);

      if (profilesError) throw profilesError;
      ((profilesData ?? []) as ApplicantSnippet[]).forEach((p) => {
        applicantsById[p.id] = p;
      });
    }
  }

  return { coveredUnits, applications, applicantsById, ranksById };
}

export function MunshiActiveLeavesView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [coveredUnits, setCoveredUnits] = useState<CoveredUnitSnippet[]>([]);
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [applicantsById, setApplicantsById] = useState<
    Record<string, ApplicantSnippet>
  >({});
  const [ranksById, setRanksById] = useState<Record<string, RankSnippet>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'LIST' | 'CALENDAR'>('LIST');
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const [recallTarget, setRecallTarget] = useState<LeaveApplication | null>(null);
  const [recallGdNo, setRecallGdNo] = useState('');
  const [recallReason, setRecallReason] = useState('');
  const [isRecalling, setIsRecalling] = useState(false);
  const recallLockRef = useRef(false);

  async function handleConfirmRecall(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!recallTarget || recallLockRef.current) return;
    if (!recallGdNo.trim() || !recallReason.trim()) {
      toast.error(
        'Validation error',
        'GD Recall Number and Reason are required.'
      );
      return;
    }

    recallLockRef.current = true;
    setIsRecalling(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc('recall_from_leave', {
        p_application_id: recallTarget.id,
        p_gd_recall_no: recallGdNo.trim(),
        p_reason: recallReason.trim(),
      });
      if (error) throw error;

      setApplications((prev) => prev.filter((a) => a.id !== recallTarget.id));
      toast.success(
        language === 'hi' ? 'आपातकालीन ड्यूटी वापसी दर्ज' : 'Emergency Duty Recall recorded',
        `GD No: ${recallGdNo.trim()}`
      );
      setRecallTarget(null);
      setRecallGdNo('');
      setRecallReason('');
    } catch (err) {
      toast.error(
        'Duty Recall failed',
        err instanceof Error ? err.message : 'Unable to recall personnel.'
      );
    } finally {
      recallLockRef.current = false;
      setIsRecalling(false);
    }
  }

  const profileId = profile?.id ?? null;
  const profileUnitId = profile?.unit_id ?? null;

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchActiveLeavesForUnit(profileId, profileUnitId)
      .then((res) => {
        if (cancelled) return;
        setCoveredUnits(res.coveredUnits);
        setApplications(res.applications);
        setApplicantsById(res.applicantsById);
        setRanksById(res.ranksById);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load active leaves',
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
  }, [profileId, profileUnitId, toast]);

  const unitsById = useMemo(() => {
    const map: Record<string, CoveredUnitSnippet> = {};
    coveredUnits.forEach((u) => {
      map[u.id] = u;
    });
    return map;
  }, [coveredUnits]);

  const filteredApplications = useMemo(
    () =>
      unitFilter === 'ALL'
        ? applications
        : applications.filter((a) => a.unit_id === unitFilter),
    [applications, unitFilter]
  );

  const overstayCount = useMemo(
    () => filteredApplications.filter((a) => a.status === 'OVERSTAY').length,
    [filteredApplications]
  );

  if (!profile) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <CalendarCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'सक्रिय अवकाश' : 'Active Leaves'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'वर्तमान में अवकाश पर रवाना अथवा ओवरस्टे चिह्नित कार्मिक'
                : 'Personnel currently departed on leave or flagged as overstay'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          {coveredUnits.length > 1 && (
            <select
              aria-label="Filter by Unit"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              className="col-span-2 min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-[#0F2744] focus:outline-none sm:col-span-1 sm:h-9 sm:min-h-0"
            >
              <option value="ALL">
                {language === 'hi'
                  ? `सभी इकाइयाँ (${coveredUnits.length})`
                  : `All Units (${coveredUnits.length})`}
              </option>
              {coveredUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {language === 'hi' ? u.name_hi : u.name_en}
                </option>
              ))}
            </select>
          )}
          <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs sm:inline-flex">
            <button
              type="button"
              onClick={() => setViewMode('LIST')}
              className={`inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                viewMode === 'LIST'
                  ? 'bg-white text-[#0F2744] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'सूची' : 'List'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('CALENDAR')}
              className={`inline-flex min-h-[34px] items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                viewMode === 'CALENDAR'
                  ? 'bg-white text-[#0F2744] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'कैलेंडर' : 'Calendar'}</span>
            </button>
          </div>

          <Link
            href="/munshi/gd-desk"
            className="inline-flex min-h-[38px] items-center justify-center whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white hover:bg-[#16365C] sm:h-9 sm:min-h-0"
          >
            {language === 'hi' ? 'जीडी डेस्क खोलें' : 'Open GD Desk'}
          </Link>
        </div>
      </div>

      {overstayCount > 0 && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-semibold text-red-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          <span>
            {language === 'hi'
              ? `${overstayCount} कार्मिक निर्धारित 12:00 PM आमद समय-सीमा के बाद OVERSTAY के रूप में चिह्नित हैं।`
              : `${overstayCount} personnel flagged as OVERSTAY beyond their 12:00 PM return deadline.`}
          </span>
        </div>
      )}

      {!isLoading && coveredUnits.length === 0 && !profile.unit_id ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi' ? 'इकाई आवंटित नहीं है' : 'Unit Not Assigned'}
          </p>
        </div>
      ) : isLoading ? (
        <TableSkeleton rows={5} columns={5} />
      ) : filteredApplications.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <CalendarCheck className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'वर्तमान में कोई कार्मिक अवकाश पर नहीं है'
              : 'No personnel currently out on leave'}
          </p>
        </div>
      ) : viewMode === 'CALENDAR' ? (
        <UnitLeaveCalendar
          entries={filteredApplications.map((app) => {
            const applicant = applicantsById[app.applicant_id] ?? null;
            const rank = applicant?.rank_id
              ? ranksById[applicant.rank_id] ?? null
              : null;
            const unitObj = unitsById[app.unit_id];
            return {
              application: app,
              applicant,
              rank,
              unitLabel: unitObj
                ? language === 'hi'
                  ? unitObj.name_hi
                  : unitObj.name_en
                : null,
            };
          })}
        />
      ) : (
        <div className="space-y-3 pb-24 md:pb-8">
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredApplications.map((app) => {
              const applicant = applicantsById[app.applicant_id];
              const rank = applicant?.rank_id ? ranksById[applicant.rank_id] : null;
              const isOverstay = app.status === 'OVERSTAY';
              return (
                <div
                  key={app.id}
                  className={`rounded-2xl border p-4 shadow-2xs space-y-3 ${
                    isOverstay ? 'border-red-200 bg-red-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {applicant?.full_name ?? '—'}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {applicant?.pno_number || 'Gazetted'}
                        {rank ? ` · ${rank.code}` : ''}
                      </p>
                      {coveredUnits.length > 1 && unitsById[app.unit_id] && (
                        <span className="mt-1 inline-flex rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                          {language === 'hi'
                            ? unitsById[app.unit_id].name_hi
                            : unitsById[app.unit_id].name_en}
                        </span>
                      )}
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        isOverstay
                          ? 'border-red-300 bg-red-100 text-red-800'
                          : 'border-sky-200 bg-sky-50 text-sky-700'
                      }`}
                    >
                      {isOverstay && <AlertTriangle className="h-3 w-3" />}
                      <span>{app.status}</span>
                    </span>
                  </div>
                  <div className="space-y-1 text-xs text-slate-700">
                    <p>
                      <span className="font-semibold">{app.leave_type}</span> (
                      {app.current_recommended_days}d) ·{' '}
                      {formatDisplayDate(app.start_date, language)} –{' '}
                      {formatDisplayDate(app.end_date, language)}
                    </p>
                    <p className="font-mono text-[11px] text-slate-600">
                      GD Departure: {app.gd_departure_no || '—'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Deadline:{' '}
                      {app.return_deadline_at
                        ? formatTimestampIst(app.return_deadline_at, language)
                        : '—'}
                    </p>
                  </div>
                  <div
                    className={`grid gap-2 border-t border-slate-100 pt-2.5 ${
                      !isOverstay ? 'grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setPassAppId(app.id)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Leave Pass</span>
                    </button>
                    {!isOverstay && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecallTarget(app);
                          setRecallGdNo('');
                          setRecallReason('');
                        }}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Duty Recall</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">Personnel / PNO</th>
                  <th className="px-4 py-3.5">Leave &amp; Dates</th>
                  <th className="px-4 py-3.5">GD Departure No.</th>
                  <th className="px-4 py-3.5">Return Deadline</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Pass</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApplications.map((app) => {
                  const applicant = applicantsById[app.applicant_id];
                  const rank = applicant?.rank_id
                    ? ranksById[applicant.rank_id]
                    : null;
                  const isOverstay = app.status === 'OVERSTAY';

                  return (
                    <tr
                      key={app.id}
                      className={isOverstay ? 'bg-red-50/40' : 'hover:bg-slate-50/70'}
                    >
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-slate-900">
                          {applicant?.full_name ?? '—'}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {applicant?.pno_number ?? '—'}
                          {rank ? ` · ${rank.code}` : ''}
                        </p>
                        {coveredUnits.length > 1 && unitsById[app.unit_id] && (
                          <span className="mt-1 inline-flex rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                            {language === 'hi'
                              ? unitsById[app.unit_id].name_hi
                              : unitsById[app.unit_id].name_en}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        <span className="font-semibold">{app.leave_type}</span> (
                        {app.current_recommended_days}d) ·{' '}
                        {formatDisplayDate(app.start_date, language)} –{' '}
                        {formatDisplayDate(app.end_date, language)}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-700">
                        {app.gd_departure_no || '—'}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        {app.return_deadline_at
                          ? formatTimestampIst(app.return_deadline_at, language)
                          : '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            isOverstay
                              ? 'border-red-300 bg-red-100 text-red-800'
                              : 'border-sky-200 bg-sky-50 text-sky-700'
                          }`}
                        >
                          {isOverstay && <AlertTriangle className="h-3 w-3" />}
                          <span>{app.status}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPassAppId(app.id)}
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>Leave Pass</span>
                          </button>
                          {!isOverstay && (
                            <button
                              type="button"
                              onClick={() => {
                                setRecallTarget(app);
                                setRecallGdNo('');
                                setRecallReason('');
                              }}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Duty Recall</span>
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
        </div>
      )}

      <Modal
        open={Boolean(recallTarget)}
        onClose={() => !isRecalling && setRecallTarget(null)}
        title={
          language === 'hi'
            ? 'आपातकालीन ड्यूटी वापसी (Duty Recall)'
            : 'Emergency Duty Recall'
        }
        subtitle={
          recallTarget
            ? `${applicantsById[recallTarget.applicant_id]?.full_name || 'Personnel'} (${applicantsById[recallTarget.applicant_id]?.pno_number || '—'})`
            : undefined
        }
      >
        <form onSubmit={handleConfirmRecall} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              GD Recall / Return Number <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={recallGdNo}
              onChange={(e) => setRecallGdNo(e.target.value)}
              placeholder="e.g. GD-42/2026"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Recall Reason <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={2}
              required
              value={recallReason}
              onChange={(e) => setRecallReason(e.target.value)}
              placeholder="e.g. Emergency law & order duty..."
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isRecalling}
              onClick={() => setRecallTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isRecalling}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
            >
              {isRecalling && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Confirm Recall</span>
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
