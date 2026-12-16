'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { History, Printer, Search, ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import {
  addDaysToYmd,
  formatDisplayDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import type {
  ApprovalAction,
  ApprovalLog,
  LeaveApplication,
  Profile,
  Seat,
  Unit,
} from '@/types/database';

type ActionFilter =
  | 'ALL'
  | 'APPROVE'
  | 'RECOMMEND'
  | 'NOT_RECOMMEND'
  | 'REJECT'
  | 'REMINDER_SENT';

interface ActionHistoryRow {
  log: ApprovalLog;
  actorSeat: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> | null;
  application: LeaveApplication | null;
  applicant: Pick<Profile, 'id' | 'pno_number' | 'full_name'> | null;
  unit: Pick<Unit, 'id' | 'name_en' | 'name_hi'> | null;
  finalDecision: { en: string; hi: string } | null;
}

const ACTION_BADGE_STYLES: Record<ApprovalAction, string> = {
  APPROVE: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  RECOMMEND: 'border-sky-200 bg-sky-50 text-sky-700',
  NOT_RECOMMEND: 'border-amber-200 bg-amber-50 text-amber-800',
  NOT_RECOMMENDED: 'border-amber-300 bg-amber-50 text-amber-800',
  REJECT: 'border-red-200 bg-red-50 text-red-700',
  AUTO_ESCALATE: 'border-purple-200 bg-purple-50 text-purple-700',
  AUTO_EXPIRE: 'border-orange-200 bg-orange-50 text-orange-800',
  REMINDER_SENT: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  CANCEL: 'border-slate-300 bg-slate-100 text-slate-600',
  RECALL: 'border-rose-200 bg-rose-50 text-rose-700',
};

