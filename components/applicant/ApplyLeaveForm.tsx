'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Paperclip,
  Phone,
  Send,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageForUpload } from '@/lib/image-compression';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  addDaysToYmd,
  calculateDepartureEligibleIso,
  calculateDepartureSchedule,
  calculateEndDate,
  calculateReturnDeadlineIso,
  findFirstRoutingSeat,
  formatDisplayDate,
  formatShortDate,
  getTodayIstYmd,
  getTomorrowIstYmd,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type {
  BlackoutPeriod,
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
  clDays: number;
  elDays: number;
  cclDays: number;
  medicalDays: number;
}

type SeatTitle = Pick<
  Seat,
  'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level' | 'user_id' | 'acting_user_id'
>;

type RoutingOverrideInfo = {
  dutyCode: string;
  dutyNameEn: string;
  dutyNameHi: string;
  unitId: string;
  unitNameEn: string;
  unitNameHi: string;
} | null;

async function fetchApplicantFormContext(
  applicantId: string,
  rankId: string | null,
  unitId: string | null,
  seatOrHeldIds: string | string[] | null
): Promise<{
  rules: LeaveRule[];
  routing: RoutingMatrix | null;
  routingOverride: RoutingOverrideInfo;
  firstSeat: SeatTitle | null;
  existingApps: ExistingAppSummary[];
  ytdByYear: Record<number, YearlyTakenSummary>;
  blackoutPeriods: BlackoutPeriod[];
}> {
  const supabase = createClient();

  try {
    await supabase.rpc('expire_unactioned_leaves');
  } catch {
    // Non-fatal
  }

  const rulesPromise = rankId
    ? supabase
        .from('leave_rules')
        .select('*')
        .eq('rank_id', rankId)
        .eq('is_active', true)
    : Promise.resolve({ data: [], error: null });

  const todayIstYmd = getTodayIstYmd();
  const currentIstYear = Number(todayIstYmd.slice(0, 4)) || new Date().getFullYear();

  const appsPromise = supabase
    .from('leave_applications')
    .select('id, leave_type, start_date, end_date, status')
    .eq('applicant_id', applicantId)
    .in('status', ['PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY']);

  const ytdAppsPromise = supabase
    .from('leave_applications')
    .select('leave_type, current_recommended_days, start_date')
    .eq('applicant_id', applicantId)
    .in('status', ['PENDING', 'APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY'])
    .gte('start_date', `${currentIstYear - 1}-01-01`);

  const blackoutPromise = supabase
    .from('blackout_periods')
    .select('*')
    .eq('is_active', true)
    .gte('end_date', todayIstYmd)
    .order('start_date', { ascending: true });

  const activeDepPromise = supabase
    .from('external_duty_deployments')
    .select('id, duty_type_code, started_at')
    .eq('personnel_id', applicantId)
    .eq('status', 'ACTIVE')
    .order('started_at', { ascending: false })
    .limit(1);

  const [rulesRes, appsRes, ytdRes, blackoutRes, activeDepRes] = await Promise.all([
    rulesPromise,
    appsPromise,
    ytdAppsPromise,
    blackoutPromise,
    activeDepPromise,
  ]);

  if (rulesRes.error) throw rulesRes.error;
  if (appsRes.error) throw appsRes.error;
  if (ytdRes.error) throw ytdRes.error;
  if (blackoutRes.error) throw blackoutRes.error;

  let routingOverride: RoutingOverrideInfo = null;
  const activeDep = ((activeDepRes.data ?? []) as Array<{
    duty_type_code: string;
  }>)[0];

  if (activeDep?.duty_type_code) {
    const { data: dutyTypeData } = await supabase
      .from('external_duty_types')
      .select('code, name_en, name_hi, routing_unit_id, is_active')
      .eq('code', activeDep.duty_type_code)
      .eq('is_active', true)
      .maybeSingle();

    const typedDuty = dutyTypeData as {
      code: string;
      name_en: string;
      name_hi: string;
      routing_unit_id?: string | null;
    } | null;

    if (typedDuty?.routing_unit_id && typedDuty.routing_unit_id !== unitId) {
      const { data: targetUnitData } = await supabase
        .from('units')
        .select('id, name_en, name_hi')
        .eq('id', typedDuty.routing_unit_id)
        .maybeSingle();

      const targetUnit = targetUnitData as {
        id: string;
        name_en: string;
        name_hi: string;
      } | null;

      if (targetUnit) {
        routingOverride = {
          dutyCode: typedDuty.code,
          dutyNameEn: typedDuty.name_en,
          dutyNameHi: typedDuty.name_hi,
          unitId: targetUnit.id,
          unitNameEn: targetUnit.name_en,
          unitNameHi: targetUnit.name_hi,
        };
      }
    }
  }

  const effectiveRoutingUnitId = routingOverride?.unitId ?? unitId;
  const routingRes = effectiveRoutingUnitId
    ? await supabase
        .from('routing_matrix')
        .select('*')
        .eq('unit_id', effectiveRoutingUnitId)
        .maybeSingle()
    : { data: null, error: null };

  if (routingRes.error) throw routingRes.error;

  const blackoutPeriods = ((blackoutRes.data ?? []) as BlackoutPeriod[]).filter(
    (bp) =>
      bp.unit_id === null ||
      (unitId ? bp.unit_id === unitId : false) ||
      (effectiveRoutingUnitId ? bp.unit_id === effectiveRoutingUnitId : false)
  );

  const ytdByYear: Record<number, YearlyTakenSummary> = {};
  for (const row of (ytdRes.data ?? []) as Array<{
    leave_type: LeaveType;
    current_recommended_days: number;
    start_date: string;
  }>) {
    const yr = Number(String(row.start_date).slice(0, 4)) || currentIstYear;
    if (!ytdByYear[yr]) {
      ytdByYear[yr] = { clDays: 0, elDays: 0, cclDays: 0, medicalDays: 0 };
    }
    if (row.leave_type === 'CL') ytdByYear[yr].clDays += row.current_recommended_days;
    else if (row.leave_type === 'EL') ytdByYear[yr].elDays += row.current_recommended_days;
    else if (row.leave_type === 'CCL') ytdByYear[yr].cclDays += row.current_recommended_days;
    else if (row.leave_type === 'MEDICAL') ytdByYear[yr].medicalDays += row.current_recommended_days;
  }

  const routing = (routingRes.data ?? null) as RoutingMatrix | null;
  let firstSeat: SeatTitle | null = null;

  if (routing) {
    const firstTarget = findFirstRoutingSeat(routing, seatOrHeldIds);
    if (firstTarget) {
      const { data: seatData, error: firstSeatErr } = await supabase
        .from('seats')
        .select('id, seat_code, title_en, title_hi, authority_level, user_id, acting_user_id')
        .eq('id', firstTarget.seatId)
        .maybeSingle();
      if (firstSeatErr) throw firstSeatErr;
      firstSeat = (seatData ?? null) as SeatTitle | null;
    }
  }

  return {
    rules: (rulesRes.data ?? []) as LeaveRule[],
    routing,
    routingOverride,
    firstSeat,
    existingApps: (appsRes.data ?? []) as ExistingAppSummary[],
    ytdByYear,
    blackoutPeriods,
  };
}

