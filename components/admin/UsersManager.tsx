'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Download,
  Edit2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  StopCircle,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { normalizeIndianPhone10 } from '@/lib/leave-schedule';
import { fetchAllRange } from '@/lib/supabase/pagination';
import {
  getUnitTypeLabel,
  isDutyPostAllowedForUnit,
} from '@/lib/unit-types';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { PersonnelLeaveProfileDrawer } from '@/components/admin/PersonnelLeaveProfileDrawer';
import { Modal } from '@/components/ui/Modal';
import {
  SearchableSelect,
  type SearchableOption,
} from '@/components/ui/SearchableSelect';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import type {
  DutyPost,
  Profile,
  ProfileWithDetails,
  Rank,
  Seat,
  Unit,
  UnitType,
  UserRole,
} from '@/types/database';

type UserCategoryFilter =
  | 'ALL'
  | 'GO'
  | 'INCHARGE'
  | 'MUNSHI'
  | 'APPLICANT'
  | 'SUPER_ADMIN';
type UnitTypeFilter = 'ALL' | UnitType | 'SEAT_BASED';
type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
type UserSortOrder = 'NEWEST' | 'NAME_ASC' | 'RANK' | 'UNIT';

const GAZETTED_RANK_CODES = new Set([
  'SSP',
  'ADDL_SP',
  'ADDL. SP',
  'SP',
  'ASP',
  'CO',
  'DYSP',
  'DSP',
]);

function isGazettedOfficerProfile(
  p: ProfileWithDetails,
  gazettedRankIds?: Set<string>
): boolean {
  if (p.rank_id && gazettedRankIds?.has(p.rank_id)) return true;
  const code = (p.rank?.code ?? '').trim().toUpperCase();
  if (GAZETTED_RANK_CODES.has(code)) return true;
  if (/^(SSP|ADDL\.?\s*SP|ASP|CO|DY\.?\s*SP|DSP)\b/i.test((p.rank?.name_en ?? '').trim())) {
    return true;
  }
  if (p.seat && p.seat.authority_level >= 2) return true;
  return (p.held_seats ?? []).some((s) => s.authority_level >= 2);
}

function matchesCategoryFilter(
  p: ProfileWithDetails,
  cat: UserCategoryFilter,
  gazettedRankIds?: Set<string>
): boolean {
  if (cat === 'ALL') return true;
  if (cat === 'GO') {
    return p.role === 'AUTHORITY' && isGazettedOfficerProfile(p, gazettedRankIds);
  }
  if (cat === 'INCHARGE') {
    return p.role === 'AUTHORITY' && !isGazettedOfficerProfile(p, gazettedRankIds);
  }
  return p.role === cat;
}

function matchesUnitTypeFilter(
  p: ProfileWithDetails,
  ut: UnitTypeFilter
): boolean {
  if (ut === 'ALL') return true;
  if (ut === 'SEAT_BASED') return p.unit_id === null;
  return p.unit?.unit_type === ut;
}

function getReadableError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

const ROLE_BADGE_STYLES: Record<UserRole, string> = {
  SUPER_ADMIN: 'border-amber-200 bg-amber-50 text-amber-800',
  AUTHORITY: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  MUNSHI: 'border-sky-200 bg-sky-50 text-sky-700',
  APPLICANT: 'border-slate-200 bg-slate-100 text-slate-700',
};

interface UsersManagerProps {
  canCreateAuthUsers: boolean;
  initialSearch?: string;
  initialUnit?: string;
  initialFilter?: string;
  initialResetUserId?: string;
}

interface BulkProvisionResult {
  createdCount: number;
  skippedCount: number;
  failed: Array<{ seat_code: string; error: string }>;
}

type LoginIdType = 'AUTO' | 'CUG' | 'PNO' | 'OFFICE' | 'EMAIL';

const ROLE_CARD_META: Array<{
  role: UserRole;
  labelHi: string;
  labelEn: string;
  hintHi: string;
  hintEn: string;
}> = [
  {
    role: 'APPLICANT',
    labelHi: 'कर्मचारी / आवेदक',
    labelEn: 'Staff / Applicant',
    hintHi: 'सामान्य पुलिसकर्मी',
    hintEn: 'Regular Personnel',
  },
  {
    role: 'MUNSHI',
    labelHi: 'जीडी मुंशी',
    labelEn: 'GD Munshi',
    hintHi: 'रवानगी / आमद दर्ज',
    hintEn: 'Unit GD / Ravanagi',
  },
  {
    role: 'AUTHORITY',
    labelHi: 'अधिकारी',
    labelEn: 'Officer / Authority',
    hintHi: 'SHO / CO / Addl. SP / SSP',
    hintEn: 'Approval Seat Officer',
  },
  {
    role: 'SUPER_ADMIN',
    labelHi: 'सुपर एडमिन',
    labelEn: 'Super Admin',
    hintHi: 'जिला नियंत्रण',
    hintEn: 'Full System Control',
  },
];

interface ParsedImportRow {
  rowIndex: number;
  pno_number: string;
  full_name: string;
  raw_rank: string;
  rank_id: string | null;
  matched_rank_label: string | null;
  raw_unit: string;
  unit_id: string | null;
  matched_unit_label: string | null;
  mobile: string;
  mobileError: boolean;
}

interface BulkImportProgress {
  total: number;
  processed: number;
  createdCount: number;
  skippedCount: number;
  failed: Array<{ pno: string; error: string }>;
  cancelled: boolean;
  finished: boolean;
}

const IMPORT_CHUNK_SIZE = 50;

async function syncSeatHolderOnProfileChange(
  supabase: ReturnType<typeof createClient>,
  targetUserId: string,
  previousSeatId: string | null,
  nextSeatId: string | null,
  officerName?: string,
  officerMobile?: string | null
) {
  if (previousSeatId && previousSeatId !== nextSeatId) {
    const { error: clearPrevErr } = await supabase
      .from('seats')
      .update({ user_id: null })
      .eq('id', previousSeatId)
      .eq('user_id', targetUserId);
    if (clearPrevErr) throw clearPrevErr;
  }

  if (nextSeatId) {
    // Check previous primary holders of nextSeatId without clearing multi-seat holdings of targetUserId
    const { data: prevHolders, error: holdersErr } = await supabase
      .from('profiles')
      .select('id, role')
      .eq('seat_id', nextSeatId)
      .neq('id', targetUserId);
    if (holdersErr) throw holdersErr;

    for (const prev of prevHolders ?? []) {
      const { data: remainingPrevSeats, error: remErr } = await supabase
        .from('seats')
        .select('id')
        .or(`user_id.eq.${prev.id},acting_user_id.eq.${prev.id}`)
        .neq('id', nextSeatId)
        .limit(1);
      if (remErr) throw remErr;
      const nextPrevSeatId = remainingPrevSeats?.[0]?.id ?? null;

      const { error: updatePrevErr } = await supabase
        .from('profiles')
        .update({
          seat_id: nextPrevSeatId,
          role: nextPrevSeatId ? 'AUTHORITY' : prev.role === 'AUTHORITY' ? 'APPLICANT' : prev.role,
        })
        .eq('id', prev.id);
      if (updatePrevErr) throw updatePrevErr;
    }

    const seatPayload: {
      user_id: string;
      current_officer_name?: string;
      current_officer_mobile?: string | null;
    } = { user_id: targetUserId };
    if (officerName !== undefined) seatPayload.current_officer_name = officerName;
    if (officerMobile) {
      const { data: existingSeat, error: seatReadErr } = await supabase
        .from('seats')
        .select('current_officer_mobile')
        .eq('id', nextSeatId)
        .maybeSingle();
      if (seatReadErr) throw seatReadErr;
      if (!existingSeat?.current_officer_mobile) {
        seatPayload.current_officer_mobile = officerMobile;
      }
    }

    const { error: seatUpdateErr } = await supabase
      .from('seats')
      .update(seatPayload)
      .eq('id', nextSeatId);
    if (seatUpdateErr) throw seatUpdateErr;
  }
}