async function fetchActionHistory(
  userId: string,
  profileSeatId: string | null,
  includeAllHistory: boolean = false
): Promise<{
  seat: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> | null;
  heldSeats: Array<Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'>>;
  rows: ActionHistoryRow[];
}> {
  const supabase = createClient();
  const cutoffIso = `${addDaysToYmd(getTodayIstYmd(), -180)}T00:00:00+05:30`;

  const seatFilter = profileSeatId
    ? `id.eq.${profileSeatId},user_id.eq.${userId},acting_user_id.eq.${userId}`
    : `user_id.eq.${userId},acting_user_id.eq.${userId}`;

  const { data: seatsData, error: seatsError } = await supabase
    .from('seats')
    .select('id, seat_code, title_en, title_hi')
    .or(seatFilter);

  if (seatsError) throw seatsError;

  const heldSeats = (seatsData ?? []) as Pick<
    Seat,
    'id' | 'seat_code' | 'title_en' | 'title_hi'
  >[];

  if (heldSeats.length === 0) {
    return { seat: null, heldSeats: [], rows: [] };
  }

  const seatIds = heldSeats.map((s) => s.id);
  const primarySeat =
    heldSeats.find((s) => s.id === profileSeatId) ?? heldSeats[0];
  const seatInfo: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> =
    heldSeats.length === 1
      ? primarySeat
      : {
          id: primarySeat.id,
          seat_code: heldSeats.map((s) => s.seat_code).join(', '),
          title_en: heldSeats.map((s) => s.title_en).join(' + '),
          title_hi: heldSeats.map((s) => s.title_hi).join(' + '),
        };

  const logs: ApprovalLog[] = [];
  {
    const pageSize = 1000;
    let from = 0;
    while (true) {
      let lq = supabase
        .from('approval_logs')
        .select('*')
        .in('actor_seat_id', seatIds);
      if (!includeAllHistory) {
        lq = lq.gte('created_at', cutoffIso);
      }
      const { data: logsData, error: logsError } = await lq
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1);
      if (logsError) throw logsError;
      const batch = (logsData ?? []) as ApprovalLog[];
      logs.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }
  }

  if (logs.length === 0) {
    return { seat: seatInfo, heldSeats, rows: [] };
  }

  const chunkIds = <T,>(arr: T[], size = 150): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };

  const appIds = Array.from(new Set(logs.map((l) => l.application_id)));
  const appsBatches = await Promise.all(
    chunkIds(appIds).map(async (ids) => {
      const { data: appsData, error: appsError } = await supabase
        .from('leave_applications')
        .select('*')
        .in('id', ids);
      if (appsError) throw appsError;
      return (appsData ?? []) as LeaveApplication[];
    })
  );

  const apps = appsBatches.flat();
  const appsById = new Map<string, LeaveApplication>();
  apps.forEach((a) => appsById.set(a.id, a));

  const applicantIds = Array.from(new Set(apps.map((a) => a.applicant_id)));
  const unitIds = Array.from(new Set(apps.map((a) => a.unit_id)));

  const [applicantBatches, unitBatches, seatsRes, finalLogBatches] = await Promise.all([
    Promise.all(
      chunkIds(applicantIds).map(async (ids) => {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, pno_number, full_name')
          .in('id', ids);
        if (error) throw error;
        return (data ?? []) as Pick<Profile, 'id' | 'pno_number' | 'full_name'>[];
      })
    ),
    Promise.all(
      chunkIds(unitIds).map(async (ids) => {
        const { data, error } = await supabase
          .from('units')
          .select('id, name_en, name_hi')
          .in('id', ids);
        if (error) throw error;
        return (data ?? []) as Pick<Unit, 'id' | 'name_en' | 'name_hi'>[];
      })
    ),
    supabase.from('seats').select('id, seat_code, title_en, title_hi').range(0, 999),
    Promise.all(
      chunkIds(appIds).map(async (ids) => {
        const { data, error } = await supabase
          .from('approval_logs')
          .select('*')
          .in('application_id', ids)
          .in('action', ['APPROVE', 'REJECT'])
          .order('created_at', { ascending: false });
        if (error) throw error;
        return (data ?? []) as ApprovalLog[];
      })
    ),
  ]);

  if (seatsRes.error) throw seatsRes.error;
  const applicantsRes = { data: applicantBatches.flat() };
  const unitsRes = { data: unitBatches.flat() };
  const finalLogsRes = { data: finalLogBatches.flat() };

  const seatsById = new Map<string, Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'>>();
  ((seatsRes.data ?? []) as Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'>[]).forEach(
    (s) => seatsById.set(s.id, s)
  );

  const finalLogByApp = new Map<string, ApprovalLog>();
  for (const fl of (finalLogsRes.data ?? []) as ApprovalLog[]) {
    if (!finalLogByApp.has(fl.application_id)) {
      finalLogByApp.set(fl.application_id, fl);
    }
  }

  const applicantsById = new Map<
    string,
    Pick<Profile, 'id' | 'pno_number' | 'full_name'>
  >();
  ((applicantsRes.data ?? []) as Pick<Profile, 'id' | 'pno_number' | 'full_name'>[]).forEach(
    (p) => applicantsById.set(p.id, p)
  );

  const unitsById = new Map<string, Pick<Unit, 'id' | 'name_en' | 'name_hi'>>();
  ((unitsRes.data ?? []) as Pick<Unit, 'id' | 'name_en' | 'name_hi'>[]).forEach((u) =>
    unitsById.set(u.id, u)
  );

  const rows: ActionHistoryRow[] = logs.map((log) => {
    const app = appsById.get(log.application_id) ?? null;
    const actorSeat = log.actor_seat_id ? seatsById.get(log.actor_seat_id) ?? null : null;
    const applicant = app ? applicantsById.get(app.applicant_id) ?? null : null;
    const unit = app ? unitsById.get(app.unit_id) ?? null : null;
    const fl = app ? finalLogByApp.get(app.id) : undefined;
    const flSeat = fl?.actor_seat_id ? seatsById.get(fl.actor_seat_id) : undefined;

    let finalDecision: { en: string; hi: string } | null = null;
    if (app?.status === 'REJECTED') {
      finalDecision = {
        en: flSeat
          ? `Rejected by ${flSeat.title_en}`
          : `Rejected by ${fl?.actor_name ?? 'Senior Authority'}`,
        hi: flSeat
          ? `${flSeat.title_hi} द्वारा अस्वीकृत`
          : `${fl?.actor_name ?? 'वरिष्ठ अधिकारी'} द्वारा अस्वीकृत`,
      };
    } else if (
      app &&
      ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(app.status)
    ) {
      const seatTitleEn =
        app.approved_by_seat_title || flSeat?.title_en || fl?.actor_name || 'Authority';
      const seatTitleHi =
        flSeat?.title_hi || app.approved_by_seat_title || fl?.actor_name || 'अधिकारी';
      finalDecision = {
        en: `Approved (${app.current_recommended_days}d) by ${seatTitleEn}`,
        hi: `${seatTitleHi} द्वारा स्वीकृत (${app.current_recommended_days} दिन)`,
      };
    } else if (app?.status === 'PENDING') {
      const curSeat = app.current_seat_id ? seatsById.get(app.current_seat_id) : undefined;
      finalDecision = {
        en: curSeat
          ? `Pending at ${curSeat.title_en}`
          : 'Pending at Senior Authority',
        hi: curSeat
          ? `${curSeat.title_hi} के पास लंबित`
          : 'वरिष्ठ अधिकारी के पास लंबित',
      };
    } else if (app?.status === 'EXPIRED') {
      finalDecision = {
        en: 'Expired (Midnight Auto-Expiry)',
        hi: 'स्वतः निरस्त (अवधि समाप्त)',
      };
    } else if (app?.status === 'CANCELLED') {
      finalDecision = {
        en: 'Cancelled before departure',
        hi: 'रवानगी से पूर्व निरस्त',
      };
    }

    return { log, actorSeat, application: app, applicant, unit, finalDecision };
  });

  return { seat: seatInfo, heldSeats, rows };
}

