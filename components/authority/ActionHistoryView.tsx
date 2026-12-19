'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  History,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import {
  addDaysToYmd,
  downloadCsv,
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
  applicant: Pick<Profile, 'id' | 'pno_number' | 'full_name' | 'mobile'> | null;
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
          .select('id, pno_number, full_name, mobile')
          .in('id', ids);
        if (error) throw error;
        return (data ?? []) as Pick<Profile, 'id' | 'pno_number' | 'full_name' | 'mobile'>[];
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
    Pick<Profile, 'id' | 'pno_number' | 'full_name' | 'mobile'>
  >();
  ((applicantsRes.data ?? []) as Pick<Profile, 'id' | 'pno_number' | 'full_name' | 'mobile'>[]).forEach(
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
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [rows, setRows] = useState<ActionHistoryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('ALL');
  const [includeAllHistory, setIncludeAllHistory] = useState(false);
  const [detailRow, setDetailRow] = useState<ActionHistoryRow | null>(null);
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const [leaveProfileTarget, setLeaveProfileTarget] =
    useState<DrawerPersonnelProfile | null>(null);
  const languageRef = useRef(language);
  const profileId = profile?.id ?? null;
  const profileSeatId = profile?.seat_id ?? null;

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const handleRefresh = useCallback(async () => {
    if (!profileId) return;
    setIsRefreshing(true);
    setLoadError(null);
    try {
      const res = await fetchActionHistory(profileId, profileSeatId, includeAllHistory);
      setSeat(res.seat);
      setHeldSeats(res.heldSeats);
      setRows(res.rows);
      toast.success(language === 'hi' ? 'इतिहास अपडेट हुआ' : 'History refreshed');
    } catch (err) {
      const msg = err instanceof Error ? err.message : undefined;
      setLoadError(msg ?? (language === 'hi' ? 'डेटा लोड नहीं हो सका' : 'Unable to load action history'));
      toast.error(
        language === 'hi' ? 'रीफ़्रेश विफल' : 'Refresh failed',
        msg
      );
    } finally {
      setIsRefreshing(false);
    }
  }, [profileId, profileSeatId, includeAllHistory, toast, language]);

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchActionHistory(profileId, profileSeatId, includeAllHistory)
      .then((res) => {
        if (cancelled) return;
        setLoadError(null);
        setSeat(res.seat);
        setHeldSeats(res.heldSeats);
        setRows(res.rows);
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : undefined;
          setLoadError(
            msg ??
              (languageRef.current === 'hi'
                ? 'कार्यवाही इतिहास लोड नहीं हो सका'
                : 'Unable to load action history')
          );
          toast.error(
            languageRef.current === 'hi'
              ? 'कार्यवाही इतिहास लोड करने में त्रुटि'
              : 'Failed to load action history',
            msg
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

  const unitOptions = useMemo(() => {
    const map = new Map<string, Pick<Unit, 'id' | 'name_en' | 'name_hi'>>();
    rows.forEach((r) => {
      if (r.unit) map.set(r.unit.id, r.unit);
    });
    return Array.from(map.values()).sort((a, b) => a.name_en.localeCompare(b.name_en));
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (chargeFilter !== 'ALL' && row.log.actor_seat_id !== chargeFilter) {
        return false;
      }
      if (unitFilter !== 'ALL' && row.unit?.id !== unitFilter) {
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
      const unitEn = (row.unit?.name_en ?? '').toLowerCase();
      const unitHi = (row.unit?.name_hi ?? '').toLowerCase();
      const lType = (row.application?.leave_type ?? '').toLowerCase();
      return (
        name.includes(q) ||
        pno.includes(q) ||
        remarks.includes(q) ||
        unitEn.includes(q) ||
        unitHi.includes(q) ||
        lType.includes(q)
      );
    });
  }, [rows, searchQuery, actionFilter, chargeFilter, unitFilter]);

  function openLeaveProfileForRow(row: ActionHistoryRow) {
    if (!row.applicant) return;
    setLeaveProfileTarget({
      id: row.applicant.id,
      full_name: row.applicant.full_name,
      pno_number: row.applicant.pno_number,
      mobile: row.applicant.mobile,
      cug_number: null,
      unit: row.unit,
    });
  }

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLoading || filteredRows.length === 0}
            onClick={() => {
              const headers = [
                'PNO',
                'Applicant Name',
                'Unit',
                'Leave Type',
                'Start Date',
                'End Date',
                'Action',
                'Days Rec',
                'Remarks',
                'Final Outcome',
                'Action Time',
              ];
              const csvRows = filteredRows.map((r) => [
                r.applicant?.pno_number ?? '',
                r.applicant?.full_name ?? '',
                r.unit?.name_en ?? '',
                r.application?.leave_type ?? '',
                r.application?.start_date ?? '',
                r.application?.end_date ?? '',
                r.log.action,
                r.log.days_recommended ?? '',
                r.log.remarks ?? '',
                r.finalDecision?.en ?? '',
                formatTimestampIst(r.log.created_at, 'en'),
              ]);
              downloadCsv(`action-history-${getTodayIstYmd()}.csv`, headers, csvRows);
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isLoading || isRefreshing}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              setIncludeAllHistory((prev) => !prev);
            }}
            disabled={isLoading}
            className={`inline-flex min-h-[38px] items-center justify-center whitespace-nowrap rounded-xl border px-3.5 text-xs font-semibold transition-colors disabled:opacity-60 sm:h-9 sm:min-h-0 ${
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

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {unitOptions.length > 1 && (
            <select
              aria-label="Filter by Unit"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-48"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी इकाइयाँ / थाने' : 'All Units'}
              </option>
              {unitOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {language === 'hi' ? u.name_hi : u.name_en}
                </option>
              ))}
            </select>
          )}

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'नाम, पीएनओ, थाना या टिप्पणी खोजें...'
                  : 'Search name, PNO, unit, remarks...'
              }
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            />
          </div>
        </div>
      </div>

      {isLoading ? (
        <TableSkeleton rows={6} columns={6} />
      ) : loadError && !seat ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कार्यवाही इतिहास लोड नहीं हो सका'
              : 'Could Not Load Action History'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isRefreshing}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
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
                      {applicant ? (
                        <button
                          type="button"
                          onClick={() => openLeaveProfileForRow({ log, actorSeat, application, applicant, unit, finalDecision })}
                          className="truncate text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {applicant.full_name}
                        </button>
                      ) : (
                        <p className="truncate text-sm font-semibold text-slate-900">—</p>
                      )}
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
                        {formatDisplayDate(application.start_date, language)} –{' '}
                        {formatDisplayDate(application.end_date, language)}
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
                  {application && (
                    <div
                      className={`grid gap-2 border-t border-slate-100 pt-2.5 ${
                        ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                          application.status
                        )
                          ? 'grid-cols-2'
                          : 'grid-cols-1'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setDetailRow({
                            log,
                            actorSeat,
                            application,
                            applicant,
                            unit,
                            finalDecision,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'विवरण' : 'View Details'}</span>
                      </button>
                      {['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                        application.status
                      ) && (
                        <button
                          type="button"
                          onClick={() => setPassAppId(application.id)}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#0F2744]/20 bg-[#0F2744]/5 px-3 text-xs font-semibold text-[#0F2744]"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>{language === 'hi' ? 'पास प्रिंट' : 'Pass'}</span>
                        </button>
                      )}
                    </div>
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
                      {applicant ? (
                        <button
                          type="button"
                          onClick={() =>
                            openLeaveProfileForRow({
                              log,
                              actorSeat,
                              application,
                              applicant,
                              unit,
                              finalDecision,
                            })
                          }
                          className="text-left font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {applicant.full_name}
                        </button>
                      ) : (
                        <p className="font-medium text-slate-900">—</p>
                      )}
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
                            {application.leave_type} ({application.applied_days}d)
                          </span>
                          <p className="text-[11px] text-slate-500 whitespace-nowrap">
                            {formatDisplayDate(application.start_date, language)} –{' '}
                            {formatDisplayDate(application.end_date, language)}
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
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      {application ? (
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setDetailRow({
                                log,
                                actorSeat,
                                application,
                                applicant,
                                unit,
                                finalDecision,
                              })
                            }
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>{language === 'hi' ? 'विवरण' : 'Details'}</span>
                          </button>
                          {['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                            application.status
                          ) && (
                            <button
                              type="button"
                              onClick={() => setPassAppId(application.id)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 text-xs font-semibold text-[#0F2744] hover:bg-[#0F2744]/10"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              <span>{language === 'hi' ? 'पास' : 'Pass'}</span>
                            </button>
                          )}
                        </div>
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

      <Modal
        open={Boolean(detailRow?.application)}
        onClose={() => setDetailRow(null)}
        title={
          detailRow?.application
            ? `${
                language === 'hi' ? 'अवकाश आवेदन विवरण' : 'Leave Action Details'
              } #${detailRow.application.id.slice(0, 8).toUpperCase()}`
            : ''
        }
        subtitle={
          detailRow?.applicant
            ? `${detailRow.applicant.full_name} (${detailRow.applicant.pno_number || 'Gazetted'})`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {detailRow?.application && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div>
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  {language === 'hi' ? 'प्रकार व अवधि' : 'Leave & Period'}
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {detailRow.application.leave_type} · {detailRow.application.applied_days}d →{' '}
                  {detailRow.application.current_recommended_days}d
                </p>
                <p className="text-slate-600">
                  {formatDisplayDate(detailRow.application.start_date, language)} –{' '}
                  {formatDisplayDate(detailRow.application.end_date, language)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  {language === 'hi' ? 'इकाई व स्थिति' : 'Unit & Outcome'}
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {detailRow.unit
                    ? language === 'hi'
                      ? detailRow.unit.name_hi
                      : detailRow.unit.name_en
                    : '—'}
                </p>
                <p className="text-slate-600">{detailRow.application.status}</p>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                {language === 'hi' ? 'आवेदन का कारण' : 'Leave Reason'}
              </p>
              <p className="text-sm text-slate-800">{detailRow.application.reason}</p>
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                {detailRow.application.leave_address && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{detailRow.application.leave_address}</span>
                  </span>
                )}
                {(detailRow.application.contact_mobile || detailRow.applicant?.mobile) && (
                  <a
                    href={`tel:${detailRow.application.contact_mobile || detailRow.applicant?.mobile}`}
                    className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                  >
                    <Phone className="h-3.5 w-3.5 text-emerald-600" />
                    <span>
                      {detailRow.application.contact_mobile || detailRow.applicant?.mobile}
                    </span>
                  </a>
                )}
                {detailRow.application.gd_departure_no && (
                  <span className="font-mono">Dep GD: {detailRow.application.gd_departure_no}</span>
                )}
                {detailRow.application.gd_return_no && (
                  <span className="font-mono">Ret GD: {detailRow.application.gd_return_no}</span>
                )}
              </div>
              {detailRow.application.attachment_path && (
                <div className="pt-1">
                  <AttachmentViewButton
                    leaveId={detailRow.application.id}
                    attachmentPath={detailRow.application.attachment_path}
                    attachmentName={detailRow.application.attachment_name}
                    compact
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              {detailRow.applicant && (
                <button
                  type="button"
                  onClick={() => {
                    const targetRow = detailRow;
                    setDetailRow(null);
                    openLeaveProfileForRow(targetRow);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  <span>{language === 'hi' ? 'पूर्ण अवकाश इतिहास' : 'Leave Profile'}</span>
                </button>
              )}
              {['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(
                detailRow.application.status
              ) && (
                <button
                  type="button"
                  onClick={() => {
                    const appId = detailRow.application!.id;
                    setDetailRow(null);
                    setPassAppId(appId);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 text-xs font-semibold text-white hover:bg-[#16365C]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{language === 'hi' ? 'पास देखें' : 'Leave Pass'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'बंद करें' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <LeavePassModal
        applicationId={passAppId}
        onClose={() => setPassAppId(null)}
      />

      {leaveProfileTarget && (
        <PersonnelLeaveProfileDrawer
          profile={leaveProfileTarget}
          onClose={() => setLeaveProfileTarget(null)}
        />
      )}
    </div>
  );
}
