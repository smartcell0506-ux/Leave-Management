'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  Flag,
  Loader2,
  MapPin,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { UnitDutiesWorkspace } from '@/components/duties/UnitDutiesWorkspace';
import { getDutyToneLight } from '@/lib/duty-badges';
import {
  downloadCsv,
  formatDisplayDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import type {
  DiscrepancyIssueType,
  DutyPost,
  ExternalDutyDeployment,
  ExternalDutyType,
  ForceDiscrepancyReport,
  LeaveApplication,
  Profile,
  Rank,
  Unit,
} from '@/types/database';

type UnitSnippet = Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;
type StaffSnippet = Pick<
  Profile,
  | 'id'
  | 'pno_number'
  | 'full_name'
  | 'rank_id'
  | 'unit_id'
  | 'role'
  | 'mobile'
  | 'cug_number'
  | 'duty_post_code'
  | 'duty_post_note'
>;
type ActiveLeaveSnippet = Pick<
  LeaveApplication,
  'id' | 'applicant_id' | 'status' | 'leave_type' | 'start_date' | 'end_date'
>;

type DutyStatus = 'ON_DUTY' | 'APPROVED_READY' | 'OUT_DUTY' | 'ON_LEAVE' | 'OVERSTAY';
type RankBucketKey = 'INSP' | 'SI' | 'HC' | 'CONST' | 'CO' | 'OTHER';

const ISSUE_TYPE_LABELS: Record<
  DiscrepancyIssueType,
  { en: string; hi: string; badgeClass: string }
> = {
  MISSING_STAFF: {
    en: 'Missing Staff (Posted here, not in list)',
    hi: 'अनुपस्थित कार्मिक (यहाँ तैनात, सूची में नहीं)',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  EXTRA_STAFF: {
    en: 'Extra / Transferred Out Staff',
    hi: 'अतिरिक्त / स्थानान्तरित कार्मिक',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-800',
  },
  WRONG_RANK: {
    en: 'Wrong Rank / Profile Details',
    hi: 'गलत रैंक / प्रोफ़ाइल विवरण',
    badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  },
  OTHER: {
    en: 'Other Force Discrepancy',
    hi: 'अन्य बल विसंगति',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
  },
};

function getRankBucket(rank?: RankSnippet | null): RankBucketKey {
  const code = (rank?.code ?? '').toUpperCase();
  const name = (rank?.name_en ?? '').toLowerCase();
  if (code === 'INSP' || name.includes('inspector') && !name.includes('sub')) {
    return 'INSP';
  }
  if (code === 'SI' || name.includes('sub-inspector') || name.includes('sub inspector')) {
    return 'SI';
  }
  if (code === 'HC' || name.includes('head constable')) {
    return 'HC';
  }
  if (code === 'CONST' || name === 'constable') {
    return 'CONST';
  }
  if (code.startsWith('CO_') || name.includes('computer operator')) {
    return 'CO';
  }
  return 'OTHER';
}

interface IncomingDeploymentItem {
  deployment: ExternalDutyDeployment;
  person: Pick<
    Profile,
    'id' | 'pno_number' | 'full_name' | 'rank_id' | 'unit_id' | 'mobile' | 'cug_number'
  > | null;
  homeUnit: { id: string; name_en: string; name_hi: string } | null;
}

interface UnitForceApiResponse {
  units: UnitSnippet[];
  selectedUnitId: string;
  staff: StaffSnippet[];
  ranks: RankSnippet[];
  activeLeavesByApplicant: Record<string, ActiveLeaveSnippet>;
  reports: ForceDiscrepancyReport[];
  dutyPosts?: DutyPost[];
  externalDutyTypes?: ExternalDutyType[];
  activeDeployments?: ExternalDutyDeployment[];
  incomingDeployments?: IncomingDeploymentItem[];
  error?: string;
}

async function fetchUnitForceFromApi(
  unitId?: string,
  signal?: AbortSignal
): Promise<UnitForceApiResponse> {
  const qs = unitId ? `?unitId=${encodeURIComponent(unitId)}` : '';
  const res = await fetch(`/api/authority/unit-force${qs}`, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });
  const json = (await res.json()) as UnitForceApiResponse;
  if (!res.ok) {
    throw new Error(json.error || 'Failed to load unit force directory.');
  }
  return json;
}

export function UnitForceView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [units, setUnits] = useState<UnitSnippet[]>([]);
  const [selectedUnitId, setSelectedUnitId] = useState<string>('');
  const [staff, setStaff] = useState<StaffSnippet[]>([]);
  const [ranks, setRanks] = useState<RankSnippet[]>([]);
  const [activeLeavesByApplicant, setActiveLeavesByApplicant] = useState<
    Record<string, ActiveLeaveSnippet>
  >({});
  const [reports, setReports] = useState<ForceDiscrepancyReport[]>([]);
  const [dutyPosts, setDutyPosts] = useState<DutyPost[]>([]);
  const [externalDutyTypes, setExternalDutyTypes] = useState<ExternalDutyType[]>([]);
  const [activeDeployments, setActiveDeployments] = useState<ExternalDutyDeployment[]>([]);
  const [incomingDeployments, setIncomingDeployments] = useState<
    IncomingDeploymentItem[]
  >([]);
  const [viewMode, setViewMode] = useState<'ROSTER' | 'OUT_DUTIES' | 'INCOMING'>(
    'ROSTER'
  );
  const [savingPostMemberId, setSavingPostMemberId] = useState<string | null>(null);

  const [isLoadingUnits, setIsLoadingUnits] = useState(true);
  const [isLoadingForce, setIsLoadingForce] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [rankFilter, setRankFilter] = useState('ALL');
  const [rankBucketFilter, setRankBucketFilter] = useState<'ALL' | RankBucketKey>('ALL');
  const [dutyPostFilter, setDutyPostFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DutyStatus>('ALL');
  const [incomingSearch, setIncomingSearch] = useState('');
  const [leaveProfileTarget, setLeaveProfileTarget] =
    useState<DrawerPersonnelProfile | null>(null);
  const [passAppId, setPassAppId] = useState<string | null>(null);

  // Discrepancy Report Modal
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [issueType, setIssueType] = useState<DiscrepancyIssueType>('MISSING_STAFF');
  const [pnoOrName, setPnoOrName] = useState('');
  const [details, setDetails] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const languageRef = useRef(language);
  const lastErrorToastRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const profileId = profile?.id ?? null;

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const applyPayload = useCallback((res: UnitForceApiResponse) => {
    lastErrorToastRef.current = null;
    setUnits(res.units);
    setSelectedUnitId(res.selectedUnitId);
    setStaff(res.staff);
    setRanks(res.ranks);
    setActiveLeavesByApplicant(res.activeLeavesByApplicant);
    setReports(res.reports);
    setDutyPosts(res.dutyPosts ?? []);
    setExternalDutyTypes(res.externalDutyTypes ?? []);
    setActiveDeployments(res.activeDeployments ?? []);
    setIncomingDeployments(res.incomingDeployments ?? []);
  }, []);

  const showDedupedError = useCallback(
    (title: string, err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      const key = `${title}:${msg}`;
      if (lastErrorToastRef.current === key) return;
      lastErrorToastRef.current = key;
      toast.error(title, msg);
    },
    [toast]
  );

  useEffect(() => {
    if (!profileId) return;
    const controller = new AbortController();

    fetchUnitForceFromApi(undefined, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        applyPayload(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        showDedupedError(
          languageRef.current === 'hi'
            ? 'यूनिट विवरण लोड करने में त्रुटि'
            : 'Failed to load assigned unit',
          err
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingUnits(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [profileId, applyPayload, showDedupedError]);

  useEffect(() => {
    if (!selectedUnitId) return;
    const supabase = createClient();
    const syncUnit = () =>
      void fetchUnitForceFromApi(selectedUnitId)
        .then(applyPayload)
        .catch(() => undefined);

    const ch = supabase
      .channel(`unit-force-live-${selectedUnitId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'leave_applications',
          filter: `unit_id=eq.${selectedUnitId}`,
        },
        syncUnit
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'external_duty_deployments',
          filter: `unit_id=eq.${selectedUnitId}`,
        },
        syncUnit
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `unit_id=eq.${selectedUnitId}`,
        },
        syncUnit
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(ch);
    };
  }, [selectedUnitId, applyPayload]);

  const loadUnitForce = useCallback(
    async (unitId: string) => {
      if (!unitId) return;
      const seq = ++loadSeqRef.current;
      setIsLoadingForce(true);
      try {
        const res = await fetchUnitForceFromApi(unitId);
        if (seq !== loadSeqRef.current) return;
        applyPayload(res);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        showDedupedError(
          languageRef.current === 'hi'
            ? 'यूनिट फोर्स सूची लोड करने में त्रुटि'
            : 'Failed to load unit force directory',
          err
        );
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoadingForce(false);
        }
      }
    },
    [applyPayload, showDedupedError]
  );

  const ranksById = useMemo(() => {
    const map: Record<string, RankSnippet> = {};
    ranks.forEach((r) => {
      map[r.id] = r;
    });
    return map;
  }, [ranks]);

  const activeDeploymentByPerson = useMemo(() => {
    const map: Record<string, ExternalDutyDeployment> = {};
    for (const d of activeDeployments) map[d.personnel_id] = d;
    return map;
  }, [activeDeployments]);

  const dutyTypesByCode = useMemo(() => {
    const map: Record<string, ExternalDutyType> = {};
    for (const t of externalDutyTypes) map[t.code] = t;
    return map;
  }, [externalDutyTypes]);

  const dutyPostsByCode = useMemo(() => {
    const map: Record<string, DutyPost> = {};
    for (const p of dutyPosts) map[p.code] = p;
    return map;
  }, [dutyPosts]);

  const staffWithStatus = useMemo(() => {
    return staff.map((member) => {
      const rank = member.rank_id ? ranksById[member.rank_id] ?? null : null;
      const activeLeave = activeLeavesByApplicant[member.id] ?? null;
      const activeDeployment = activeDeploymentByPerson[member.id] ?? null;
      const dutyStatus: DutyStatus =
        activeLeave?.status === 'OVERSTAY'
          ? 'OVERSTAY'
          : activeLeave?.status === 'DEPARTED'
            ? 'ON_LEAVE'
            : activeDeployment
              ? 'OUT_DUTY'
              : activeLeave
                ? 'APPROVED_READY'
                : 'ON_DUTY';
      const bucket = getRankBucket(rank);
      return { member, rank, activeLeave, activeDeployment, dutyStatus, bucket };
    });
  }, [staff, ranksById, activeLeavesByApplicant, activeDeploymentByPerson]);

  const summary = useMemo(() => {
    const buckets: Record<RankBucketKey, number> = {
      INSP: 0,
      SI: 0,
      HC: 0,
      CONST: 0,
      CO: 0,
      OTHER: 0,
    };
    let onLeaveCount = 0;
    let overstayCount = 0;
    let outDutyCount = 0;
    let rjbCount = 0;
    let yellowCount = 0;

    for (const item of staffWithStatus) {
      buckets[item.bucket] += 1;
      if (item.dutyStatus === 'ON_LEAVE') onLeaveCount += 1;
      if (item.dutyStatus === 'OVERSTAY') overstayCount += 1;
      if (item.dutyStatus === 'OUT_DUTY') {
        outDutyCount += 1;
        if (item.activeDeployment?.duty_type_code === 'RJB_DUTY') rjbCount += 1;
        else if (item.activeDeployment?.duty_type_code === 'YELLOW_ZONE') yellowCount += 1;
      }
    }

    const total = staffWithStatus.length;
    const onLeaveTotal = onLeaveCount + overstayCount;
    const actualPresent = Math.max(0, total - onLeaveTotal - outDutyCount);
    const actualPct = total > 0 ? Math.round((actualPresent / total) * 100) : 0;

    return {
      total,
      onLeaveTotal,
      overstayCount,
      outDutyCount,
      rjbCount,
      yellowCount,
      actualPresent,
      actualPct,
      buckets,
    };
  }, [staffWithStatus]);

  async function handleQuickPostChange(memberId: string, dutyPostCode: string | null) {
    if (!selectedUnitId) return;
    setSavingPostMemberId(memberId);
    try {
      const res = await fetch('/api/unit-duties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ASSIGN_DUTY_POST',
          unitId: selectedUnitId,
          personnelIds: [memberId],
          dutyPostCode,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to assign duty post');
      toast.success(
        language === 'hi' ? 'कार्य-पद अपडेट हुआ' : 'Duty post updated'
      );
      await loadUnitForce(selectedUnitId);
    } catch (err) {
      toast.error(
        'Update Failed',
        err instanceof Error ? err.message : 'Unable to update duty post.'
      );
    } finally {
      setSavingPostMemberId(null);
    }
  }

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return staffWithStatus.filter(({ member, rank, dutyStatus }) => {
      if (rankFilter !== 'ALL' && member.rank_id !== rankFilter) return false;
      if (rankBucketFilter !== 'ALL' && getRankBucket(rank) !== rankBucketFilter) {
        return false;
      }
      if (dutyPostFilter === 'UNASSIGNED' && member.duty_post_code) return false;
      if (
        dutyPostFilter !== 'ALL' &&
        dutyPostFilter !== 'UNASSIGNED' &&
        member.duty_post_code !== dutyPostFilter
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && dutyStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        member.full_name.toLowerCase().includes(q) ||
        (member.pno_number ?? '').toLowerCase().includes(q) ||
        (member.mobile ?? '').toLowerCase().includes(q) ||
        (member.cug_number ?? '').toLowerCase().includes(q) ||
        (member.duty_post_code ?? '').toLowerCase().includes(q) ||
        (member.duty_post_note ?? '').toLowerCase().includes(q)
      );
    });
  }, [staffWithStatus, rankFilter, rankBucketFilter, dutyPostFilter, statusFilter, searchQuery]);

  const filteredIncomingDeployments = useMemo(() => {
    const q = incomingSearch.trim().toLowerCase();
    if (!q) return incomingDeployments;
    return incomingDeployments.filter(({ deployment, person, homeUnit }) => {
      return (
        (person?.full_name ?? '').toLowerCase().includes(q) ||
        (person?.pno_number ?? '').toLowerCase().includes(q) ||
        (person?.mobile ?? '').toLowerCase().includes(q) ||
        deployment.ravanagi_gd_no.toLowerCase().includes(q) ||
        (deployment.duty_location ?? '').toLowerCase().includes(q) ||
        (homeUnit?.name_en ?? '').toLowerCase().includes(q) ||
        (homeUnit?.name_hi ?? '').toLowerCase().includes(q)
      );
    });
  }, [incomingDeployments, incomingSearch]);

  function openLeaveDrawerForMember(
    member: Pick<Profile, 'id' | 'full_name' | 'pno_number' | 'mobile' | 'cug_number'>,
    rank?: RankSnippet | null,
    unitOverride?: Pick<Unit, 'id' | 'name_en' | 'name_hi'> | null
  ) {
    setLeaveProfileTarget({
      id: member.id,
      full_name: member.full_name,
      pno_number: member.pno_number,
      mobile: member.mobile,
      cug_number: member.cug_number,
      rank: rank ?? null,
      unit: unitOverride ?? selectedUnit ?? null,
    });
  }

  function openPrefilledDiscrepancy(member: StaffSnippet) {
    setIssueType('EXTRA_STAFF');
    setPnoOrName(
      member.pno_number
        ? `${member.pno_number} (${member.full_name})`
        : member.full_name
    );
    setDetails('');
    setIsReportModalOpen(true);
  }

  async function handleSubmitDiscrepancy(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!profile || !selectedUnitId) return;

    if (!pnoOrName.trim() || !details.trim()) {
      toast.error(
        language === 'hi' ? 'विवरण आवश्यक है' : 'Validation Error',
        language === 'hi'
          ? 'कृपया पीएनओ/नाम और पूरा विवरण दर्ज करें।'
          : 'Please enter PNO / Name and discrepancy details.'
      );
      return;
    }

    setIsSubmittingReport(true);
    try {
      const res = await fetch('/api/authority/unit-force', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unit_id: selectedUnitId,
          issue_type: issueType,
          pno_or_name: pnoOrName.trim(),
          details: details.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Unable to submit report.');
      }

      toast.success(
        language === 'hi'
          ? 'विसंगति रिपोर्ट स्मार्ट सेल को भेजी गई'
          : 'Discrepancy reported to Smart Cell',
        language === 'hi'
          ? 'सुपर एडमिन समीक्षा के उपरांत प्रोफ़ाइल अद्यतन की जाएगी।'
          : 'Super Admin will review and update your unit force directory.'
      );

      setIsReportModalOpen(false);
      setIssueType('MISSING_STAFF');
      setPnoOrName('');
      setDetails('');
      await loadUnitForce(selectedUnitId);
    } catch (err) {
      toast.error(
        language === 'hi' ? 'रिपोर्ट सबमिट करने में त्रुटि' : 'Submission Failed',
        err instanceof Error ? err.message : 'Unable to submit report.'
      );
    } finally {
      setIsSubmittingReport(false);
    }
  }

  if (!profile) return null;

  const selectedUnit = units.find((u) => u.id === selectedUnitId) ?? null;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <UsersRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'मेरी यूनिट की फोर्स' : 'My Unit Force'}
            </h1>
            <p className="text-xs text-slate-500">
              {selectedUnit
                ? `${language === 'hi' ? selectedUnit.name_hi : selectedUnit.name_en} (${selectedUnit.unit_type}) · ${
                    language === 'hi'
                      ? 'इकाई में तैनात कुल कार्मिक एवं ड्यूटी स्थिति'
                      : 'Posted unit strength & live duty/leave roster'
                  }`
                : language === 'hi'
                  ? 'थाना/शाखा में तैनात बल का विवरण'
                  : 'Posted personnel directory for your Thana / Branch'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          {units.length > 1 && (
            <select
              aria-label="Select Unit"
              value={selectedUnitId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedUnitId(nextId);
                void loadUnitForce(nextId);
              }}
              className="col-span-2 min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#0F2744] focus:outline-none sm:col-span-1 sm:h-9 sm:min-h-0"
            >
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {language === 'hi' ? u.name_hi : u.name_en} ({u.unit_type})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!selectedUnitId || filteredStaff.length === 0}
            onClick={() => {
              const headers = [
                'PNO',
                'Full Name',
                'Role',
                'Rank',
                'Station Duty Post',
                'Mobile / CUG',
                'Current Status',
                'Out-Duty / Leave Details',
              ];
              const rows = filteredStaff.map(({ member, rank, activeLeave, activeDeployment, dutyStatus }) => [
                member.pno_number || '—',
                member.full_name,
                member.role,
                rank ? `${rank.name_en} (${rank.code})` : '',
                member.duty_post_code
                  ? dutyPostsByCode[member.duty_post_code]?.name_en || member.duty_post_code
                  : '',
                member.mobile || member.cug_number || '',
                dutyStatus,
                activeDeployment
                  ? `${dutyTypesByCode[activeDeployment.duty_type_code]?.name_en || activeDeployment.duty_type_code} (GD: ${activeDeployment.ravanagi_gd_no})`
                  : activeLeave
                    ? `${activeLeave.leave_type}: ${activeLeave.start_date} to ${activeLeave.end_date}`
                    : '',
              ]);
              downloadCsv(
                `unit-force-${selectedUnit?.name_en ?? 'unit'}-${getTodayIstYmd()}.csv`,
                headers,
                rows
              );
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'CSV निर्यात' : 'Export CSV'}</span>
          </button>

          <button
            type="button"
            disabled={!selectedUnitId || isLoadingForce}
            onClick={() => selectedUnitId && loadUnitForce(selectedUnitId)}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoadingForce ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रीफ़्रेश' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            disabled={!selectedUnitId}
            onClick={() => setIsReportModalOpen(true)}
            className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-50 sm:col-span-1 sm:h-9 sm:min-h-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="sm:hidden">
              {language === 'hi' ? 'बल विसंगति रिपोर्ट' : 'Report Force Discrepancy'}
            </span>
            <span className="hidden sm:inline">
              {language === 'hi'
                ? 'स्मार्ट सेल को बल विसंगति रिपोर्ट करें'
                : 'Report Force Discrepancy to Smart Cell'}
            </span>
          </button>
        </div>
      </div>

      {isLoadingUnits ? (
        <TableSkeleton rows={6} columns={5} />
      ) : units.length === 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई यूनिट / थाना संबद्ध नहीं है'
              : 'No Unit Assigned to Your Level 1 Seat'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {language === 'hi'
              ? 'कृपया स्मार्ट सेल (सुपर एडमिन) से अपनी यूनिट संबद्ध कराएं।'
              : 'Please ask Super Admin (Smart Cell) to link your profile/seat to a unit.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mode Tabs: Roster vs Out-Duty (RJB / Yellow Zone) & Posts */}
          <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setViewMode('ROSTER')}
                className={`inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 ${
                  viewMode === 'ROSTER'
                    ? 'bg-[#0F2744] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span className="sm:hidden">
                  {language === 'hi'
                    ? `बल रोस्टर (${summary.total})`
                    : `Roster (${summary.total})`}
                </span>
                <span className="hidden sm:inline">
                  {language === 'hi'
                    ? `बल रोस्टर व कार्य-पद (${summary.total})`
                    : `Force Roster & Posts (${summary.total})`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('OUT_DUTIES')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 ${
                  viewMode === 'OUT_DUTIES'
                    ? 'bg-[#0F2744] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <MapPin className="h-3.5 w-3.5 text-amber-400" />
                <span className="sm:hidden">
                  {language === 'hi'
                    ? `बाहरी ड्यूटी (${summary.outDutyCount})`
                    : `Out-Duty (${summary.outDutyCount})`}
                </span>
                <span className="hidden sm:inline">
                  {language === 'hi'
                    ? `बाहरी ड्यूटी (RJB / Yellow Zone) व पद (${summary.outDutyCount})`
                    : `Out-Duty (RJB / Yellow) & Posts (${summary.outDutyCount})`}
                </span>
              </button>
              {incomingDeployments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setViewMode('INCOMING')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 ${
                    viewMode === 'INCOMING'
                      ? 'bg-[#0F2744] text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <UsersRound className="h-3.5 w-3.5 text-indigo-500" />
                  <span>
                    {language === 'hi'
                      ? `थानों से आगमन (${incomingDeployments.length})`
                      : `Visiting Thana Staff (${incomingDeployments.length})`}
                  </span>
                </button>
              )}
            </div>
            <p className="px-2 text-xs font-semibold text-emerald-700">
              {language === 'hi'
                ? `वास्तविक उपलब्ध बल: ${summary.actualPresent} / ${summary.total} (${summary.actualPct}%)`
                : `Actual Present: ${summary.actualPresent} / ${summary.total} (${summary.actualPct}%)`}
            </p>
          </div>

          {viewMode === 'INCOMING' ? (
            <section className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-2xs space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {language === 'hi'
                      ? `अन्य थानों से वर्तमान ड्यूटी पर तैनात कार्मिक (${incomingDeployments.length})`
                      : `Personnel Temporarily Deployed Here from Other Thanas (${incomingDeployments.length})`}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {language === 'hi'
                      ? 'इन कार्मिकों की मूल पोस्टिंग व स्ट्रेंथ उनके मूल थाने पर रहेगी, परंतु ड्यूटी अवधि में अवकाश आवेदन एवं GD रवानगी/आमद इसी कार्यालय से होगी।'
                      : 'These personnel remain counted in their home Thana strength, while their leave approvals and GD departure/return route through this office.'}
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={incomingSearch}
                    onChange={(e) => setIncomingSearch(e.target.value)}
                    placeholder={
                      language === 'hi'
                        ? 'नाम, पीएनओ या मूल थाना खोजें...'
                        : 'Search name, PNO, home unit...'
                    }
                    className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-9 text-xs text-slate-900 focus:border-[#0F2744] focus:bg-white focus:outline-none"
                  />
                  {incomingSearch && (
                    <button
                      type="button"
                      onClick={() => setIncomingSearch('')}
                      aria-label="Clear search"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {filteredIncomingDeployments.map(({ deployment, person, homeUnit }) => {
                  const rank = person?.rank_id ? ranksById[person.rank_id] : null;
                  const dtype = dutyTypesByCode[deployment.duty_type_code];
                  return (
                    <div
                      key={deployment.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {person ? (
                            <button
                              type="button"
                              onClick={() => openLeaveDrawerForMember(person, rank, homeUnit)}
                              className="font-bold text-[#0F2744] underline-offset-2 hover:underline"
                            >
                              {person.full_name}
                            </button>
                          ) : (
                            <span className="font-bold text-slate-900">—</span>
                          )}
                          {rank && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                              {rank.code}
                            </span>
                          )}
                          {person?.pno_number && (
                            <span className="font-mono text-[11px] text-slate-500">
                              PNO {person.pno_number}
                            </span>
                          )}
                          {homeUnit && (
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              {language === 'hi' ? homeUnit.name_hi : homeUnit.name_en}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                          <span>
                            GD: <span className="font-mono">{deployment.ravanagi_gd_no}</span> ·{' '}
                            {formatTimestampIst(deployment.started_at, language)}
                            {deployment.duty_location ? ` · ${deployment.duty_location}` : ''}
                          </span>
                          {person?.mobile && (
                            <a
                              href={`tel:${person.mobile}`}
                              className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                            >
                              <Phone className="h-3 w-3 text-emerald-600" />
                              <span>{person.mobile}</span>
                            </a>
                          )}
                        </p>
                      </div>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                          dtype?.badge_tone ?? 'amber'
                        )}`}
                      >
                        {dtype
                          ? language === 'hi'
                            ? dtype.name_hi
                            : dtype.name_en
                          : deployment.duty_type_code}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : viewMode === 'OUT_DUTIES' ? (
            <UnitDutiesWorkspace
              language={language}
              preferredUnitId={selectedUnitId}
              hideUnitSelector
              onDataChanged={() => void loadUnitForce(selectedUnitId)}
            />
          ) : (
          <>
          {/* Top Summary Cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Total Posted & Actual Present Strength */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {language === 'hi'
                    ? 'कुल बनाम वास्तविक उपलब्ध बल'
                    : 'Total vs Actual Present'}
                </span>
                <Users className="h-4 w-4 text-[#0F2744]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <p className="text-3xl font-bold text-emerald-700">
                  {summary.actualPresent}
                </p>
                <span className="text-sm font-semibold text-slate-500">
                  / {summary.total} ({summary.actualPct}%)
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {language === 'hi'
                  ? `थाने पर उपस्थित (अवकाश व बाहरी ड्यूटी घटाकर)`
                  : 'Physically present at unit (excluding Leave & Out-Duty)'}
              </p>
            </div>

            {/* External / Out-Duty Breakdown */}
            <button
              type="button"
              onClick={() =>
                setStatusFilter((prev) => (prev === 'OUT_DUTY' ? 'ALL' : 'OUT_DUTY'))
              }
              className={`rounded-2xl border bg-white p-4 text-left shadow-2xs transition-all ${
                statusFilter === 'OUT_DUTY'
                  ? 'border-amber-500 ring-2 ring-amber-500/20'
                  : 'border-amber-200/80 hover:border-amber-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                  {language === 'hi'
                    ? 'बाहरी ड्यूटी (RJB / Yellow)'
                    : 'Out-Duty (RJB / Yellow)'}
                </span>
                <MapPin className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-2 text-3xl font-bold text-amber-800">
                {summary.outDutyCount}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                RJB: <span className="font-bold">{summary.rjbCount}</span> · Yellow:{' '}
                <span className="font-bold">{summary.yellowCount}</span> ·{' '}
                {language === 'hi' ? 'अन्य:' : 'Other:'}{' '}
                <span className="font-bold">
                  {Math.max(0, summary.outDutyCount - summary.rjbCount - summary.yellowCount)}
                </span>
              </p>
            </button>

            {/* Rank-wise Breakdown */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {language === 'hi' ? 'रैंकवार विवरण' : 'Rank-Wise Breakdown'}
                </span>
                <UserCheck className="h-4 w-4 text-indigo-600" />
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {[
                  {
                    key: 'INSP' as const,
                    label: language === 'hi' ? 'निरी.' : 'Insp',
                    count: summary.buckets.INSP,
                  },
                  {
                    key: 'SI' as const,
                    label: language === 'hi' ? 'उ.नि.' : 'SI',
                    count: summary.buckets.SI,
                  },
                  {
                    key: 'HC' as const,
                    label: language === 'hi' ? 'मु.आ.' : 'HC',
                    count: summary.buckets.HC,
                  },
                  {
                    key: 'CONST' as const,
                    label: language === 'hi' ? 'आरक्षी' : 'Const',
                    count: summary.buckets.CONST,
                  },
                  {
                    key: 'CO' as const,
                    label: language === 'hi' ? 'कं.ऑ.' : 'Comp Op',
                    count: summary.buckets.CO,
                  },
                ].map((b) => {
                  const isActiveBucket = rankBucketFilter === b.key;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() =>
                        setRankBucketFilter((prev) => (prev === b.key ? 'ALL' : b.key))
                      }
                      className={`rounded-xl border px-2 py-1.5 text-center transition-colors ${
                        isActiveBucket
                          ? 'border-[#0F2744] bg-[#0F2744] text-white'
                          : 'border-slate-100 bg-slate-50 hover:border-slate-300'
                      }`}
                    >
                      <p
                        className={`text-[10px] font-semibold uppercase ${
                          isActiveBucket ? 'text-white/80' : 'text-slate-500'
                        }`}
                      >
                        {b.label}
                      </p>
                      <p
                        className={`text-base font-bold ${
                          isActiveBucket ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {b.count}
                      </p>
                    </button>
                  );
                })}
              </div>
              {summary.buckets.OTHER > 0 && (
                <p className="mt-2 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? `अन्य / अपूर्ण रैंक: ${summary.buckets.OTHER}`
                    : `Other / Unassigned Rank: ${summary.buckets.OTHER}`}
                </p>
              )}
            </div>

            {/* Currently On Leave */}
            <button
              type="button"
              onClick={() =>
                setStatusFilter((prev) => (prev === 'ON_LEAVE' ? 'ALL' : 'ON_LEAVE'))
              }
              className={`rounded-2xl border bg-white p-4 text-left shadow-2xs transition-all ${
                statusFilter === 'ON_LEAVE'
                  ? 'border-sky-500 ring-2 ring-sky-500/20'
                  : 'border-sky-200/80 hover:border-sky-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700">
                  {language === 'hi' ? 'वर्तमान में अवकाश पर' : 'Currently On Leave'}
                </span>
                <Clock className="h-4 w-4 text-sky-600" />
              </div>
              <p className="mt-2 text-3xl font-bold text-sky-700">
                {summary.onLeaveTotal}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {summary.overstayCount > 0 ? (
                  <span className="font-semibold text-rose-700">
                    {language === 'hi'
                      ? `${summary.overstayCount} ओवरस्टे अलर्ट`
                      : `${summary.overstayCount} Overstay Alert(s)`}
                  </span>
                ) : language === 'hi' ? (
                  'जीडी रवानगी सक्रिय अवकाश'
                ) : (
                  'Departed via GD Desk'
                )}
              </p>
            </button>
          </div>

          {/* Search & Filters */}
          <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'पीएनओ, नाम, कार्य-पद या मोबाइल खोजें...'
                    : 'Search PNO, Name, Post, Mobile...'
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              />
            </div>

            <select
              aria-label="Filter by Rank"
              value={rankFilter}
              onChange={(e) => {
                setRankFilter(e.target.value);
                setRankBucketFilter('ALL');
              }}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी रैंक' : 'All Ranks'}
              </option>
              {ranks.map((r) => (
                <option key={r.id} value={r.id}>
                  {language === 'hi' ? r.name_hi : r.name_en} ({r.code})
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Duty Post"
              value={dutyPostFilter}
              onChange={(e) => setDutyPostFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी कार्य-पद' : 'All Duty Posts'}
              </option>
              <option value="UNASSIGNED">
                {language === 'hi' ? 'अचिह्नित (सामान्य)' : 'Unassigned'}
              </option>
              {dutyPosts.map((p) => (
                <option key={p.code} value={p.code}>
                  {language === 'hi' ? p.name_hi : p.name_en}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Duty Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | DutyStatus)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी ड्यूटी स्थिति' : 'All Statuses'}
              </option>
              <option value="ON_DUTY">
                {language === 'hi' ? 'थाने पर उपस्थित (On Duty)' : 'Present at Unit'}
              </option>
              <option value="APPROVED_READY">
                {language === 'hi' ? 'अवकाश स्वीकृत (रवानगी शेष)' : 'Approved (Not Departed)'}
              </option>
              <option value="OUT_DUTY">
                {language === 'hi' ? 'बाहरी ड्यूटी (RJB / Yellow)' : 'Out-Duty (RJB / Yellow)'}
              </option>
              <option value="ON_LEAVE">
                {language === 'hi' ? 'अवकाश पर (On Leave)' : 'On Leave'}
              </option>
              <option value="OVERSTAY">
                {language === 'hi' ? 'ओवरस्टे (Overstay)' : 'Overstay'}
              </option>
            </select>
          </div>

          {/* Force Directory Table */}
          {isLoadingForce ? (
            <TableSkeleton rows={6} columns={5} />
          ) : filteredStaff.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
              <Users className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'फ़िल्टर से मेल खाने वाला कोई कार्मिक नहीं मिला'
                  : 'No Personnel Match Current Filters'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Card View (< 768px) */}
              <div className="space-y-3 md:hidden">
                {filteredStaff.map(({ member, rank, activeLeave, activeDeployment, dutyStatus }) => (
                  <div
                    key={member.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-semibold text-slate-900">
                            {member.full_name}
                          </p>
                          {member.role !== 'APPLICANT' && (
                            <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {member.role}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 font-mono text-xs font-semibold text-slate-600">
                          PNO: {member.pno_number || '—'}
                        </p>
                      </div>

                      {dutyStatus === 'ON_DUTY' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{language === 'hi' ? 'थाने पर ड्यूटी' : 'At Unit'}</span>
                        </span>
                      ) : dutyStatus === 'APPROVED_READY' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                          <Clock className="h-3 w-3" />
                          <span>
                            {language === 'hi' ? 'स्वीकृत (रवानगी शेष)' : 'Approved (Not Out)'}
                          </span>
                        </span>
                      ) : dutyStatus === 'OUT_DUTY' && activeDeployment ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                            dutyTypesByCode[activeDeployment.duty_type_code]?.badge_tone
                          )}`}
                        >
                          <MapPin className="h-3 w-3" />
                          <span>
                            {language === 'hi'
                              ? dutyTypesByCode[activeDeployment.duty_type_code]?.name_hi ||
                                activeDeployment.duty_type_code
                              : dutyTypesByCode[activeDeployment.duty_type_code]?.short_label ||
                                activeDeployment.duty_type_code}
                          </span>
                        </span>
                      ) : dutyStatus === 'OVERSTAY' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                          <AlertTriangle className="h-3 w-3" />
                          <span>{language === 'hi' ? 'ओवरस्टे' : 'Overstay'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                          <Clock className="h-3 w-3" />
                          <span>{language === 'hi' ? 'अवकाश पर' : 'On Leave'}</span>
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                      {rank && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                          {language === 'hi' ? rank.name_hi : rank.name_en} ({rank.code})
                        </span>
                      )}
                      {member.duty_post_code && dutyPostsByCode[member.duty_post_code] && (
                        <span className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#0F2744]">
                          {language === 'hi'
                            ? dutyPostsByCode[member.duty_post_code].name_hi
                            : dutyPostsByCode[member.duty_post_code].short_label}
                        </span>
                      )}
                      {(member.mobile || member.cug_number) && (
                        <a
                          href={`tel:${member.mobile || member.cug_number}`}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700"
                        >
                          <Phone className="h-3 w-3 text-slate-400" />
                          <span>{member.mobile || member.cug_number}</span>
                        </a>
                      )}
                    </div>

                    {activeLeave &&
                      (dutyStatus === 'ON_LEAVE' ||
                        dutyStatus === 'OVERSTAY' ||
                        dutyStatus === 'APPROVED_READY') && (
                      <p className="mt-2 text-xs text-slate-600">
                        {activeLeave.leave_type} ·{' '}
                        {formatDisplayDate(activeLeave.start_date, language)} –{' '}
                        {formatDisplayDate(activeLeave.end_date, language)}
                      </p>
                    )}

                    <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-2.5">
                      <select
                        aria-label={`Duty post for ${member.full_name}`}
                        value={member.duty_post_code ?? ''}
                        disabled={savingPostMemberId === member.id}
                        onChange={(e) =>
                          void handleQuickPostChange(member.id, e.target.value || null)
                        }
                        className="col-span-2 min-h-[36px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-[#0F2744] outline-none focus:border-[#0F2744]"
                      >
                        <option value="">
                          {language === 'hi' ? 'कार्य-पद: — सामान्य —' : 'Post: — Unassigned —'}
                        </option>
                        {dutyPosts.map((p) => (
                          <option key={p.code} value={p.code}>
                            {language === 'hi' ? p.name_hi : p.name_en}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => openLeaveDrawerForMember(member, rank)}
                        className="inline-flex min-h-[36px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800"
                      >
                        <ClipboardList className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'अवकाश इतिहास' : 'Leave Profile'}</span>
                      </button>

                      {activeLeave &&
                      ['APPROVED', 'DEPARTED', 'OVERSTAY'].includes(activeLeave.status) ? (
                        <button
                          type="button"
                          onClick={() => setPassAppId(activeLeave.id)}
                          className="inline-flex min-h-[36px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>{language === 'hi' ? 'पास देखें' : 'Leave Pass'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openPrefilledDiscrepancy(member)}
                          className="inline-flex min-h-[36px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                        >
                          <Flag className="h-3.5 w-3.5 text-amber-600" />
                          <span>{language === 'hi' ? 'विसंगति रिपोर्ट' : 'Report Issue'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table View */}
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'पीएनओ' : 'PNO'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'पूरा नाम' : 'Full Name'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'रैंक' : 'Rank'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'कार्य-पद (Duty Post)' : 'Station Duty Post'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'मोबाइल' : 'Mobile'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'वर्तमान स्थिति' : 'Current Status'}
                      </th>
                      <th className="px-4 py-3.5 text-right">
                        {language === 'hi' ? 'कार्यवाही' : 'Quick Actions'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStaff.map(({ member, rank, activeLeave, activeDeployment, dutyStatus }) => (
                      <tr key={member.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono font-semibold text-slate-800">
                          {member.pno_number || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openLeaveDrawerForMember(member, rank)}
                              className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                            >
                              {member.full_name}
                            </button>
                            {member.role !== 'APPLICANT' && (
                              <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                {member.role}
                              </span>
                            )}
                          </div>
                          {member.duty_post_note && (
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {member.duty_post_note}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {rank ? (
                            <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                              {language === 'hi' ? rank.name_hi : rank.name_en} ({rank.code})
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Duty post for ${member.full_name}`}
                              value={member.duty_post_code ?? ''}
                              disabled={savingPostMemberId === member.id}
                              onChange={(e) =>
                                void handleQuickPostChange(
                                  member.id,
                                  e.target.value || null
                                )
                              }
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-[#0F2744] outline-none focus:border-[#0F2744] disabled:opacity-60"
                            >
                              <option value="">
                                {language === 'hi' ? '— सामान्य —' : '— Unassigned —'}
                              </option>
                              {dutyPosts.map((p) => (
                                <option key={p.code} value={p.code}>
                                  {language === 'hi' ? p.name_hi : p.name_en}
                                </option>
                              ))}
                            </select>
                            {savingPostMemberId === member.id && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F2744]" />
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700">
                          {member.mobile || member.cug_number ? (
                            <a
                              href={`tel:${member.mobile || member.cug_number}`}
                              className="inline-flex items-center gap-1 font-semibold text-[#0F2744] hover:underline"
                            >
                              <Phone className="h-3 w-3 text-emerald-600" />
                              {member.mobile || member.cug_number}
                            </a>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {dutyStatus === 'ON_DUTY' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{language === 'hi' ? 'थाने पर ड्यूटी' : 'On Duty'}</span>
                            </span>
                          ) : dutyStatus === 'APPROVED_READY' ? (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                                <Clock className="h-3 w-3" />
                                <span>
                                  {language === 'hi'
                                    ? 'अवकाश स्वीकृत (रवानगी शेष)'
                                    : 'Approved (At Unit)'}
                                </span>
                              </span>
                              {activeLeave && (
                                <p className="mt-0.5 text-[10px] text-slate-500">
                                  {activeLeave.leave_type} ·{' '}
                                  {formatDisplayDate(activeLeave.start_date, language)} –{' '}
                                  {formatDisplayDate(activeLeave.end_date, language)}
                                </p>
                              )}
                            </div>
                          ) : dutyStatus === 'OUT_DUTY' && activeDeployment ? (
                            <div>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                                  dutyTypesByCode[activeDeployment.duty_type_code]?.badge_tone
                                )}`}
                              >
                                <MapPin className="h-3 w-3" />
                                <span>
                                  {language === 'hi'
                                    ? dutyTypesByCode[activeDeployment.duty_type_code]?.name_hi ||
                                      activeDeployment.duty_type_code
                                    : dutyTypesByCode[activeDeployment.duty_type_code]?.name_en ||
                                      activeDeployment.duty_type_code}
                                </span>
                              </span>
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                GD: {activeDeployment.ravanagi_gd_no}
                                {activeDeployment.duty_location
                                  ? ` · ${activeDeployment.duty_location}`
                                  : ''}
                              </p>
                            </div>
                          ) : dutyStatus === 'OVERSTAY' ? (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                                <AlertTriangle className="h-3 w-3" />
                                <span>{language === 'hi' ? 'ओवरस्टे' : 'Overstay'}</span>
                              </span>
                              {activeLeave && (
                                <p className="mt-0.5 text-[10px] text-rose-700">
                                  {activeLeave.leave_type} ·{' '}
                                  {language === 'hi' ? 'समाप्ति:' : 'Ended:'}{' '}
                                  {formatDisplayDate(activeLeave.end_date, language)}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                                <Clock className="h-3 w-3" />
                                <span>{language === 'hi' ? 'अवकाश पर' : 'On Leave'}</span>
                              </span>
                              {activeLeave && (
                                <p className="mt-0.5 text-[10px] text-slate-500">
                                  {activeLeave.leave_type} ·{' '}
                                  {formatDisplayDate(activeLeave.start_date, language)} –{' '}
                                  {formatDisplayDate(activeLeave.end_date, language)}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openLeaveDrawerForMember(member, rank)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                            >
                              <ClipboardList className="h-3.5 w-3.5" />
                              <span>{language === 'hi' ? 'अवकाश इतिहास' : 'Leave Profile'}</span>
                            </button>
                            {activeLeave &&
                              ['APPROVED', 'DEPARTED', 'OVERSTAY'].includes(activeLeave.status) && (
                                <button
                                  type="button"
                                  onClick={() => setPassAppId(activeLeave.id)}
                                  className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                  <span>{language === 'hi' ? 'पास' : 'Pass'}</span>
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => openPrefilledDiscrepancy(member)}
                              title={language === 'hi' ? 'विसंगति रिपोर्ट करें' : 'Report Force Discrepancy'}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-amber-600 hover:bg-amber-50"
                            >
                              <Flag className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </>
          )}
          </>
          )}

          {/* Previously Submitted Discrepancy Reports */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {language === 'hi'
                    ? 'पूर्व में भेजी गई बल विसंगति रिपोर्टें'
                    : 'Submitted Force Discrepancy Reports'}
                </h2>
                <p className="text-xs text-slate-500">
                  {language === 'hi'
                    ? 'स्मार्ट सेल (सुपर एडमिन) द्वारा समाधान की स्थिति'
                    : 'Live resolution status updated by Smart Cell (Super Admin)'}
                </p>
              </div>
              <span className="text-xs font-medium text-slate-500">
                {reports.length} {language === 'hi' ? 'रिपोर्ट' : 'report(s)'}
              </span>
            </div>

            {reports.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500">
                {language === 'hi'
                  ? 'इस यूनिट से अभी तक कोई बल विसंगति रिपोर्ट नहीं भेजी गई है।'
                  : 'No discrepancy reports submitted for this unit yet.'}
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {reports.map((rep) => {
                  const issueMeta = ISSUE_TYPE_LABELS[rep.issue_type];
                  const isResolved = rep.status === 'RESOLVED';
                  return (
                    <div
                      key={rep.id}
                      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${issueMeta.badgeClass}`}
                          >
                            {language === 'hi' ? issueMeta.hi : issueMeta.en}
                          </span>
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {rep.pno_or_name}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            · {formatTimestampIst(rep.created_at, language)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">{rep.details}</p>
                      </div>

                      <div className="shrink-0">
                        {isResolved ? (
                          <div className="text-right">
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>
                                {language === 'hi' ? 'समाधान पूर्ण (RESOLVED)' : 'RESOLVED'}
                              </span>
                            </span>
                            {rep.resolved_at && (
                              <p className="mt-0.5 text-[10px] text-slate-400">
                                {formatTimestampIst(rep.resolved_at, language)}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                            <Clock className="h-3 w-3" />
                            <span>
                              {language === 'hi' ? 'समीक्षाधीन (OPEN)' : 'OPEN'}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Report Discrepancy Modal */}
      <Modal
        open={isReportModalOpen}
        onClose={() => !isSubmittingReport && setIsReportModalOpen(false)}
        title={
          language === 'hi'
            ? 'स्मार्ट सेल को बल विसंगति रिपोर्ट करें'
            : 'Report Force Discrepancy to Smart Cell'
        }
        subtitle={
          selectedUnit
            ? language === 'hi'
              ? selectedUnit.name_hi
              : selectedUnit.name_en
            : undefined
        }
      >
        <form onSubmit={handleSubmitDiscrepancy} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'विसंगति का प्रकार' : 'Issue Type'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <select
              value={issueType}
              onChange={(e) => setIssueType(e.target.value as DiscrepancyIssueType)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              {(Object.keys(ISSUE_TYPE_LABELS) as DiscrepancyIssueType[]).map((key) => (
                <option key={key} value={key}>
                  {language === 'hi'
                    ? ISSUE_TYPE_LABELS[key].hi
                    : ISSUE_TYPE_LABELS[key].en}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'पीएनओ नंबर / नाम' : 'PNO / Name'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={pnoOrName}
              onChange={(e) => setPnoOrName(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'उदा. 182045678 / का. रमेश कुमार'
                  : 'e.g. 182045678 / Const. Ramesh Kumar'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'विवरण' : 'Details'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'स्थानान्तरण आदेश / रैंक त्रुटि / अनुपस्थिति का स्पष्ट विवरण लिखें...'
                  : 'Provide transfer order, expected rank, or unit posting details...'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSubmittingReport}
              onClick={() => setIsReportModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSubmittingReport}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isSubmittingReport && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'स्मार्ट सेल को भेजें' : 'Submit Report'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {leaveProfileTarget && (
        <PersonnelLeaveProfileDrawer
          profile={leaveProfileTarget}
          onClose={() => setLeaveProfileTarget(null)}
        />
      )}

      {passAppId && (
        <LeavePassModal
          applicationId={passAppId}
          onClose={() => setPassAppId(null)}
        />
      )}
    </div>
  );
}
