'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  LogOut as LogOutIcon,
  Printer,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import {
  addDaysToYmd,
  formatDisplayDate,
  formatShortDate,
  formatTimestampIst,
} from '@/lib/leave-schedule';
import type {
  ApplicationStatus,
  LeaveApplication,
  Profile,
  Rank,
} from '@/types/database';

type DeskTab = 'APPROVED' | 'DEPARTED' | 'OVERSTAY' | 'RETURNED';

type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'mobile'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;

function getNowIstDateTimeLocal(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());

  const getPart = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? '00';
  const hour = getPart('hour') === '24' ? '00' : getPart('hour');
  return `${getPart('year')}-${getPart('month')}-${getPart('day')}T${hour}:${getPart('minute')}`;
}

function istLocalToIso(localValue: string): string {
  return `${localValue}:00+05:30`;
}

function formatLateDuration(diffMs: number): string {
  const totalMinutes = Math.max(1, Math.floor(diffMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours} hours`;
  return `${minutes} minutes`;
}

async function fetchMunshiDeskData(unitId: string): Promise<{
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  ranksById: Record<string, RankSnippet>;
}> {
  const supabase = createClient();

  // Real-time overstay & midnight expiry sync before loading desk
  await Promise.all([
    supabase.rpc('flag_overstay_leaves'),
    supabase.rpc('expire_unactioned_leaves'),
  ]);

  const [appsRes, ranksRes] = await Promise.all([
    supabase
      .from('leave_applications')
      .select('*')
      .eq('unit_id', unitId)
      .in('status', ['APPROVED', 'DEPARTED', 'OVERSTAY', 'RETURNED'])
      .order('start_date', { ascending: true }),
    supabase.from('ranks').select('id, name_en, name_hi, code'),
  ]);

  if (appsRes.error) throw appsRes.error;
  if (ranksRes.error) throw ranksRes.error;

  const applications = (appsRes.data ?? []) as LeaveApplication[];
  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const applicantsById: Record<string, ApplicantSnippet> = {};
  if (applications.length > 0) {
    const applicantIds = Array.from(new Set(applications.map((a) => a.applicant_id)));
    const { data: profilesData, error: profilesError } = await supabase
      .from('profiles')
      .select('id, pno_number, full_name, rank_id, mobile')
      .in('id', applicantIds);

    if (profilesError) throw profilesError;
    ((profilesData ?? []) as ApplicantSnippet[]).forEach((p) => {
      applicantsById[p.id] = p;
    });
  }

  return { applications, applicantsById, ranksById };
}

export function MunshiGdDeskView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [applicantsById, setApplicantsById] = useState<
    Record<string, ApplicantSnippet>
  >({});
  const [ranksById, setRanksById] = useState<Record<string, RankSnippet>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<DeskTab>('APPROVED');
  const [searchQuery, setSearchQuery] = useState('');

  // Departure Modal
  const [departApp, setDepartApp] = useState<LeaveApplication | null>(null);
  const [gdDepartureNo, setGdDepartureNo] = useState('');
  const [departureTimeLocal, setDepartureTimeLocal] = useState('');
  const [emergencyOverride, setEmergencyOverride] = useState(false);
  const [overrideRemark, setOverrideRemark] = useState('');
  const [isSavingDeparture, setIsSavingDeparture] = useState(false);

  // Return Modal
  const [returnApp, setReturnApp] = useState<LeaveApplication | null>(null);
  const [gdReturnNo, setGdReturnNo] = useState('');
  const [returnTimeLocal, setReturnTimeLocal] = useState('');
  const [returnNote, setReturnNote] = useState('');
  const [isSavingReturn, setIsSavingReturn] = useState(false);

  // Printable Pass Modal
  const [passAppId, setPassAppId] = useState<string | null>(null);

  const reloadDesk = useCallback(async () => {
    if (!profile?.unit_id) return;
    try {
      const res = await fetchMunshiDeskData(profile.unit_id);
      setApplications(res.applications);
      setApplicantsById(res.applicantsById);
      setRanksById(res.ranksById);
    } catch (err) {
      toast.error(
        language === 'hi'
          ? 'जीडी डेस्क लोड करने में त्रुटि'
          : 'Failed to load GD desk',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsLoading(false);
    }
  }, [profile, toast, language]);

  useEffect(() => {
    if (!profile?.unit_id) return;
    let cancelled = false;

    fetchMunshiDeskData(profile.unit_id)
      .then((res) => {
        if (cancelled) return;
        setApplications(res.applications);
        setApplicantsById(res.applicantsById);
        setRanksById(res.ranksById);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            language === 'hi'
              ? 'जीडी डेस्क लोड करने में त्रुटि'
              : 'Failed to load GD desk',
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
  }, [profile?.unit_id, toast, language]);

  const counts = useMemo(
    () => ({
      APPROVED: applications.filter((a) => a.status === 'APPROVED').length,
      DEPARTED: applications.filter((a) => a.status === 'DEPARTED').length,
      OVERSTAY: applications.filter((a) => a.status === 'OVERSTAY').length,
      RETURNED: applications.filter((a) => a.status === 'RETURNED').length,
    }),
    [applications]
  );

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((app) => {
      if (app.status !== activeTab) return false;
      if (!q) return true;
      const applicant = applicantsById[app.applicant_id];
      return (
        (applicant?.full_name ?? '').toLowerCase().includes(q) ||
        (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
        (app.gd_departure_no ?? '').toLowerCase().includes(q) ||
        (app.gd_return_no ?? '').toLowerCase().includes(q)
      );
    });
  }, [applications, applicantsById, activeTab, searchQuery]);

  function openDepartModal(app: LeaveApplication) {
    setDepartApp(app);
    setGdDepartureNo('');
    setDepartureTimeLocal(getNowIstDateTimeLocal());
    setEmergencyOverride(false);
    setOverrideRemark('');
  }

  function openReturnModal(app: LeaveApplication) {
    setReturnApp(app);
    setGdReturnNo('');
    setReturnTimeLocal(getNowIstDateTimeLocal());
    setReturnNote('');
  }

  const departureWindowStatus = useMemo(() => {
    if (!departApp || !departureTimeLocal) {
      return { isBeforeEligible: false, eligibleDateDisplay: '' };
    }
    const eligibleIso =
      departApp.departure_eligible_at ||
      `${addDaysToYmd(departApp.start_date, -1)}T12:00:00+05:30`;
    const selectedMs = new Date(istLocalToIso(departureTimeLocal)).getTime();
    const eligibleMs = new Date(eligibleIso).getTime();
    const depDayYmd = addDaysToYmd(departApp.start_date, -1);

    return {
      isBeforeEligible:
        !Number.isNaN(selectedMs) &&
        !Number.isNaN(eligibleMs) &&
        selectedMs < eligibleMs,
      eligibleDateDisplay: formatShortDate(depDayYmd, 'hi'),
    };
  }, [departApp, departureTimeLocal]);

  const returnLateInfo = useMemo(() => {
    if (!returnApp || !returnTimeLocal) {
      return { isLate: false, lateLabel: '' };
    }
    const deadlineIso =
      returnApp.return_deadline_at ||
      `${addDaysToYmd(returnApp.end_date, 1)}T12:00:00+05:30`;
    const selectedMs = new Date(istLocalToIso(returnTimeLocal)).getTime();
    const deadlineMs = new Date(deadlineIso).getTime();

    if (
      !Number.isNaN(selectedMs) &&
      !Number.isNaN(deadlineMs) &&
      selectedMs > deadlineMs
    ) {
      return {
        isLate: true,
        lateLabel: `Late by ${formatLateDuration(selectedMs - deadlineMs)}`,
      };
    }

    return { isLate: false, lateLabel: '' };
  }, [returnApp, returnTimeLocal]);

  async function handleConfirmDeparture(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!departApp) return;

    const trimmedGd = gdDepartureNo.trim();
    if (!trimmedGd) {
      toast.error('GD Number required', 'Please enter the GD Departure Number.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(departureTimeLocal)) {
      toast.error(
        'Invalid departure time',
        'Please select a valid departure date and time.'
      );
      return;
    }

    if (departureWindowStatus.isBeforeEligible) {
      if (!emergencyOverride || !overrideRemark.trim()) {
        toast.error(
          'Departure window not open yet',
          'Check Emergency Override and enter mandatory remark if departing early on official orders.'
        );
        return;
      }
    }

    setIsSavingDeparture(true);
    try {
      const supabase = createClient();
      const departedIso = istLocalToIso(departureTimeLocal);
      const remarkToSave = departureWindowStatus.isBeforeEligible
        ? `Emergency Override Departure: ${overrideRemark.trim()}`
        : null;

      const { error } = await supabase
        .from('leave_applications')
        .update({
          status: 'DEPARTED',
          gd_departure_no: trimmedGd,
          departed_at: departedIso,
          gd_remarks: remarkToSave,
        })
        .eq('id', departApp.id);

      if (error) throw error;

      toast.success(
        language === 'hi' ? 'रवानगी दर्ज हो गई' : 'Departure recorded',
        `GD No: ${trimmedGd}`
      );
      setDepartApp(null);
      await reloadDesk();
    } catch (err) {
      toast.error(
        'Failed to mark departed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingDeparture(false);
    }
  }

  async function handleConfirmReturn(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!returnApp) return;

    const trimmedGd = gdReturnNo.trim();
    if (!trimmedGd) {
      toast.error('GD Number required', 'Please enter the GD Return Number.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(returnTimeLocal)) {
      toast.error(
        'Invalid return time',
        'Please select a valid return date and time.'
      );
      return;
    }

    const returnedIsoCheck = istLocalToIso(returnTimeLocal);
    if (returnApp.departed_at) {
      const depMs = new Date(returnApp.departed_at).getTime();
      const retMs = new Date(returnedIsoCheck).getTime();
      if (!Number.isNaN(depMs) && !Number.isNaN(retMs) && retMs < depMs) {
        toast.error(
          'Invalid return timestamp',
          'Return time cannot be earlier than departure time.'
        );
        return;
      }
    }

    setIsSavingReturn(true);
    try {
      const supabase = createClient();
      const returnedIso = istLocalToIso(returnTimeLocal);
      const combinedNotes = [
        returnApp.gd_remarks,
        returnLateInfo.isLate ? `Return Audit: ${returnLateInfo.lateLabel}` : null,
        returnNote.trim() ? `Return Remark: ${returnNote.trim()}` : null,
      ]
        .filter(Boolean)
        .join(' | ');

      const { error } = await supabase
        .from('leave_applications')
        .update({
          status: 'RETURNED',
          gd_return_no: trimmedGd,
          returned_at: returnedIso,
          gd_remarks: combinedNotes || null,
        })
        .eq('id', returnApp.id);

      if (error) throw error;

      toast.success(
        language === 'hi' ? 'आमद दर्ज हो गई' : 'Return recorded',
        `GD No: ${trimmedGd}`
      );
      setReturnApp(null);
      await reloadDesk();
    } catch (err) {
      toast.error(
        'Failed to mark returned',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingReturn(false);
    }
  }

  if (!profile) return null;

  const unitName = profile.unit
    ? language === 'hi'
      ? profile.unit.name_hi
      : profile.unit.name_en
    : null;

  const tabs: { key: DeskTab; label: string; count: number; isAlert?: boolean }[] = [
    {
      key: 'APPROVED',
      label: 'रवानगी हेतु लंबित (Ready for Departure)',
      count: counts.APPROVED,
    },
    {
      key: 'DEPARTED',
      label: 'अवकाश पर (Currently On Leave)',
      count: counts.DEPARTED,
    },
    {
      key: 'OVERSTAY',
      label: 'विलंब / ओवरस्टे (Overstay Alert)',
      count: counts.OVERSTAY,
      isAlert: true,
    },
    {
      key: 'RETURNED',
      label: 'आमद पूर्ण (Returned)',
      count: counts.RETURNED,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <BookOpenCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'जीडी रवानगी / आमद डेस्क'
                : 'GD Departure / Return Desk'}
            </h1>
            <p className="text-xs text-slate-500">
              {unitName
                ? `${unitName} · General Diary Leave Movement Register`
                : 'General Diary Leave Movement Register'}
            </p>
          </div>
        </div>
      </div>

      {!profile.unit_id ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Unit Not Assigned
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Please ask Super Admin to assign your Unit/Thana to access the GD Desk.
          </p>
        </div>
      ) : (
        <>
          {/* Tabs + Search */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap gap-2">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.key;
                const badgeTone = tab.isAlert
                  ? isActive
                    ? 'bg-red-600 text-white'
                    : tab.count > 0
                      ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : isActive
                    ? 'bg-[#0F2744] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200';

                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`inline-flex items-center gap-2 rounded-xl border border-transparent px-3.5 py-2 text-xs font-semibold transition-colors ${badgeTone}`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : tab.isAlert && tab.count > 0
                            ? 'bg-red-200 text-red-900'
                            : 'bg-white text-slate-700'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Name, PNO, or GD Number..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Table */}
          {isLoading ? (
            <TableSkeleton rows={5} columns={6} />
          ) : filteredApps.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                No records in this category
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Applications in your unit with status {activeTab} will appear here.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5">Personnel / PNO</th>
                      <th className="px-4 py-3.5">Leave &amp; Dates</th>
                      <th className="px-4 py-3.5">Schedule (IST)</th>
                      <th className="px-4 py-3.5">GD Entries</th>
                      <th className="px-4 py-3.5">Status</th>
                      <th className="px-4 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredApps.map((app) => {
                      const applicant = applicantsById[app.applicant_id];
                      const rank = applicant?.rank_id
                        ? ranksById[applicant.rank_id]
                        : null;
                      const isOverstay = app.status === 'OVERSTAY';

                      return (
                        <tr
                          key={app.id}
                          className={
                            isOverstay
                              ? 'bg-red-50/40 hover:bg-red-50/70'
                              : 'hover:bg-slate-50/70'
                          }
                        >
                          <td className="px-4 py-3.5">
                            <p className="font-medium text-slate-900">
                              {applicant?.full_name ?? '—'}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {applicant?.pno_number ?? '—'}
                              {rank ? ` · ${rank.code}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            <span className="inline-flex rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-800">
                              {app.leave_type} · {app.current_recommended_days}d
                            </span>
                            <p className="mt-1 text-slate-600">
                              {formatDisplayDate(app.start_date, 'en')} –{' '}
                              {formatDisplayDate(app.end_date, 'en')}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-[11px] text-slate-600">
                            <p>
                              <span className="font-semibold text-emerald-700">
                                Dep Eligible:
                              </span>{' '}
                              {formatShortDate(addDaysToYmd(app.start_date, -1), 'en')},
                              12:00 PM
                            </p>
                            <p className="mt-0.5">
                              <span className="font-semibold text-amber-700">
                                Ret Deadline:
                              </span>{' '}
                              {formatShortDate(addDaysToYmd(app.end_date, 1), 'en')},
                              12:00 PM
                            </p>
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs text-slate-700">
                            {app.gd_departure_no ? (
                              <p>Dep: {app.gd_departure_no}</p>
                            ) : (
                              <span className="text-slate-400">Dep: —</span>
                            )}
                            {app.gd_return_no && (
                              <p className="mt-0.5 text-emerald-700">
                                Ret: {app.gd_return_no}
                              </p>
                            )}
                            {app.gd_remarks && (
                              <p className="mt-0.5 font-sans text-[10px] text-slate-500">
                                {app.gd_remarks}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                isOverstay
                                  ? 'border-red-300 bg-red-100 text-red-800'
                                  : app.status === 'APPROVED'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : app.status === 'DEPARTED'
                                      ? 'border-sky-200 bg-sky-50 text-sky-700'
                                      : 'border-slate-200 bg-slate-100 text-slate-700'
                              }`}
                            >
                              {isOverstay && <AlertTriangle className="h-3 w-3" />}
                              <span>{app.status as ApplicationStatus}</span>
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setPassAppId(app.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Printer className="h-3.5 w-3.5" />
                                <span>Leave Pass</span>
                              </button>

                              {app.status === 'APPROVED' && (
                                <button
                                  type="button"
                                  onClick={() => openDepartModal(app)}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#16365C]"
                                >
                                  <LogOutIcon className="h-3.5 w-3.5" />
                                  <span>रवानगी दर्ज करें (Depart)</span>
                                </button>
                              )}

                              {(app.status === 'DEPARTED' ||
                                app.status === 'OVERSTAY') && (
                                <button
                                  type="button"
                                  onClick={() => openReturnModal(app)}
                                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                                    isOverstay
                                      ? 'bg-red-600 hover:bg-red-700'
                                      : 'bg-emerald-600 hover:bg-emerald-700'
                                  }`}
                                >
                                  <LogIn className="h-3.5 w-3.5" />
                                  <span>आमद दर्ज करें (Return)</span>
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
          )}
        </>
      )}

      {/* Mark Departed Modal */}
      <Modal
        open={Boolean(departApp)}
        onClose={() => !isSavingDeparture && setDepartApp(null)}
        title="रवानगी दर्ज करें / Mark Departed"
        subtitle={
          departApp
            ? `${applicantsById[departApp.applicant_id]?.full_name ?? ''} (${
                applicantsById[departApp.applicant_id]?.pno_number ?? ''
              })`
            : undefined
        }
      >
        {departApp && (
          <form onSubmit={handleConfirmDeparture} className="space-y-4">
            {departureWindowStatus.isBeforeEligible && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <p className="font-semibold">
                      रवानगी की पात्रता {departureWindowStatus.eligibleDateDisplay} को
                      दोपहर 12:00 बजे के बाद शुरू होगी
                    </p>
                    <p className="mt-0.5 text-amber-800">
                      Departure before 12:00 PM eligibility requires Emergency
                      Override with official remark.
                    </p>
                  </div>
                </div>

                <label className="mt-3 flex items-center gap-2 font-semibold text-amber-950">
                  <input
                    type="checkbox"
                    checked={emergencyOverride}
                    onChange={(e) => setEmergencyOverride(e.target.checked)}
                    className="h-4 w-4 rounded border-amber-400 text-[#0F2744]"
                  />
                  <span>Emergency Override (Urgent Official Orders)</span>
                </label>

                {emergencyOverride && (
                  <input
                    type="text"
                    required
                    value={overrideRemark}
                    onChange={(e) => setOverrideRemark(e.target.value)}
                    placeholder="Mandatory order / override remark..."
                    className="mt-2 w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  />
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                GD Departure Number <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={gdDepartureNo}
                onChange={(e) => setGdDepartureNo(e.target.value)}
                placeholder="e.g. GD-42/2026"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Departure Time (IST)
              </label>
              <input
                type="datetime-local"
                required
                value={departureTimeLocal}
                onChange={(e) => setDepartureTimeLocal(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isSavingDeparture}
                onClick={() => setDepartApp(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isSavingDeparture ||
                  (departureWindowStatus.isBeforeEligible &&
                    (!emergencyOverride || !overrideRemark.trim()))
                }
                className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSavingDeparture && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Confirm Departure</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Mark Returned Modal */}
      <Modal
        open={Boolean(returnApp)}
        onClose={() => !isSavingReturn && setReturnApp(null)}
        title="आमद दर्ज करें / Mark Returned"
        subtitle={
          returnApp
            ? `${applicantsById[returnApp.applicant_id]?.full_name ?? ''} (${
                applicantsById[returnApp.applicant_id]?.pno_number ?? ''
              })`
            : undefined
        }
      >
        {returnApp && (
          <form onSubmit={handleConfirmReturn} className="space-y-4">
            {returnApp.return_deadline_at && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                <span className="font-semibold">Return Deadline:</span>{' '}
                {formatTimestampIst(returnApp.return_deadline_at, 'en')}
              </div>
            )}

            {returnLateInfo.isLate && (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-semibold">{returnLateInfo.lateLabel}</p>
                  <p className="mt-0.5">
                    Return is past the 12:00 PM deadline. Late duration will be
                    saved automatically in the GD audit remarks.
                  </p>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                GD Return Number <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={gdReturnNo}
                onChange={(e) => setGdReturnNo(e.target.value)}
                placeholder="e.g. GD-18/2026"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Return Time (IST)
              </label>
              <input
                type="datetime-local"
                required
                value={returnTimeLocal}
                onChange={(e) => setReturnTimeLocal(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Remarks (Optional)
              </label>
              <input
                type="text"
                value={returnNote}
                onChange={(e) => setReturnNote(e.target.value)}
                placeholder="Optional return remark..."
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isSavingReturn}
                onClick={() => setReturnApp(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingReturn}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {isSavingReturn && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Confirm Return</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Printable Official Leave Pass Modal */}
      <LeavePassModal
        applicationId={passAppId}
        onClose={() => setPassAppId(null)}
      />
    </div>
  );
}
