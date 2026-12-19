'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  LogOut as LogOutIcon,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { triggerBackgroundLeaveMaintenance } from '@/lib/supabase/background-sync';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { LeavePassModal } from '@/components/pass/LeavePassModal';
import { UnitDutiesWorkspace } from '@/components/duties/UnitDutiesWorkspace';
import {
  resolveMunshiCoveredUnits,
  type CoveredUnitSnippet,
} from '@/lib/munshi/covered-units';
import {
  addDaysToYmd,
  formatDisplayDate,
  formatShortDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import type {
  ApplicationStatus,
  LeaveApplication,
  Profile,
  Rank,
  UnitTransferRequest,
} from '@/types/database';

type DeskTab =
  | 'APPROVED'
  | 'DEPARTED'
  | 'OVERSTAY'
  | 'RETURNED'
  | 'TRANSFER_RAVANAGI'
  | 'UNIT_DUTIES';

function MunshiTabQuerySync({
  onSelectTab,
  suppressNullSyncRef,
}: {
  onSelectTab: (tab: DeskTab) => void;
  suppressNullSyncRef: React.MutableRefObject<boolean>;
}) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const onSelectRef = useRef(onSelectTab);

  useEffect(() => {
    onSelectRef.current = onSelectTab;
  }, [onSelectTab]);

  useEffect(() => {
    if (tabParam === 'transfers') {
      suppressNullSyncRef.current = false;
      queueMicrotask(() => onSelectRef.current('TRANSFER_RAVANAGI'));
    } else if (tabParam === 'duties') {
      suppressNullSyncRef.current = false;
      queueMicrotask(() => onSelectRef.current('UNIT_DUTIES'));
    } else if (tabParam === 'overstay') {
      suppressNullSyncRef.current = false;
      queueMicrotask(() => onSelectRef.current('OVERSTAY'));
    } else if (tabParam === null) {
      if (suppressNullSyncRef.current) {
        suppressNullSyncRef.current = false;
        return;
      }
      queueMicrotask(() => onSelectRef.current('APPROVED'));
    }
  }, [tabParam, suppressNullSyncRef]);

  return null;
}

type ApplicantSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'mobile'
>;
type UnitStaffSnippet = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'rank_id' | 'role' | 'unit_id' | 'mobile'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;
type UnitSnippet = CoveredUnitSnippet;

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

