'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FilePlus2,
  Loader2,
  MapPin,
  Phone,
  Send,
  Shield,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  addDaysToYmd,
  calculateDepartureEligibleIso,
  calculateEndDate,
  calculateReturnDeadlineIso,
  findFirstRoutingSeat,
  formatDisplayDate,
  formatShortDate,
  getTodayIstYmd,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type {
  LeaveApplication,
  LeaveRule,
  LeaveType,
  RoutingMatrix,
  Seat,
} from '@/types/database';

type ExistingAppSummary = Pick<
  LeaveApplication,
  'id' | 'leave_type' | 'start_date' | 'end_date' | 'status'
>;

interface YearlyTakenSummary {
  year: number;
  clDays: number;
  elDays: number;
  cclDays: number;
  medicalDays: number;
}

type SeatTitle = Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'>;

async function fetchApplicantFormContext(
  applicantId: string,
  rankId: string | null,
  unitId: string | null,
  seatId: string | null
): Promise<{
  rules: LeaveRule[];
  routing: RoutingMatrix | null;
  firstSeat: SeatTitle | null;
  existingApps: ExistingAppSummary[];
  ytdSummary: YearlyTakenSummary;
}> {
  const supabase = createClient();

  // Lightweight midnight expiry sync before checking active leave status
  await supabase.rpc('expire_unactioned_leaves');

  const rulesPromise = rankId
    ? supabase
        .from('leave_rules')
        .select('*')
        .eq('rank_id', rankId)
        .eq('is_active', true)
    : Promise.resolve({ data: [], error: null });

  const routingPromise = unitId
    ? supabase
        .from('routing_matrix')
        .select('*')
        .eq('unit_id', unitId)
        .maybeSingle()
    : Promise.resolve({ data: null, error: null });

  const currentYear = new Date().getFullYear();

  const appsPromise = supabase
    .from('leave_applications')
    .select('id, leave_type, start_date, end_date, status')
    .eq('applicant_id', applicantId)
    .in('status', ['PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY']);

  const ytdAppsPromise = supabase
    .from('leave_applications')
    .select('leave_type, current_recommended_days, start_date')
    .eq('applicant_id', applicantId)
    .in('status', ['APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'])
    .gte('start_date', `${currentYear}-01-01`);

  const [rulesRes, routingRes, appsRes, ytdRes] = await Promise.all([
    rulesPromise,
    routingPromise,
    appsPromise,
    ytdAppsPromise,
  ]);

  if (rulesRes.error) throw rulesRes.error;
  if (routingRes.error) throw routingRes.error;
  if (appsRes.error) throw appsRes.error;
  if (ytdRes.error) throw ytdRes.error;

  const ytdSummary: YearlyTakenSummary = {
    year: currentYear,
    clDays: 0,
    elDays: 0,
    cclDays: 0,
    medicalDays: 0,
  };
  for (const row of (ytdRes.data ?? []) as Array<{
    leave_type: LeaveType;
    current_recommended_days: number;
  }>) {
    if (row.leave_type === 'CL') ytdSummary.clDays += row.current_recommended_days;
    else if (row.leave_type === 'EL') ytdSummary.elDays += row.current_recommended_days;
    else if (row.leave_type === 'CCL') ytdSummary.cclDays += row.current_recommended_days;
    else if (row.leave_type === 'MEDICAL') ytdSummary.medicalDays += row.current_recommended_days;
  }

  const routing = (routingRes.data ?? null) as RoutingMatrix | null;
  let firstSeat: SeatTitle | null = null;

  if (routing) {
    const firstTarget = findFirstRoutingSeat(routing, seatId);
    if (firstTarget) {
      const { data: seatData } = await supabase
        .from('seats')
        .select('id, seat_code, title_en, title_hi, authority_level')
        .eq('id', firstTarget.seatId)
        .maybeSingle();
      firstSeat = (seatData ?? null) as SeatTitle | null;
    }
  }

  return {
    rules: (rulesRes.data ?? []) as LeaveRule[],
    routing,
    firstSeat,
    existingApps: (appsRes.data ?? []) as ExistingAppSummary[],
    ytdSummary,
  };
}

