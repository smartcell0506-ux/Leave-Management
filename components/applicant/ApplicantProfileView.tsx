'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  Edit2,
  FilePlus2,
  Loader2,
  Phone,
  Send,
  Shield,
  UserCheck,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { formatTimestampIst, getTodayIstYmd, LEAVE_TYPE_NAMES } from '@/lib/leave-schedule';
import {
  PROTECTED_WORK_PROFILE_CODES,
  getUnitTypeLabel,
  isDutyPostAllowedForUnit,
} from '@/lib/unit-types';
import type {
  DiscrepancyIssueType,
  DutyPost,
  ForceDiscrepancyReport,
  LeaveApplication,
  LeaveRule,
  LeaveType,
} from '@/types/database';

const ALL_LEAVE_TYPES: LeaveType[] = ['CL', 'EL', 'CCL', 'MEDICAL'];

const CORRECTION_TYPES: {
  value: DiscrepancyIssueType;
  en: string;
  hi: string;
}[] = [
  {
    value: 'WRONG_RANK',
    en: 'Wrong Rank / Profile Details',
    hi: 'गलत रैंक / प्रोफ़ाइल विवरण',
  },
  {
    value: 'EXTRA_STAFF',
    en: 'Unit / Thana Transfer Correction',
    hi: 'थाना / इकाई स्थानान्तरण अद्यतन',
  },
  {
    value: 'OTHER',
    en: 'Mobile Number / Other Update',
    hi: 'मोबाइल नंबर / अन्य सुधार',
  },
];

async function fetchProfileQuotaData(
  userId: string,
  rankId: string | null,
  unitId: string | null,
  targetYear: number
): Promise<{
  rules: LeaveRule[];
  yearApps: Pick<
    LeaveApplication,
    'leave_type' | 'current_recommended_days' | 'status' | 'start_date'
  >[];
  myReports: ForceDiscrepancyReport[];
  dutyPosts: DutyPost[];
}> {
  const supabase = createClient();

  const [rulesRes, appsRes, reportsRes, postsRes] = await Promise.all([
    rankId
      ? supabase
          .from('leave_rules')
          .select('*')
          .eq('rank_id', rankId)
          .eq('is_active', true)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from('leave_applications')
      .select('leave_type, current_recommended_days, status, start_date')
      .eq('applicant_id', userId)
      .gte('start_date', `${targetYear}-01-01`)
      .lte('start_date', `${targetYear}-12-31`),
    unitId
      ? supabase
          .from('force_discrepancy_reports')
          .select('*')
          .eq('reported_by', userId)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from('duty_posts')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name_en', { ascending: true }),
  ]);

  if (rulesRes.error) throw rulesRes.error;
  if (appsRes.error) throw appsRes.error;
  if (reportsRes.error) throw reportsRes.error;
  if (postsRes.error) throw postsRes.error;

  return {
    rules: (rulesRes.data ?? []) as LeaveRule[],
    yearApps: (appsRes.data ?? []) as Pick<
      LeaveApplication,
      'leave_type' | 'current_recommended_days' | 'status' | 'start_date'
    >[],
    myReports: (reportsRes.data ?? []) as ForceDiscrepancyReport[],
    dutyPosts: (postsRes.data ?? []) as DutyPost[],
  };
}

