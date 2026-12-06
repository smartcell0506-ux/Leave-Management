'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Printer, Search, ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { formatDisplayDate, formatTimestampIst } from '@/lib/leave-schedule';
import type {
  ApplicationStatus,
  LeaveApplication,
  Profile,
  Rank,
  Seat,
  Unit,
} from '@/types/database';

type StatusFilter = 'ALL' | 'APPROVED' | 'DEPARTED' | 'OVERSTAY';

type UnitSnippet = Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>;
type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'mobile'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;

const STATUS_BADGE_STYLES: Record<string, string> = {
  APPROVED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  DEPARTED: 'border-sky-200 bg-sky-50 text-sky-700',
  OVERSTAY: 'border-rose-300 bg-rose-50 text-rose-800',
};

async function fetchUnitLeaveStatusData(
  userId: string,
  profileSeatId: string | null
): Promise<{
  seat: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> | null;
  mappedUnits: UnitSnippet[];
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  ranksById: Record<string, RankSnippet>;
  unitsById: Record<string, UnitSnippet>;
}> {
  const supabase = createClient();

  let seatInfo: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi'> | null =
    null;

  if (profileSeatId) {
    const { data } = await supabase
      .from('seats')
      .select('id, seat_code, title_en, title_hi')
      .eq('id', profileSeatId)
      .maybeSingle();
    seatInfo = (data ?? null) as Pick<
      Seat,
      'id' | 'seat_code' | 'title_en' | 'title_hi'
    > | null;
  } else {
    const { data } = await supabase
      .from('seats')
      .select('id, seat_code, title_en, title_hi')
      .eq('user_id', userId)
      .maybeSingle();
    seatInfo = (data ?? null) as Pick<
      Seat,
      'id' | 'seat_code' | 'title_en' | 'title_hi'
    > | null;
  }

  if (!seatInfo) {
    return {
      seat: null,
      mappedUnits: [],
      applications: [],
      applicantsById: {},
      ranksById: {},
      unitsById: {},
    };
  }

  const { data: routingRows, error: routingError } = await supabase
    .from('routing_matrix')
    .select('unit_id')
    .or(
      `level_1_seat_id.eq.${seatInfo.id},level_2_seat_id.eq.${seatInfo.id},level_3_seat_id.eq.${seatInfo.id},level_4_seat_id.eq.${seatInfo.id}`
    );

  if (routingError) throw routingError;

  const mappedUnitIds = Array.from(
    new Set((routingRows ?? []).map((r) => r.unit_id as string))
  );

  if (mappedUnitIds.length === 0) {
    return {
      seat: seatInfo,
      mappedUnits: [],
      applications: [],
      applicantsById: {},
      ranksById: {},
      unitsById: {},
    };
  }

  // Real-time overstay check before reading unit status
  await supabase.rpc('flag_overstay_leaves');

  const [unitsRes, appsRes, ranksRes] = await Promise.all([
    supabase
      .from('units')
      .select('id, name_en, name_hi, unit_type')
      .in('id', mappedUnitIds)
      .order('name_en', { ascending: true }),
    supabase
      .from('leave_applications')
      .select('*')
      .in('unit_id', mappedUnitIds)
      .in('status', ['APPROVED', 'DEPARTED', 'OVERSTAY'])
      .order('start_date', { ascending: true }),
    supabase.from('ranks').select('id, name_en, name_hi, code'),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (appsRes.error) throw appsRes.error;
  if (ranksRes.error) throw ranksRes.error;

  const mappedUnits = (unitsRes.data ?? []) as UnitSnippet[];
  const applications = (appsRes.data ?? []) as LeaveApplication[];

  const unitsById: Record<string, UnitSnippet> = {};
  mappedUnits.forEach((u) => {
    unitsById[u.id] = u;
  });

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const applicantsById: Record<string, ApplicantSnippet> = {};
  if (applications.length > 0) {
    const applicantIds = Array.from(new Set(applications.map((a) => a.applicant_id)));
    const { data: applicantsData, error: applicantsError } = await supabase
      .from('profiles')
      .select('id, pno_number, full_name, rank_id, mobile')
      .in('id', applicantIds);

    if (applicantsError) throw applicantsError;
    ((applicantsData ?? []) as ApplicantSnippet[]).forEach((p) => {
      applicantsById[p.id] = p;
    });
  }

  return {
    seat: seatInfo,
    mappedUnits,
    applications,
    applicantsById,
    ranksById,
    unitsById,
  };
}

export function UnitLeaveStatusView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [seat, setSeat] = useState<Pick<
    Seat,
    'id' | 'seat_code' | 'title_en' | 'title_hi'
  > | null>(null);
  const [mappedUnits, setMappedUnits] = useState<UnitSnippet[]>([]);
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [applicantsById, setApplicantsById] = useState<
    Record<string, ApplicantSnippet>
  >({});
  const [ranksById, setRanksById] = useState<Record<string, RankSnippet>>({});
  const [unitsById, setUnitsById] = useState<Record<string, UnitSnippet>>({});
  const [isLoading, setIsLoading] = useState(true);

  const [unitFilter, setUnitFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [passAppId, setPassAppId] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;

    fetchUnitLeaveStatusData(profile.id, profile.seat_id)
      .then((res) => {
        if (cancelled) return;
        setSeat(res.seat);
        setMappedUnits(res.mappedUnits);
        setApplications(res.applications);
        setApplicantsById(res.applicantsById);
        setRanksById(res.ranksById);
        setUnitsById(res.unitsById);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            language === 'hi'
              ? 'इकाई अवकाश स्थिति लोड करने में त्रुटि'
              : 'Failed to load unit leave status',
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
  }, [profile, toast, language]);

  const counts = useMemo(() => {
    const unitScoped =
      unitFilter === 'ALL'
        ? applications
        : applications.filter((a) => a.unit_id === unitFilter);
    return {
      approved: unitScoped.filter((a) => a.status === 'APPROVED').length,
      departed: unitScoped.filter((a) => a.status === 'DEPARTED').length,
      overstay: unitScoped.filter((a) => a.status === 'OVERSTAY').length,
    };
  }, [applications, unitFilter]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((app) => {
      if (unitFilter !== 'ALL' && app.unit_id !== unitFilter) return false;
      if (statusFilter !== 'ALL' && app.status !== statusFilter) return false;
      if (!q) return true;
      const applicant = applicantsById[app.applicant_id];
      return (
        (applicant?.full_name ?? '').toLowerCase().includes(q) ||
        (applicant?.pno_number ?? '').toLowerCase().includes(q)
      );
    });
  }, [applications, applicantsById, unitFilter, statusFilter, searchQuery]);

  if (!profile) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
          <Activity className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            {language === 'hi' ? 'इकाई अवकाश स्थिति' : 'Unit Leave Status'}
          </h1>
          <p className="text-xs text-slate-500">
            {seat
              ? `${language === 'hi' ? seat.title_hi : seat.title_en} (${mappedUnits.length} ${
                  language === 'hi' ? 'संबद्ध इकाइयाँ' : 'mapped units'
                })`
              : language === 'hi'
                ? 'आपके अधीन इकाइयों में स्वीकृत, प्रस्थान एवं ओवरस्टे कार्मिक'
                : 'Read-only overview of approved, departed, and overstay personnel in your mapped units'}
          </p>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-emerald-200/80 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-emerald-700">
            {language === 'hi' ? 'स्वीकृत (प्रस्थान शेष)' : 'Approved'}
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            {counts.approved}
          </p>
        </div>
        <div className="rounded-2xl border border-sky-200/80 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-sky-700">
            {language === 'hi' ? 'अवकाश पर (Departed)' : 'Departed'}
          </p>
          <p className="mt-1 text-2xl font-bold text-sky-700">
            {counts.departed}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200/80 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-rose-700">
            {language === 'hi' ? 'ओवरस्टे (Overstay)' : 'Overstay'}
          </p>
          <p className="mt-1 text-2xl font-bold text-rose-700">
            {counts.overstay}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by Unit or Thana"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          >
            <option value="ALL">
              {language === 'hi' ? 'सभी संबद्ध इकाइयाँ' : 'All Mapped Units'}
            </option>
            {mappedUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {language === 'hi' ? u.name_hi : u.name_en} ({u.unit_type})
              </option>
            ))}
          </select>

          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'APPROVED', 'DEPARTED', 'OVERSTAY'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === st
                    ? 'bg-[#0F2744] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st === 'ALL' ? 'All' : st}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={language === 'hi' ? 'नाम या पीएनओ...' : 'Search Name or PNO...'}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {/* Table */}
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
      ) : filteredApps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Activity className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई सक्रिय या स्वीकृत अवकाश रिकॉर्ड नहीं मिला'
              : 'No approved, departed, or overstay personnel found'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {mappedUnits.length === 0
              ? language === 'hi'
                ? 'आपकी सीट से कोई यूनिट रूटिंग मैट्रिक्स में संबद्ध नहीं है।'
                : 'No units are currently mapped to your seat in the Routing Matrix.'
              : language === 'hi'
                ? 'चयनित फ़िल्टर के लिए कोई रिकॉर्ड उपलब्ध नहीं है।'
                : 'Try adjusting the unit or status filter.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'कार्मिक / पीएनओ' : 'Personnel / PNO'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'इकाई / थाना' : 'Unit / Thana'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'प्रकार एवं दिन' : 'Leave & Days'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अवकाश अवधि' : 'Leave Period'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'आमद अंतिम समय-सीमा' : 'Return Deadline'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'स्थिति' : 'Status'}
                  </th>
                  <th className="px-4 py-3.5 text-right">
                    {language === 'hi' ? 'प्रमाण-पत्र' : 'Pass'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApps.map((app) => {
                  const applicant = applicantsById[app.applicant_id];
                  const rank = applicant?.rank_id
                    ? ranksById[applicant.rank_id]
                    : null;
                  const unit = unitsById[app.unit_id];

                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-slate-900">
                          {applicant?.full_name ?? '—'}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {applicant?.pno_number ?? '—'}
                          {rank
                            ? ` · ${
                                language === 'hi' ? rank.name_hi : rank.name_en
                              }`
                            : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        {unit
                          ? language === 'hi'
                            ? unit.name_hi
                            : unit.name_en
                          : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-800">
                          {app.leave_type}
                        </span>
                        <span className="ml-2 font-semibold text-slate-900">
                          {app.current_recommended_days}d
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        {formatDisplayDate(app.start_date, language)} –{' '}
                        {formatDisplayDate(app.end_date, language)}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600">
                        {app.return_deadline_at
                          ? formatTimestampIst(app.return_deadline_at, language)
                          : '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            STATUS_BADGE_STYLES[app.status as ApplicationStatus] ??
                            'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        >
                          {app.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => setPassAppId(app.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>{language === 'hi' ? 'प्रमाण-पत्र' : 'Leave Pass'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