export function ApplyLeaveForm() {
  const router = useRouter();
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [rules, setRules] = useState<LeaveRule[]>([]);
  const [routing, setRouting] = useState<RoutingMatrix | null>(null);
  const [firstSeat, setFirstSeat] = useState<SeatTitle | null>(null);
  const [existingApps, setExistingApps] = useState<ExistingAppSummary[]>([]);
  const [ytdSummary, setYtdSummary] = useState<YearlyTakenSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const [selectedLeaveType, setSelectedLeaveType] = useState<LeaveType | ''>('');
  const [startDate, setStartDate] = useState<string>(() => getTodayIstYmd());
  const [appliedDaysInput, setAppliedDaysInput] = useState<string>('1');
  const [reason, setReason] = useState('');
  const [leaveAddress, setLeaveAddress] = useState('');
  const [contactMobile, setContactMobile] = useState(profile?.mobile ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;

    fetchApplicantFormContext(
      profile.id,
      profile.rank_id,
      profile.unit_id,
      profile.role === 'AUTHORITY' ? profile.seat_id : null
    )
      .then((res) => {
        if (cancelled) return;
        setRules(res.rules);
        setRouting(res.routing);
        setFirstSeat(res.firstSeat);
        setExistingApps(res.existingApps);
        setYtdSummary(res.ytdSummary);
        if (res.rules.length > 0) {
          setSelectedLeaveType((prev) =>
            prev && res.rules.some((r) => r.leave_type === prev)
              ? prev
              : res.rules[0].leave_type
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            language === 'hi' ? 'डेटा लोड करने में त्रुटि' : 'Failed to load leave rules',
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

  const activeRule = useMemo(() => {
    if (!selectedLeaveType) return null;
    return rules.find((r) => r.leave_type === selectedLeaveType) ?? null;
  }, [rules, selectedLeaveType]);

  const appliedDays = useMemo(() => {
    const parsed = Number(appliedDaysInput);
    if (!Number.isInteger(parsed) || parsed < 1) return 0;
    return parsed;
  }, [appliedDaysInput]);

  const endDate = useMemo(() => {
    if (!startDate || appliedDays < 1) return '';
    return calculateEndDate(startDate, appliedDays);
  }, [startDate, appliedDays]);

  const activeBlockingLeave = useMemo(
    () =>
      existingApps.find(
        (app) =>
          app.status === 'PENDING' ||
          app.status === 'APPROVED' ||
          app.status === 'DEPARTED' ||
          app.status === 'OVERSTAY'
      ) ?? null,
    [existingApps]
  );

  const overlappingLeave = useMemo(() => {
    if (!startDate || !endDate) return null;
    return (
      existingApps.find(
        (app) => app.start_date <= endDate && app.end_date >= startDate
      ) ?? null
    );
  }, [existingApps, startDate, endDate]);

  const firstRoutingTarget = useMemo(
    () =>
      routing
        ? findFirstRoutingSeat(
            routing,
            profile?.role === 'AUTHORITY' ? profile.seat_id : null
          )
        : null,
    [routing, profile]
  );

  const startDateError = useMemo(() => {
    if (!startDate || !selectedLeaveType) return null;
    const todayYmd = getTodayIstYmd();
    if (selectedLeaveType !== 'MEDICAL' && startDate < todayYmd) {
      return language === 'hi'
        ? 'पिछली तिथि (Backdated) का आवेदन केवल चिकित्सा अवकाश (MEDICAL) हेतु अनुमन्य है।'
        : 'Backdated start date is only permitted for MEDICAL leave.';
    }
    return null;
  }, [startDate, selectedLeaveType, language]);

  // Strict inline validations
  const daysValidationError = useMemo(() => {
    if (!appliedDaysInput.trim()) {
      return language === 'hi'
        ? 'कृपया अवकाश के दिनों की संख्या दर्ज करें।'
        : 'Please enter number of leave days.';
    }
    if (appliedDays < 1) {
      return language === 'hi'
        ? 'अवकाश कम से कम 1 दिन का होना चाहिए।'
        : 'Number of days must be at least 1.';
    }
    if (selectedLeaveType === 'CL' && appliedDays > 14) {
      return 'CL cannot exceed 14 days per application / आकस्मिक अवकाश 14 दिन से अधिक नहीं हो सकता';
    }
    if (activeRule && appliedDays > activeRule.max_days_per_application) {
      return language === 'hi'
        ? `आपकी रैंक के लिए ${selectedLeaveType} हेतु अधिकतम ${activeRule.max_days_per_application} दिन अनुमन्य हैं।`
        : `Maximum ${activeRule.max_days_per_application} days allowed per ${selectedLeaveType} application for your rank.`;
    }
    if (activeRule?.annual_quota_days && ytdSummary) {
      const ytdUsed =
        selectedLeaveType === 'CL'
          ? ytdSummary.clDays
          : selectedLeaveType === 'EL'
            ? ytdSummary.elDays
            : selectedLeaveType === 'CCL'
              ? ytdSummary.cclDays
              : ytdSummary.medicalDays;
      const remaining = Math.max(0, activeRule.annual_quota_days - ytdUsed);
      if (ytdUsed + appliedDays > activeRule.annual_quota_days) {
        return language === 'hi'
          ? `वार्षिक ${selectedLeaveType} कोटा समाप्त: इस वर्ष ${activeRule.annual_quota_days} में से ${ytdUsed} दिन उपयोग हो चुके हैं (शेष: ${remaining} दिन)।`
          : `Annual ${selectedLeaveType} quota exceeded: ${ytdUsed}/${activeRule.annual_quota_days} days used this year (Remaining: ${remaining}d).`;
      }
    }
    return null;
  }, [
    appliedDaysInput,
    appliedDays,
    selectedLeaveType,
    activeRule,
    ytdSummary,
    language,
  ]);

  const canSubmit = Boolean(
    profile?.rank_id &&
      profile?.unit_id &&
      firstRoutingTarget &&
      activeRule &&
      selectedLeaveType &&
      startDate &&
      endDate &&
      appliedDays >= 1 &&
      !startDateError &&
      !daysValidationError &&
      !activeBlockingLeave &&
      !overlappingLeave &&
      reason.trim().length > 0 &&
      !isSubmitting
  );

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!profile || !profile.unit_id || !firstRoutingTarget || !activeRule || !selectedLeaveType) {
      return;
    }
    if (startDateError || daysValidationError || activeBlockingLeave || overlappingLeave) {
      return;
    }
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      toast.error(
        language === 'hi' ? 'कारण आवश्यक है' : 'Reason required',
        language === 'hi'
          ? 'कृपया अवकाश का कारण दर्ज करें।'
          : 'Please enter a reason for leave.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createClient();
      const departureEligibleAt = calculateDepartureEligibleIso(startDate);
      const returnDeadlineAt = calculateReturnDeadlineIso(endDate);

      const { error } = await supabase.from('leave_applications').insert({
        applicant_id: profile.id,
        unit_id: profile.unit_id,
        leave_type: selectedLeaveType,
        applied_days: appliedDays,
        current_recommended_days: appliedDays,
        start_date: startDate,
        end_date: endDate,
        departure_eligible_at: departureEligibleAt,
        return_deadline_at: returnDeadlineAt,
        reason: trimmedReason,
        leave_address: leaveAddress.trim() || null,
        contact_mobile: contactMobile.trim() || null,
        current_stage: firstRoutingTarget.stage,
        current_seat_id: firstRoutingTarget.seatId,
        stage_received_at: new Date().toISOString(),
        status: 'PENDING',
      });

      if (error) throw error;

      const seatLabel = firstSeat
        ? language === 'hi'
          ? firstSeat.title_hi
          : firstSeat.title_en
        : `Level ${firstRoutingTarget.stage}`;

      toast.success(
        language === 'hi' ? 'आवेदन सफलतापूर्वक प्रेषित' : 'Leave application submitted',
        language === 'hi'
          ? `फ़ाइल ${seatLabel} को प्रेषित की गई।`
          : `Forwarded to ${seatLabel}.`
      );

      router.push('/applicant/history');
      router.refresh();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      const isDuplicateErr =
        rawMsg.includes('idx_leave_apps_one_active_per_applicant') ||
        rawMsg.toLowerCase().includes('duplicate key') ||
        rawMsg.toLowerCase().includes('already exists');

      toast.error(
        language === 'hi' ? 'आवेदन सबमिट नहीं हो सका' : 'Submission failed',
        isDuplicateErr
          ? language === 'hi'
            ? 'आपका एक सक्रिय अवकाश आवेदन (PENDING/APPROVED/DEPARTED/OVERSTAY) पहले से मौजूद है। उसके पूर्ण/निरस्त होने के बाद ही नया आवेदन किया जा सकता है।'
            : 'You already have an active leave application (PENDING, APPROVED, DEPARTED, or OVERSTAY). Complete or close it before applying again.'
          : rawMsg || 'Please try again.'
      );
      setIsSubmitting(false);
    }
  }

  if (!profile) return null;

  const rankDisplay = profile.rank
    ? language === 'hi'
      ? `${profile.rank.name_hi} (${profile.rank.code})`
      : `${profile.rank.name_en} (${profile.rank.code})`
    : language === 'hi'
      ? 'अनिर्धारित'
      : 'Unassigned';

  const unitDisplay = profile.unit
    ? language === 'hi'
      ? profile.unit.name_hi
      : profile.unit.name_en
    : language === 'hi'
      ? 'अनिर्धारित'
      : 'Unassigned';

  const prevDayYmd = startDate ? addDaysToYmd(startDate, -1) : '';
  const nextDayYmd = endDate ? addDaysToYmd(endDate, 1) : '';

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Page Title */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <FilePlus2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'अवकाश हेतु आवेदन' : 'Apply for Leave'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'रैंक नियमों एवं यूनिट रूटिंग के अनुसार ऑनलाइन अवकाश आवेदन'
                : 'Submit leave request routed automatically via your unit hierarchy'}
            </p>
          </div>
        </div>

        <Link
          href="/applicant/history"
          className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
        >
          {language === 'hi' ? 'मेरा अवकाश इतिहास देखें' : 'View My Leave History'}
        </Link>
      </div>

      {/* Top Compact Read-Only Profile Strip */}
      <section className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'नाम / Name' : 'Applicant Name'}
          </p>
          <p className="mt-0.5 truncate text-sm font-semibold text-slate-900">
            {profile.full_name}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'पीएनओ / PNO' : 'PNO Number'}
          </p>
          <p className="mt-0.5 font-mono text-sm font-semibold text-slate-800">
            {profile.pno_number}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'पद / Rank' : 'Rank'}
          </p>
          <p className="mt-0.5 truncate text-sm font-medium text-slate-800">
            {rankDisplay}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {language === 'hi' ? 'थाना / इकाई' : 'Unit / Thana'}
          </p>
          <p className="mt-0.5 truncate text-sm font-medium text-slate-800">
            {unitDisplay}
          </p>
        </div>
      </section>

      {/* Calendar Year Leave Balance Summary */}
      {ytdSummary && (
        <section className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi'
                ? `${ytdSummary.year} CL स्वीकृत`
                : `${ytdSummary.year} CL Taken`}
            </p>
            <p className="mt-0.5 text-lg font-bold text-[#0F2744]">
              {ytdSummary.clDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi'
                ? `${ytdSummary.year} EL स्वीकृत`
                : `${ytdSummary.year} EL Taken`}
            </p>
            <p className="mt-0.5 text-lg font-bold text-indigo-700">
              {ytdSummary.elDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'CCL (मातृत्व/बाल्य)' : 'CCL Taken'}
            </p>
            <p className="mt-0.5 text-lg font-bold text-slate-800">
              {ytdSummary.cclDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'चिकित्सा अवकाश' : 'Medical Taken'}
            </p>
            <p className="mt-0.5 text-lg font-bold text-slate-800">
              {ytdSummary.medicalDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
        </section>
      )}

      {isLoading ? (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="h-5 w-48 animate-pulse rounded bg-slate-200" />
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="h-11 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-11 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-11 animate-pulse rounded-xl bg-slate-100" />
          </div>
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : (
        <>
          {/* Configuration / Routing Alerts */}
          {(!profile.rank_id || !profile.unit_id) && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <p className="font-semibold">
                  {language === 'hi'
                    ? 'रैंक या यूनिट कॉन्फ़िगर नहीं है'
                    : 'Rank or Unit Not Assigned'}
                </p>
                <p className="mt-0.5 text-red-800">
                  {language === 'hi'
                    ? 'अवकाश आवेदन से पहले कृपया सुपर एडमिन (स्मार्ट सेल अयोध्या) से अपनी रैंक और यूनिट अपडेट कराएं।'
                    : 'Please contact Super Admin (Smart Cell Ayodhya) to assign your Rank and Unit before applying.'}
                </p>
              </div>
            </div>
          )}

          {profile.unit_id && !firstRoutingTarget && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <p className="font-semibold">
                  {language === 'hi'
                    ? 'यूनिट रूटिंग मैट्रिक्स कॉन्फ़िगर नहीं है'
                    : 'Unit Routing Not Configured'}
                </p>
                <p className="mt-0.5 text-red-800">
                  {language === 'hi'
                    ? 'आपकी यूनिट के लिए अनुमोदन श्रृंखला सेट नहीं है। कृपया सुपर एडमिन से संपर्क करें।'
                    : 'No approval routing chain is configured for your unit. Please contact Super Admin before submitting.'}
                </p>
              </div>
            </div>
          )}

          {profile.rank_id && rules.length === 0 && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold">
                  {language === 'hi'
                    ? 'रैंक के लिए सक्रिय अवकाश नियम उपलब्ध नहीं हैं'
                    : 'No Active Leave Rules for Your Rank'}
                </p>
                <p className="mt-0.5 text-amber-800">
                  {language === 'hi'
                    ? 'सुपर एडमिन द्वारा आपकी रैंक के लिए अवकाश नियम सक्रिय किए जाने के बाद आवेदन संभव होगा।'
                    : 'Leave rules for your rank are not active yet. Please contact Super Admin.'}
                </p>
              </div>
            </div>
          )}

          {activeBlockingLeave && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="flex-1">
                <p className="font-semibold">
                  {language === 'hi'
                    ? `आपका एक ${activeBlockingLeave.status} अवकाश आवेदन पहले से सक्रिय है`
                    : `Active ${activeBlockingLeave.status} Application Found`}
                </p>
                <p className="mt-0.5 text-amber-800">
                  {language === 'hi'
                    ? `${activeBlockingLeave.leave_type} (${formatDisplayDate(activeBlockingLeave.start_date, 'hi')} – ${formatDisplayDate(activeBlockingLeave.end_date, 'hi')}) के लंबित/सक्रिय रहते नया आवेदन जमा नहीं किया जा सकता।`
                    : `You already have a ${activeBlockingLeave.status} ${activeBlockingLeave.leave_type} application (${formatDisplayDate(activeBlockingLeave.start_date, 'en')} – ${formatDisplayDate(activeBlockingLeave.end_date, 'en')}).`}
                </p>
              </div>
              <Link
                href="/applicant/history"
                className="shrink-0 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                {language === 'hi' ? 'इतिहास देखें' : 'View History'}
              </Link>
            </div>
          )}

          {!activeBlockingLeave && overlappingLeave && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <p>
                {language === 'hi'
                  ? `चयनित तिथियां आपके मौजूदा ${overlappingLeave.leave_type} (${overlappingLeave.status}) आवेदन (${formatDisplayDate(overlappingLeave.start_date, 'hi')} – ${formatDisplayDate(overlappingLeave.end_date, 'hi')}) से ओवरलैप हो रही हैं।`
                  : `Selected dates overlap with your existing ${overlappingLeave.leave_type} (${overlappingLeave.status}) leave from ${formatDisplayDate(overlappingLeave.start_date, 'en')} to ${formatDisplayDate(overlappingLeave.end_date, 'en')}.`}
              </p>
            </div>
          )}

          {/* Main Application Form */}
          <form
            onSubmit={handleSubmit}
            className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs"
            noValidate
          >
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {/* Leave Type */}
              <div className="lg:col-span-2">
                <label
                  htmlFor="leave_type"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  {language === 'hi' ? 'अवकाश का प्रकार / Leave Type' : 'Leave Type'}{' '}
                  <span className="text-red-500">*</span>
                </label>
                <select
                  id="leave_type"
                  value={selectedLeaveType}
                  onChange={(e) => setSelectedLeaveType(e.target.value as LeaveType)}
                  disabled={rules.length === 0 || isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15 disabled:bg-slate-50"
                >
                  {rules.length === 0 ? (
                    <option value="">
                      {language === 'hi' ? 'कोई सक्रिय नियम नहीं' : 'No active leave rules'}
                    </option>
                  ) : (
                    rules.map((r) => (
                      <option key={r.id} value={r.leave_type}>
                        {LEAVE_TYPE_NAMES[r.leave_type][language]} (Max:{' '}
                        {r.leave_type === 'CL'
                          ? Math.min(14, r.max_days_per_application)
                          : r.max_days_per_application}{' '}
                        {language === 'hi' ? 'दिन' : 'days'})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Start Date */}
              <div>
                <label
                  htmlFor="start_date"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  {language === 'hi' ? 'प्रारंभ तिथि / Start Date' : 'Start Date'}{' '}
                  <span className="text-red-500">*</span>
                </label>
                <input
                  id="start_date"
                  type="date"
                  min={selectedLeaveType !== 'MEDICAL' ? getTodayIstYmd() : undefined}
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  disabled={isSubmitting}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
                />
                {startDateError && (
                  <p className="mt-1 text-[11px] font-medium text-red-600">
                    {startDateError}
                  </p>
                )}
              </div>

              {/* Applied Days */}
              <div>
                <label
                  htmlFor="applied_days"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  {language === 'hi' ? 'दिनों की संख्या / Days' : 'Number of Days'}{' '}
                  <span className="text-red-500">*</span>
                </label>
                <input
                  id="applied_days"
                  type="number"
                  min={1}
                  max={
                    selectedLeaveType === 'CL'
                      ? 14
                      : activeRule?.max_days_per_application
                  }
                  required
                  value={appliedDaysInput}
                  onChange={(e) => setAppliedDaysInput(e.target.value)}
                  disabled={isSubmitting}
                  className={`mt-1.5 w-full rounded-xl border px-3.5 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 ${
                    daysValidationError
                      ? 'border-red-400 bg-red-50/40 text-red-700 focus:ring-red-200'
                      : 'border-slate-300 bg-white text-slate-900 focus:border-[#0F2744] focus:ring-[#0F2744]/15'
                  }`}
                />
              </div>
            </div>

            {/* Inline Days / CL Validation Error */}
            {daysValidationError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{daysValidationError}</span>
              </div>
            )}

            {/* Live Departure & Return Schedule Preview Card */}
            {startDate && endDate && appliedDays >= 1 && (
              <div className="rounded-2xl border border-[#0F2744]/15 bg-[#0F2744]/[0.03] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[#0F2744]" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#0F2744]">
                      {language === 'hi'
                        ? 'रवानगी एवं आमद समय-सारणी पूर्वावलोकन (IST)'
                        : 'Departure & Return Schedule Preview (IST)'}
                    </h2>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                    {language === 'hi' ? 'समाप्ति तिथि:' : 'End Date:'}{' '}
                    {formatDisplayDate(endDate, language)}
                  </span>
                </div>

                <div className="mt-3.5 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <p className="text-[11px] font-semibold text-slate-500">
                      रवानगी पात्रता (Departure Eligible)
                    </p>
                    <p className="mt-1 text-sm font-semibold text-emerald-700">
                      {language === 'hi'
                        ? `${formatShortDate(prevDayYmd, 'hi')}, 12:00 PM के बाद`
                        : `After ${formatShortDate(prevDayYmd, 'en')}, 12:00 PM`}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <p className="text-[11px] font-semibold text-slate-500">
                      अवकाश अवधि (Leave Period)
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {formatShortDate(startDate, language)} –{' '}
                      {formatShortDate(endDate, language)} ({appliedDays}{' '}
                      {language === 'hi' ? 'दिन' : appliedDays === 1 ? 'day' : 'days'})
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <p className="text-[11px] font-semibold text-slate-500">
                      आमद की अंतिम समय-सीमा (Return Deadline)
                    </p>
                    <p className="mt-1 text-sm font-semibold text-amber-700">
                      {language === 'hi'
                        ? `${formatShortDate(nextDayYmd, 'hi')}, 12:00 PM से पहले`
                        : `Before ${formatShortDate(nextDayYmd, 'en')}, 12:00 PM`}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Reason */}
            <div>
              <label
                htmlFor="reason"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
              >
                {language === 'hi' ? 'अवकाश का कारण / Reason' : 'Reason / Remarks'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <textarea
                id="reason"
                rows={3}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={isSubmitting}
                placeholder={
                  language === 'hi'
                    ? 'अवकाश लेने का स्पष्ट कारण लिखें...'
                    : 'State clear reason for leave application...'
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
              />
            </div>

            {/* Leave Address & Contact Mobile */}
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="leave_address"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    {language === 'hi'
                      ? 'अवकाश अवधि का पता (वैकल्पिक)'
                      : 'Leave Address (Optional)'}
                  </span>
                </label>
                <input
                  id="leave_address"
                  type="text"
                  value={leaveAddress}
                  onChange={(e) => setLeaveAddress(e.target.value)}
                  disabled={isSubmitting}
                  placeholder={
                    language === 'hi'
                      ? 'अवकाश के दौरान निवास स्थान'
                      : 'Address during leave period'
                  }
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
                />
              </div>

              <div>
                <label
                  htmlFor="contact_mobile"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    {language === 'hi'
                      ? 'संपर्क मोबाइल नंबर (वैकल्पिक)'
                      : 'Contact Mobile (Optional)'}
                  </span>
                </label>
                <input
                  id="contact_mobile"
                  type="tel"
                  value={contactMobile}
                  onChange={(e) => setContactMobile(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="10-digit mobile number"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
                />
              </div>
            </div>

            {/* First Routing Destination Strip + Submit */}
            <div className="flex flex-col gap-4 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                {firstSeat ? (
                  <>
                    <Shield className="h-4 w-4 text-[#0F2744]" />
                    <span>
                      {language === 'hi' ? 'प्रथम प्रेषण:' : 'Initial Route:'}{' '}
                      <strong className="text-slate-900">
                        {language === 'hi' ? firstSeat.title_hi : firstSeat.title_en}
                      </strong>{' '}
                      <span className="font-mono text-[11px] text-slate-500">
                        (Level {firstSeat.authority_level})
                      </span>
                    </span>
                  </>
                ) : (
                  <>
                    <Calendar className="h-4 w-4 text-slate-400" />
                    <span>
                      {language === 'hi'
                        ? 'सबमिट करते समय यूनिट रूटिंग लागू होगी'
                        : 'Routed automatically via unit hierarchy'}
                    </span>
                  </>
                )}
              </div>

              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>
                  {isSubmitting
                    ? language === 'hi'
                      ? 'जमा हो रहा है...'
                      : 'Submitting...'
                    : language === 'hi'
                      ? 'अवकाश आवेदन जमा करें'
                      : 'Submit Leave Application'}
                </span>
              </button>
            </div>
          </form>

          {activeRule && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                {language === 'hi'
                  ? `चयनित नियम: ${LEAVE_TYPE_NAMES[activeRule.leave_type].hi} — अधिकतम ${activeRule.max_days_per_application} दिन प्रति आवेदन।`
                  : `Active rule: ${LEAVE_TYPE_NAMES[activeRule.leave_type].en} — up to ${activeRule.max_days_per_application} day(s) per application.`}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