async function fetchMunshiDeskData(
  userId: string,
  profileUnitId: string | null
): Promise<{
  applications: LeaveApplication[];
  applicantsById: Record<string, ApplicantSnippet>;
  ranksById: Record<string, RankSnippet>;
  unitStaff: UnitStaffSnippet[];
  units: UnitSnippet[];
  gdUnits: UnitSnippet[];
  coveredUnits: UnitSnippet[];
  transferRequests: UnitTransferRequest[];
  activeOutDutyCount: number;
}> {
  const supabase = createClient();

  const { allUnits, gdUnits, coveredUnits, coveredUnitIds } =
    await resolveMunshiCoveredUnits(userId, profileUnitId);

  if (coveredUnitIds.length === 0) {
    return {
      applications: [],
      applicantsById: {},
      ranksById: {},
      unitStaff: [],
      units: allUnits,
      gdUnits,
      coveredUnits,
      transferRequests: [],
      activeOutDutyCount: 0,
    };
  }

  const transferOrFilter = [
    ...coveredUnitIds.map((id) => `from_unit_id.eq.${id}`),
    ...coveredUnitIds.map((id) => `and(to_unit_id.eq.${id},status.eq.APPROVED)`),
  ].join(',');

  const cutoffYmd = addDaysToYmd(getTodayIstYmd(), -180);

  const statusFilterExpr = `status.in.(APPROVED,DEPARTED,OVERSTAY),and(status.eq.RETURNED,start_date.gte.${cutoffYmd})`;

  const [directApplications, routedApplications, ranksRes, unitStaff, transferRequests, activeOutRes] =
    await Promise.all([
      fetchAllRange<LeaveApplication>((from, to) =>
        supabase
          .from('leave_applications')
          .select('*')
          .in('unit_id', coveredUnitIds)
          .is('routing_unit_id', null)
          .or(statusFilterExpr)
          .order('start_date', { ascending: true })
          .range(from, to)
      ),
      fetchAllRange<LeaveApplication>((from, to) =>
        supabase
          .from('leave_applications')
          .select('*')
          .in('routing_unit_id', coveredUnitIds)
          .or(statusFilterExpr)
          .order('start_date', { ascending: true })
          .range(from, to)
      ),
      supabase.from('ranks').select('id, name_en, name_hi, code'),
      fetchAllRange<UnitStaffSnippet>((from, to) =>
        supabase
          .from('profiles')
          .select('id, pno_number, full_name, rank_id, role, unit_id, mobile')
          .in('unit_id', coveredUnitIds)
          .eq('is_active', true)
          .neq('role', 'SUPER_ADMIN')
          .order('full_name', { ascending: true })
          .range(from, to)
      ),
      fetchAllRange<UnitTransferRequest>((from, to) =>
        supabase
          .from('unit_transfer_requests')
          .select('*')
          .or(transferOrFilter)
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      supabase
        .from('external_duty_deployments')
        .select('id', { count: 'exact', head: true })
        .in('unit_id', coveredUnitIds)
        .eq('status', 'ACTIVE'),
    ]);

  const appsMap = new Map<string, LeaveApplication>();
  for (const app of directApplications) appsMap.set(app.id, app);
  for (const app of routedApplications) appsMap.set(app.id, app);
  const applications = Array.from(appsMap.values()).sort((a, b) =>
    a.start_date.localeCompare(b.start_date)
  );

  if (ranksRes.error) throw ranksRes.error;
  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const applicantsById: Record<string, ApplicantSnippet> = {};
  for (const s of unitStaff) {
    applicantsById[s.id] = {
      id: s.id,
      pno_number: s.pno_number,
      full_name: s.full_name,
      rank_id: s.rank_id,
      mobile: s.mobile,
    };
  }
  const missingProfileIds = Array.from(
    new Set([
      ...applications.map((a) => a.applicant_id),
      ...transferRequests.flatMap((t) => [t.personnel_id, t.requested_by]),
    ])
  ).filter((id) => Boolean(id) && !applicantsById[id]);

  if (missingProfileIds.length > 0) {
    const batches: string[][] = [];
    for (let i = 0; i < missingProfileIds.length; i += 250) {
      batches.push(missingProfileIds.slice(i, i + 250));
    }
    const batchResults = await Promise.all(
      batches.map((batchIds) =>
        supabase
          .from('profiles')
          .select('id, pno_number, full_name, rank_id, mobile')
          .in('id', batchIds)
      )
    );
    for (const { data: profilesData, error: profilesError } of batchResults) {
      if (profilesError) throw profilesError;
      ((profilesData ?? []) as ApplicantSnippet[]).forEach((p) => {
        applicantsById[p.id] = p;
      });
    }
  }

  return {
    applications,
    applicantsById,
    ranksById,
    unitStaff,
    units: allUnits,
    gdUnits,
    coveredUnits,
    transferRequests,
    activeOutDutyCount: activeOutRes.count ?? 0,
  };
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
  const [unitStaff, setUnitStaff] = useState<UnitStaffSnippet[]>([]);
  const [units, setUnits] = useState<UnitSnippet[]>([]);
  const [gdUnits, setGdUnits] = useState<UnitSnippet[]>([]);
  const [coveredUnits, setCoveredUnits] = useState<UnitSnippet[]>([]);
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [transferRequests, setTransferRequests] = useState<UnitTransferRequest[]>([]);
  const [activeOutDutyCount, setActiveOutDutyCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [returnedVisibleLimit, setReturnedVisibleLimit] = useState(30);
  const [activeTab, setActiveTab] = useState<DeskTab>('APPROVED');
  const [transferSubTab, setTransferSubTab] = useState<'OUTGOING' | 'INCOMING'>(
    'OUTGOING'
  );
  const [prioritySlice, setPrioritySlice] = useState<
    'NONE' | 'DEPARTING_TODAY' | 'RETURNING_TODAY'
  >('NONE');
  const [searchQuery, setSearchQuery] = useState('');

  // Incoming Joining Confirmation Modal
  const [joiningTarget, setJoiningTarget] = useState<UnitTransferRequest | null>(null);
  const [joiningGdNo, setJoiningGdNo] = useState('');
  const [joiningDate, setJoiningDate] = useState(() => getTodayIstYmd());
  const [isSavingJoining, setIsSavingJoining] = useState(false);

  // Transfer Ravanagi Modal
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [transferPersonnelId, setTransferPersonnelId] = useState('');
  const [transferToUnitId, setTransferToUnitId] = useState('');
  const [transferOrderNo, setTransferOrderNo] = useState('');
  const [ravanagiGdNo, setRavanagiGdNo] = useState('');
  const [ravanagiDate, setRavanagiDate] = useState(() => getTodayIstYmd());
  const [transferRemarks, setTransferRemarks] = useState('');
  const [isSavingTransfer, setIsSavingTransfer] = useState(false);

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

  // Duty Recall Modal
  const [recallTarget, setRecallTarget] = useState<LeaveApplication | null>(null);
  const [recallGdNo, setRecallGdNo] = useState('');
  const [recallReason, setRecallReason] = useState('');
  const [isRecalling, setIsRecalling] = useState(false);

  // Printable Pass Modal
  const [passAppId, setPassAppId] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const suppressNullSyncRef = useRef(false);
  const actionLockRef = useRef(false);
  const languageRef = useRef(language);
  const profileId = profile?.id ?? null;
  const profileUnitId = profile?.unit_id ?? null;

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const reloadDesk = useCallback(async (manual: boolean = false) => {
    if (!profileId) return;
    if (manual) setIsRefreshing(true);
    try {
      setLoadError(null);
      const res = await fetchMunshiDeskData(profileId, profileUnitId);
      setApplications(res.applications);
      setApplicantsById(res.applicantsById);
      setRanksById(res.ranksById);
      setUnitStaff(res.unitStaff);
      setUnits(res.units);
      setGdUnits(res.gdUnits);
      setCoveredUnits(res.coveredUnits);
      setTransferRequests(res.transferRequests);
      setActiveOutDutyCount(res.activeOutDutyCount ?? 0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : undefined;
      setLoadError(
        msg ??
          (languageRef.current === 'hi'
            ? 'जीडी डेस्क लोड नहीं हो सका'
            : 'Unable to load GD desk')
      );
      toast.error(
        languageRef.current === 'hi'
          ? 'जीडी डेस्क लोड करने में त्रुटि'
          : 'Failed to load GD desk',
        msg
      );
    } finally {
      setIsLoading(false);
      if (manual) setIsRefreshing(false);
    }
  }, [profileId, profileUnitId, toast]);

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;

    fetchMunshiDeskData(profileId, profileUnitId)
      .then((res) => {
        if (cancelled) return;
        setLoadError(null);
        setApplications(res.applications);
        setApplicantsById(res.applicantsById);
        setRanksById(res.ranksById);
        setUnitStaff(res.unitStaff);
        setUnits(res.units);
        setGdUnits(res.gdUnits);
        setCoveredUnits(res.coveredUnits);
        setTransferRequests(res.transferRequests);
        setActiveOutDutyCount(res.activeOutDutyCount ?? 0);
        triggerBackgroundLeaveMaintenance({
          expire: true,
          overstay: true,
          escalate: true,
          onChanged: () => {
            if (!cancelled) void reloadDesk(false);
          },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : undefined;
          setLoadError(
            msg ??
              (languageRef.current === 'hi'
                ? 'जीडी डेस्क लोड नहीं हो सका'
                : 'Unable to load GD desk')
          );
          toast.error(
            languageRef.current === 'hi'
              ? 'जीडी डेस्क लोड करने में त्रुटि'
              : 'Failed to load GD desk',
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
  }, [profileId, profileUnitId, reloadDesk, toast]);

  useEffect(() => {
    if (!profileId || coveredUnits.length === 0) return;
    const supabase = createClient();
    let debounceTimer: number | null = null;
    const triggerRefresh = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void reloadDesk(false);
      }, 800);
    };

    const channel = supabase
      .channel(`munshi-gd-desk-live-${profileId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'leave_applications' },
        triggerRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'unit_transfer_requests' },
        triggerRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'external_duty_deployments' },
        triggerRefresh
      )
      .subscribe();

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      void supabase.removeChannel(channel);
    };
  }, [profileId, coveredUnits.length, reloadDesk]);

  const coveredUnitIdSet = useMemo(() => {
    const ids = coveredUnits.map((u) => u.id);
    if (ids.length === 0 && profileUnitId) ids.push(profileUnitId);
    return new Set(ids);
  }, [coveredUnits, profileUnitId]);

  const unitScopedApps = useMemo(
    () =>
      unitFilter === 'ALL'
        ? applications
        : applications.filter(
            (a) => (a.routing_unit_id ?? a.unit_id) === unitFilter
          ),
    [applications, unitFilter]
  );

  const outgoingTransfers = useMemo(
    () =>
      transferRequests.filter(
        (t) =>
          coveredUnitIdSet.has(t.from_unit_id) &&
          (unitFilter === 'ALL' || t.from_unit_id === unitFilter)
      ),
    [transferRequests, coveredUnitIdSet, unitFilter]
  );

  const incomingTransfers = useMemo(
    () =>
      transferRequests.filter(
        (t) =>
          coveredUnitIdSet.has(t.to_unit_id) &&
          t.status === 'APPROVED' &&
          (unitFilter === 'ALL' || t.to_unit_id === unitFilter)
      ),
    [transferRequests, coveredUnitIdSet, unitFilter]
  );

  const todayYmd = getTodayIstYmd();

  const todayPriority = useMemo(() => {
    const departingTodaySet = new Set(
      unitScopedApps
        .filter(
          (a) =>
            a.status === 'APPROVED' && addDaysToYmd(a.start_date, -1) <= todayYmd
        )
        .map((a) => a.id)
    );
    const returningTodaySet = new Set(
      unitScopedApps
        .filter(
          (a) => a.status === 'DEPARTED' && addDaysToYmd(a.end_date, 1) === todayYmd
        )
        .map((a) => a.id)
    );
    return { departingTodaySet, returningTodaySet };
  }, [unitScopedApps, todayYmd]);

  const counts = useMemo(
    () => ({
      APPROVED: unitScopedApps.filter((a) => a.status === 'APPROVED').length,
      DEPARTED: unitScopedApps.filter((a) => a.status === 'DEPARTED').length,
      OVERSTAY: unitScopedApps.filter((a) => a.status === 'OVERSTAY').length,
      RETURNED: unitScopedApps.filter((a) => a.status === 'RETURNED').length,
      TRANSFER_RAVANAGI:
        outgoingTransfers.filter((t) => t.status === 'PENDING').length +
        incomingTransfers.filter((t) => !t.joined_at).length,
      awaitingIncomingJoining: incomingTransfers.filter((t) => !t.joined_at).length,
    }),
    [unitScopedApps, outgoingTransfers, incomingTransfers]
  );

  const unitsById = useMemo(() => {
    const map: Record<string, UnitSnippet> = {};
    units.forEach((u) => {
      map[u.id] = u;
    });
    return map;
  }, [units]);

  const unitStaffById = useMemo(() => {
    const map: Record<string, UnitStaffSnippet> = {};
    unitStaff.forEach((m) => {
      map[m.id] = m;
    });
    return map;
  }, [unitStaff]);

  const personnelOptions = useMemo(
    () =>
      unitStaff.map((member) => {
        const rank = member.rank_id ? ranksById[member.rank_id] : null;
        const memberUnit = member.unit_id ? unitsById[member.unit_id] : null;
        return {
          value: member.id,
          label: `${member.full_name} (${member.pno_number || 'No PNO'})`,
          sublabel: [
            rank ? `${language === 'hi' ? rank.name_hi : rank.name_en} (${rank.code})` : null,
            memberUnit ? (language === 'hi' ? memberUnit.name_hi : memberUnit.name_en) : null,
            member.role,
          ]
            .filter(Boolean)
            .join(' · '),
        };
      }),
    [unitStaff, ranksById, unitsById, language]
  );

  const selectedTransferSourceUnitId =
    (transferPersonnelId ? unitStaffById[transferPersonnelId]?.unit_id : null) ??
    profile?.unit_id ??
    null;

  const destinationUnitOptions = useMemo(
    () =>
      units
        .filter((u) => u.id !== selectedTransferSourceUnitId)
        .map((u) => ({
          value: u.id,
          label: language === 'hi' ? u.name_hi : u.name_en,
          sublabel: `${language === 'hi' ? u.name_en : u.name_hi} · ${u.unit_type}`,
        })),
    [units, selectedTransferSourceUnitId, language]
  );

  const filteredTransferRequests = useMemo(() => {
    const source =
      transferSubTab === 'OUTGOING' ? outgoingTransfers : incomingTransfers;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter((req) => {
      const person = applicantsById[req.personnel_id];
      const otherUnit =
        unitsById[transferSubTab === 'OUTGOING' ? req.to_unit_id : req.from_unit_id];
      return (
        (person?.full_name ?? '').toLowerCase().includes(q) ||
        (person?.pno_number ?? '').toLowerCase().includes(q) ||
        req.transfer_order_no.toLowerCase().includes(q) ||
        req.ravanagi_gd_no.toLowerCase().includes(q) ||
        (req.joining_gd_no ?? '').toLowerCase().includes(q) ||
        (otherUnit?.name_en ?? '').toLowerCase().includes(q) ||
        (otherUnit?.name_hi ?? '').toLowerCase().includes(q)
      );
    });
  }, [
    transferSubTab,
    outgoingTransfers,
    incomingTransfers,
    applicantsById,
    unitsById,
    searchQuery,
  ]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unitScopedApps.filter((app) => {
      if (app.status !== activeTab) return false;
      if (
        prioritySlice === 'DEPARTING_TODAY' &&
        !todayPriority.departingTodaySet.has(app.id)
      ) {
        return false;
      }
      if (
        prioritySlice === 'RETURNING_TODAY' &&
        !todayPriority.returningTodaySet.has(app.id)
      ) {
        return false;
      }
      if (!q) return true;
      const applicant = applicantsById[app.applicant_id];
      const unitObj = unitsById[app.unit_id];
      return (
        (applicant?.full_name ?? '').toLowerCase().includes(q) ||
        (applicant?.pno_number ?? '').toLowerCase().includes(q) ||
        (app.gd_departure_no ?? '').toLowerCase().includes(q) ||
        (app.gd_return_no ?? '').toLowerCase().includes(q) ||
        (unitObj?.name_en ?? '').toLowerCase().includes(q)
      );
    });
  }, [
    unitScopedApps,
    applicantsById,
    unitsById,
    activeTab,
    prioritySlice,
    todayPriority,
    searchQuery,
  ]);

  async function handleConfirmTransferJoining(
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    if (!joiningTarget || !joiningGdNo.trim() || !joiningDate || actionLockRef.current) return;

    actionLockRef.current = true;
    setIsSavingJoining(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc('confirm_unit_transfer_joining', {
        p_request_id: joiningTarget.id,
        p_joining_gd_no: joiningGdNo.trim(),
        p_joining_date: joiningDate,
      });
      if (error) throw error;

      toast.success(
        language === 'hi'
          ? 'स्थानान्तरण आमद दर्ज हुई'
          : 'Transfer Joining Recorded',
        `GD No: ${joiningGdNo.trim()}`
      );
      setJoiningTarget(null);
      setJoiningGdNo('');
      await reloadDesk();
    } catch (err) {
      toast.error(
        language === 'hi' ? 'आमद दर्ज करने में त्रुटि' : 'Failed to record joining',
        err instanceof Error ? err.message : 'Unable to save joining GD.'
      );
    } finally {
      actionLockRef.current = false;
      setIsSavingJoining(false);
    }
  }

  function openTransferModal() {
    setTransferPersonnelId('');
    setTransferToUnitId('');
    setTransferOrderNo('');
    setRavanagiGdNo('');
    setRavanagiDate(getTodayIstYmd());
    setTransferRemarks('');
    setIsTransferModalOpen(true);
  }

  async function handleSubmitTransferRequest(
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    if (!profile || actionLockRef.current) return;

    if (!transferPersonnelId) {
      toast.error(
        language === 'hi' ? 'कार्मिक आवश्यक है' : 'Personnel Required',
        language === 'hi'
          ? 'कृपया स्थानान्तरित किए जा रहे कार्मिक का चयन करें।'
          : 'Please select the personnel being transferred.'
      );
      return;
    }

    const fromUnitId = unitStaffById[transferPersonnelId]?.unit_id ?? profile.unit_id;
    if (!fromUnitId) {
      toast.error(
        'Unit Required',
        'Could not resolve personnel current unit for transfer.'
      );
      return;
    }

    if (!transferToUnitId || transferToUnitId === fromUnitId) {
      toast.error(
        language === 'hi' ? 'गंतव्य इकाई आवश्यक है' : 'Destination Unit Required',
        language === 'hi'
          ? 'कृपया भिन्न गंतव्य थाना / इकाई का चयन करें।'
          : 'Please select a valid destination unit.'
      );
      return;
    }

    if (!transferOrderNo.trim() || !ravanagiGdNo.trim() || !ravanagiDate) {
      toast.error(
        language === 'hi' ? 'विवरण आवश्यक है' : 'Validation Error',
        language === 'hi'
          ? 'स्थानान्तरण आदेश सं., रवानगी जीडी सं. व दिनांक आवश्यक हैं।'
          : 'Transfer Order No., Ravanagi GD No., and Date are required.'
      );
      return;
    }

    const alreadyPending = transferRequests.some(
      (r) => r.personnel_id === transferPersonnelId && r.status === 'PENDING'
    );
    if (alreadyPending) {
      toast.error(
        language === 'hi' ? 'अनुरोध पहले से लंबित है' : 'Pending Request Exists',
        language === 'hi'
          ? 'इस कार्मिक का एक स्थानान्तरण रवानगी अनुरोध स्मार्ट सेल के पास पहले से लंबित है।'
          : 'A transfer request for this personnel is already pending Smart Cell approval.'
      );
      return;
    }

    actionLockRef.current = true;
    setIsSavingTransfer(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('unit_transfer_requests').insert({
        personnel_id: transferPersonnelId,
        from_unit_id: fromUnitId,
        to_unit_id: transferToUnitId,
        transfer_order_no: transferOrderNo.trim(),
        ravanagi_gd_no: ravanagiGdNo.trim(),
        ravanagi_date: ravanagiDate,
        remarks: transferRemarks.trim() || null,
        requested_by: profile.id,
      });

      if (error) throw error;

      toast.success(
        language === 'hi'
          ? 'स्थानान्तरण रवानगी अनुरोध भेजा गया'
          : 'Transfer Ravanagi Request Submitted',
        language === 'hi'
          ? 'स्मार्ट सेल (सुपर एडमिन) की स्वीकृति के बाद यूनिट अद्यतन हो जाएगी।'
          : 'Unit posting will update automatically once approved by Smart Cell.'
      );
      setIsTransferModalOpen(false);
      await reloadDesk();
    } catch (err) {
      toast.error(
        language === 'hi' ? 'अनुरोध भेजने में त्रुटि' : 'Failed to Submit Request',
        err instanceof Error ? err.message : 'Unable to submit transfer request.'
      );
    } finally {
      actionLockRef.current = false;
      setIsSavingTransfer(false);
    }
  }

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
    if (!departApp || actionLockRef.current) return;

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

    actionLockRef.current = true;
    setIsSavingDeparture(true);
    try {
      const supabase = createClient();
      const departedIso = istLocalToIso(departureTimeLocal);
      const remarkToSave = departureWindowStatus.isBeforeEligible
        ? `Emergency Override Departure: ${overrideRemark.trim()}`
        : null;

      const { data: updatedDep, error } = await supabase
        .from('leave_applications')
        .update({
          status: 'DEPARTED',
          gd_departure_no: trimmedGd,
          departed_at: departedIso,
          gd_remarks: remarkToSave,
        })
        .eq('id', departApp.id)
        .eq('status', 'APPROVED')
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!updatedDep) {
        void reloadDesk();
        throw new Error(
          'This leave was already updated or moved by another officer. Desk refreshed.'
        );
      }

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
      actionLockRef.current = false;
      setIsSavingDeparture(false);
    }
  }

  async function handleConfirmReturn(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!returnApp || actionLockRef.current) return;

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

    actionLockRef.current = true;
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

      const { data: updatedRet, error } = await supabase
        .from('leave_applications')
        .update({
          status: 'RETURNED',
          gd_return_no: trimmedGd,
          returned_at: returnedIso,
          gd_remarks: combinedNotes || null,
        })
        .eq('id', returnApp.id)
        .in('status', ['DEPARTED', 'OVERSTAY'])
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!updatedRet) {
        void reloadDesk();
        throw new Error(
          'This leave was already updated by another officer. Desk refreshed.'
        );
      }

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
      actionLockRef.current = false;
      setIsSavingReturn(false);
    }
  }

  async function handleConfirmRecall(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!recallTarget || actionLockRef.current) return;
    if (!recallGdNo.trim() || !recallReason.trim()) {
      toast.error('Validation error', 'GD Recall Number and Reason are required.');
      return;
    }

    actionLockRef.current = true;
    setIsRecalling(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc('recall_from_leave', {
        p_application_id: recallTarget.id,
        p_gd_recall_no: recallGdNo.trim(),
        p_reason: recallReason.trim(),
      });
      if (error) throw error;

      toast.success(
        language === 'hi' ? 'आपातकालीन ड्यूटी वापसी दर्ज' : 'Emergency Duty Recall recorded',
        `GD No: ${recallGdNo.trim()}`
      );
      setRecallTarget(null);
      setRecallGdNo('');
      setRecallReason('');
      await reloadDesk();
    } catch (err) {
      toast.error(
        'Duty Recall failed',
        err instanceof Error ? err.message : 'Unable to recall personnel.'
      );
    } finally {
      actionLockRef.current = false;
      setIsRecalling(false);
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
    {
      key: 'TRANSFER_RAVANAGI',
      label:
        language === 'hi'
          ? 'स्थानान्तरण रवानगी (Transfer Ravanagi)'
          : 'Transfer Ravanagi (स्थानान्तरण रवानगी)',
      count: counts.TRANSFER_RAVANAGI,
    },
    {
      key: 'UNIT_DUTIES',
      label:
        language === 'hi'
          ? 'बाहरी ड्यूटी (RJB / Yellow Zone) व पद'
          : 'Out-Duty (RJB / Yellow) & Posts',
      count: activeOutDutyCount,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-24 md:pb-8">
      <div className="no-print space-y-6">
      <Suspense fallback={null}>
        <MunshiTabQuerySync
          suppressNullSyncRef={suppressNullSyncRef}
          onSelectTab={(nextTab) => {
            setActiveTab(nextTab);
            setPrioritySlice('NONE');
          }}
        />
      </Suspense>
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
              {gdUnits.length > 0
                ? `${gdUnits.map((u) => (language === 'hi' ? u.name_hi : u.name_en)).join(' + ')} · ${
                    coveredUnits.length > 1
                      ? language === 'hi'
                        ? `${coveredUnits.length} संबद्ध इकाइयाँ / शाखाएँ`
                        : `Covering ${coveredUnits.length} linked units & offices`
                      : 'General Diary Leave Movement Register'
                  }`
                : unitName
                  ? `${unitName} · General Diary Leave Movement Register`
                  : 'General Diary Leave Movement Register'}
            </p>
          </div>
        </div>

        {(coveredUnitIdSet.size > 0 || profile.unit_id) && (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              disabled={isLoading || isRefreshing}
              onClick={() => void reloadDesk(true)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              disabled={isLoading}
              onClick={() => window.print()}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="sm:hidden">
                {language === 'hi' ? 'जीडी रजिस्टर' : 'Print GD'}
              </span>
              <span className="hidden sm:inline">
                {language === 'hi'
                  ? 'दैनिक जीडी अवकाश रजिस्टर प्रिंट'
                  : 'Print Daily GD Register'}
              </span>
            </button>
          </div>
        )}
      </div>

      {!isLoading && loadError && coveredUnitIdSet.size === 0 ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'जीडी डेस्क लोड नहीं हो सका'
              : 'Could Not Load GD Desk'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => void reloadDesk(true)}
            disabled={isRefreshing}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      ) : !isLoading && coveredUnitIdSet.size === 0 ? (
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
          {/* Today's Priority Morning Alert Strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                if (prioritySlice === 'DEPARTING_TODAY') {
                  setPrioritySlice('NONE');
                } else {
                  setActiveTab('APPROVED');
                  setPrioritySlice('DEPARTING_TODAY');
                  if (typeof window !== 'undefined' && window.location.search) {
                    suppressNullSyncRef.current = true;
                    router.replace(pathname, { scroll: false });
                  }
                }
              }}
              className={`flex items-center justify-between rounded-2xl border p-4 text-left shadow-2xs transition-all ${
                prioritySlice === 'DEPARTING_TODAY'
                  ? 'border-[#0F2744] bg-[#0F2744]/5 ring-2 ring-[#0F2744]/15'
                  : 'border-emerald-200/80 bg-white hover:border-emerald-300'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-emerald-800">
                  {language === 'hi'
                    ? 'आज रवानगी हेतु पात्र (Eligible to Depart Today)'
                    : 'Eligible to Depart Today'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'फ़िल्टर करने के लिए क्लिक करें'
                    : 'Click to filter Ready for Departure list'}
                </p>
              </div>
              <span className="rounded-xl bg-emerald-50 px-3 py-1.5 text-lg font-bold text-emerald-700">
                {todayPriority.departingTodaySet.size}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (prioritySlice === 'RETURNING_TODAY') {
                  setPrioritySlice('NONE');
                } else {
                  setActiveTab('DEPARTED');
                  setPrioritySlice('RETURNING_TODAY');
                  if (typeof window !== 'undefined' && window.location.search) {
                    suppressNullSyncRef.current = true;
                    router.replace(pathname, { scroll: false });
                  }
                }
              }}
              className={`flex items-center justify-between rounded-2xl border p-4 text-left shadow-2xs transition-all ${
                prioritySlice === 'RETURNING_TODAY'
                  ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/20'
                  : 'border-amber-200/80 bg-white hover:border-amber-300'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-amber-800">
                  {language === 'hi'
                    ? 'आज 12:00 PM तक आमद देय (Due to Return Today)'
                    : 'Due to Return Today by 12:00 PM'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'ओवरस्टे से पहले जीडी आमद हेतु संपर्क करें'
                    : 'Track today’s returns before 12 PM overstay cutoff'}
                </p>
              </div>
              <span className="rounded-xl bg-amber-50 px-3 py-1.5 text-lg font-bold text-amber-700">
                {todayPriority.returningTodaySet.size}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('OVERSTAY');
                setPrioritySlice('NONE');
                suppressNullSyncRef.current = false;
                router.replace(`${pathname}?tab=overstay`, { scroll: false });
              }}
              className={`flex items-center justify-between rounded-2xl border p-4 text-left shadow-2xs transition-all ${
                activeTab === 'OVERSTAY'
                  ? 'border-red-500 bg-red-50 ring-2 ring-red-500/20'
                  : counts.OVERSTAY > 0
                    ? 'border-red-200 bg-red-50/40 hover:border-red-300'
                    : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div>
                <p
                  className={`text-xs font-semibold ${
                    counts.OVERSTAY > 0 ? 'text-red-800' : 'text-slate-700'
                  }`}
                >
                  {language === 'hi'
                    ? 'विलंब / ओवरस्टे अलर्ट (Overstay)'
                    : 'Overstay Alert (>12:00 PM)'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'समय-सीमा से अधिक पर कार्मिक'
                    : 'Immediate GD Return / follow-up needed'}
                </p>
              </div>
              <span
                className={`rounded-xl px-3 py-1.5 text-lg font-bold ${
                  counts.OVERSTAY > 0
                    ? 'bg-red-100 text-red-700'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {counts.OVERSTAY}
              </span>
            </button>
          </div>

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
                    onClick={() => {
                      setActiveTab(tab.key);
                      setPrioritySlice('NONE');
                      if (tab.key === 'TRANSFER_RAVANAGI') {
                        suppressNullSyncRef.current = false;
                        router.replace(`${pathname}?tab=transfers`, { scroll: false });
                      } else if (tab.key === 'UNIT_DUTIES') {
                        suppressNullSyncRef.current = false;
                        router.replace(`${pathname}?tab=duties`, { scroll: false });
                      } else if (tab.key === 'OVERSTAY') {
                        suppressNullSyncRef.current = false;
                        router.replace(`${pathname}?tab=overstay`, { scroll: false });
                      } else if (typeof window !== 'undefined' && window.location.search) {
                        suppressNullSyncRef.current = true;
                        router.replace(pathname, { scroll: false });
                      }
                    }}
                    className={`inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-xl border border-transparent px-3.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 ${badgeTone}`}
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

            {activeTab !== 'UNIT_DUTIES' && (
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      activeTab === 'TRANSFER_RAVANAGI'
                        ? language === 'hi'
                          ? 'नाम, पीएनओ, आदेश सं., जीडी सं. या इकाई खोजें...'
                          : 'Search Name, PNO, Order No., GD No., or Unit...'
                        : 'Search Name, PNO, Unit, or GD Number...'
                    }
                    className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {coveredUnits.length > 1 && (
                  <select
                    aria-label="Filter by Covered Unit"
                    value={unitFilter}
                    onChange={(e) => setUnitFilter(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-64"
                  >
                    <option value="ALL">
                      {language === 'hi'
                        ? `सभी संबद्ध इकाइयाँ / शाखाएँ (${coveredUnits.length})`
                        : `All Linked Offices (${coveredUnits.length})`}
                    </option>
                    {coveredUnits.map((cu) => (
                      <option key={cu.id} value={cu.id}>
                        {language === 'hi' ? cu.name_hi : cu.name_en}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {activeTab === 'TRANSFER_RAVANAGI' && (
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs sm:inline-flex">
                    <button
                      type="button"
                      onClick={() => setTransferSubTab('OUTGOING')}
                      className={`inline-flex min-h-[34px] items-center justify-center whitespace-nowrap rounded-lg px-3 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                        transferSubTab === 'OUTGOING'
                          ? 'bg-white text-[#0F2744] shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span className="sm:hidden">
                        {language === 'hi'
                          ? `प्रस्थान (${outgoingTransfers.length})`
                          : `Outgoing (${outgoingTransfers.length})`}
                      </span>
                      <span className="hidden sm:inline">
                        {language === 'hi'
                          ? `प्रस्थान रवानगी (${outgoingTransfers.length})`
                          : `Outgoing Ravanagi (${outgoingTransfers.length})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferSubTab('INCOMING')}
                      className={`inline-flex min-h-[34px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                        transferSubTab === 'INCOMING'
                          ? 'bg-white text-[#0F2744] shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span className="sm:hidden">
                        {language === 'hi' ? 'आगमन आमद' : 'Incoming'}
                      </span>
                      <span className="hidden sm:inline">
                        {language === 'hi'
                          ? 'स्थानान्तरण आमद (Incoming)'
                          : 'Incoming Joining (Aamad)'}
                      </span>
                      {counts.awaitingIncomingJoining > 0 && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                          {counts.awaitingIncomingJoining}
                        </span>
                      )}
                    </button>
                  </div>

                  {transferSubTab === 'OUTGOING' && (
                    <button
                      type="button"
                      onClick={openTransferModal}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-9 sm:min-h-0 sm:w-auto"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>
                        {language === 'hi'
                          ? 'स्थानान्तरण रवानगी अनुरोध'
                          : 'Request Transfer Ravanagi'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
            )}
          </div>

          {/* Table */}
          {isLoading ? (
            <TableSkeleton rows={5} columns={6} />
          ) : activeTab === 'UNIT_DUTIES' ? (
            <UnitDutiesWorkspace
              language={language}
              preferredUnitId={
                unitFilter !== 'ALL' ? unitFilter : coveredUnits[0]?.id
              }
              onUnitChange={(uid) => {
                if (coveredUnits.length > 1) setUnitFilter(uid);
              }}
              onDataChanged={() => void reloadDesk()}
            />
          ) : activeTab === 'TRANSFER_RAVANAGI' ? (
            filteredTransferRequests.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  {transferSubTab === 'INCOMING'
                    ? language === 'hi'
                      ? 'कोई आगामी स्थानान्तरण आमद नहीं'
                      : 'No Incoming Approved Transfers'
                    : language === 'hi'
                      ? 'कोई स्थानान्तरण रवानगी अनुरोध नहीं'
                      : 'No Transfer Ravanagi Requests'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {transferSubTab === 'INCOMING'
                    ? language === 'hi'
                      ? 'स्मार्ट सेल द्वारा अन्य थानों से आपके थाने में स्वीकृत स्थानान्तरण यहाँ दिखेंगे।'
                      : 'Transfers approved by Smart Cell into your unit will appear here for Joining GD confirmation.'
                    : language === 'hi'
                      ? 'स्थानान्तरित कार्मिक की रवानगी दर्ज करने के लिए "+ स्थानान्तरण रवानगी अनुरोध" पर क्लिक करें।'
                      : 'Click "+ Request Transfer Ravanagi" to submit an outward transfer request to Smart Cell.'}
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Card View — Transfer Ravanagi (< 768px) */}
                <div className="space-y-3 md:hidden">
                  {filteredTransferRequests.map((req) => {
                    const person = applicantsById[req.personnel_id];
                    const rank = person?.rank_id ? ranksById[person.rank_id] : null;
                    const otherUnit =
                      unitsById[
                        transferSubTab === 'INCOMING'
                          ? req.from_unit_id
                          : req.to_unit_id
                      ];

                    return (
                      <div
                        key={req.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">
                              {person?.full_name ?? '—'}
                            </p>
                            <p className="mt-0.5 font-mono text-xs text-slate-500">
                              {person?.pno_number ?? '—'}
                              {rank ? ` · ${rank.code}` : ''}
                            </p>
                          </div>
                          {req.joined_at ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Joined: {req.joining_gd_no}</span>
                            </span>
                          ) : req.status === 'APPROVED' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{language === 'hi' ? 'स्वीकृत' : 'Approved'}</span>
                            </span>
                          ) : req.status === 'PENDING' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              <Clock className="h-3 w-3" />
                              <span>{language === 'hi' ? 'लंबित' : 'Pending'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                              <XCircle className="h-3 w-3" />
                              <span>{language === 'hi' ? 'अस्वीकृत' : 'Rejected'}</span>
                            </span>
                          )}
                        </div>

                        <div className="mt-2.5 space-y-1 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                          <p className="font-semibold text-slate-900">
                            {transferSubTab === 'INCOMING'
                              ? language === 'hi'
                                ? 'पूर्व इकाई:'
                                : 'From:'
                              : language === 'hi'
                                ? 'गंतव्य इकाई:'
                                : 'To:'}{' '}
                            {otherUnit
                              ? language === 'hi'
                                ? otherUnit.name_hi
                                : otherUnit.name_en
                              : '—'}
                          </p>
                          <p className="font-mono text-[11px] text-slate-600">
                            Order: {req.transfer_order_no} · GD: {req.ravanagi_gd_no} (
                            {formatDisplayDate(req.ravanagi_date, language)})
                          </p>
                          {req.remarks && (
                            <p className="text-[11px] text-slate-500">{req.remarks}</p>
                          )}
                          {req.rejection_reason && (
                            <p className="text-[11px] font-medium text-red-600">
                              {req.rejection_reason}
                            </p>
                          )}
                        </div>

                        {transferSubTab === 'INCOMING' && !req.joined_at && (
                          <button
                            type="button"
                            onClick={() => {
                              setJoiningTarget(req);
                              setJoiningGdNo('');
                              setJoiningDate(getTodayIstYmd());
                            }}
                            className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <LogIn className="h-4 w-4" />
                            <span>
                              {language === 'hi' ? 'आमद दर्ज करें' : 'Confirm Joining'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table View — Transfer Ravanagi */}
                <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3.5">
                          {language === 'hi' ? 'कार्मिक / पीएनओ' : 'Personnel / PNO'}
                        </th>
                        <th className="px-4 py-3.5">
                          {transferSubTab === 'INCOMING'
                            ? language === 'hi'
                              ? 'पूर्व इकाई (जहाँ से आए)'
                              : 'Transferred From Unit'
                            : language === 'hi'
                              ? 'गंतव्य इकाई'
                              : 'Destination Unit'}
                        </th>
                        <th className="px-4 py-3.5">
                          {language === 'hi'
                            ? 'एसएसपी आदेश एवं रवानगी जीडी'
                            : 'Order & Ravanagi GD'}
                        </th>
                        <th className="px-4 py-3.5">
                          {language === 'hi' ? 'आमद स्थिति' : 'Destination Joining'}
                        </th>
                        <th className="px-4 py-3.5 text-right">
                          {transferSubTab === 'INCOMING'
                            ? language === 'hi'
                              ? 'कार्यवाही'
                              : 'Action'
                            : language === 'hi'
                              ? 'स्थिति'
                              : 'Approval Status'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTransferRequests.map((req) => {
                        const person = applicantsById[req.personnel_id];
                        const rank = person?.rank_id ? ranksById[person.rank_id] : null;
                        const otherUnit =
                          unitsById[
                            transferSubTab === 'INCOMING'
                              ? req.from_unit_id
                              : req.to_unit_id
                          ];
                        return (
                          <tr key={req.id} className="align-top hover:bg-slate-50/70">
                            <td className="px-4 py-3.5">
                              <p className="text-sm font-medium text-slate-900">
                                {person?.full_name ?? '—'}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500">
                                {person?.pno_number ?? '—'}
                                {rank ? ` · ${rank.code}` : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                                <ArrowRight className="h-3.5 w-3.5 text-[#0F2744]" />
                                <span>
                                  {otherUnit
                                    ? language === 'hi'
                                      ? otherUnit.name_hi
                                      : otherUnit.name_en
                                    : '—'}
                                </span>
                              </div>
                              {otherUnit && (
                                <p className="mt-0.5 text-[10px] text-slate-400">
                                  {otherUnit.unit_type}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3.5">
                              <p className="font-semibold text-slate-800">
                                {language === 'hi' ? 'आदेश:' : 'Order:'}{' '}
                                <span className="font-mono">{req.transfer_order_no}</span>
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                                GD: {req.ravanagi_gd_no} ·{' '}
                                {formatDisplayDate(req.ravanagi_date, language)}
                              </p>
                              {req.remarks && (
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  {req.remarks}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3.5">
                              {req.joined_at ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>Joined: {req.joining_gd_no}</span>
                                  </span>
                                  {req.joining_date && (
                                    <p className="mt-0.5 text-[10px] text-slate-500">
                                      {formatDisplayDate(req.joining_date, language)}
                                    </p>
                                  )}
                                </div>
                              ) : req.status === 'APPROVED' ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                  <Clock className="h-3 w-3" />
                                  <span>
                                    {language === 'hi'
                                      ? 'आमद प्रतीक्षारत'
                                      : 'Awaiting Joining Aamad'}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              {transferSubTab === 'INCOMING' ? (
                                !req.joined_at ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setJoiningTarget(req);
                                      setJoiningGdNo('');
                                      setJoiningDate(getTodayIstYmd());
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                                  >
                                    <LogIn className="h-3.5 w-3.5" />
                                    <span>
                                      {language === 'hi'
                                        ? 'आमद दर्ज करें'
                                        : 'Confirm Joining'}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] font-semibold text-emerald-700">
                                    {language === 'hi' ? 'पूर्ण' : 'Completed'}
                                  </span>
                                )
                              ) : req.status === 'PENDING' ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                  <Clock className="h-3 w-3" />
                                  <span>
                                    {language === 'hi'
                                      ? 'स्मार्ट सेल स्वीकृति लंबित'
                                      : 'Pending Smart Cell Approval'}
                                  </span>
                                </span>
                              ) : req.status === 'APPROVED' ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>
                                    {language === 'hi' ? 'स्वीकृत' : 'Approved'}
                                  </span>
                                </span>
                              ) : (
                                <div className="text-right">
                                  <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                                    <XCircle className="h-3 w-3" />
                                    <span>
                                      {language === 'hi' ? 'अस्वीकृत' : 'Rejected'}
                                    </span>
                                  </span>
                                  {req.rejection_reason && (
                                    <p className="mt-1 text-[11px] text-red-600">
                                      {req.rejection_reason}
                                    </p>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              </>
            )
          ) : filteredApps.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'इस श्रेणी में कोई प्रविष्टि नहीं है'
                  : 'No records in this category'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {language === 'hi'
                  ? `${activeTab} स्थिति वाले आवेदन यहाँ दिखाई देंगे।`
                  : `Applications in your unit with status ${activeTab} will appear here.`}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Card View — GD Desk (< 768px) */}
              <div className="space-y-3 md:hidden">
                {(activeTab === 'RETURNED'
                  ? filteredApps.slice(0, returnedVisibleLimit)
                  : filteredApps
                ).map((app) => {
                  const applicant = applicantsById[app.applicant_id];
                  const rank = applicant?.rank_id
                    ? ranksById[applicant.rank_id]
                    : null;
                  const isOverstay = app.status === 'OVERSTAY';

                  return (
                    <div
                      key={app.id}
                      className={`rounded-2xl border p-4 shadow-2xs ${
                        isOverstay
                          ? 'border-red-200 bg-red-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {applicant?.full_name ?? '—'}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-slate-500">
                            {applicant?.pno_number ?? '—'}
                            {rank ? ` · ${rank.code}` : ''}
                          </p>
                          {(applicant?.mobile || app.contact_mobile) && (
                            <a
                              href={`tel:${(applicant?.mobile || app.contact_mobile || '').replace(/[^\d+]/g, '')}`}
                              className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] hover:underline"
                            >
                              <Phone className="h-3 w-3" />
                              <span>{applicant?.mobile || app.contact_mobile}</span>
                            </a>
                          )}
                          {(coveredUnits.length > 1 ||
                            (app.routing_unit_id && app.routing_unit_id !== app.unit_id)) &&
                            unitsById[app.unit_id] && (
                            <span className="mt-1 inline-flex rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                              {language === 'hi'
                                ? unitsById[app.unit_id].name_hi
                                : unitsById[app.unit_id].name_en}
                              {app.routing_unit_id && app.routing_unit_id !== app.unit_id
                                ? language === 'hi'
                                  ? ' · ड्यूटी रूटिंग'
                                  : ' · Duty Routed'
                                : ''}
                            </span>
                          )}
                        </div>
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
                      </div>

                      <div className="mt-2.5 space-y-1 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                        <p className="font-semibold text-slate-900">
                          {app.leave_type} · {app.current_recommended_days}d (
                          {formatDisplayDate(app.start_date, 'en')} –{' '}
                          {formatDisplayDate(app.end_date, 'en')})
                        </p>
                        <p className="text-[11px] text-slate-600">
                          <span className="font-semibold text-emerald-700">Dep:</span>{' '}
                          {formatShortDate(addDaysToYmd(app.start_date, -1), 'en')}, 12:00 PM ·{' '}
                          <span className="font-semibold text-amber-700">Ret:</span>{' '}
                          {formatShortDate(addDaysToYmd(app.end_date, 1), 'en')}, 12:00 PM
                        </p>
                        {(app.gd_departure_no || app.gd_return_no) && (
                          <p className="font-mono text-[11px] text-slate-700">
                            {app.gd_departure_no ? `Dep GD: ${app.gd_departure_no}` : ''}{' '}
                            {app.gd_return_no ? `· Ret GD: ${app.gd_return_no}` : ''}
                          </p>
                        )}
                      </div>

                      <div
                        className={`mt-3 grid gap-2 border-t border-slate-100 pt-2.5 ${
                          app.status === 'APPROVED' ||
                          app.status === 'DEPARTED' ||
                          app.status === 'OVERSTAY'
                            ? 'grid-cols-2'
                            : 'grid-cols-1'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setPassAppId(app.id)}
                          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>Leave Pass</span>
                        </button>

                        {app.status === 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => openDepartModal(app)}
                            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-3 text-xs font-semibold text-white hover:bg-[#16365C]"
                          >
                            <LogOutIcon className="h-3.5 w-3.5" />
                            <span>रवानगी (Depart)</span>
                          </button>
                        )}

                        {(app.status === 'DEPARTED' ||
                          app.status === 'OVERSTAY') && (
                          <>
                            <button
                              type="button"
                              onClick={() => openReturnModal(app)}
                              className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold text-white ${
                                isOverstay
                                  ? 'bg-red-600 hover:bg-red-700'
                                  : 'bg-emerald-600 hover:bg-emerald-700'
                              }`}
                            >
                              <LogIn className="h-3.5 w-3.5" />
                              <span>आमद दर्ज (Return)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRecallTarget(app);
                                setRecallGdNo('');
                                setRecallReason('');
                              }}
                              className="col-span-2 inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>{language === 'hi' ? 'आपात ड्यूटी वापसी (Duty Recall)' : 'Emergency Duty Recall'}</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View — GD Desk */}
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'कार्मिक / PNO' : 'Personnel / PNO'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'अवकाश व तिथि' : 'Leave & Dates'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'समय सारणी (IST)' : 'Schedule (IST)'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'जीडी प्रविष्टि' : 'GD Entries'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'स्थिति' : 'Status'}
                      </th>
                      <th className="px-4 py-3.5 text-right">
                        {language === 'hi' ? 'कार्रवाई' : 'Actions'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(activeTab === 'RETURNED'
                      ? filteredApps.slice(0, returnedVisibleLimit)
                      : filteredApps
                    ).map((app) => {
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
                            {(applicant?.mobile || app.contact_mobile) && (
                              <a
                                href={`tel:${(applicant?.mobile || app.contact_mobile || '').replace(/[^\d+]/g, '')}`}
                                className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] hover:underline"
                              >
                                <Phone className="h-3 w-3" />
                                <span>{applicant?.mobile || app.contact_mobile}</span>
                              </a>
                            )}
                            {(coveredUnits.length > 1 ||
                              (app.routing_unit_id && app.routing_unit_id !== app.unit_id)) &&
                              unitsById[app.unit_id] && (
                              <span className="mt-1 inline-flex rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                {language === 'hi'
                                  ? unitsById[app.unit_id].name_hi
                                  : unitsById[app.unit_id].name_en}
                                {app.routing_unit_id && app.routing_unit_id !== app.unit_id
                                  ? language === 'hi'
                                    ? ' · ड्यूटी रूटिंग'
                                    : ' · Duty Routed'
                                  : ''}
                              </span>
                            )}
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
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setPassAppId(app.id)}
                                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Printer className="h-3.5 w-3.5" />
                                <span>Leave Pass</span>
                              </button>

                              {app.status === 'APPROVED' && (
                                <button
                                  type="button"
                                  onClick={() => openDepartModal(app)}
                                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F2744] px-3 text-xs font-semibold text-white hover:bg-[#16365C]"
                                >
                                  <LogOutIcon className="h-3.5 w-3.5" />
                                  <span>रवानगी दर्ज करें (Depart)</span>
                                </button>
                              )}

                              {(app.status === 'DEPARTED' ||
                                app.status === 'OVERSTAY') && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openReturnModal(app)}
                                    className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold text-white ${
                                      isOverstay
                                        ? 'bg-red-600 hover:bg-red-700'
                                        : 'bg-emerald-600 hover:bg-emerald-700'
                                    }`}
                                  >
                                    <LogIn className="h-3.5 w-3.5" />
                                    <span>आमद दर्ज करें (Return)</span>
                                  </button>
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
                                </>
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

            {activeTab === 'RETURNED' && filteredApps.length > returnedVisibleLimit && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => setReturnedVisibleLimit((prev) => prev + 30)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#0F2744] hover:bg-slate-50"
                >
                  {language === 'hi'
                    ? `और दिखाएँ (${filteredApps.length - returnedVisibleLimit} शेष)`
                    : `Show More (${filteredApps.length - returnedVisibleLimit} remaining)`}
                </button>
              </div>
            )}
            </>
          )}
        </>
      )}
      </div>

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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
              <span className="font-semibold text-slate-900">
                {departApp.leave_type} ({departApp.current_recommended_days}d) ·{' '}
                {formatDisplayDate(departApp.start_date, language)} –{' '}
                {formatDisplayDate(departApp.end_date, language)}
              </span>
              {(applicantsById[departApp.applicant_id]?.mobile || departApp.contact_mobile) && (
                <a
                  href={`tel:${(applicantsById[departApp.applicant_id]?.mobile || departApp.contact_mobile || '').replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                >
                  <Phone className="h-3 w-3" />
                  <span>{applicantsById[departApp.applicant_id]?.mobile || departApp.contact_mobile}</span>
                </a>
              )}
            </div>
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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
              <div>
                <p className="font-semibold text-slate-900">
                  {returnApp.leave_type} ({returnApp.current_recommended_days}d) ·{' '}
                  {formatDisplayDate(returnApp.start_date, language)} –{' '}
                  {formatDisplayDate(returnApp.end_date, language)}
                </p>
                {returnApp.return_deadline_at && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Deadline: {formatTimestampIst(returnApp.return_deadline_at, 'en')}
                  </p>
                )}
              </div>
              {(applicantsById[returnApp.applicant_id]?.mobile || returnApp.contact_mobile) && (
                <a
                  href={`tel:${(applicantsById[returnApp.applicant_id]?.mobile || returnApp.contact_mobile || '').replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] hover:underline"
                >
                  <Phone className="h-3 w-3" />
                  <span>{applicantsById[returnApp.applicant_id]?.mobile || returnApp.contact_mobile}</span>
                </a>
              )}
            </div>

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
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {[
                  'Timely Aamad at GD',
                  'Medical Certificate Attached',
                  'Returned early on order',
                ].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setReturnNote(chip)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {chip}
                  </button>
                ))}
              </div>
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

      {/* Emergency Duty Recall Modal */}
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
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Recall Reason <span className="text-red-500">*</span>
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[
                'Emergency Law & Order Duty',
                'VVIP / Fair Bandobast Duty',
                'Urgent Investigation / Court Duty',
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setRecallReason(chip)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {chip}
                </button>
              ))}
            </div>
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

      {/* Printable Official Leave Pass Modal */}
      <LeavePassModal
        applicationId={passAppId}
        onClose={() => setPassAppId(null)}
      />

      {/* Request Transfer Ravanagi Modal */}
      <Modal
        open={isTransferModalOpen}
        onClose={() => !isSavingTransfer && setIsTransferModalOpen(false)}
        title={
          language === 'hi'
            ? 'स्थानान्तरण रवानगी अनुरोध / Request Transfer Ravanagi'
            : 'Request Transfer Ravanagi'
        }
        subtitle={unitName ?? undefined}
      >
        <form onSubmit={handleSubmitTransferRequest} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi'
                ? 'कार्मिक चुनें (केवल आपकी इकाई से)'
                : 'Select Personnel (Current Unit)'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <SearchableSelect
              value={transferPersonnelId}
              onChange={(nextId) => {
                setTransferPersonnelId(nextId);
                const personUnitId = nextId
                  ? unitStaffById[nextId]?.unit_id ?? ''
                  : '';
                if (personUnitId && personUnitId === transferToUnitId) {
                  setTransferToUnitId('');
                }
              }}
              options={personnelOptions}
              allowClear={false}
              placeholder={
                language === 'hi' ? 'कार्मिक चुनें...' : 'Select unit personnel...'
              }
              searchPlaceholder={
                language === 'hi' ? 'नाम या पीएनओ खोजें...' : 'Search name or PNO...'
              }
            />
            {transferPersonnelId &&
              applications.some(
                (a) =>
                  a.applicant_id === transferPersonnelId &&
                  ['APPROVED', 'DEPARTED', 'OVERSTAY'].includes(a.status)
              ) && (
                <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                  <span>
                    {language === 'hi'
                      ? 'सावधानी: इस कार्मिक का वर्तमान में स्वीकृत/रवाना अवकाश सक्रिय है।'
                      : 'Note: This personnel currently has an active Approved/Departed leave on record.'}
                  </span>
                </div>
              )}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi'
                ? 'गंतव्य इकाई / थाना'
                : 'Destination Unit / Thana'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <SearchableSelect
              value={transferToUnitId}
              onChange={setTransferToUnitId}
              options={destinationUnitOptions}
              allowClear={false}
              placeholder={
                language === 'hi'
                  ? 'गंतव्य थाना / इकाई चुनें...'
                  : 'Select destination unit...'
              }
              searchPlaceholder={
                language === 'hi' ? 'यूनिट या थाना खोजें...' : 'Search unit or Thana...'
              }
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi'
                  ? 'एसएसपी स्थानान्तरण आदेश सं.'
                  : 'SSP Transfer Order No.'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={transferOrderNo}
                onChange={(e) => setTransferOrderNo(e.target.value)}
                placeholder="e.g. SSP-TR/2026/118"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'रवानगी जीडी सं.' : 'Ravanagi GD No.'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={ravanagiGdNo}
                onChange={(e) => setRavanagiGdNo(e.target.value)}
                placeholder="e.g. GD-29/2026"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'रवानगी दिनांक' : 'Ravanagi Date'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              required
              value={ravanagiDate}
              onChange={(e) => setRavanagiDate(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'टिप्पणी (वैकल्पिक)' : 'Remarks (Optional)'}
            </label>
            <textarea
              rows={2}
              value={transferRemarks}
              onChange={(e) => setTransferRemarks(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'अतिरिक्त विवरण या आदेश संदर्भ...'
                  : 'Optional remarks or dispatch details...'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSavingTransfer}
              onClick={() => setIsTransferModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingTransfer}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isSavingTransfer && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi'
                  ? 'स्मार्ट सेल को भेजें'
                  : 'Submit Transfer Request'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Incoming Transfer Joining (Aamad) Modal */}
      <Modal
        open={Boolean(joiningTarget)}
        onClose={() => !isSavingJoining && setJoiningTarget(null)}
        title={
          language === 'hi'
            ? 'स्थानान्तरण आमद दर्ज करें / Confirm Transfer Joining'
            : 'Confirm Incoming Transfer Joining'
        }
        subtitle={
          joiningTarget
            ? `${applicantsById[joiningTarget.personnel_id]?.full_name ?? ''} (${
                applicantsById[joiningTarget.personnel_id]?.pno_number ?? ''
              })`
            : undefined
        }
      >
        <form onSubmit={handleConfirmTransferJoining} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'आमद जीडी संख्या' : 'Joining GD Number'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={joiningGdNo}
              onChange={(e) => setJoiningGdNo(e.target.value)}
              placeholder="e.g. GD-14/2026"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'आमद दिनांक' : 'Joining Date'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              required
              value={joiningDate}
              onChange={(e) => setJoiningDate(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSavingJoining}
              onClick={() => setJoiningTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingJoining}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {isSavingJoining && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi' ? 'आमद पुष्टि करें' : 'Confirm Joining'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Print-Only Daily GD Leave Movement Register */}
      {!passAppId && (
        <div className="print-gd-register-root hidden print:block">
          <div className="border-b-2 border-[#0F2744] pb-3 text-center">
            <p className="text-base font-bold uppercase tracking-wide text-[#0F2744]">
              अयोध्या पुलिस — दैनिक जीडी रवानगी / आमद अवकाश रजिस्टर
            </p>
            <p className="text-xs font-semibold text-slate-700">
              Ayodhya Police · Daily Unit GD Leave Movement Sheet
            </p>
            <p className="mt-1 text-xs text-slate-600">
              इकाई / Unit:{' '}
              <strong>
                {unitFilter !== 'ALL' && unitsById[unitFilter]
                  ? language === 'hi'
                    ? unitsById[unitFilter].name_hi
                    : unitsById[unitFilter].name_en
                  : coveredUnits.length > 0
                    ? coveredUnits
                        .map((u) => (language === 'hi' ? u.name_hi : u.name_en))
                        .join(', ')
                    : unitName || 'Assigned Unit'}
              </strong>{' '}
              · दिनांक / Date:{' '}
              <strong>{formatDisplayDate(getTodayIstYmd(), language)}</strong>
            </p>
          </div>

          <div className="mt-4 grid grid-cols-4 gap-2 text-center text-xs">
            <div className="rounded border border-slate-300 p-2">
              <p className="text-[10px] text-slate-500">Ready for Departure</p>
              <p className="text-lg font-bold">{counts.APPROVED}</p>
            </div>
            <div className="rounded border border-slate-300 p-2">
              <p className="text-[10px] text-slate-500">Currently On Leave</p>
              <p className="text-lg font-bold">{counts.DEPARTED}</p>
            </div>
            <div className="rounded border border-slate-300 p-2">
              <p className="text-[10px] text-slate-500">Overstay Alert</p>
              <p className="text-lg font-bold text-red-700">{counts.OVERSTAY}</p>
            </div>
            <div className="rounded border border-slate-300 p-2">
              <p className="text-[10px] text-slate-500">Pending Transfers</p>
              <p className="text-lg font-bold">{counts.TRANSFER_RAVANAGI}</p>
            </div>
          </div>

          <table className="mt-4 w-full border-collapse border border-slate-300 text-left text-[11px]">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-300 px-2 py-1.5">PNO / Name</th>
                <th className="border border-slate-300 px-2 py-1.5">Leave &amp; Dates</th>
                <th className="border border-slate-300 px-2 py-1.5">GD Dep / Ret</th>
                <th className="border border-slate-300 px-2 py-1.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {unitScopedApps
                .filter((a) => {
                  if (['APPROVED', 'DEPARTED', 'OVERSTAY'].includes(a.status)) {
                    return true;
                  }
                  if (a.status === 'RETURNED' && a.returned_at) {
                    const returnedIstYmd = new Date(
                      a.returned_at
                    ).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                    return returnedIstYmd === getTodayIstYmd();
                  }
                  return false;
                })
                .map((app) => {
                  const applicant = applicantsById[app.applicant_id];
                  const rank = applicant?.rank_id ? ranksById[applicant.rank_id] : null;
                  const unitObj = unitsById[app.unit_id];
                  return (
                    <tr key={app.id}>
                      <td className="border border-slate-300 px-2 py-1">
                        <strong>{applicant?.full_name ?? '—'}</strong> ({applicant?.pno_number || 'Gazetted'}
                        {rank ? `, ${rank.code}` : ''}
                        {unitObj &&
                        (unitFilter === 'ALL' &&
                        (coveredUnits.length > 1 ||
                          (app.routing_unit_id && app.routing_unit_id !== app.unit_id)))
                          ? ` · ${language === 'hi' ? unitObj.name_hi : unitObj.name_en}`
                          : ''}
                        )
                      </td>
                      <td className="border border-slate-300 px-2 py-1">
                        {app.leave_type} ({app.current_recommended_days}d) · {app.start_date} to {app.end_date}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 font-mono">
                        Dep: {app.gd_departure_no || 'Pending'}
                        {app.gd_return_no ? ` / Ret: ${app.gd_return_no}` : ''}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 font-semibold">
                        {app.status}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>

          <div className="mt-10 flex justify-between text-xs text-slate-700">
            <div className="border-t border-slate-400 px-4 pt-1">मुंशी हस्ताक्षर / GD Munshi</div>
            <div className="border-t border-slate-400 px-4 pt-1">थानाध्यक्ष / प्रभारी हस्ताक्षर</div>
          </div>
        </div>
      )}
    </div>
  );
}