export function ActionHistoryView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [seat, setSeat] = useState<Pick<
    Seat,
    'id' | 'seat_code' | 'title_en' | 'title_hi'
  > | null>(null);
  const [heldSeats, setHeldSeats] = useState<
    Array<Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'>>
  >([]);
  const [chargeFilter, setChargeFilter] = useState<string>('ALL');
  const [rows, setRows] = useState<ActionHistoryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('ALL');
  const [includeAllHistory, setIncludeAllHistory] = useState(false);
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const languageRef = useRef(language);
  const profileId = profile?.id ?? null;
  const profileSeatId = profile?.seat_id ?? null;

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchActionHistory(profileId, profileSeatId, includeAllHistory)
      .then((res) => {
        if (cancelled) return;
        setSeat(res.seat);
        setHeldSeats(res.heldSeats);
        setRows(res.rows);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            languageRef.current === 'hi'
              ? 'कार्यवाही इतिहास लोड करने में त्रुटि'
              : 'Failed to load action history',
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
  }, [profileId, profileSeatId, includeAllHistory, toast]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (chargeFilter !== 'ALL' && row.log.actor_seat_id !== chargeFilter) {
        return false;
      }
      if (actionFilter !== 'ALL') {
        if (actionFilter === 'NOT_RECOMMEND') {
          if (
            row.log.action !== 'NOT_RECOMMEND' &&
            row.log.action !== 'NOT_RECOMMENDED'
          ) {
            return false;
          }
        } else if (row.log.action !== actionFilter) {
          return false;
        }
      }
      if (!q) return true;
      const name = row.applicant?.full_name.toLowerCase() ?? '';
      const pno = (row.applicant?.pno_number ?? '').toLowerCase();
      const remarks = (row.log.remarks ?? '').toLowerCase();
      return name.includes(q) || pno.includes(q) || remarks.includes(q);
    });
  }, [rows, searchQuery, actionFilter, chargeFilter]);

  if (!profile) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <History className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'कार्यवाही इतिहास' : 'Action History'}
            </h1>
            <p className="text-xs text-slate-500">
              {seat
                ? `${language === 'hi' ? seat.title_hi : seat.title_en} (${seat.seat_code})`
                : language === 'hi'
                  ? 'आपके पद द्वारा की गई सभी अवकाश कार्यवाहियाँ'
                  : 'Audit log of all leave decisions recorded from your seat'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsLoading(true);
            setIncludeAllHistory((prev) => !prev);
          }}
          disabled={isLoading}
          className={`inline-flex min-h-[38px] items-center justify-center self-start whitespace-nowrap rounded-xl border px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 sm:h-9 sm:min-h-0 sm:self-auto ${
            includeAllHistory
              ? 'border-[#0F2744] bg-[#0F2744] text-white'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          {includeAllHistory
            ? language === 'hi'
              ? 'अवधि: संपूर्ण इतिहास'
              : 'Archive: All Time'
            : language === 'hi'
              ? 'अवधि: पिछले 180 दिन'
              : 'Scope: Last 180d'}
        </button>
      </div>

      {/* Filters */}
      {heldSeats.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3 shadow-2xs">
          <span className="px-1 text-[11px] font-bold uppercase tracking-wider text-indigo-800">
            {language === 'hi' ? 'प्रभार / सीट:' : 'Charge / Seat:'}
          </span>
          <button
            type="button"
            onClick={() => setChargeFilter('ALL')}
            className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
              chargeFilter === 'ALL'
                ? 'bg-[#0F2744] text-white shadow-2xs'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {language === 'hi' ? 'सभी प्रभार' : 'All Charges'} ({rows.length})
          </button>
          {heldSeats.map((s) => {
            const count = rows.filter((r) => r.log.actor_seat_id === s.id).length;
            const active = chargeFilter === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setChargeFilter(s.id)}
                className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                  active
                    ? 'bg-[#0F2744] text-white shadow-2xs'
                    : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {language === 'hi' ? s.title_hi : s.title_en} ({count})
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              'ALL',
              'APPROVE',
              'RECOMMEND',
              'NOT_RECOMMEND',
              'REJECT',
              'REMINDER_SENT',
            ] as const
          ).map((action) => {
            const active = actionFilter === action;
            const label =
              action === 'ALL'
                ? language === 'hi'
                  ? 'सभी कार्यवाहियाँ'
                  : 'All Actions'
                : action === 'APPROVE'
                  ? language === 'hi'
                    ? 'स्वीकृत'
                    : 'Approved'
                  : action === 'RECOMMEND'
                    ? language === 'hi'
                      ? 'संस्तुत / अग्रेषित'
                      : 'Recommended'
                    : action === 'NOT_RECOMMEND'
                      ? language === 'hi'
                        ? 'असंस्तुत'
                        : 'Not Rec.'
                      : action === 'REJECT'
                        ? language === 'hi'
                          ? 'अस्वीकृत'
                          : 'Rejected'
                        : language === 'hi'
                          ? 'रिमाइंडर'
                          : 'Follow-Up Reminders';
            return (
              <button
                key={action}
                type="button"
                onClick={() => setActionFilter(action)}
                className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                  active
                    ? 'bg-[#0F2744] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              language === 'hi'
                ? 'नाम, पीएनओ या टिप्पणी खोजें...'
                : 'Search name, PNO, or remarks...'
            }
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          />
        </div>
      </div>

      {isLoading ? (
        <TableSkeleton rows={6} columns={6} />
      ) : !seat ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई Authority Seat आवंटित नहीं है'
              : 'No Authority Seat Assigned'}
          </p>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <History className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {rows.length === 0
              ? language === 'hi'
                ? 'अभी तक कोई कार्यवाही दर्ज नहीं है'
                : 'No actions recorded yet'
              : language === 'hi'
                ? 'कोई मेल खाती प्रविष्टि नहीं मिली'
                : 'No matching action records'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 pb-24 md:pb-8">
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredRows.map(
              ({ log, actorSeat, application, applicant, unit, finalDecision }) => (
                <div
                  key={log.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {applicant?.full_name ?? '—'}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {applicant?.pno_number || 'Gazetted'}
                        {unit
                          ? ` · ${language === 'hi' ? unit.name_hi : unit.name_en}`
                          : ''}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        ACTION_BADGE_STYLES[log.action] ??
                        'border-indigo-200 bg-indigo-50 text-indigo-700'
                      }`}
                    >
                      {log.action === 'APPROVE'
                        ? language === 'hi'
                          ? 'स्वीकृत'
                          : 'Approved'
                        : log.action === 'RECOMMEND'
                          ? language === 'hi'
                            ? 'संस्तुत'
                            : 'Recommended'
                          : log.action === 'NOT_RECOMMEND' || log.action === 'NOT_RECOMMENDED'
                            ? language === 'hi'
                              ? 'असंस्तुत'
                              : 'Not Rec.'
                            : log.action === 'REJECT'
                              ? language === 'hi'
                                ? 'अस्वीकृत'
                                : 'Rejected'
                              : log.action}
                    </span>
                  </div>
                  <div className="space-y-1 text-xs text-slate-600">
                    {application && (
                      <p>
                        <span className="font-semibold text-slate-800">
                          {application.leave_type}
                        </span>{' '}
                        ({log.days_recommended ?? application.current_recommended_days}d) ·{' '}
                        {formatDisplayDate(application.start_date, language)}
                      </p>
                    )}
                    {heldSeats.length > 1 && actorSeat && (
                      <p className="text-[11px] font-medium text-indigo-700">
                        {language === 'hi' ? actorSeat.title_hi : actorSeat.title_en}
                      </p>
                    )}
                    {finalDecision && (
                      <p className="text-[11px] font-medium text-slate-700">
                        {language === 'hi' ? finalDecision.hi : finalDecision.en}
                      </p>
                    )}
                    {log.remarks && (
                      <p className="italic text-slate-600">“{log.remarks}”</p>
                    )}
                    <p className="text-[11px] text-slate-400">
                      {formatTimestampIst(log.created_at, language)}
                    </p>
                  </div>
                  {application &&
                    ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                      application.status
                    ) && (
                      <button
                        type="button"
                        onClick={() => setPassAppId(application.id)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'पास देखें / प्रिंट' : 'View / Print Pass'}</span>
                      </button>
                    )}
                </div>
              )
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'आवेदक / पीएनओ' : 'Applicant / PNO'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अवकाश विवरण' : 'Leave Details'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'कार्यवाही' : 'Action Taken'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अनुशंसित दिन' : 'Days Rec.'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अभ्युक्ति / टिप्पणी' : 'Remarks'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अंतिम स्थिति / निर्णय' : 'Final Outcome'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'दिनांक एवं समय' : 'Timestamp'}
                  </th>
                  <th className="px-4 py-3.5 text-right">
                    {language === 'hi' ? 'प्रमाण-पत्र' : 'Pass'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map(
                  ({ log, actorSeat, application, applicant, unit, finalDecision }) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-900">
                        {applicant?.full_name ?? '—'}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {applicant?.pno_number ?? '—'}
                        {unit
                          ? ` · ${language === 'hi' ? unit.name_hi : unit.name_en}`
                          : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">
                      {application ? (
                        <div>
                          <span className="font-semibold text-slate-800">
                            {application.leave_type}
                          </span>
                          <p className="text-[11px] text-slate-500">
                            {formatDisplayDate(application.start_date, language)}
                          </p>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          ACTION_BADGE_STYLES[log.action] ??
                          'border-indigo-200 bg-indigo-50 text-indigo-700'
                        }`}
                      >
                        {log.action === 'APPROVE'
                          ? language === 'hi'
                            ? 'स्वीकृत'
                            : 'Approved'
                          : log.action === 'RECOMMEND'
                            ? language === 'hi'
                              ? 'संस्तुत'
                              : 'Recommended'
                            : log.action === 'NOT_RECOMMEND' || log.action === 'NOT_RECOMMENDED'
                              ? language === 'hi'
                                ? 'असंस्तुत (Not Recommended)'
                                : 'Not Recommended'
                              : log.action === 'REJECT'
                                ? language === 'hi'
                                  ? 'अस्वीकृत'
                                  : 'Rejected'
                                : log.action}
                      </span>
                      {heldSeats.length > 1 && actorSeat && (
                        <p className="mt-1 text-[11px] font-medium text-indigo-700">
                          {language === 'hi' ? actorSeat.title_hi : actorSeat.title_en}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-xs font-semibold text-slate-800">
                      {log.days_recommended !== null ? `${log.days_recommended}d` : '—'}
                    </td>
                    <td className="max-w-xs px-4 py-3.5 text-xs text-slate-600">
                      {log.remarks || <span className="text-slate-400">—</span>}
                    </td>
                    <td className="max-w-xs px-4 py-3.5 text-xs font-medium text-slate-700">
                      {finalDecision
                        ? language === 'hi'
                          ? finalDecision.hi
                          : finalDecision.en
                        : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-500">
                      {formatTimestampIst(log.created_at, language)}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {application &&
                      ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                        application.status
                      ) ? (
                        <button
                          type="button"
                          onClick={() => setPassAppId(application.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>{language === 'hi' ? 'प्रमाण-पत्र' : 'Pass'}</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <LeavePassModal
        applicationId={passAppId}
        onClose={() => setPassAppId(null)}
      />
    </div>
  );
}