export function ApplicantProfileView() {
  const { profile, refreshProfile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [rules, setRules] = useState<LeaveRule[]>([]);
  const [dutyPosts, setDutyPosts] = useState<DutyPost[]>([]);
  const [yearApps, setYearApps] = useState<
    Pick<
      LeaveApplication,
      'leave_type' | 'current_recommended_days' | 'status' | 'start_date'
    >[]
  >([]);
  const [myReports, setMyReports] = useState<ForceDiscrepancyReport[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const currentIstYear = Number(getTodayIstYmd().slice(0, 4)) || new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(currentIstYear);
  const [isCorrectionOpen, setIsCorrectionOpen] = useState(false);
  const [issueType, setIssueType] = useState<DiscrepancyIssueType>('OTHER');
  const [requestedValueInput, setRequestedValueInput] = useState('');
  const [details, setDetails] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isWorkProfileOpen, setIsWorkProfileOpen] = useState(false);
  const [selectedWorkPostCode, setSelectedWorkPostCode] = useState('');
  const [selectedWorkPostNote, setSelectedWorkPostNote] = useState('');
  const [isSavingWorkProfile, setIsSavingWorkProfile] = useState(false);
  const submitLockRef = useRef(false);
  const languageRef = useRef(language);
  const profileId = profile?.id ?? null;
  const profileRankId = profile?.rank_id ?? null;
  const profileUnitId = profile?.unit_id ?? null;

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchProfileQuotaData(profileId, profileRankId, profileUnitId, selectedYear)
      .then((res) => {
        if (cancelled) return;
        setRules(res.rules);
        setYearApps(res.yearApps);
        setMyReports(res.myReports);
        setDutyPosts(res.dutyPosts);
      })
      .catch((err) => {
        if (!cancelled) {
          setYearApps([]);
          toast.error(
            languageRef.current === 'hi'
              ? 'प्रोफ़ाइल व कोटा लोड करने में त्रुटि'
              : 'Failed to load profile & quota',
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
  }, [profileId, profileRankId, profileUnitId, selectedYear, toast]);

  const quotaRows = useMemo(() => {
    return ALL_LEAVE_TYPES.map((lt) => {
      const rule = rules.find((r) => r.leave_type === lt) ?? null;
      const takenDays = yearApps
        .filter(
          (a) =>
            a.leave_type === lt &&
            ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'].includes(a.status)
        )
        .reduce((sum, a) => sum + a.current_recommended_days, 0);
      const pendingDays = yearApps
        .filter((a) => a.leave_type === lt && a.status === 'PENDING')
        .reduce((sum, a) => sum + a.current_recommended_days, 0);
      const annualQuota = rule?.annual_quota_days ?? null;
      const remaining =
        annualQuota !== null ? Math.max(0, annualQuota - takenDays - pendingDays) : null;

      return {
        leaveType: lt,
        rule,
        takenDays,
        pendingDays,
        annualQuota,
        remaining,
      };
    });
  }, [rules, yearApps]);

  async function handleSubmitCorrection(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const combinedDetails = requestedValueInput.trim()
      ? `[Requested Value: ${requestedValueInput.trim()}] ${details.trim()}`.trim()
      : details.trim();
    if (submitLockRef.current || !profile?.unit_id) return;
    if (!details.trim() || !combinedDetails) {
      toast.error(
        language === 'hi' ? 'कृपया विवरण दर्ज करें' : 'Please enter change details'
      );
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('force_discrepancy_reports')
        .insert({
          unit_id: profile.unit_id,
          reported_by: profile.id,
          issue_type: issueType,
          pno_or_name: profile.pno_number
            ? `${profile.pno_number} (${profile.full_name})`
            : profile.full_name,
          details: combinedDetails,
        })
        .select('*')
        .single();

      if (error) throw error;

      if (data) {
        setMyReports((prev) => [data as ForceDiscrepancyReport, ...prev]);
      }

      toast.success(
        language === 'hi'
          ? 'सुधार अनुरोध स्मार्ट सेल को भेजा गया'
          : 'Correction Request Sent to Smart Cell',
        language === 'hi'
          ? 'सुपर एडमिन द्वारा प्रोफ़ाइल अद्यतन किए जाने पर यह स्वतः दिखने लगेगा।'
          : 'Super Admin will review and update your profile details.'
      );
      setIsCorrectionOpen(false);
      setRequestedValueInput('');
      setDetails('');
    } catch (err) {
      toast.error(
        language === 'hi' ? 'अनुरोध भेजने में त्रुटि' : 'Failed to submit request',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }

  const profileUnitType = profile?.unit?.unit_type ?? null;
  const isProtectedSelfPost = Boolean(
    profile?.role === 'APPLICANT' &&
      profile?.duty_post_code &&
      PROTECTED_WORK_PROFILE_CODES.has(profile.duty_post_code)
  );

  const selfEditableDutyPosts = useMemo(
    () =>
      dutyPosts.filter((dp) => {
        if (!isDutyPostAllowedForUnit(dp, profileUnitType)) return false;
        if (profile?.role === 'APPLICANT' && PROTECTED_WORK_PROFILE_CODES.has(dp.code)) {
          return false;
        }
        return true;
      }),
    [dutyPosts, profileUnitType, profile?.role]
  );

  async function handleSaveWorkProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!profile) return;
    setIsSavingWorkProfile(true);
    try {
      const res = await fetch('/api/profile/work-profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dutyPostCode: selectedWorkPostCode || null,
          dutyPostNote: selectedWorkPostNote.trim() || null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Failed to update work profile');
      }
      await refreshProfile();
      toast.success(
        language === 'hi' ? 'वर्क प्रोफ़ाइल अपडेट हुआ' : 'Work Profile updated'
      );
      setIsWorkProfileOpen(false);
    } catch (err) {
      toast.error(
        language === 'hi' ? 'अपडेट करने में त्रुटि' : 'Update failed',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsSavingWorkProfile(false);
    }
  }

  if (!profile) return null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <UserCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'मेरी प्रोफ़ाइल व अवकाश कोटा'
                : 'My Profile & Leave Quota'}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/applicant/apply"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-[#0F2744] shadow-2xs hover:bg-slate-50 sm:h-9 sm:min-h-0"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'अवकाश आवेदन' : 'Apply Leave'}</span>
          </Link>

          {profile.unit_id && (
            <button
              type="button"
              onClick={() => setIsCorrectionOpen(true)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-9 sm:min-h-0"
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                {language === 'hi' ? 'सुधार अनुरोध' : 'Request Correction'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Identity Card */}
      <div className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'नाम एवं पीएनओ' : 'Name & PNO'}
          </p>
          <p className="mt-1 text-base font-bold text-slate-900">
            {profile.full_name}
          </p>
          <p className="font-mono text-xs font-semibold text-[#0F2744]">
            PNO: {profile.pno_number}
          </p>
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'रैंक / पद' : 'Rank'}
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-900">
            {profile.rank
              ? language === 'hi'
                ? `${profile.rank.name_hi} (${profile.rank.code})`
                : `${profile.rank.name_en} (${profile.rank.code})`
              : '—'}
          </p>
          {profile.seat && (
            <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700">
              <Shield className="h-3 w-3" />
              {language === 'hi' ? profile.seat.title_hi : profile.seat.title_en}
            </p>
          )}
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'तैनाती इकाई / थाना' : 'Current Unit / Thana'}
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-900">
            {profile.unit
              ? language === 'hi'
                ? profile.unit.name_hi
                : profile.unit.name_en
              : '—'}
          </p>
          {profile.unit && (
            <p className="text-[11px] text-slate-500">
              {getUnitTypeLabel(profile.unit.unit_type, language)}
            </p>
          )}
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'पंजीकृत मोबाइल / CUG' : 'Registered Mobile / CUG'}
          </p>
          <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-slate-900">
            <Phone className="h-3.5 w-3.5 text-slate-400" />
            {profile.mobile || profile.cug_number || '—'}
          </p>
        </div>

        <div className="sm:col-span-2 lg:col-span-4 border-t border-slate-100 pt-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'वर्क प्रोफ़ाइल / कार्य-पद' : 'Work Profile / Section'}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Briefcase className="h-3.5 w-3.5 text-[#0F2744]" />
              <span className="text-sm font-semibold text-slate-900">
                {profile.duty_post
                  ? language === 'hi'
                    ? profile.duty_post.name_hi
                    : profile.duty_post.name_en
                  : profile.duty_post_code ||
                    (language === 'hi' ? 'सामान्य / अचिह्नित' : 'General / Unassigned')}
              </span>
              {profile.duty_post_note && (
                <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600">
                  {profile.duty_post_note}
                </span>
              )}
            </div>
          </div>

          {!isProtectedSelfPost && selfEditableDutyPosts.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedWorkPostCode(profile.duty_post_code ?? '');
                setSelectedWorkPostNote(profile.duty_post_note ?? '');
                setIsWorkProfileOpen(true);
              }}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 self-start rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 sm:self-auto"
            >
              <Edit2 className="h-3.5 w-3.5" />
              <span>
                {language === 'hi' ? 'वर्क प्रोफ़ाइल बदलें' : 'Update Work Profile'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Annual Leave Balance Table + Mobile Cards */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? `वर्ष ${selectedYear} अवकाश कोटा`
              : `${selectedYear} Leave Quota`}
          </h2>
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {[currentIstYear - 1, currentIstYear].map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => {
                  setIsLoading(true);
                  setSelectedYear(yr);
                }}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  selectedYear === yr
                    ? 'bg-[#0F2744] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="p-4">
            <TableSkeleton rows={4} columns={5} />
          </div>
        ) : (
          <>
          {/* Mobile Quota Cards (< 768px) */}
          <div className="grid gap-2.5 p-4 sm:grid-cols-2 md:hidden">
            {quotaRows.map((row) => (
              <div
                key={row.leaveType}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    {LEAVE_TYPE_NAMES[row.leaveType][language]}
                  </span>
                  {row.remaining !== null ? (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        row.remaining === 0
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {row.remaining} {language === 'hi' ? 'शेष' : 'left'}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {language === 'hi' ? 'असीमित' : 'No Cap'}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-400">{language === 'hi' ? 'कोटा' : 'Quota'}:</span>{' '}
                    <strong>{row.annualQuota ?? '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400">{language === 'hi' ? 'उपयोग' : 'Used'}:</span>{' '}
                    <strong className="text-sky-700">{row.takenDays}d</strong>
                  </div>
                  <div>
                    <span className="text-slate-400">{language === 'hi' ? 'लंबित' : 'Pend'}:</span>{' '}
                    <strong className="text-amber-700">{row.pendingDays}d</strong>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'अवकाश प्रकार' : 'Leave Type'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'प्रति आवेदन अधिकतम' : 'Max / Application'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'वार्षिक कोटा' : 'Annual Quota'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'उपयोग / स्वीकृत' : 'Taken (YTD)'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'लंबित' : 'Pending'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'शेष कोटा' : 'Remaining'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotaRows.map((row) => (
                  <tr key={row.leaveType} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3.5 font-semibold text-slate-900">
                      {LEAVE_TYPE_NAMES[row.leaveType][language]}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700">
                      {row.rule ? (
                        `${row.rule.max_days_per_application} ${
                          language === 'hi' ? 'दिन' : 'days'
                        }`
                      ) : (
                        <span className="text-slate-400">
                          {language === 'hi' ? 'नियम सक्रिय नहीं' : 'No active rule'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-slate-800">
                      {row.annualQuota !== null
                        ? `${row.annualQuota} ${language === 'hi' ? 'दिन' : 'days'}`
                        : language === 'hi'
                          ? 'असीमित'
                          : 'No Annual Cap'}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-sky-700">
                      {row.takenDays} {language === 'hi' ? 'दिन' : 'd'}
                    </td>
                    <td className="px-4 py-3.5 font-medium text-amber-700">
                      {row.pendingDays > 0
                        ? `${row.pendingDays} ${language === 'hi' ? 'दिन' : 'd'}`
                        : '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      {row.remaining !== null ? (
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                            row.remaining === 0
                              ? 'border-red-200 bg-red-50 text-red-700'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {row.remaining} {language === 'hi' ? 'दिन शेष' : 'days left'}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* My Submitted Profile Correction Requests */}
      {myReports.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'मेरे द्वारा भेजे गए प्रोफ़ाइल सुधार अनुरोध'
              : 'My Profile Correction Requests'}
          </h2>
          <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {myReports.map((rep) => (
              <div
                key={rep.id}
                className="flex flex-col gap-1.5 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-semibold text-slate-900">{rep.details}</p>
                  <p className="text-[11px] text-slate-400">
                    {formatTimestampIst(rep.created_at, language)}
                    {rep.status === 'RESOLVED' && rep.resolved_at
                      ? ` · Resolved ${formatTimestampIst(rep.resolved_at, language)}`
                      : ''}
                  </p>
                </div>
                <span
                  className={`inline-flex self-start rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    rep.status === 'RESOLVED'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {rep.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Work Profile Self-Update Modal */}
      <Modal
        open={isWorkProfileOpen}
        onClose={() => !isSavingWorkProfile && setIsWorkProfileOpen(false)}
        title={
          language === 'hi'
            ? 'वर्क प्रोफ़ाइल / कार्य अनुभाग अपडेट करें'
            : 'Update Work Profile / Section'
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveWorkProfile} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'वर्तमान अनुभाग / कार्य-पद' : 'Current Section / Work Profile'}
            </label>
            <select
              value={selectedWorkPostCode}
              onChange={(e) => setSelectedWorkPostCode(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              <option value="">
                {language === 'hi' ? '— सामान्य / अचिह्नित —' : '— General / Unassigned —'}
              </option>
              {selfEditableDutyPosts.map((dp) => (
                <option key={dp.code} value={dp.code}>
                  {language === 'hi' ? dp.name_hi : dp.name_en}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'विवरण / टिप्पणी (वैकल्पिक)' : 'Details / Note (Optional)'}
            </label>
            <input
              type="text"
              maxLength={120}
              disabled={!selectedWorkPostCode}
              value={selectedWorkPostNote}
              onChange={(e) => setSelectedWorkPostNote(e.target.value)}
              placeholder={
                language === 'hi' ? 'जैसे चौकी या डेस्क विवरण' : 'e.g. Sub-section or desk note'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={isSavingWorkProfile}
              onClick={() => setIsWorkProfileOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingWorkProfile}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isSavingWorkProfile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{language === 'hi' ? 'सेव करें' : 'Save Work Profile'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Profile Correction Modal */}
      <Modal
        open={isCorrectionOpen}
        onClose={() => !isSubmitting && setIsCorrectionOpen(false)}
        title={
          language === 'hi'
            ? 'प्रोफ़ाइल / विवरण सुधार अनुरोध'
            : 'Request Profile / Unit Correction'
        }
        subtitle={`${profile.full_name} (${profile.pno_number})`}
      >
        <form onSubmit={handleSubmitCorrection} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'सुधार का विषय' : 'Correction Type'}
            </label>
            <select
              value={issueType}
              onChange={(e) => setIssueType(e.target.value as DiscrepancyIssueType)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              {CORRECTION_TYPES.map((ct) => (
                <option key={ct.value} value={ct.value}>
                  {language === 'hi' ? ct.hi : ct.en}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {issueType === 'OTHER'
                ? language === 'hi'
                  ? 'नया मोबाइल नंबर'
                  : 'New Mobile Number'
                : issueType === 'EXTRA_STAFF'
                  ? language === 'hi'
                    ? 'सही वर्तमान थाना / इकाई का नाम'
                    : 'Correct Current Thana / Unit'
                  : language === 'hi'
                    ? 'सही रैंक / पद का नाम'
                    : 'Correct Rank / Designation'}
            </label>
            <input
              type="text"
              value={requestedValueInput}
              onChange={(e) => setRequestedValueInput(e.target.value)}
              placeholder={
                issueType === 'OTHER'
                  ? 'e.g. 98XXXXXXXX'
                  : issueType === 'EXTRA_STAFF'
                    ? 'e.g. Kotwali Ayodhya'
                    : 'e.g. Head Constable (HC)'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'अतिरिक्त विवरण लिखें' : 'Requested Change Details'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'सुधार का संक्षिप्त विवरण लिखें...'
                  : 'Brief reason or context...'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setIsCorrectionOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'स्मार्ट सेल को भेजें' : 'Submit Request'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