export function ApplyLeaveForm() {
  const router = useRouter();
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [rules, setRules] = useState<LeaveRule[]>([]);
  const [routing, setRouting] = useState<RoutingMatrix | null>(null);
  const [routingOverride, setRoutingOverride] =
    useState<RoutingOverrideInfo>(null);
  const [firstSeat, setFirstSeat] = useState<SeatTitle | null>(null);
  const [existingApps, setExistingApps] = useState<ExistingAppSummary[]>([]);
  const [ytdByYear, setYtdByYear] = useState<Record<number, YearlyTakenSummary>>({});
  const [blackoutPeriods, setBlackoutPeriods] = useState<BlackoutPeriod[]>([]);
  const [unitOverlap, setUnitOverlap] = useState<{
    total_unit_staff: number;
    overlapping_on_leave: number;
  } | null>(null);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedLeaveType, setSelectedLeaveType] = useState<LeaveType | ''>('');
  const [startDate, setStartDate] = useState<string>(() => getTomorrowIstYmd());
  const [appliedDaysInput, setAppliedDaysInput] = useState<string>('1');
  const [reason, setReason] = useState('');
  const [leaveAddress, setLeaveAddress] = useState('');
  const [contactMobileOverride, setContactMobileOverride] = useState<string | null>(null);
  const contactMobile = contactMobileOverride ?? profile?.mobile ?? '';
  const setContactMobile = (val: string) => setContactMobileOverride(val);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const languageRef = useRef(language);
  const profileId = profile?.id ?? null;
  const profileRankId = profile?.rank_id ?? null;
  const profileUnitId = profile?.unit_id ?? null;
  const profileRole = profile?.role ?? null;
  const profileSeatId = profile?.seat_id ?? null;
  const heldSeatIds = useMemo(() => {
    const ids = (profile?.held_seats ?? []).map((s) => s.id);
    if (profileSeatId && !ids.includes(profileSeatId)) {
      ids.unshift(profileSeatId);
    }
    return ids;
  }, [profile?.held_seats, profileSeatId]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'hidden') {
        setNowMs(Date.now());
      }
    };
    const timer = window.setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchApplicantFormContext(
      profileId,
      profileRankId,
      profileUnitId,
      profileRole === 'AUTHORITY' ? heldSeatIds : null
    )
      .then((res) => {
        if (cancelled) return;
        setLoadError(null);
        setRules(res.rules);
        setRouting(res.routing);
        setRoutingOverride(res.routingOverride);
        setFirstSeat(res.firstSeat);
        setExistingApps(res.existingApps);
        setYtdByYear(res.ytdByYear);
        setBlackoutPeriods(res.blackoutPeriods);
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
          const msg = err instanceof Error ? err.message : 'Unable to load leave configuration.';
          setLoadError(msg);
          toast.error(
            languageRef.current === 'hi'
              ? 'डेटा लोड करने में त्रुटि'
              : 'Failed to load leave rules',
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
  }, [profileId, profileRankId, profileUnitId, profileRole, heldSeatIds, toast]);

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

  const departureSchedule = useMemo(() => {
    if (!startDate) return null;
    return calculateDepartureSchedule(startDate, nowMs);
  }, [startDate, nowMs]);

  useEffect(() => {
    if (!profile?.unit_id || !startDate || !endDate) return;
    let cancelled = false;
    const supabase = createClient();

    supabase
      .rpc('get_unit_leave_overlap_summary', {
        p_unit_id: profile.unit_id,
        p_start_date: startDate,
        p_end_date: endDate,
      })
      .then(
        ({ data, error }) => {
          if (cancelled) return;
          if (error || !data) {
            setUnitOverlap(null);
            return;
          }
          const row = Array.isArray(data) ? data[0] : data;
          if (row) {
            setUnitOverlap({
              total_unit_staff: Number(row.total_unit_staff ?? 0),
              overlapping_on_leave: Number(row.overlapping_on_leave ?? 0),
            });
          } else {
            setUnitOverlap(null);
          }
        },
        () => {
          if (!cancelled) setUnitOverlap(null);
        }
      );

    return () => {
      cancelled = true;
    };
  }, [profile?.unit_id, startDate, endDate]);

  const matchingBlackouts = useMemo(() => {
    if (!startDate || !endDate) return [];
    return blackoutPeriods.filter(
      (bp) => bp.start_date <= endDate && bp.end_date >= startDate
    );
  }, [blackoutPeriods, startDate, endDate]);

  const blockingBlackout = useMemo(() => {
    if (selectedLeaveType === 'MEDICAL') return null;
    return (
      matchingBlackouts.find((bp) => bp.enforcement_mode === 'BLOCK_NON_MEDICAL') ??
      null
    );
  }, [matchingBlackouts, selectedLeaveType]);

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
            profile?.role === 'AUTHORITY' ? heldSeatIds : null
          )
        : null,
    [routing, profile?.role, heldSeatIds]
  );

  const ytdSummary = useMemo(() => {
    const targetYear =
      Number(startDate.slice(0, 4)) || Number(getTodayIstYmd().slice(0, 4));
    const bucket = ytdByYear[targetYear] ?? {
      clDays: 0,
      elDays: 0,
      cclDays: 0,
      medicalDays: 0,
    };
    return {
      year: targetYear,
      ...bucket,
    };
  }, [ytdByYear, startDate]);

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
    if (activeRule?.annual_quota_days) {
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
      !blockingBlackout &&
      !activeBlockingLeave &&
      !overlappingLeave &&
      reason.trim().length > 0 &&
      !isSubmitting
  );

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitLockRef.current) return;
    if (!profile || !profile.unit_id || !firstRoutingTarget || !activeRule || !selectedLeaveType) {
      return;
    }
    if (
      startDateError ||
      daysValidationError ||
      blockingBlackout ||
      activeBlockingLeave ||
      overlappingLeave
    ) {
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

    submitLockRef.current = true;
    setIsSubmitting(true);
    let uploadedPath: string | null = null;
    let uploadedName: string | null = null;
    try {
      const supabase = createClient();

      if (attachmentFile) {
        const cleanName = attachmentFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const storagePath = `${profile.id}/${Date.now()}-${cleanName}`;
        const { error: uploadError } = await supabase.storage
          .from('leave-attachments')
          .upload(storagePath, attachmentFile, {
            cacheControl: '3600',
            upsert: false,
          });
        if (uploadError) throw uploadError;
        uploadedPath = storagePath;
        uploadedName = attachmentFile.name;
      }

      const departureEligibleAt = calculateDepartureEligibleIso(
        startDate,
        Date.now()
      );
      const returnDeadlineAt = calculateReturnDeadlineIso(endDate);

      const { error } = await supabase.from('leave_applications').insert({
        applicant_id: profile.id,
        unit_id: profile.unit_id,
        routing_unit_id: routingOverride?.unitId ?? null,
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
        attachment_path: uploadedPath,
        attachment_name: uploadedName,
        current_stage: firstRoutingTarget.stage,
        current_seat_id: firstRoutingTarget.seatId,
        stage_received_at: new Date().toISOString(),
        status: 'PENDING',
      });

      if (error) {
        if (uploadedPath) {
          await supabase.storage.from('leave-attachments').remove([uploadedPath]);
        }
        throw error;
      }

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

      router.push('/applicant/dashboard');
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
      submitLockRef.current = false;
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

  const prevDayYmd = departureSchedule?.standardPrevDayYmd ?? '';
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
          className="inline-flex min-h-[40px] w-full items-center justify-center whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0 sm:w-auto"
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
                ? `${ytdSummary.year} CL उपयोग / लंबित`
                : `${ytdSummary.year} CL Used / Pending`}
            </p>
            <p className="mt-0.5 text-lg font-bold text-[#0F2744]">
              {ytdSummary.clDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi'
                ? `${ytdSummary.year} EL उपयोग / लंबित`
                : `${ytdSummary.year} EL Used / Pending`}
            </p>
            <p className="mt-0.5 text-lg font-bold text-indigo-700">
              {ytdSummary.elDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'CCL उपयोग / लंबित' : 'CCL Used / Pending'}
            </p>
            <p className="mt-0.5 text-lg font-bold text-slate-800">
              {ytdSummary.cclDays} {language === 'hi' ? 'दिन' : 'days'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {language === 'hi' ? 'चिकित्सा उपयोग / लंबित' : 'Medical Used / Pending'}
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
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-2xs"
        >
          <AlertTriangle className="mx-auto h-7 w-7 text-red-600" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'अवकाश नियम लोड करने में त्रुटि'
              : 'Unable to Load Leave Rules'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
          >
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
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

          {routingOverride && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-xs text-indigo-950"
            >
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700" />
              <div>
                <p className="font-semibold">
                  {language === 'hi'
                    ? `सक्रिय बाहरी ड्यूटी (${routingOverride.dutyNameHi}) — विशेष अनुमोदन एवं GD रूटिंग`
                    : `Active Out-Duty (${routingOverride.dutyNameEn}) — Special Routing & GD Desk`}
                </p>
                <p className="mt-0.5 text-indigo-900">
                  {language === 'hi'
                    ? `आपकी मूल पोस्टिंग आपके अपने थाने पर ही रहेगी, परंतु सक्रिय ${routingOverride.dutyNameHi} के कारण यह आवेदन "${routingOverride.unitNameHi}" (${firstSeat?.title_hi ?? 'आरजेबी परिसर चौकी प्रभारी'} → CO परिसर → SP सुरक्षा → SSP) को भेजा जाएगा तथा GD रवानगी/आमद ${routingOverride.unitNameHi} कार्यालय से होगी।`
                    : `Your substantive posting remains on your home Thana, but while on ${routingOverride.dutyNameEn} this leave routes via "${routingOverride.unitNameEn}" (${firstSeat?.title_en ?? 'RJB Parisar Chowki Incharge'} → CO Parisar → SP Security → SSP) with GD departure/return handled by ${routingOverride.unitNameEn}.`}
                </p>
              </div>
            </div>
          )}

          {firstSeat && !firstSeat.user_id && !firstSeat.acting_user_id && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold">
                  {language === 'hi'
                    ? `प्रथम अनुमोदन सीट (${firstSeat.title_hi}) अभी रिक्त है`
                    : `First Approving Seat (${firstSeat.title_en}) Currently Vacant`}
                </p>
                <p className="mt-0.5 text-amber-800">
                  {language === 'hi'
                    ? 'आवेदन जमा हो जाएगा, पर वर्तमान में इस सीट पर कोई अधिकारी नियुक्त न होने के कारण अनुमोदन में देरी हो सकती है या SLA के अनुसार उच्च स्तर पर अग्रेषित होगा।'
                    : 'You can still submit, but no officer is currently assigned to this seat. Approval may wait until filled or auto-escalate per SLA.'}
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
                  min={selectedLeaveType === 'MEDICAL' ? undefined : getTodayIstYmd()}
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

            {/* Festival / VVIP Blackout Alert */}
            {matchingBlackouts.length > 0 && (
              <div
                role="alert"
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs ${
                  blockingBlackout
                    ? 'border-red-300 bg-red-50 text-red-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    {blockingBlackout
                      ? language === 'hi'
                        ? `अवकाश प्रतिबंध अवधि सक्रिय: ${blockingBlackout.title_hi} (${formatDisplayDate(blockingBlackout.start_date, language)} – ${formatDisplayDate(blockingBlackout.end_date, language)})`
                        : `Non-Medical Leave Restricted: ${blockingBlackout.title_en} (${formatDisplayDate(blockingBlackout.start_date, language)} – ${formatDisplayDate(blockingBlackout.end_date, language)})`
                      : language === 'hi'
                        ? `उच्च सतर्कता / त्योहार ड्यूटी सूचना: ${matchingBlackouts.map((b) => b.title_hi).join(', ')}`
                        : `Festival / High-Alert Duty Notice: ${matchingBlackouts.map((b) => b.title_en).join(', ')}`}
                  </p>
                  <p className="text-[11px]">
                    {blockingBlackout
                      ? language === 'hi'
                        ? 'इस अवधि में केवल आपातकालीन चिकित्सा (MEDICAL) अवकाश आवेदन ही अनुमन्य हैं।'
                        : 'Only emergency MEDICAL leave applications are permitted during this restricted period.'
                      : language === 'hi'
                        ? 'इस अवधि में विशेष परिस्थितियों में ही स्वीकृति संभव होगी।'
                        : 'Approvals may be strictly scrutinized due to festival/VVIP duty deployment.'}
                  </p>
                </div>
              </div>
            )}

            {/* Non-PII Unit Leave Overlap Advisory */}
            {unitOverlap && unitOverlap.overlapping_on_leave > 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900">
                <Users className="h-4 w-4 shrink-0 text-sky-700" />
                <span>
                  {language === 'hi'
                    ? `इकाई उपस्थिति सूचना: इन तिथियों में आपकी इकाई के ${unitOverlap.total_unit_staff} में से ${unitOverlap.overlapping_on_leave} कार्मिक पहले से अवकाश/स्वीकृत पर हैं।`
                    : `Unit Duty Advisory: ${unitOverlap.overlapping_on_leave} out of ${unitOverlap.total_unit_staff} personnel in your unit are already on/approved for leave during these dates.`}
                </span>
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
                      {departureSchedule?.isImmediateClamped
                        ? language === 'hi'
                          ? 'तुरंत (अप्रूवल के बाद आज से)'
                          : 'Immediate (Today, upon approval)'
                        : language === 'hi'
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

            {/* Supporting Document Attachment */}
            <div>
              <label
                htmlFor="leave_attachment"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                  {selectedLeaveType === 'MEDICAL'
                    ? language === 'hi'
                      ? 'मेडिकल पर्चा / प्रमाण-पत्र संलग्न करें (PDF/फोटो, अधिकतम 3MB)'
                      : 'Medical Prescription / Certificate (Recommended · PDF/Image, max 3MB)'
                    : language === 'hi'
                      ? 'सहायक दस्तावेज़ संलग्न करें — शादी कार्ड / परीक्षा प्रवेश पत्र (वैकल्पिक)'
                      : 'Supporting Document — Card / Admit Card / Certificate (Optional · max 3MB)'}
                </span>
              </label>
              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                <input
                  ref={attachmentInputRef}
                  id="leave_attachment"
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  disabled={isSubmitting}
                  onChange={async (e) => {
                    const rawFile = e.target.files?.[0] ?? null;
                    if (!rawFile) {
                      setAttachmentFile(null);
                      return;
                    }
                    const allowedMimeTypes = new Set([
                      'application/pdf',
                      'image/jpeg',
                      'image/jpg',
                      'image/png',
                      'image/webp',
                    ]);
                    if (!allowedMimeTypes.has(rawFile.type)) {
                      toast.error(
                        language === 'hi' ? 'अमान्य फ़ाइल प्रकार' : 'Unsupported file type',
                        language === 'hi'
                          ? 'केवल PDF, JPG, PNG या WEBP फ़ाइल ही अपलोड करें।'
                          : 'Please upload a PDF, JPG, PNG, or WEBP file only.'
                      );
                      e.target.value = '';
                      setAttachmentFile(null);
                      return;
                    }
                    if (rawFile.type === 'application/pdf') {
                      if (rawFile.size > 3 * 1024 * 1024) {
                        toast.error(
                          language === 'hi' ? 'फ़ाइल बहुत बड़ी है' : 'File too large',
                          language === 'hi'
                            ? 'अधिकतम 3 MB की PDF फ़ाइल अपलोड करें।'
                            : 'Please select a PDF smaller than 3 MB.'
                        );
                        e.target.value = '';
                        setAttachmentFile(null);
                        return;
                      }
                      setAttachmentFile(rawFile);
                      return;
                    }
                    if (rawFile.size > 5 * 1024 * 1024) {
                      toast.error(
                        language === 'hi' ? 'फ़ाइल बहुत बड़ी है' : 'File too large',
                        language === 'hi'
                          ? 'अधिकतम 5 MB की फोटो चुनें (अपलोड से पहले स्वतः compress होगी)।'
                          : 'Please select an image smaller than 5 MB (auto-compressed before upload).'
                      );
                      e.target.value = '';
                      setAttachmentFile(null);
                      return;
                    }
                    const prepared = await compressImageForUpload(rawFile);
                    if (prepared.size > 3 * 1024 * 1024) {
                      toast.error(
                        language === 'hi' ? 'फ़ाइल बहुत बड़ी है' : 'File too large',
                        language === 'hi'
                          ? 'संपीड़न के बाद भी फ़ाइल 3 MB से बड़ी है। कृपया छोटी फोटो चुनें।'
                          : 'Image exceeds 3 MB even after compression. Please select a smaller image.'
                      );
                      e.target.value = '';
                      setAttachmentFile(null);
                      return;
                    }
                    setAttachmentFile(prepared);
                  }}
                  className="block w-full max-w-md cursor-pointer rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-[#0F2744] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white hover:file:bg-[#16365C]"
                />
                {attachmentFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setAttachmentFile(null);
                      if (attachmentInputRef.current) {
                        attachmentInputRef.current.value = '';
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>
                      {attachmentFile.name} (
                      {attachmentFile.size >= 1024 * 1024
                        ? `${(attachmentFile.size / (1024 * 1024)).toFixed(1)} MB`
                        : `${Math.max(1, Math.round(attachmentFile.size / 1024))} KB`}
                      )
                    </span>
                  </button>
                )}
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