async function fetchAllProfiles(
  supabase: ReturnType<typeof createClient>
): Promise<Profile[]> {
  return fetchAllRange<Profile>((from, to) =>
    supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
}

async function fetchPersonnelDirectory(): Promise<{
  profiles: ProfileWithDetails[];
  allRanks: Rank[];
  activeRanks: Rank[];
  allUnits: Unit[];
  units: Unit[];
  seats: Seat[];
  dutyPosts: DutyPost[];
}> {
  const supabase = createClient();
  const [rawProfiles, ranksRes, allUnits, allSeats, dutyPostsRes] = await Promise.all([
    fetchAllProfiles(supabase),
    supabase
      .from('ranks')
      .select('*')
      .order('is_gazetted', { ascending: true })
      .order('created_at', { ascending: true }),
    fetchAllRange<Unit>((from, to) =>
      supabase
        .from('units')
        .select('*')
        .order('name_en', { ascending: true })
        .range(from, to)
    ),
    fetchAllRange<Seat>((from, to) =>
      supabase
        .from('seats')
        .select('*')
        .order('authority_level', { ascending: true })
        .order('seat_code', { ascending: true })
        .range(from, to)
    ),
    supabase
      .from('duty_posts')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name_en', { ascending: true }),
  ]);

  if (ranksRes.error) throw ranksRes.error;
  if (dutyPostsRes.error) throw dutyPostsRes.error;

  const allRanks = (ranksRes.data ?? []) as Rank[];
  const dutyPosts = (dutyPostsRes.data ?? []) as DutyPost[];

  const ranksById = new Map<string, Rank>();
  allRanks.forEach((r) => ranksById.set(r.id, r));

  const unitsById = new Map<string, Unit>();
  allUnits.forEach((u) => unitsById.set(u.id, u));

  const postsByCode = new Map<string, DutyPost>();
  dutyPosts.forEach((dp) => postsByCode.set(dp.code, dp));

  const seatsById = new Map<string, Seat>();
  const seatsByHolderId = new Map<string, Seat[]>();
  allSeats.forEach((s) => {
    seatsById.set(s.id, s);
    if (s.user_id) {
      const list = seatsByHolderId.get(s.user_id) ?? [];
      list.push(s);
      seatsByHolderId.set(s.user_id, list);
    }
    if (s.acting_user_id && s.acting_user_id !== s.user_id) {
      const list = seatsByHolderId.get(s.acting_user_id) ?? [];
      list.push(s);
      seatsByHolderId.set(s.acting_user_id, list);
    }
  });

  const normalizedProfiles: ProfileWithDetails[] = rawProfiles.map((row) => {
    const dp = row.duty_post_code ? postsByCode.get(row.duty_post_code) ?? null : null;
    return {
      ...row,
      rank: row.rank_id ? ranksById.get(row.rank_id) ?? null : null,
      unit: row.unit_id ? unitsById.get(row.unit_id) ?? null : null,
      seat: row.seat_id ? seatsById.get(row.seat_id) ?? null : null,
      duty_post: dp
        ? {
            code: dp.code,
            name_en: dp.name_en,
            name_hi: dp.name_hi,
            short_label: dp.short_label,
            is_station_desk: dp.is_station_desk,
          }
        : null,
      held_seats: seatsByHolderId.get(row.id) ?? [],
    };
  });

  return {
    profiles: normalizedProfiles,
    allRanks,
    activeRanks: allRanks.filter((r) => r.is_active),
    allUnits,
    units: allUnits.filter((u) => u.is_active),
    seats: allSeats,
    dutyPosts,
  };
}

export function UsersManager({
  canCreateAuthUsers,
  initialSearch = '',
  initialUnit = '',
  initialFilter = '',
  initialResetUserId = '',
}: UsersManagerProps) {
  const { language } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [profiles, setProfiles] = useState<ProfileWithDetails[]>([]);
  const [allRanks, setAllRanks] = useState<Rank[]>([]);
  const [activeRanks, setActiveRanks] = useState<Rank[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [dutyPosts, setDutyPosts] = useState<DutyPost[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [unitTypeFilter, setUnitTypeFilter] = useState<UnitTypeFilter>('ALL');
  const [unitFilter, setUnitFilter] = useState(initialUnit || 'ALL');
  const [categoryFilter, setCategoryFilter] = useState<UserCategoryFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sortOrder, setSortOrder] = useState<UserSortOrder>('NAME_ASC');
  const [missingMobileOnly, setMissingMobileOnly] = useState(
    initialFilter.toLowerCase() === 'missing_mobile'
  );
  const [browseAllMode, setBrowseAllMode] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(50);
  const [confirmToggleTarget, setConfirmToggleTarget] =
    useState<ProfileWithDetails | null>(null);
  const autoOpenedResetRef = useRef<string | null>(null);

  // Add / Edit Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<ProfileWithDetails | null>(
    null
  );
  const [pnoNumber, setPnoNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [cugNumber, setCugNumber] = useState('');
  const [rankId, setRankId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [dutyPostCode, setDutyPostCode] = useState('');
  const [dutyPostNote, setDutyPostNote] = useState('');
  const [role, setRole] = useState<UserRole>('APPLICANT');
  const [seatId, setSeatId] = useState('');
  const [password, setPassword] = useState('Ayodhya@2026');
  const [showPassword, setShowPassword] = useState(false);
  const [loginIdType, setLoginIdType] = useState<LoginIdType>('AUTO');
  const [showCustomLogin, setShowCustomLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const createAnotherRef = useRef(false);
  const fullNameInputRef = useRef<HTMLInputElement | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Reset Password Modal state
  const [resetTarget, setResetTarget] = useState<ProfileWithDetails | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  // Bulk CUG Provisioning Modal state
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkPassword, setBulkPassword] = useState('');
  const [showBulkPassword, setShowBulkPassword] = useState(false);
  const [isBulkProvisioning, setIsBulkProvisioning] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkProvisionResult | null>(null);

  // Bulk Excel/CSV Staff Import Modal state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [parsedImportRows, setParsedImportRows] = useState<ParsedImportRow[]>([]);
  const [importPassword, setImportPassword] = useState('Ayodhya@2026');
  const [showImportPassword, setShowImportPassword] = useState(false);
  const [isImportingStaff, setIsImportingStaff] = useState(false);
  const [isStoppingImport, setIsStoppingImport] = useState(false);
  const [importProgress, setImportProgress] = useState<BulkImportProgress | null>(
    null
  );
  const cancelImportRef = useRef(false);

  // 1-Click Transfer Unit Modal state
  const [transferTarget, setTransferTarget] = useState<ProfileWithDetails | null>(null);
  const [transferUnitId, setTransferUnitId] = useState('');
  const [transferSeatId, setTransferSeatId] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);

  // Personnel Leave Profile Drawer state
  const [leaveProfileTarget, setLeaveProfileTarget] =
    useState<ProfileWithDetails | null>(null);

  const unitSelectOptions: SearchableOption[] = useMemo(
    () =>
      units.map((u) => ({
        value: u.id,
        label: u.name_en,
        sublabel: `${u.name_hi} · ${getUnitTypeLabel(u.unit_type, language)}`,
      })),
    [units, language]
  );

  const selectedFormUnit = useMemo(
    () => units.find((u) => u.id === unitId) ?? null,
    [units, unitId]
  );

  const formDutyPostOptions = useMemo(
    () =>
      dutyPosts.filter((dp) =>
        isDutyPostAllowedForUnit(dp, selectedFormUnit?.unit_type ?? null, dutyPostCode || null)
      ),
    [dutyPosts, selectedFormUnit, dutyPostCode]
  );

  const seatSelectOptions: SearchableOption[] = useMemo(
    () =>
      seats.map((s) => ({
        value: s.id,
        label: `${s.seat_code} — ${s.title_en} (L${s.authority_level})`,
        sublabel: s.title_hi,
      })),
    [seats]
  );

  const loadData = useCallback(
    async (manual = false) => {
      if (manual) setIsRefreshing(true);
      try {
        const data = await fetchPersonnelDirectory();
        setLoadError(null);
        setProfiles(data.profiles);
        setAllRanks(data.allRanks);
        setActiveRanks(data.activeRanks);
        setUnits(data.units);
        setSeats(data.seats);
        setDutyPosts(data.dutyPosts);
        if (manual) {
          toast.success(
            language === 'hi'
              ? 'कार्मिक निर्देशिका अपडेट हुई'
              : 'Personnel directory refreshed'
          );
        }
      } catch (err) {
        const msg = getReadableError(err, 'Please try again.');
        setLoadError(msg);
        toast.error('Failed to load personnel directory', msg);
      } finally {
        setIsLoading(false);
        if (manual) setIsRefreshing(false);
      }
    },
    [language, toast]
  );

  useEffect(() => {
    let cancelled = false;
    fetchPersonnelDirectory()
      .then((data) => {
        if (!cancelled) {
          setLoadError(null);
          setProfiles(data.profiles);
          setAllRanks(data.allRanks);
          setActiveRanks(data.activeRanks);
          setUnits(data.units);
          setSeats(data.seats);
          setDutyPosts(data.dutyPosts);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = getReadableError(err, 'Please try again.');
          setLoadError(msg);
          toast.error('Failed to load personnel directory', msg);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  // Keep filter state synced if navigated between /admin/users and /admin/users?search=...
  useEffect(() => {
    queueMicrotask(() => {
      setSearchQuery(initialSearch);
      if (initialUnit === 'SEAT_BASED') {
        setUnitTypeFilter('SEAT_BASED');
        setUnitFilter('ALL');
      } else if (
        initialUnit === 'THANA' ||
        initialUnit === 'OFFICE' ||
        initialUnit === 'PESHI' ||
        initialUnit === 'WING' ||
        initialUnit === 'POLICE_LINE'
      ) {
        setUnitTypeFilter(initialUnit);
        setUnitFilter('ALL');
      } else {
        setUnitTypeFilter('ALL');
        setUnitFilter(initialUnit || 'ALL');
      }
      setCategoryFilter('ALL');
      setStatusFilter('ALL');
      setMissingMobileOnly(initialFilter.toLowerCase() === 'missing_mobile');
      setCurrentPage(1);
    });
  }, [initialSearch, initialUnit, initialFilter]);

  // Auto-open Reset Password modal if deep-linked with ?resetUser=<id>
  useEffect(() => {
    if (isLoading || !initialResetUserId) return;
    if (autoOpenedResetRef.current === initialResetUserId) return;
    const target = profiles.find((p) => p.id === initialResetUserId);
    if (!target) return;
    autoOpenedResetRef.current = initialResetUserId;
    queueMicrotask(() => {
      setResetTarget(target);
      setNewPassword('');
      setShowNewPassword(false);
    });
  }, [isLoading, initialResetUserId, profiles]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    categoryFilter !== 'ALL' ||
    unitTypeFilter !== 'ALL' ||
    unitFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    missingMobileOnly;

  const showDirectoryResults = hasActiveFilters || browseAllMode || Boolean(initialResetUserId);

  function handleClearAllFilters() {
    setSearchQuery('');
    setCategoryFilter('ALL');
    setUnitTypeFilter('ALL');
    setUnitFilter('ALL');
    setStatusFilter('ALL');
    setMissingMobileOnly(false);
    setBrowseAllMode(false);
    setCurrentPage(1);
    if (initialSearch || initialUnit || initialFilter || initialResetUserId) {
      router.replace('/admin/users', { scroll: false });
    }
  }

  const unprovisionedCugSeats = useMemo(
    () =>
      seats.filter(
        (s) =>
          Boolean(s.cug_number && s.cug_number.trim()) &&
          !s.user_id &&
          !s.acting_user_id
      ),
    [seats]
  );

  const directoryStats = useMemo(() => {
    let active = 0;
    let missingMob = 0;
    for (const p of profiles) {
      if (p.is_active) active += 1;
      if (p.is_active && !p.mobile?.trim() && !p.cug_number?.trim()) missingMob += 1;
    }
    return { total: profiles.length, active, missingMob };
  }, [profiles]);

  const matchesBaseFilters = useCallback(
    (p: ProfileWithDetails, q: string) => {
      if (statusFilter === 'ACTIVE' && !p.is_active) return false;
      if (statusFilter === 'INACTIVE' && p.is_active) return false;
      if (
        missingMobileOnly &&
        (Boolean(p.mobile?.trim()) || Boolean(p.cug_number?.trim()))
      ) {
        return false;
      }
      if (!q) return true;
      const heldMatches = (p.held_seats ?? []).some(
        (hs) =>
          hs.seat_code.toLowerCase().includes(q) ||
          hs.title_en.toLowerCase().includes(q) ||
          hs.title_hi.toLowerCase().includes(q)
      );
      return (
        (p.pno_number ?? '').toLowerCase().includes(q) ||
        p.full_name.toLowerCase().includes(q) ||
        (p.mobile ?? '').toLowerCase().includes(q) ||
        (p.cug_number ?? '').toLowerCase().includes(q) ||
        (p.seat?.seat_code ?? '').toLowerCase().includes(q) ||
        (p.seat?.title_en ?? '').toLowerCase().includes(q) ||
        (p.unit?.name_en ?? '').toLowerCase().includes(q) ||
        (p.unit?.name_hi ?? '').toLowerCase().includes(q) ||
        (p.rank?.name_en ?? '').toLowerCase().includes(q) ||
        (p.rank?.code ?? '').toLowerCase().includes(q) ||
        (p.duty_post?.name_en ?? '').toLowerCase().includes(q) ||
        (p.duty_post?.name_hi ?? '').toLowerCase().includes(q) ||
        (p.duty_post_note ?? '').toLowerCase().includes(q) ||
        heldMatches
      );
    },
    [statusFilter, missingMobileOnly]
  );

  const gazettedRankIds = useMemo(
    () => new Set(allRanks.filter((r) => r.is_gazetted).map((r) => r.id)),
    [allRanks]
  );

  const categoryCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<UserCategoryFilter, number> = {
      ALL: 0,
      GO: 0,
      INCHARGE: 0,
      MUNSHI: 0,
      APPLICANT: 0,
      SUPER_ADMIN: 0,
    };
    for (const p of profiles) {
      if (!matchesBaseFilters(p, q)) continue;
      if (!matchesUnitTypeFilter(p, unitTypeFilter)) continue;
      if (unitFilter === 'SEAT_BASED') {
        if (p.unit_id !== null) continue;
      } else if (unitFilter !== 'ALL' && p.unit_id !== unitFilter) {
        continue;
      }
      counts.ALL += 1;
      if (p.role === 'AUTHORITY') {
        if (isGazettedOfficerProfile(p, gazettedRankIds)) counts.GO += 1;
        else counts.INCHARGE += 1;
      } else if (p.role === 'MUNSHI') {
        counts.MUNSHI += 1;
      } else if (p.role === 'APPLICANT') {
        counts.APPLICANT += 1;
      } else if (p.role === 'SUPER_ADMIN') {
        counts.SUPER_ADMIN += 1;
      }
    }
    return counts;
  }, [profiles, searchQuery, matchesBaseFilters, unitTypeFilter, unitFilter, gazettedRankIds]);

  const unitTypeCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<UnitTypeFilter, number> = {
      ALL: 0,
      THANA: 0,
      OFFICE: 0,
      PESHI: 0,
      WING: 0,
      POLICE_LINE: 0,
      SEAT_BASED: 0,
    };
    for (const p of profiles) {
      if (!matchesBaseFilters(p, q)) continue;
      if (!matchesCategoryFilter(p, categoryFilter, gazettedRankIds)) continue;
      counts.ALL += 1;
      if (p.unit_id === null) {
        counts.SEAT_BASED += 1;
      } else if (p.unit?.unit_type) {
        counts[p.unit.unit_type] += 1;
      }
    }
    return counts;
  }, [profiles, searchQuery, matchesBaseFilters, categoryFilter, gazettedRankIds]);

  const groupedUnitsForFilter = useMemo(
    () =>
      (['THANA', 'OFFICE', 'PESHI', 'WING', 'POLICE_LINE'] as const)
        .map((ut) => ({
          unitType: ut,
          items: units.filter((u) => u.unit_type === ut),
        }))
        .filter((g) => g.items.length > 0),
    [units]
  );

  const visibleUnitsForDropdown = useMemo(() => {
    if (unitTypeFilter === 'ALL' || unitTypeFilter === 'SEAT_BASED') return [];
    return units.filter((u) => u.unit_type === unitTypeFilter);
  }, [units, unitTypeFilter]);

  function selectCategoryFilter(nextCat: UserCategoryFilter) {
    setCategoryFilter(nextCat);
    if (
      nextCat !== 'ALL' &&
      unitTypeFilter !== 'ALL' &&
      categoryCounts[nextCat] === 0
    ) {
      setUnitTypeFilter('ALL');
      setUnitFilter('ALL');
    }
    setCurrentPage(1);
  }

  function selectUnitTypeFilter(nextUt: UnitTypeFilter) {
    setUnitTypeFilter(nextUt);
    if (nextUt === 'SEAT_BASED') {
      setUnitFilter('ALL');
    } else if (nextUt !== 'ALL' && unitFilter !== 'ALL') {
      const selected = units.find((u) => u.id === unitFilter);
      if (!selected || selected.unit_type !== nextUt) {
        setUnitFilter('ALL');
      }
    }
    if (
      nextUt !== 'ALL' &&
      categoryFilter !== 'ALL' &&
      unitTypeCounts[nextUt] === 0
    ) {
      setCategoryFilter('ALL');
    }
    setCurrentPage(1);
  }

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = profiles.filter((p) => {
      if (!matchesBaseFilters(p, q)) return false;
      if (!matchesCategoryFilter(p, categoryFilter, gazettedRankIds)) return false;
      if (!matchesUnitTypeFilter(p, unitTypeFilter)) return false;
      if (unitFilter === 'SEAT_BASED') {
        if (p.unit_id !== null) return false;
      } else if (unitFilter !== 'ALL' && p.unit_id !== unitFilter) {
        return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortOrder === 'NAME_ASC') {
      sorted.sort((a, b) => a.full_name.localeCompare(b.full_name));
    } else if (sortOrder === 'RANK') {
      sorted.sort((a, b) =>
        (a.rank?.name_en ?? 'zzz').localeCompare(b.rank?.name_en ?? 'zzz') ||
        a.full_name.localeCompare(b.full_name)
      );
    } else if (sortOrder === 'UNIT') {
      sorted.sort((a, b) =>
        (a.unit?.name_en ?? a.seat?.title_en ?? 'zzz').localeCompare(
          b.unit?.name_en ?? b.seat?.title_en ?? 'zzz'
        ) || a.full_name.localeCompare(b.full_name)
      );
    }
    return sorted;
  }, [
    profiles,
    searchQuery,
    matchesBaseFilters,
    categoryFilter,
    unitTypeFilter,
    unitFilter,
    sortOrder,
    gazettedRankIds,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredProfiles.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedProfiles = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredProfiles.slice(start, start + pageSize);
  }, [filteredProfiles, safePage, pageSize]);

  function openAddModal() {
    createAnotherRef.current = false;
    setEditingProfile(null);
    setPnoNumber('');
    setFullName('');
    setMobile('');
    setCugNumber('');
    setRankId(activeRanks[0]?.id ?? '');
    setUnitId(unitFilter !== 'ALL' && unitFilter !== 'SEAT_BASED' ? unitFilter : '');
    setDutyPostCode('');
    setDutyPostNote('');
    setRole('APPLICANT');
    setSeatId('');
    setPassword('Ayodhya@2026');
    setShowPassword(false);
    setLoginIdType('AUTO');
    setShowCustomLogin(false);
    setEmail('');
    setIsActive(true);
    setIsModalOpen(true);
  }

  function openEditModal(profile: ProfileWithDetails) {
    createAnotherRef.current = false;
    setEditingProfile(profile);
    setPnoNumber(profile.pno_number ?? '');
    setFullName(profile.full_name);
    setMobile(profile.mobile ?? '');
    setCugNumber(profile.cug_number ?? '');
    setRankId(profile.rank_id ?? '');
    setUnitId(profile.unit_id ?? '');
    setDutyPostCode(profile.duty_post_code ?? '');
    setDutyPostNote(profile.duty_post_note ?? '');
    setRole(profile.role);
    setSeatId(profile.seat_id ?? '');
    setPassword('');
    setShowPassword(false);
    setLoginIdType('EMAIL');
    setShowCustomLogin(false);
    setEmail('');
    setIsActive(profile.is_active);
    setIsModalOpen(true);
  }

  const selectedRankObj =
    allRanks.find((r) => r.id === rankId) ?? activeRanks.find((r) => r.id === rankId) ?? null;
  const isGazettedRank = Boolean(
    selectedRankObj?.is_gazetted ||
      ['SSP', 'ADDL_SP', 'ADDL. SP', 'ASP', 'CO', 'DYSP', 'DSP'].includes(
        (selectedRankObj?.code ?? '').trim().toUpperCase()
      ) ||
      /^(SSP|ADDL\.?\s*SP|ASP|CO|DY\.?\s*SP|DSP)\b/i.test(
        (selectedRankObj?.name_en ?? '').trim()
      )
  );
  const isPnoOptional = role === 'AUTHORITY' || isGazettedRank;

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const shouldAddAnother = !editingProfile && createAnotherRef.current;
    createAnotherRef.current = false;

    const trimmedPnoRaw = pnoNumber.trim().toUpperCase();
    const normalizedPno = trimmedPnoRaw ? trimmedPnoRaw : null;
    const trimmedName = fullName.trim();
    const normalizedMobile = mobile.trim() ? normalizeIndianPhone10(mobile) ?? '' : '';
    const normalizedCug = cugNumber.trim() ? normalizeIndianPhone10(cugNumber) ?? '' : '';

    if (!trimmedName) {
      toast.error('Validation error', 'Full Name is required.');
      return;
    }

    if (!isPnoOptional && !normalizedPno) {
      toast.error(
        'Validation error',
        'PNO Number is required for non-gazetted staff.'
      );
      return;
    }

    if (mobile.trim() && !normalizedMobile) {
      toast.error(
        'Invalid mobile number',
        'Please enter a valid 10-digit mobile number.'
      );
      return;
    }

    if (cugNumber.trim() && !normalizedCug) {
      toast.error(
        'Invalid CUG number',
        'Please enter a valid 10-digit official CUG number.'
      );
      return;
    }

    setIsSaving(true);
    try {
      if (editingProfile) {
        if (
          editingProfile.role === 'SUPER_ADMIN' &&
          (role !== 'SUPER_ADMIN' || !isActive)
        ) {
          toast.error(
            'Protected account',
            'SUPER_ADMIN account cannot be deactivated or demoted.'
          );
          setIsSaving(false);
          return;
        }

        const supabase = createClient();
        const nextSeatId =
          editingProfile.role === 'SUPER_ADMIN'
            ? editingProfile.seat_id
            : role === 'AUTHORITY' && seatId
              ? seatId
              : null;

        const nextDutyPostCode = dutyPostCode.trim() || null;
        const nextDutyPostNote =
          nextDutyPostCode && dutyPostNote.trim()
            ? dutyPostNote.trim().slice(0, 120)
            : null;
        const dutyPostChanged =
          (editingProfile.duty_post_code ?? null) !== nextDutyPostCode;
        const touchedSsi =
          nextDutyPostCode === 'SSI' || editingProfile.duty_post_code === 'SSI';

        const { error } = await supabase
          .from('profiles')
          .update({
            pno_number: normalizedPno,
            full_name: trimmedName,
            mobile: normalizedMobile || null,
            cug_number: normalizedCug || null,
            rank_id: rankId || null,
            unit_id: unitId || null,
            duty_post_code: nextDutyPostCode,
            duty_post_note: nextDutyPostNote,
            ...(dutyPostChanged
              ? { duty_post_updated_at: new Date().toISOString() }
              : {}),
            role,
            seat_id: nextSeatId,
            is_active: isActive,
          })
          .eq('id', editingProfile.id);

        if (error) throw error;

        if (touchedSsi) {
          const affectedUnits = Array.from(
            new Set([editingProfile.unit_id, unitId].filter(Boolean) as string[])
          );
          for (const uid of affectedUnits) {
            await supabase.rpc('resync_unit_acting_ssi', { p_unit_id: uid });
          }
        }

        await syncSeatHolderOnProfileChange(
          supabase,
          editingProfile.id,
          editingProfile.seat_id,
          nextSeatId,
          trimmedName,
          normalizedCug || normalizedMobile || null
        );

        const { error: cleanupErr } = await supabase.rpc(
          'admin_sync_profile_cleanup',
          {
            p_profile_id: editingProfile.id,
            p_old_unit_id: editingProfile.unit_id ?? null,
            p_release_other_seats: false,
          }
        );
        if (cleanupErr) throw cleanupErr;

        toast.success(
          'Personnel updated',
          normalizedPno ? `${trimmedName} (${normalizedPno}) saved.` : `${trimmedName} saved.`
        );

        setIsModalOpen(false);
        await loadData();
        return;
      } else {
        const rawLoginId = email.trim();
        let resolvedAuthEmail = '';
        let resolvedCugNumber: string | undefined;
        let resolvedLoginLabel = '';

        if (loginIdType === 'AUTO') {
          const pickedSeat =
            role === 'AUTHORITY' && seatId
              ? seats.find((s) => s.id === seatId) ?? null
              : null;
          const pnoSlug = (normalizedPno ?? '')
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '');
          const seatSlug = (pickedSeat?.seat_code ?? '')
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '');

          if (role === 'AUTHORITY') {
            if (normalizedCug) {
              resolvedCugNumber = normalizedCug;
              resolvedAuthEmail = `${normalizedCug}@cug.ayodhyapolice.in`;
              resolvedLoginLabel = `CUG ${normalizedCug}`;
            } else if (seatSlug) {
              resolvedAuthEmail = `${seatSlug}@seat.ayodhyapolice.in`;
              resolvedLoginLabel = `Seat ${pickedSeat?.seat_code ?? seatSlug}`;
            } else if (pnoSlug) {
              resolvedAuthEmail = `${pnoSlug}@pno.ayodhyapolice.in`;
              resolvedLoginLabel = `PNO ${normalizedPno}`;
            } else {
              toast.error(
                'Login ID required',
                'Select an Authority Seat, enter Official CUG, or enter PNO Number.'
              );
              setIsSaving(false);
              return;
            }
          } else if (pnoSlug) {
            resolvedAuthEmail = `${pnoSlug}@pno.ayodhyapolice.in`;
            resolvedLoginLabel = `PNO ${normalizedPno}`;
          } else if (normalizedCug) {
            resolvedCugNumber = normalizedCug;
            resolvedAuthEmail = `${normalizedCug}@cug.ayodhyapolice.in`;
            resolvedLoginLabel = `CUG ${normalizedCug}`;
          } else {
            toast.error(
              'Valid PNO required',
              'Enter a PNO Number (or choose a Custom Login ID).'
            );
            setIsSaving(false);
            return;
          }
        } else if (loginIdType === 'CUG') {
          const cleanCug = normalizeIndianPhone10(rawLoginId || normalizedCug);
          if (!cleanCug) {
            toast.error(
              'Valid 10-digit CUG required',
              'Enter a valid 10-digit CUG number (e.g. 9454403303).'
            );
            setIsSaving(false);
            return;
          }
          resolvedCugNumber = cleanCug;
          resolvedAuthEmail = `${cleanCug}@cug.ayodhyapolice.in`;
          resolvedLoginLabel = `CUG ${cleanCug}`;
        } else if (loginIdType === 'PNO') {
          const pnoSlug = (rawLoginId || normalizedPno || '')
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '');
          if (!pnoSlug) {
            toast.error('Valid PNO required', 'Enter a valid PNO number.');
            setIsSaving(false);
            return;
          }
          resolvedAuthEmail = `${pnoSlug}@pno.ayodhyapolice.in`;
          resolvedLoginLabel = `PNO ${rawLoginId || normalizedPno || pnoSlug}`;
        } else if (loginIdType === 'OFFICE') {
          const officeSlug = rawLoginId
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '');
          if (!officeSlug) {
            toast.error(
              'Seat / Office Code required',
              'Enter a Seat or Office code (e.g. CO_CITY, ASP_CITY, smartcell).'
            );
            setIsSaving(false);
            return;
          }
          resolvedAuthEmail =
            role === 'AUTHORITY'
              ? `${officeSlug}@seat.ayodhyapolice.in`
              : `${officeSlug}@office.ayodhyapolice.in`;
          resolvedLoginLabel = `Code ${rawLoginId}`;
        } else {
          const lowerEmail = rawLoginId.toLowerCase();
          if (!lowerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowerEmail)) {
            toast.error(
              'Valid email required',
              'Enter a valid email address (e.g. co.city@ayodhyapolice.in).'
            );
            setIsSaving(false);
            return;
          }
          resolvedAuthEmail = lowerEmail;
          resolvedLoginLabel = lowerEmail;
        }

        if (password.length < 6) {
          toast.error(
            'Password required',
            'Temporary password must be at least 6 characters.'
          );
          setIsSaving(false);
          return;
        }

        const res = await fetch('/api/admin/create-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: resolvedAuthEmail,
            password,
            pno_number: normalizedPno,
            full_name: trimmedName,
            mobile: normalizedMobile || undefined,
            cug_number: resolvedCugNumber || normalizedCug || undefined,
            rank_id: rankId || null,
            unit_id: unitId || null,
            duty_post_code: dutyPostCode.trim() || null,
            duty_post_note:
              dutyPostCode.trim() && dutyPostNote.trim()
                ? dutyPostNote.trim().slice(0, 120)
                : null,
            role,
            seat_id: role === 'AUTHORITY' && seatId ? seatId : null,
            is_active: isActive,
          }),
        });

        const result = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(result.error || 'Unable to create user account.');
        }

        toast.success(
          'User account created',
          `${trimmedName} (${resolvedLoginLabel || resolvedAuthEmail}) is ready to sign in.`
        );

        if (shouldAddAnother) {
          setPnoNumber('');
          setFullName('');
          setMobile('');
          setCugNumber('');
          setDutyPostNote('');
          setSeatId('');
          setEmail('');
          await loadData();
          requestAnimationFrame(() => fullNameInputRef.current?.focus());
          return;
        }
      }

      setIsModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(
        'Save failed',
        err instanceof Error ? err.message : 'Please check details and try again.'
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function executeToggleActive(profile: ProfileWithDetails) {
    if (profile.role === 'SUPER_ADMIN') {
      toast.error(
        'Protected account',
        'SUPER_ADMIN account cannot be deactivated.'
      );
      return;
    }

    setTogglingId(profile.id);
    try {
      const supabase = createClient();
      const nextState = !profile.is_active;
      const { error } = await supabase
        .from('profiles')
        .update({ is_active: nextState })
        .eq('id', profile.id);
      if (error) throw error;

      if (!nextState) {
        const { error: cleanupErr } = await supabase.rpc(
          'admin_sync_profile_cleanup',
          {
            p_profile_id: profile.id,
            p_old_unit_id: profile.unit_id ?? null,
            p_release_other_seats: true,
          }
        );
        if (cleanupErr) throw cleanupErr;
      }

      setConfirmToggleTarget(null);
      await loadData();
      toast.success(
        nextState ? 'Account activated' : 'Account deactivated',
        `${profile.full_name} is now ${nextState ? 'Active' : 'Inactive'}.`
      );
    } catch (err) {
      toast.error(
        'Status update failed',
        getReadableError(err, 'Please try again.')
      );
    } finally {
      setTogglingId(null);
    }
  }

  function handleToggleActiveRequest(profile: ProfileWithDetails) {
    if (profile.role === 'SUPER_ADMIN') {
      toast.error(
        'Protected account',
        'SUPER_ADMIN account cannot be deactivated.'
      );
      return;
    }
    if (profile.is_active) {
      setConfirmToggleTarget(profile);
    } else {
      void executeToggleActive(profile);
    }
  }

  function openResetPasswordModal(profile: ProfileWithDetails) {
    setResetTarget(profile);
    setNewPassword('');
    setShowNewPassword(false);
  }

  async function handleResetPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!resetTarget) return;

    if (newPassword.length < 6) {
      toast.error(
        'Password too short',
        'New password must be at least 6 characters.'
      );
      return;
    }

    setIsResettingPassword(true);
    try {
      const res = await fetch('/api/admin/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: resetTarget.id,
          new_password: newPassword,
        }),
      });
      const result = (await res.json()) as {
        error?: string;
        resolvedTicketsCount?: number;
      };
      if (!res.ok) {
        throw new Error(result.error || 'Unable to reset password.');
      }

      const closedCount = Number(result.resolvedTicketsCount ?? 0);
      if (closedCount > 0 && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('ayodhya:refresh-admin-badges'));
      }

      toast.success(
        'Password updated',
        closedCount > 0
          ? `Password reset for ${resetTarget.full_name} (${resetTarget.pno_number || 'Gazetted'}) & ${closedCount} open ticket(s) auto-resolved.`
          : `Password reset for ${resetTarget.full_name} (${resetTarget.pno_number || 'Gazetted'}).`
      );
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      toast.error(
        'Reset failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsResettingPassword(false);
    }
  }

  function openBulkProvisionModal() {
    setBulkPassword('');
    setShowBulkPassword(false);
    setBulkResult(null);
    setIsBulkModalOpen(true);
  }

  async function handleBulkProvisionCug(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (bulkPassword.length < 8) {
      toast.error(
        'Password too short',
        'Temporary default password must be at least 8 characters.'
      );
      return;
    }

    setIsBulkProvisioning(true);
    setBulkResult(null);
    try {
      const res = await fetch('/api/admin/bulk-provision-cug', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultPassword: bulkPassword }),
      });

      const result = (await res.json()) as Partial<BulkProvisionResult> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(result.error || 'Bulk CUG provisioning failed.');
      }

      const normalizedResult: BulkProvisionResult = {
        createdCount: result.createdCount ?? 0,
        skippedCount: result.skippedCount ?? 0,
        failed: Array.isArray(result.failed) ? result.failed : [],
      };
      setBulkResult(normalizedResult);
      await loadData();

      if (normalizedResult.failed.length === 0) {
        toast.success(
          'Bulk CUG provisioning complete',
          `Created ${normalizedResult.createdCount}, Skipped ${normalizedResult.skippedCount}.`
        );
      } else {
        toast.error(
          'Completed with errors',
          `Created ${normalizedResult.createdCount}, Skipped ${normalizedResult.skippedCount}, Failed ${normalizedResult.failed.length}.`
        );
      }
    } catch (err) {
      toast.error(
        'Provisioning failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsBulkProvisioning(false);
    }
  }

  function openImportStaffModal() {
    cancelImportRef.current = false;
    setImportFileName('');
    setParsedImportRows([]);
    setImportPassword('Ayodhya@2026');
    setShowImportPassword(false);
    setIsStoppingImport(false);
    setImportProgress(null);
    setIsImportModalOpen(true);
  }

  async function handleDownloadSampleTemplate() {
    const XLSX = await import('xlsx');
    const sampleData = [
      {
        'PNO Number': '182045678',
        'Full Name': 'Ramesh Kumar Verma',
        Rank: activeRanks[0]?.name_en ?? 'Constable',
        'Unit/Thana Name': units[0]?.name_en ?? 'Kotwali Nagar',
        Mobile: '9876543210',
      },
      {
        'PNO Number': '192087654',
        'Full Name': 'Suresh Singh Yadav',
        Rank: activeRanks[1]?.name_en ?? 'Head Constable',
        'Unit/Thana Name': units[1]?.name_en ?? 'Thana Cantt',
        Mobile: '9876543211',
      },
    ];
    const worksheet = XLSX.utils.json_to_sheet(sampleData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Staff_Import_Template');
    XLSX.writeFile(workbook, 'ayodhya_police_staff_template.xlsx');
  }

  async function handleImportFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportFileName(file.name);
    setImportProgress(null);

    try {
      const XLSX = await import('xlsx');
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!firstSheet) {
        toast.error('Empty spreadsheet', 'No worksheet found in uploaded file.');
        return;
      }

      const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
        defval: '',
      });

      const rankMap = new Map<string, Rank>();
      for (const r of activeRanks) {
        rankMap.set(r.name_en.trim().toLowerCase(), r);
        rankMap.set(r.name_hi.trim().toLowerCase(), r);
        rankMap.set(r.code.trim().toLowerCase(), r);
      }

      const unitMap = new Map<string, Unit>();
      for (const u of units) {
        unitMap.set(u.name_en.trim().toLowerCase(), u);
        unitMap.set(u.name_hi.trim().toLowerCase(), u);
      }

      const parsed: ParsedImportRow[] = rawObjects
        .map((row, index) => {
          const normalizedKeys: Record<string, string> = {};
          for (const [k, v] of Object.entries(row)) {
            normalizedKeys[k.trim().toLowerCase()] = String(v ?? '').trim();
          }

          const pno = (
            normalizedKeys['pno number'] ||
            normalizedKeys['pno'] ||
            normalizedKeys['pno_number'] ||
            ''
          ).toUpperCase();
          const name =
            normalizedKeys['full name'] ||
            normalizedKeys['name'] ||
            normalizedKeys['full_name'] ||
            '';
          const rawRank =
            normalizedKeys['rank'] || normalizedKeys['rank name'] || '';
          const rawUnit =
            normalizedKeys['unit/thana name'] ||
            normalizedKeys['unit/thana'] ||
            normalizedKeys['unit'] ||
            normalizedKeys['thana'] ||
            normalizedKeys['unit name'] ||
            '';
          const rawMobile =
            normalizedKeys['mobile'] || normalizedKeys['mobile number'] || '';
          const mobileDigits = rawMobile.replace(/\D/g, '');
          const cleanMobile =
            mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';
          const mobileError = Boolean(rawMobile.trim() && !cleanMobile);

          const matchedRank = rawRank
            ? rankMap.get(rawRank.trim().toLowerCase()) ?? null
            : null;
          const matchedUnit = rawUnit
            ? unitMap.get(rawUnit.trim().toLowerCase()) ?? null
            : null;

          return {
            rowIndex: index + 2,
            pno_number: pno,
            full_name: name,
            raw_rank: rawRank,
            rank_id: matchedRank?.id ?? null,
            matched_rank_label: matchedRank
              ? `${matchedRank.name_en} (${matchedRank.code})`
              : null,
            raw_unit: rawUnit,
            unit_id: matchedUnit?.id ?? null,
            matched_unit_label: matchedUnit?.name_en ?? null,
            mobile: cleanMobile || rawMobile,
            mobileError,
          };
        })
        .filter((r) => r.pno_number || r.full_name);

      setParsedImportRows(parsed);
      if (parsed.length === 0) {
        toast.error(
          'No valid rows found',
          'Ensure columns match: PNO Number, Full Name, Rank, Unit/Thana Name, Mobile.'
        );
      }
    } catch (err) {
      toast.error(
        'Unable to parse file',
        err instanceof Error ? err.message : 'Please upload a valid .xlsx or .csv file.'
      );
    }
  }

  function handleCancelImport() {
    cancelImportRef.current = true;
    setIsStoppingImport(true);
  }

  async function handleBulkImportSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (parsedImportRows.length === 0) return;

    if (importPassword.length < 6) {
      toast.error(
        'Password too short',
        'Default temporary password must be at least 6 characters.'
      );
      return;
    }

    cancelImportRef.current = false;
    setIsStoppingImport(false);
    setIsImportingStaff(true);

    const total = parsedImportRows.length;
    let processed = 0;
    let createdCount = 0;
    let skippedCount = 0;
    const allFailed: Array<{ pno: string; error: string }> = [];
    let wasCancelled = false;

    setImportProgress({
      total,
      processed: 0,
      createdCount: 0,
      skippedCount: 0,
      failed: [],
      cancelled: false,
      finished: false,
    });

    try {
      for (let offset = 0; offset < total; offset += IMPORT_CHUNK_SIZE) {
        if (cancelImportRef.current) {
          wasCancelled = true;
          break;
        }

        const chunk = parsedImportRows.slice(offset, offset + IMPORT_CHUNK_SIZE);
        const res = await fetch('/api/admin/bulk-import-staff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            defaultPassword: importPassword,
            rows: chunk.map((r) => ({
              pno_number: r.pno_number,
              full_name: r.full_name,
              rank_id: r.rank_id,
              rank_name: r.raw_rank,
              unit_id: r.unit_id,
              unit_name: r.raw_unit,
              mobile: r.mobile,
            })),
          }),
        });

        const result = (await res.json()) as {
          createdCount?: number;
          skippedCount?: number;
          failed?: Array<{ pno?: string; error?: string }>;
          error?: string;
        };

        if (!res.ok) {
          throw new Error(result.error || 'Bulk staff import batch failed.');
        }

        const chunkCreated = result.createdCount ?? 0;
        const chunkSkipped = result.skippedCount ?? 0;
        const chunkFailed = Array.isArray(result.failed)
          ? result.failed.map((item) => ({
              pno: item.pno ?? 'UNKNOWN',
              error: item.error ?? 'Unknown error',
            }))
          : [];

        processed += chunk.length;
        createdCount += chunkCreated;
        skippedCount += chunkSkipped;
        allFailed.push(...chunkFailed);

        setImportProgress({
          total,
          processed,
          createdCount,
          skippedCount,
          failed: [...allFailed],
          cancelled: false,
          finished: false,
        });

        if (cancelImportRef.current) {
          wasCancelled = true;
          break;
        }
      }

      setImportProgress({
        total,
        processed,
        createdCount,
        skippedCount,
        failed: allFailed,
        cancelled: wasCancelled,
        finished: true,
      });

      await loadData();

      if (wasCancelled) {
        toast.info(
          'Import paused / stopped',
          `Processed ${processed} / ${total} · Created ${createdCount} · Skipped ${skippedCount}. You can safely re-run to resume.`
        );
      } else if (allFailed.length === 0) {
        toast.success(
          'Staff import complete',
          `Processed ${processed} / ${total} · Created ${createdCount} · Skipped ${skippedCount}.`
        );
      } else {
        toast.error(
          'Import completed with errors',
          `Created ${createdCount} · Skipped ${skippedCount} · Failed ${allFailed.length}.`
        );
      }
    } catch (err) {
      setImportProgress((prev) =>
        prev
          ? { ...prev, cancelled: wasCancelled, finished: true }
          : null
      );
      toast.error(
        'Bulk import failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsImportingStaff(false);
      setIsStoppingImport(false);
    }
  }

  function openTransferModal(profile: ProfileWithDetails) {
    setTransferTarget(profile);
    setTransferUnitId('');
    setTransferSeatId(profile.seat_id ?? '');
  }

  async function handleTransferUnit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!transferTarget) return;

    if (!transferUnitId) {
      toast.error(
        language === 'hi' ? 'यूनिट चुनना आवश्यक है' : 'Unit required',
        language === 'hi'
          ? 'कृपया गंतव्य यूनिट / थाना चुनें।'
          : 'Please select a destination unit.'
      );
      return;
    }

    if (transferTarget.unit_id && transferUnitId === transferTarget.unit_id) {
      toast.error(
        language === 'hi' ? 'समान यूनिट चयनित' : 'Same unit selected',
        language === 'hi'
          ? 'कृपया वर्तमान यूनिट से भिन्न कोई नया थाना / कार्यालय चुनें।'
          : 'Please choose a destination unit different from the current unit.'
      );
      return;
    }

    setIsTransferring(true);
    try {
      const supabase = createClient();
      const nextSeatId =
        transferTarget.role === 'AUTHORITY' && transferSeatId ? transferSeatId : null;
      const isUnitChanged = transferTarget.unit_id !== transferUnitId;

      const { error } = await supabase
        .from('profiles')
        .update({
          unit_id: transferUnitId,
          seat_id:
            transferTarget.role === 'AUTHORITY'
              ? nextSeatId
              : transferTarget.seat_id,
          ...(isUnitChanged
            ? { duty_post_code: null, duty_post_note: null }
            : {}),
        })
        .eq('id', transferTarget.id);

      if (error) throw error;

      if (transferTarget.role === 'AUTHORITY') {
        await syncSeatHolderOnProfileChange(
          supabase,
          transferTarget.id,
          transferTarget.seat_id,
          nextSeatId
        );
      }

      const { error: cleanupErr } = await supabase.rpc(
        'admin_sync_profile_cleanup',
        {
          p_profile_id: transferTarget.id,
          p_old_unit_id: transferTarget.unit_id ?? null,
          p_release_other_seats: isUnitChanged,
        }
      );
      if (cleanupErr) throw cleanupErr;

      toast.success(
        language === 'hi' ? 'यूनिट स्थानांतरण पूर्ण' : 'Unit transferred',
        `${transferTarget.full_name} (${transferTarget.pno_number || 'Gazetted'}) updated without affecting past leave history.`
      );
      setTransferTarget(null);
      await loadData();
    } catch (err) {
      toast.error(
        'Transfer failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsTransferring(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'उपयोगकर्ता प्रबंधन' : 'User Management'}
            </h1>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            disabled={isRefreshing || isLoading}
            onClick={() => void loadData(true)}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रिफ़्रेश' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={openImportStaffModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0 sm:px-3.5"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            <span className="sm:hidden">
              {language === 'hi' ? 'CSV आयात' : 'Bulk CSV'}
            </span>
            <span className="hidden sm:inline">
              {language === 'hi'
                ? 'स्टाफ Excel / CSV आयात'
                : 'Bulk Import Staff (Excel / CSV)'}
            </span>
          </button>

          <button
            type="button"
            onClick={openBulkProvisionModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0 sm:px-3.5"
          >
            <ShieldCheck className="h-4 w-4 text-[#0F2744]" />
            <span className="sm:hidden">
              {language === 'hi' ? 'CUG खाते' : 'Bulk CUG'}
            </span>
            <span className="hidden sm:inline">
              {language === 'hi'
                ? 'CUG खाते एक साथ बनाएँ'
                : 'Bulk Provision CUG Accounts'}
            </span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-9 sm:min-h-0"
          >
            <Plus className="h-4 w-4" />
            <span>{language === 'hi' ? 'नया उपयोगकर्ता जोड़ें' : 'Add User'}</span>
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder={
                language === 'hi'
                  ? 'पीएनओ, नाम, मोबाइल, सीट या यूनिट खोजें...'
                  : 'Search PNO, Name, Mobile, CUG, Unit, Seat...'
              }
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCurrentPage(1);
                }}
                aria-label={language === 'hi' ? 'खोज साफ़ करें' : 'Clear search'}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter by Unit"
            disabled={unitTypeFilter === 'SEAT_BASED'}
            value={unitFilter}
            onChange={(e) => {
              const val = e.target.value;
              setUnitFilter(val);
              if (val === 'SEAT_BASED') {
                setUnitTypeFilter('SEAT_BASED');
                setUnitFilter('ALL');
              }
              setCurrentPage(1);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 sm:h-9 sm:min-h-0"
          >
            {unitTypeFilter === 'SEAT_BASED' ? (
              <option value="ALL">
                {language === 'hi'
                  ? 'मुख्यालय / सीट आधारित (बिना यूनिट)'
                  : 'HQ / Seat-Based (No Unit)'}
              </option>
            ) : unitTypeFilter !== 'ALL' ? (
              <>
                <option value="ALL">
                  {language === 'hi'
                    ? `सभी ${getUnitTypeLabel(unitTypeFilter, 'hi')} इकाइयाँ`
                    : `All ${getUnitTypeLabel(unitTypeFilter, 'en')} Units`}
                </option>
                {visibleUnitsForDropdown.map((u) => (
                  <option key={u.id} value={u.id}>
                    {language === 'hi' ? u.name_hi : u.name_en}
                  </option>
                ))}
              </>
            ) : (
              <>
                <option value="ALL">
                  {language === 'hi' ? 'सभी इकाइयाँ' : 'All Units'}
                </option>
                <option value="SEAT_BASED">
                  {language === 'hi'
                    ? 'मुख्यालय / सीट आधारित'
                    : 'District HQ / Seat-Based'}
                </option>
                {groupedUnitsForFilter.map((grp) => (
                  <optgroup
                    key={grp.unitType}
                    label={`${getUnitTypeLabel(grp.unitType, language)} (${grp.items.length})`}
                  >
                    {grp.items.map((u) => (
                      <option key={u.id} value={u.id}>
                        {language === 'hi' ? u.name_hi : u.name_en}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </>
            )}
          </select>

          <select
            aria-label="Filter by Status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as StatusFilter);
              setCurrentPage(1);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          >
            <option value="ALL">{language === 'hi' ? 'सभी स्थिति' : 'All Status'}</option>
            <option value="ACTIVE">{language === 'hi' ? 'सक्रिय' : 'Active Only'}</option>
            <option value="INACTIVE">{language === 'hi' ? 'निष्क्रिय' : 'Inactive Only'}</option>
          </select>

          <select
            aria-label="Sort Personnel"
            value={sortOrder}
            onChange={(e) => {
              setSortOrder(e.target.value as UserSortOrder);
              setCurrentPage(1);
            }}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
          >
            <option value="NAME_ASC">{language === 'hi' ? 'नाम (A–Z)' : 'Sort: Name (A–Z)'}</option>
            <option value="UNIT">{language === 'hi' ? 'इकाई के अनुसार' : 'Sort: Unit'}</option>
            <option value="RANK">{language === 'hi' ? 'पद के अनुसार' : 'Sort: Rank'}</option>
            <option value="NEWEST">{language === 'hi' ? 'नवीनतम पहले' : 'Sort: Newest First'}</option>
          </select>
        </div>

        {/* Row 1: User Category / Role Segment Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {language === 'hi' ? 'श्रेणी:' : 'Role:'}
          </span>
          {(
            [
              {
                key: 'ALL' as const,
                labelHi: 'सभी',
                labelEn: 'All',
                activeCls: 'border-[#0F2744] bg-[#0F2744] text-white',
                idleCls: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
              },
              {
                key: 'GO' as const,
                labelHi: 'GOs (राजपत्रित अधिकारी)',
                labelEn: 'GOs (Gazetted)',
                activeCls: 'border-indigo-700 bg-indigo-700 text-white',
                idleCls: 'border-indigo-200 bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100',
              },
              {
                key: 'INCHARGE' as const,
                labelHi: 'SHO / प्रभारी',
                labelEn: 'SHO / Incharge',
                activeCls: 'border-blue-700 bg-blue-700 text-white',
                idleCls: 'border-blue-200 bg-blue-50/70 text-blue-800 hover:bg-blue-100',
              },
              {
                key: 'MUNSHI' as const,
                labelHi: 'GD मुंशी',
                labelEn: 'GD Munshi',
                activeCls: 'border-sky-700 bg-sky-700 text-white',
                idleCls: 'border-sky-200 bg-sky-50/70 text-sky-800 hover:bg-sky-100',
              },
              {
                key: 'APPLICANT' as const,
                labelHi: 'सामान्य कार्मिक',
                labelEn: 'Normal Users',
                activeCls: 'border-emerald-700 bg-emerald-700 text-white',
                idleCls: 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100',
              },
              {
                key: 'SUPER_ADMIN' as const,
                labelHi: 'सुपर एडमिन',
                labelEn: 'Super Admin',
                activeCls: 'border-amber-600 bg-amber-600 text-white',
                idleCls: 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100',
              },
            ]
          ).map((tab) => {
            const active = categoryFilter === tab.key;
            const count = categoryCounts[tab.key];
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => selectCategoryFilter(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active ? tab.activeCls : tab.idleCls
                }`}
              >
                <span>{language === 'hi' ? tab.labelHi : tab.labelEn}</span>
                <span className={active ? 'text-white/85' : 'opacity-75'}>
                  ({count})
                </span>
              </button>
            );
          })}
        </div>

        {/* Row 2: Unit Type Tabs (Thana, Office, Peshi, Wings, Police Line, Seat-Based) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {language === 'hi' ? 'इकाई प्रकार:' : 'Unit:'}
          </span>
          {(
            [
              {
                key: 'ALL' as const,
                labelHi: 'सभी इकाइयाँ',
                labelEn: 'All Units',
                activeCls: 'border-[#0F2744] bg-[#0F2744] text-white',
                idleCls: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
              },
              {
                key: 'THANA' as const,
                labelHi: 'थाना',
                labelEn: 'Thana',
                activeCls: 'border-blue-700 bg-blue-700 text-white',
                idleCls: 'border-blue-200 bg-blue-50/60 text-blue-800 hover:bg-blue-100',
              },
              {
                key: 'OFFICE' as const,
                labelHi: 'ऑफिस / कार्यालय',
                labelEn: 'Office',
                activeCls: 'border-slate-700 bg-slate-700 text-white',
                idleCls: 'border-slate-200 bg-slate-100/80 text-slate-800 hover:bg-slate-200/70',
              },
              {
                key: 'PESHI' as const,
                labelHi: 'पेशी',
                labelEn: 'Peshi',
                activeCls: 'border-violet-700 bg-violet-700 text-white',
                idleCls: 'border-violet-200 bg-violet-50/70 text-violet-800 hover:bg-violet-100',
              },
              {
                key: 'WING' as const,
                labelHi: 'विंग (Traffic/112/Radio/Fire/LIU)',
                labelEn: 'Wings (Traffic/112/Radio/Fire/LIU)',
                activeCls: 'border-emerald-700 bg-emerald-700 text-white',
                idleCls: 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100',
              },
              {
                key: 'POLICE_LINE' as const,
                labelHi: 'पुलिस लाइन',
                labelEn: 'Police Line',
                activeCls: 'border-amber-700 bg-amber-700 text-white',
                idleCls: 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100',
              },
              {
                key: 'SEAT_BASED' as const,
                labelHi: 'मुख्यालय / सीट आधारित',
                labelEn: 'HQ / Seat-Based',
                activeCls: 'border-indigo-700 bg-indigo-700 text-white',
                idleCls: 'border-indigo-200 bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100',
              },
            ]
          ).map((ut) => {
            const active = unitTypeFilter === ut.key;
            const count = unitTypeCounts[ut.key];
            return (
              <button
                key={ut.key}
                type="button"
                onClick={() => selectUnitTypeFilter(ut.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active ? ut.activeCls : ut.idleCls
                }`}
              >
                <span>{language === 'hi' ? ut.labelHi : ut.labelEn}</span>
                <span className={active ? 'text-white/85' : 'opacity-75'}>
                  ({count})
                </span>
              </button>
            );
          })}
        </div>

        {/* Row 3: Quick Utilities & Active Count */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMissingMobileOnly((prev) => !prev);
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                missingMobileOnly
                  ? 'border-amber-500 bg-amber-500 text-white'
                  : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
              }`}
            >
              <span>
                {language === 'hi' ? 'केवल बिना मोबाइल / CUG' : 'Missing Mobile / CUG'}
              </span>
              <span className={missingMobileOnly ? 'text-white/90' : 'text-amber-700'}>
                ({directoryStats.missingMob})
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setBrowseAllMode((prev) => !prev);
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                browseAllMode
                  ? 'border-[#0F2744] bg-[#0F2744] text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>
                {browseAllMode
                  ? language === 'hi'
                    ? 'पूरी सूची खुली है'
                    : 'Browsing Directory'
                  : language === 'hi'
                    ? `सभी देखें (${directoryStats.total})`
                    : `Browse All (${directoryStats.total})`}
              </span>
            </button>
          </div>

          {showDirectoryResults && !isLoading && (
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <span>
                {language === 'hi'
                  ? `परिणाम: ${filteredProfiles.length} / ${profiles.length}`
                  : `Showing ${filteredProfiles.length} of ${profiles.length}`}
              </span>
              {(hasActiveFilters || browseAllMode) && (
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <X className="h-3 w-3" />
                  <span>{language === 'hi' ? 'रीसेट' : 'Reset'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Personnel Table */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={8} />
      ) : loadError && profiles.length === 0 ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कार्मिक निर्देशिका लोड नहीं हो सकी'
              : 'Could Not Load Personnel Directory'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={isRefreshing}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      ) : !showDirectoryResults ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs space-y-5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F2744]/5 text-[#0F2744]">
            <Search className="h-6 w-6" />
          </div>
          <div className="mx-auto max-w-md space-y-1.5">
            <h2 className="text-base font-semibold text-slate-900">
              {language === 'hi'
                ? 'खोजें या ऊपर से श्रेणी / इकाई प्रकार चुनें'
                : 'Search or Pick a Role / Unit Type Filter'}
            </h2>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? `कुल ${directoryStats.total} कार्मिक (${directoryStats.active} सक्रिय)`
                : `${directoryStats.total} personnel (${directoryStats.active} active)`}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => selectCategoryFilter('GO')}
              className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              {language === 'hi'
                ? `GOs / राजपत्रित (${categoryCounts.GO})`
                : `GOs / Gazetted (${categoryCounts.GO})`}
            </button>
            <button
              type="button"
              onClick={() => selectCategoryFilter('INCHARGE')}
              className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
            >
              {language === 'hi'
                ? `SHO / प्रभारी (${categoryCounts.INCHARGE})`
                : `SHO / Incharge (${categoryCounts.INCHARGE})`}
            </button>
            <button
              type="button"
              onClick={() => selectCategoryFilter('MUNSHI')}
              className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100"
            >
              {language === 'hi'
                ? `GD मुंशी (${categoryCounts.MUNSHI})`
                : `GD Munshis (${categoryCounts.MUNSHI})`}
            </button>
            <button
              type="button"
              onClick={() => selectUnitTypeFilter('THANA')}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              {language === 'hi'
                ? `थाना स्टाफ (${unitTypeCounts.THANA})`
                : `Thana Staff (${unitTypeCounts.THANA})`}
            </button>
            <button
              type="button"
              onClick={() => selectUnitTypeFilter('WING')}
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              {language === 'hi'
                ? `विंग्स (${unitTypeCounts.WING})`
                : `Wings (${unitTypeCounts.WING})`}
            </button>
            <button
              type="button"
              onClick={() => {
                setBrowseAllMode(true);
                setCurrentPage(1);
              }}
              className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
            >
              {language === 'hi'
                ? `पूरी निर्देशिका खोलें (${directoryStats.total})`
                : `Browse All Records (${directoryStats.total})`}
            </button>
          </div>
        </div>
      ) : filteredProfiles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {profiles.length === 0
              ? language === 'hi'
                ? 'कोई कार्मिक प्रोफ़ाइल नहीं मिली'
                : 'No personnel profiles found'
              : language === 'hi'
                ? 'फ़िल्टर से मेल खाने वाला कोई कार्मिक नहीं मिला'
                : 'No matching personnel'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearAllFilters}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <X className="h-3.5 w-3.5" />
              <span>{language === 'hi' ? 'फ़िल्टर हटाएँ' : 'Clear Filters'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3 pb-4">
          {/* Mobile Personnel Cards (< 768px) */}
          <div className="space-y-3 md:hidden">
            {paginatedProfiles.map((p) => {
              const isSuperAdminAccount = p.role === 'SUPER_ADMIN';
              const unitLabel = p.unit
                ? language === 'hi'
                  ? p.unit.name_hi
                  : p.unit.name_en
                : p.seat
                  ? language === 'hi'
                    ? p.seat.title_hi
                    : p.seat.title_en
                  : language === 'hi'
                    ? 'मुख्यालय / सीट आधारित'
                    : 'District HQ / Seat-Based';
              return (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setLeaveProfileTarget(p)}
                        className="max-w-full truncate text-left text-sm font-semibold text-slate-900 underline-offset-2 hover:underline"
                      >
                        {p.full_name}
                      </button>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {p.pno_number
                          ? `PNO: ${p.pno_number}`
                          : p.seat?.seat_code
                            ? `SEAT: ${p.seat.seat_code}`
                            : language === 'hi'
                              ? 'राजपत्रित (बिना PNO)'
                              : 'Gazetted (No PNO)'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                          ROLE_BADGE_STYLES[p.role]
                        }`}
                      >
                        {p.role}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isSuperAdminAccount
                            ? 'bg-amber-100 text-amber-800'
                            : p.is_active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {isSuperAdminAccount
                          ? language === 'hi'
                            ? 'सुरक्षित'
                            : 'Protected'
                          : p.is_active
                            ? language === 'hi'
                              ? 'सक्रिय'
                              : 'Active'
                            : language === 'hi'
                              ? 'निष्क्रिय'
                              : 'Inactive'}
                      </span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 space-y-1">
                    <p>
                      {p.rank
                        ? `${language === 'hi' ? p.rank.name_hi : p.rank.name_en} (${p.rank.code})`
                        : '—'}{' '}
                      · {unitLabel}
                    </p>
                    {(p.duty_post || p.duty_post_code) && (
                      <p className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        {p.duty_post
                          ? language === 'hi'
                            ? p.duty_post.name_hi
                            : p.duty_post.name_en
                          : p.duty_post_code}
                        {p.duty_post_note ? ` (${p.duty_post_note})` : ''}
                      </p>
                    )}
                    <p className="font-mono text-[11px] text-slate-500">
                      {p.cug_number ? `CUG: ${p.cug_number}` : ''}
                      {p.cug_number && p.mobile && p.mobile !== p.cug_number ? ' · ' : ''}
                      {p.mobile && p.mobile !== p.cug_number ? `Mob: ${p.mobile}` : !p.cug_number ? p.mobile || '—' : ''}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-2.5">
                    <button
                      type="button"
                      onClick={() => openEditModal(p)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                      <span>{language === 'hi' ? 'संपादित' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openTransferModal(p)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium text-sky-800"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      <span>{language === 'hi' ? 'स्थानान्तरण' : 'Transfer'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canCreateAuthUsers}
                      onClick={() => openResetPasswordModal(p)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 disabled:opacity-50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>{language === 'hi' ? 'पासवर्ड' : 'Password'}</span>
                    </button>
                    {isSuperAdminAccount ? (
                      <button
                        type="button"
                        onClick={() => setLeaveProfileTarget(p)}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#0F2744]/20 bg-[#0F2744]/5 px-2 text-xs font-semibold text-[#0F2744]"
                      >
                        <ClipboardList className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'अवकाश प्रोफ़ाइल' : 'Leave Profile'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={togglingId === p.id}
                        onClick={() => handleToggleActiveRequest(p)}
                        className={`inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border px-2 text-xs font-medium disabled:opacity-50 ${
                          p.is_active
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {togglingId === p.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : p.is_active ? (
                          <UserX className="h-3.5 w-3.5" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {p.is_active
                            ? language === 'hi'
                              ? 'निष्क्रिय'
                              : 'Deactivate'
                            : language === 'hi'
                              ? 'सक्रिय'
                              : 'Activate'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'पीएनओ / आईडी' : 'PNO / ID'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'पूरा नाम' : 'Full Name'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'मोबाइल / CUG' : 'Mobile / CUG'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'पद' : 'Rank'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'इकाई / कार्यक्षेत्र' : 'Unit / Posting'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'भूमिका / सीट' : 'Role / Seat'}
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
                  {paginatedProfiles.map((p) => {
                    const isSuperAdminAccount = p.role === 'SUPER_ADMIN';
                    const heldSeats = p.held_seats ?? [];
                    return (
                      <tr key={p.id} className="transition-colors hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                          <button
                            type="button"
                            onClick={() => setLeaveProfileTarget(p)}
                            title={
                              language === 'hi'
                                ? 'अवकाश प्रोफ़ाइल देखें'
                                : 'View Personnel Leave Profile'
                            }
                            className="rounded px-1 py-0.5 text-left text-[#0F2744] underline-offset-2 hover:bg-slate-100 hover:underline"
                          >
                            {p.pno_number ? (
                              p.pno_number
                            ) : (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                                {p.seat?.seat_code
                                  ? `SEAT: ${p.seat.seat_code}`
                                  : language === 'hi'
                                    ? 'राजपत्रित (बिना PNO)'
                                    : 'Gazetted (No PNO)'}
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          <button
                            type="button"
                            onClick={() => setLeaveProfileTarget(p)}
                            title={
                              language === 'hi'
                                ? 'अवकाश प्रोफ़ाइल देखें'
                                : 'View Personnel Leave Profile'
                            }
                            className="text-left font-medium text-slate-900 underline-offset-2 hover:text-[#0F2744] hover:underline"
                          >
                            {p.full_name}
                          </button>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">
                          {p.cug_number ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1.5">
                                <span>{p.cug_number}</span>
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  CUG
                                </span>
                              </span>
                              {p.mobile && p.mobile !== p.cug_number && (
                                <p className="text-[10px] text-slate-400">
                                  Pers: {p.mobile}
                                </p>
                              )}
                            </div>
                          ) : (
                            p.mobile || '—'
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {p.rank
                            ? `${language === 'hi' ? p.rank.name_hi : p.rank.name_en} (${p.rank.code})`
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {p.unit ? (
                            <Link
                              href={`/admin/units?search=${encodeURIComponent(p.unit.name_en)}`}
                              className="underline-offset-2 hover:text-[#0F2744] hover:underline"
                            >
                              {language === 'hi' ? p.unit.name_hi : p.unit.name_en}
                            </Link>
                          ) : p.seat ? (
                            <span className="text-slate-500">
                              {language === 'hi' ? p.seat.title_hi : p.seat.title_en}
                            </span>
                          ) : (
                            <span className="text-slate-400">
                              {language === 'hi' ? 'मुख्यालय / सीट आधारित' : 'District / Seat'}
                            </span>
                          )}
                          {(p.duty_post || p.duty_post_code) && (
                            <p className="mt-1">
                              <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {p.duty_post
                                  ? language === 'hi'
                                    ? p.duty_post.name_hi
                                    : p.duty_post.name_en
                                  : p.duty_post_code}
                                {p.duty_post_note ? ` · ${p.duty_post_note}` : ''}
                              </span>
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                ROLE_BADGE_STYLES[p.role]
                              }`}
                            >
                              {p.role}
                            </span>
                            {p.role === 'AUTHORITY' && p.seat && (
                              <Link
                                href={`/admin/seats?search=${encodeURIComponent(p.seat.seat_code)}`}
                                className="font-mono text-[11px] text-[#0F2744] underline-offset-2 hover:underline"
                              >
                                {p.seat.seat_code}
                                {heldSeats.length > 1 ? ` (+${heldSeats.length - 1})` : ''}
                              </Link>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {isSuperAdminAccount ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi' ? 'सुरक्षित' : 'Protected'}
                              </span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={togglingId === p.id}
                              onClick={() => handleToggleActiveRequest(p)}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                                p.is_active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              {togglingId === p.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    p.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                                  }`}
                                />
                              )}
                              <span>
                                {p.is_active
                                  ? language === 'hi'
                                    ? 'सक्रिय'
                                    : 'Active'
                                  : language === 'hi'
                                    ? 'निष्क्रिय'
                                    : 'Inactive'}
                              </span>
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setLeaveProfileTarget(p)}
                              title={
                                language === 'hi' ? 'अवकाश प्रोफ़ाइल' : 'Leave Profile'
                              }
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 transition-colors hover:bg-indigo-100"
                            >
                              <ClipboardList className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openTransferModal(p)}
                              title={
                                language === 'hi' ? 'यूनिट बदलें' : 'Transfer Unit'
                              }
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-800 transition-colors hover:bg-sky-100"
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              <span>{language === 'hi' ? 'संपादित' : 'Edit'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!canCreateAuthUsers}
                              onClick={() => openResetPasswordModal(p)}
                              title={
                                canCreateAuthUsers
                                  ? language === 'hi'
                                    ? 'पासवर्ड रीसेट'
                                    : 'Reset password'
                                  : 'Requires SUPABASE_SERVICE_ROLE_KEY'
                              }
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                            {!isSuperAdminAccount && (
                              <button
                                type="button"
                                disabled={togglingId === p.id}
                                onClick={() => handleToggleActiveRequest(p)}
                                title={
                                  p.is_active
                                    ? language === 'hi'
                                      ? 'निष्क्रिय करें'
                                      : 'Deactivate'
                                    : language === 'hi'
                                      ? 'सक्रिय करें'
                                      : 'Activate'
                                }
                                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                                  p.is_active
                                    ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                }`}
                              >
                                {p.is_active ? (
                                  <UserX className="h-3.5 w-3.5" />
                                ) : (
                                  <UserCheck className="h-3.5 w-3.5" />
                                )}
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

          {filteredProfiles.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-2xs">
              <span>
                {language === 'hi' ? (
                  <>
                    दिखाए जा रहे हैं{' '}
                    <strong className="text-slate-900">
                      {(safePage - 1) * pageSize + 1}–
                      {Math.min(safePage * pageSize, filteredProfiles.length)}
                    </strong>{' '}
                    / <strong className="text-slate-900">{filteredProfiles.length}</strong> कार्मिक
                  </>
                ) : (
                  <>
                    Showing{' '}
                    <strong className="text-slate-900">
                      {(safePage - 1) * pageSize + 1}–
                      {Math.min(safePage * pageSize, filteredProfiles.length)}
                    </strong>{' '}
                    of <strong className="text-slate-900">{filteredProfiles.length}</strong>{' '}
                    personnel
                  </>
                )}
              </span>

              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>{language === 'hi' ? 'पिछला' : 'Prev'}</span>
                  </button>
                  <span className="px-2 font-mono text-[11px] font-semibold text-slate-700">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <span>{language === 'hi' ? 'अगला' : 'Next'}</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Personnel Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => !isSaving && setIsModalOpen(false)}
        closeOnBackdrop={false}
        title={
          editingProfile
            ? language === 'hi'
              ? 'कार्मिक प्रोफ़ाइल संपादित करें'
              : 'Edit Personnel Profile'
            : language === 'hi'
              ? 'नया उपयोगकर्ता जोड़ें'
              : 'Add User'
        }
        subtitle={
          editingProfile
            ? editingProfile.pno_number
              ? `Updating PNO ${editingProfile.pno_number}`
              : `Updating ${editingProfile.full_name} (Gazetted)`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {!editingProfile && !canCreateAuthUsers && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Requires server <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code>.
            </span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          {/* 1. Role Selection Cards */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? '1. भूमिका चुनें (Role)' : '1. Select Role'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {ROLE_CARD_META.map((item) => {
                const selected = role === item.role;
                const disabled = editingProfile?.role === 'SUPER_ADMIN';
                return (
                  <button
                    key={item.role}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setRole(item.role);
                      if (item.role !== 'AUTHORITY') {
                        setSeatId('');
                      }
                    }}
                    className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      selected
                        ? 'border-[#0F2744] bg-[#0F2744] text-white shadow-sm'
                        : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <span className="text-xs font-semibold leading-tight">
                      {language === 'hi' ? item.labelHi : item.labelEn}
                    </span>
                    <span
                      className={`mt-0.5 text-[10px] leading-tight ${
                        selected ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      {language === 'hi' ? item.hintHi : item.hintEn}
                    </span>
                  </button>
                );
              })}
            </div>
            {editingProfile?.role === 'SUPER_ADMIN' && (
              <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-700">
                <Lock className="h-3 w-3" />
                <span>Protected: SUPER_ADMIN role cannot be demoted.</span>
              </p>
            )}
          </div>

          {/* 2. Basic Details: Full Name & Rank (2-col, never truncated) */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'पूरा नाम (Full Name)' : 'Full Name'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <input
                ref={fullNameInputRef}
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'अधिकारी / कर्मचारी का नाम'
                    : 'Officer / Personnel Name'
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'पद / रैंक (Rank)' : 'Rank'}
              </label>
              <select
                value={rankId}
                onChange={(e) => setRankId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="">None / Unassigned</option>
                {allRanks
                  .filter((r) => r.is_active || r.id === editingProfile?.rank_id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name_en} ({r.code}){!r.is_active ? ' [Inactive]' : ''}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {/* 3. PNO & Personal Mobile */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'पीएनओ नंबर (PNO Number)' : 'PNO Number'}{' '}
                {isPnoOptional ? (
                  <span className="font-normal normal-case text-slate-500">
                    ({language === 'hi' ? 'वैकल्पिक' : 'Optional'})
                  </span>
                ) : (
                  <span className="text-red-500">*</span>
                )}
              </label>
              <input
                type="text"
                required={!isPnoOptional}
                value={pnoNumber}
                onChange={(e) => setPnoNumber(e.target.value.toUpperCase())}
                placeholder={
                  isPnoOptional
                    ? 'Optional for Gazetted Officers'
                    : 'e.g. 192340567'
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'मोबाइल नंबर' : 'Mobile Number'}
              </label>
              <input
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="10-digit personal mobile"
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          {/* 4. Unit & Work Profile / Section */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'यूनिट / थाना' : 'Unit'}
              </label>
              <SearchableSelect
                value={unitId}
                onChange={(nextUnitId) => {
                  setUnitId(nextUnitId);
                  const nextUnit = units.find((u) => u.id === nextUnitId);
                  if (dutyPostCode) {
                    const dp = dutyPosts.find((p) => p.code === dutyPostCode);
                    if (
                      dp &&
                      nextUnit &&
                      !isDutyPostAllowedForUnit(dp, nextUnit.unit_type)
                    ) {
                      setDutyPostCode('');
                      setDutyPostNote('');
                    }
                  }
                }}
                options={unitSelectOptions}
                placeholder={language === 'hi' ? 'यूनिट चुनें...' : 'Select Unit...'}
                emptyLabel="None / Unassigned"
                searchPlaceholder="Search unit or thana..."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'वर्क प्रोफ़ाइल / कार्य-पद' : 'Work Profile / Section'}
              </label>
              <select
                value={dutyPostCode}
                onChange={(e) => {
                  const nextCode = e.target.value;
                  setDutyPostCode(nextCode);
                  if (!nextCode) setDutyPostNote('');
                }}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="">
                  {language === 'hi' ? '— सामान्य / अचिह्नित —' : '— Unassigned / General —'}
                </option>
                {formDutyPostOptions.map((dp) => (
                  <option key={dp.code} value={dp.code}>
                    {language === 'hi' ? dp.name_hi : dp.name_en}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {Boolean(dutyPostCode) && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'अनुभाग / चौकी विवरण (वैकल्पिक)' : 'Work Profile Note (Optional)'}
              </label>
              <input
                type="text"
                maxLength={120}
                value={dutyPostNote}
                onChange={(e) => setDutyPostNote(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'जैसे चौकी / अनुभाग या बीट का नाम'
                    : 'e.g. Beat, Chowki, Desk or Sub-section'
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          )}

          {/* 5. Officer Seat & Official CUG (Shown prominently for AUTHORITY, or CUG edit fallback) */}
          {role === 'AUTHORITY' ? (
            <div className="space-y-3 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-900">
                {language === 'hi'
                  ? 'अधिकारी पद व CUG विवरण'
                  : 'Authority Seat & Official CUG'}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    {language === 'hi' ? 'अधिकारी पद (सीट)' : 'Seat Assignment'}
                  </label>
                  <SearchableSelect
                    value={seatId}
                    onChange={(nextSeatId) => {
                      setSeatId(nextSeatId);
                      const picked = seats.find((s) => s.id === nextSeatId);
                      if (picked?.cug_number && !cugNumber.trim()) {
                        setCugNumber(picked.cug_number);
                      }
                    }}
                    options={seatSelectOptions}
                    placeholder="Select Authority Seat..."
                    emptyLabel="Unassigned"
                    searchPlaceholder="Search seat code or title..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    {language === 'hi' ? 'आधिकारिक CUG' : 'Official CUG'}
                  </label>
                  <input
                    type="tel"
                    value={cugNumber}
                    onChange={(e) => setCugNumber(e.target.value)}
                    placeholder="10-digit official CUG"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ) : (
            editingProfile &&
            Boolean(cugNumber.trim()) && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                  {language === 'hi' ? 'आधिकारिक CUG' : 'Official CUG'}
                </label>
                <input
                  type="tel"
                  value={cugNumber}
                  onChange={(e) => setCugNumber(e.target.value)}
                  placeholder="10-digit official CUG"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                />
              </div>
            )
          )}

          {/* 6. Password & Auto Login ID (Add Mode Only) */}
          {!editingProfile && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    {language === 'hi' ? 'अस्थायी पासवर्ड (Password)' : 'Temporary Password'}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  {password !== 'Ayodhya@2026' && (
                    <button
                      type="button"
                      onClick={() => setPassword('Ayodhya@2026')}
                      className="text-[11px] font-semibold text-[#0F2744] hover:underline"
                    >
                      Use Ayodhya@2026
                    </button>
                  )}
                </div>
                <div className="relative mt-1.5">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-10 pl-3.5 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'डिफ़ॉल्ट पासवर्ड Ayodhya@2026 भरा है — आवश्यकतानुसार बदल सकते हैं।'
                    : 'Pre-filled with Ayodhya@2026 (editable, min. 6 characters).'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
                <p className="text-xs font-medium text-slate-700">
                  {(() => {
                    if (loginIdType === 'AUTO') {
                      const cleanCug = cugNumber.trim()
                        ? normalizeIndianPhone10(cugNumber)
                        : null;
                      const pickedSeat =
                        role === 'AUTHORITY' && seatId
                          ? seats.find((s) => s.id === seatId)
                          : null;
                      const cleanPno = pnoNumber.trim().toUpperCase();
                      if (role === 'AUTHORITY') {
                        if (cleanCug) return `Login ID (Auto): CUG ${cleanCug}`;
                        if (pickedSeat) return `Login ID (Auto): Seat ${pickedSeat.seat_code}`;
                        if (cleanPno) return `Login ID (Auto): PNO ${cleanPno}`;
                        return language === 'hi'
                          ? 'लॉगिन ID: CUG, सीट कोड या PNO से अपने-आप बनेगा'
                          : 'Login ID: Auto-created from CUG, Seat, or PNO';
                      }
                      if (cleanPno) return `Login ID (Auto): PNO ${cleanPno}`;
                      return language === 'hi'
                        ? 'लॉगिन ID: ऊपर दिए PNO से अपने-आप बनेगा'
                        : 'Login ID: Auto-created from PNO Number';
                    }
                    return `Custom Login ID Mode: ${
                      loginIdType === 'OFFICE' ? 'Seat / Office Code' : loginIdType
                    }`;
                  })()}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowCustomLogin((prev) => {
                      const next = !prev;
                      if (!next) {
                        setLoginIdType('AUTO');
                        setEmail('');
                      }
                      return next;
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#0F2744] hover:bg-slate-200/60"
                >
                  <span>
                    {language === 'hi' ? 'कस्टम लॉगिन ID' : 'Custom Login ID'}
                  </span>
                  {showCustomLogin ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {showCustomLogin && (
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {(
                      [
                        { key: 'AUTO', label: 'Auto' },
                        { key: 'CUG', label: 'CUG Number' },
                        { key: 'OFFICE', label: 'Seat / Office' },
                        { key: 'EMAIL', label: 'Email' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setLoginIdType(opt.key);
                          setEmail('');
                        }}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                          loginIdType === opt.key
                            ? 'border-[#0F2744] bg-[#0F2744] text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {loginIdType !== 'AUTO' && (
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                        {loginIdType === 'CUG'
                          ? '10-Digit CUG Number'
                          : loginIdType === 'OFFICE'
                            ? 'Seat / Office Code'
                            : 'Email Address'}{' '}
                        <span className="text-red-500">*</span>
                      </label>
                      <input
                        type={loginIdType === 'EMAIL' ? 'email' : 'text'}
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          loginIdType === 'CUG'
                            ? 'e.g. 9454403303'
                            : loginIdType === 'OFFICE'
                              ? 'e.g. CO_CITY, smartcell'
                              : 'e.g. co.city@ayodhyapolice.in'
                        }
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 7. Account Active */}
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Account Active</p>
              {editingProfile?.role === 'SUPER_ADMIN' && (
                <p className="text-xs text-slate-500">
                  Protected: SUPER_ADMIN account cannot be deactivated
                </p>
              )}
            </div>
            <input
              type="checkbox"
              checked={editingProfile?.role === 'SUPER_ADMIN' ? true : isActive}
              disabled={editingProfile?.role === 'SUPER_ADMIN'}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0F2744] disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-2.5 pt-2 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="submit"
              disabled={isSaving || (!editingProfile && !canCreateAuthUsers)}
              onClick={() => {
                createAnotherRef.current = false;
              }}
              className="order-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60 sm:order-3"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {editingProfile
                  ? language === 'hi'
                    ? 'परिवर्तन सहेजें'
                    : 'Save Changes'
                  : language === 'hi'
                    ? 'उपयोगकर्ता बनाएँ'
                    : 'Create User'}
              </span>
            </button>
            {!editingProfile && (
              <button
                type="submit"
                disabled={isSaving || !canCreateAuthUsers}
                onClick={() => {
                  createAnotherRef.current = true;
                }}
                className="order-2 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#0F2744]/30 bg-slate-50 px-4 py-2 text-sm font-semibold text-[#0F2744] hover:bg-slate-100 disabled:opacity-60"
              >
                <UserPlus className="h-4 w-4" />
                <span>
                  {language === 'hi' ? 'बनाएँ व अगला जोड़ें' : 'Create & Add Next'}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setIsModalOpen(false)}
              className="order-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:order-1"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => !isResettingPassword && setResetTarget(null)}
        closeOnBackdrop={false}
        title={language === 'hi' ? 'पासवर्ड रीसेट करें' : 'Reset User Password'}
        subtitle={
          resetTarget
            ? `${resetTarget.full_name} (PNO: ${resetTarget.pno_number || 'Gazetted'})`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              New Temporary Password <span className="text-red-500">*</span>
            </label>
            <div className="relative mt-1.5">
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min. 6 characters"
                className="w-full rounded-xl border border-slate-300 py-2 pr-10 pl-3.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
              >
                {showNewPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isResettingPassword}
              onClick={() => setResetTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isResettingPassword}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isResettingPassword && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi' ? 'पासवर्ड अपडेट करें' : 'Update Password'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk Provision CUG Accounts Modal */}
      <Modal
        open={isBulkModalOpen}
        onClose={() => !isBulkProvisioning && setIsBulkModalOpen(false)}
        closeOnBackdrop={false}
        title={
          language === 'hi'
            ? 'CUG खाते एक साथ बनाएँ'
            : 'Bulk Provision CUG Accounts'
        }
        subtitle="Create AUTHORITY logins for unprovisioned CUG seats."
        maxWidthClass="max-w-lg"
      >
        {!canCreateAuthUsers && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Requires server <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code>.
            </span>
          </div>
        )}

        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Unprovisioned CUG Seats Ready
            </span>
            <span className="inline-flex items-center rounded-full bg-[#0F2744] px-2.5 py-0.5 font-mono text-xs font-semibold text-white">
              {unprovisionedCugSeats.length}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500">
            {unprovisionedCugSeats.length > 0
              ? "Links an AUTHORITY account to each seat's official CUG."
              : 'All CUG seats already have linked accounts.'}
          </p>
          <div className="mt-2">
            <Link
              href="/admin/seats?filter=missing_phone"
              className="text-[11px] font-semibold text-[#0F2744] underline-offset-2 hover:underline"
            >
              View seats missing CUG →
            </Link>
          </div>
        </div>

        <form onSubmit={handleBulkProvisionCug} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Temporary Default Password <span className="text-red-500">*</span>
            </label>
            <div className="relative mt-1.5">
              <input
                type={showBulkPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={bulkPassword}
                onChange={(e) => setBulkPassword(e.target.value)}
                placeholder="e.g. Ayodhya@2026 (min. 8 chars)"
                className="w-full rounded-xl border border-slate-300 py-2 pr-10 pl-3.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowBulkPassword((prev) => !prev)}
                aria-label={showBulkPassword ? 'Hide password' : 'Show password'}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
              >
                {showBulkPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {bulkResult && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>Provisioning Result Summary</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-center">
                  <p className="text-[11px] font-medium text-emerald-700">Created</p>
                  <p className="mt-0.5 text-base font-bold text-emerald-900">
                    {bulkResult.createdCount}
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-center">
                  <p className="text-[11px] font-medium text-amber-700">Skipped</p>
                  <p className="mt-0.5 text-base font-bold text-amber-900">
                    {bulkResult.skippedCount}
                  </p>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-center">
                  <p className="text-[11px] font-medium text-rose-700">Errors</p>
                  <p className="mt-0.5 text-base font-bold text-rose-900">
                    {bulkResult.failed.length}
                  </p>
                </div>
              </div>
              {bulkResult.failed.length > 0 && (
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-rose-200 bg-white p-2 text-[11px] text-rose-700">
                  {bulkResult.failed.map((item) => (
                    <p key={item.seat_code}>
                      <span className="font-mono font-semibold">{item.seat_code}</span>:{' '}
                      {item.error}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isBulkProvisioning}
              onClick={() => setIsBulkModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {bulkResult ? 'Close' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={
                isBulkProvisioning ||
                !canCreateAuthUsers ||
                unprovisionedCugSeats.length === 0
              }
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isBulkProvisioning && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi' ? 'CUG खाते बनाएँ' : 'Provision Accounts'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk Import Staff (Excel / CSV) Modal */}
      <Modal
        open={isImportModalOpen}
        onClose={() => !isImportingStaff && setIsImportModalOpen(false)}
        closeOnBackdrop={false}
        title={
          language === 'hi'
            ? 'स्टाफ Excel / CSV बल्क आयात'
            : 'Bulk Import Staff (Excel / CSV)'
        }
        subtitle="Create APPLICANT accounts from .xlsx or .csv"
        maxWidthClass="max-w-4xl"
      >
        {!canCreateAuthUsers && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Requires server <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code>.
            </span>
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-xs font-semibold text-slate-900">
            Columns: <span className="font-mono font-normal text-slate-600">PNO Number, Full Name, Rank, Unit/Thana Name, Mobile</span>
          </p>
          <button
            type="button"
            onClick={handleDownloadSampleTemplate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Download className="h-3.5 w-3.5 text-[#0F2744]" />
            <span>Download Sample Template (.xlsx)</span>
          </button>
        </div>

        <form onSubmit={handleBulkImportSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Upload Excel / CSV File <span className="text-red-500">*</span>
              </label>
              <label className="mt-1.5 flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-700 hover:border-[#0F2744]">
                <span className="truncate">
                  {importFileName || 'Choose .xlsx, .xls, or .csv file...'}
                </span>
                <Upload className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleImportFileChange}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Default Temporary Password <span className="text-red-500">*</span>
              </label>
              <div className="relative mt-1.5">
                <input
                  type={showImportPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={importPassword}
                  onChange={(e) => setImportPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  className="w-full rounded-xl border border-slate-300 py-2 pr-10 pl-3.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowImportPassword((prev) => !prev)}
                  aria-label={showImportPassword ? 'Hide password' : 'Show password'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                >
                  {showImportPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {parsedImportRows.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  Preview ({parsedImportRows.length} rows parsed)
                </span>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-amber-700">
                    Unmatched Rank:{' '}
                    {parsedImportRows.filter((r) => r.raw_rank && !r.rank_id).length}
                  </span>
                  <span className="text-rose-700">
                    Unmatched Unit:{' '}
                    {parsedImportRows.filter((r) => r.raw_unit && !r.unit_id).length}
                  </span>
                </div>
              </div>

              <div className="max-h-60 overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">PNO</th>
                      <th className="px-3 py-2">Full Name</th>
                      <th className="px-3 py-2">Rank Match</th>
                      <th className="px-3 py-2">Unit Match</th>
                      <th className="px-3 py-2">Mobile</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {parsedImportRows.slice(0, 100).map((r) => (
                      <tr key={`${r.rowIndex}-${r.pno_number}`}>
                        <td className="px-3 py-2 font-mono text-slate-400">{r.rowIndex}</td>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                          {r.pno_number || (
                            <span className="text-rose-600">Missing</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-800">
                          {r.full_name || (
                            <span className="text-rose-600">Missing</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {r.matched_rank_label ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                              {r.matched_rank_label}
                            </span>
                          ) : (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                              Unmatched: {r.raw_rank || 'Blank'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {r.matched_unit_label ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                              {r.matched_unit_label}
                            </span>
                          ) : (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-700">
                              Unmatched: {r.raw_unit || 'Blank'}
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2 font-mono ${
                            r.mobileError ? 'text-rose-600' : 'text-slate-600'
                          }`}
                        >
                          {r.mobile || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsedImportRows.length > 100 && (
                <p className="text-[11px] text-slate-500">
                  Previewing first 100 of {parsedImportRows.length} rows.
                </p>
              )}
            </div>
          )}

          {importProgress && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  {isImportingStaff ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#0F2744]" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  )}
                  <span>
                    {isImportingStaff
                      ? isStoppingImport
                        ? 'Stopping...'
                        : 'Importing...'
                      : importProgress.cancelled
                        ? 'Import Paused'
                        : 'Import Complete'}
                  </span>
                </div>
                <span className="font-mono font-bold text-[#0F2744]">
                  {importProgress.total > 0
                    ? Math.round(
                        (importProgress.processed / importProgress.total) * 100
                      )
                    : 0}
                  %
                </span>
              </div>

              {/* Real-time Progress Bar */}
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    importProgress.cancelled
                      ? 'bg-amber-500'
                      : 'bg-[#0F2744]'
                  }`}
                  style={{
                    width: `${
                      importProgress.total > 0
                        ? Math.min(
                            100,
                            (importProgress.processed / importProgress.total) * 100
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>

              {/* Live Counters Line */}
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] font-semibold text-slate-800">
                Processed: {importProgress.processed} / {importProgress.total} | Created:{' '}
                <span className="text-emerald-700">{importProgress.createdCount}</span> |
                Skipped (Already Exists):{' '}
                <span className="text-amber-700">{importProgress.skippedCount}</span> |
                Failed:{' '}
                <span className="text-rose-700">{importProgress.failed.length}</span>
              </div>

              {importProgress.failed.length > 0 && (
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-rose-200 bg-white p-2 text-[11px] text-rose-700">
                  {importProgress.failed.map((item, idx) => (
                    <p key={`${item.pno}-${idx}`}>
                      <span className="font-mono font-semibold">{item.pno}</span>:{' '}
                      {item.error}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2.5 pt-2">
            {isImportingStaff ? (
              <button
                type="button"
                disabled={isStoppingImport}
                onClick={handleCancelImport}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              >
                <StopCircle className="h-4 w-4" />
                <span>
                  {isStoppingImport ? 'Stopping...' : 'Stop / Cancel'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {importProgress?.finished ? 'Close' : 'Cancel'}
              </button>
            )}
            <button
              type="submit"
              disabled={
                isImportingStaff ||
                !canCreateAuthUsers ||
                parsedImportRows.length === 0
              }
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isImportingStaff && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi'
                  ? 'स्टाफ आयात करें'
                  : `Import ${parsedImportRows.length} Staff`}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* 1-Click Transfer Unit Modal */}
      <Modal
        open={Boolean(transferTarget)}
        onClose={() => !isTransferring && setTransferTarget(null)}
        closeOnBackdrop={false}
        title={language === 'hi' ? '1-क्लिक यूनिट स्थानांतरण' : 'Transfer Personnel Unit'}
        subtitle={
          transferTarget
            ? `${transferTarget.full_name} (PNO: ${transferTarget.pno_number || 'Gazetted'})`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleTransferUnit} className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">
              {language === 'hi' ? 'वर्तमान यूनिट:' : 'Current Unit:'}
            </span>{' '}
            {transferTarget?.unit
              ? language === 'hi'
                ? `${transferTarget.unit.name_hi} (${transferTarget.unit.name_en})`
                : transferTarget.unit.name_en
              : language === 'hi'
                ? 'अनिर्धारित'
                : 'Unassigned'}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'गंतव्य यूनिट / थाना' : 'Destination Unit / Thana'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <SearchableSelect
              value={transferUnitId}
              onChange={setTransferUnitId}
              options={unitSelectOptions.filter(
                (opt) => opt.value !== (transferTarget?.unit_id ?? '')
              )}
              allowClear={false}
              placeholder={
                language === 'hi'
                  ? 'गंतव्य यूनिट / थाना चुनें...'
                  : 'Select Destination Unit...'
              }
              searchPlaceholder={
                language === 'hi' ? 'यूनिट या थाना खोजें...' : 'Search unit or thana...'
              }
            />
          </div>

          {transferTarget?.role === 'AUTHORITY' && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'अधिकारी सीट (वैकल्पिक)' : 'Authority Seat (Optional)'}
              </label>
              <SearchableSelect
                value={transferSeatId}
                onChange={setTransferSeatId}
                options={seatSelectOptions}
                placeholder={
                  language === 'hi' ? 'अनिर्धारित रखें / None' : 'Keep Unassigned / None'
                }
                emptyLabel={language === 'hi' ? 'अनिर्धारित' : 'Unassigned'}
                searchPlaceholder={
                  language === 'hi' ? 'सीट कोड या नाम खोजें...' : 'Search seat code or title...'
                }
              />
            </div>
          )}

          <p className="text-[11px] text-slate-500">
            {language === 'hi'
              ? 'पुराने अवकाश रिकॉर्ड में मूल यूनिट रहेगी; सक्रिय डेस्क व बाहरी ड्यूटी हट जाएँगी।'
              : 'Past leave records keep old unit; active desk tags & out-duties clear.'}
          </p>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isTransferring}
              onClick={() => setTransferTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isTransferring || !transferUnitId}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isTransferring && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi' ? 'स्थानांतरित करें' : 'Confirm Transfer'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Personnel Leave Profile Slide-Over Drawer */}
      {leaveProfileTarget && (
        <PersonnelLeaveProfileDrawer
          key={leaveProfileTarget.id}
          profile={leaveProfileTarget}
          seats={seats}
          onClose={() => setLeaveProfileTarget(null)}
        />
      )}

      {/* Confirmation Modal for Account Deactivation */}
      <Modal
        open={Boolean(confirmToggleTarget)}
        onClose={() => !togglingId && setConfirmToggleTarget(null)}
        title={
          language === 'hi'
            ? 'खाता निष्क्रिय करने की पुष्टि'
            : 'Confirm Account Deactivation'
        }
        maxWidthClass="max-w-md"
      >
        {confirmToggleTarget && (
          <div className="space-y-4 text-xs text-slate-700">
            <p>
              {language === 'hi'
                ? `"${confirmToggleTarget.full_name}" को निष्क्रिय करें? लॉगिन बंद होगा और लिंक सीटें, मुंशी डेस्क व बाहरी ड्यूटी हट जाएँगी।`
                : `Deactivate "${confirmToggleTarget.full_name}"? Blocks login and clears linked seats, Munshi desk & active out-duties.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(togglingId)}
                onClick={() => setConfirmToggleTarget(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={Boolean(togglingId)}
                onClick={() => void executeToggleActive(confirmToggleTarget)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 font-semibold text-white hover:bg-rose-700"
              >
                {togglingId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{language === 'hi' ? 'निष्क्रिय करें' : 'Confirm Deactivate'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
