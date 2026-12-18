'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  ChevronRight,
  ClipboardList,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  Phone,
  Play,
  RefreshCw,
  Search,
  Shield,
  Tv,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { UnitDutiesWorkspace } from '@/components/duties/UnitDutiesWorkspace';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import {
  addDaysToYmd,
  downloadCsv,
  formatDisplayDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import { getDutyToneLight, getDutyToneTvDark } from '@/lib/duty-badges';
import {
  resolveUnitCircleInfo,
  type CircleInfo,
} from '@/lib/circle-grouping';
import type {
  DutyPost,
  ExternalDutyDeployment,
  ExternalDutyType,
  LeaveApplication,
  Profile,
  Rank,
  RoutingMatrix,
  Seat,
  Unit,
} from '@/types/database';

type UnitScopeTab = 'THANA' | 'OFFICES' | 'ALL';
type LeaveCountMode = 'OUT' | 'OUT_AND_APPROVED';

type UnitRowSnippet = Pick<
  Unit,
  'id' | 'name_en' | 'name_hi' | 'unit_type' | 'gd_unit_id' | 'is_active'
>;
type RankSnippet = Pick<Rank, 'id' | 'code' | 'name_en' | 'name_hi'>;
type ProfileSnippet = Pick<
  Profile,
  | 'id'
  | 'full_name'
  | 'pno_number'
  | 'rank_id'
  | 'unit_id'
  | 'role'
  | 'is_active'
  | 'duty_post_code'
  | 'duty_post_note'
  | 'mobile'
  | 'cug_number'
>;
type SeatSnippet = Pick<
  Seat,
  | 'id'
  | 'seat_code'
  | 'title_en'
  | 'title_hi'
  | 'authority_level'
  | 'user_id'
  | 'acting_user_id'
  | 'current_officer_name'
>;
type RoutingSnippet = Pick<
  RoutingMatrix,
  'unit_id' | 'level_1_seat_id' | 'level_2_seat_id' | 'level_3_seat_id'
>;
type LeaveSnippet = Pick<
  LeaveApplication,
  | 'id'
  | 'applicant_id'
  | 'unit_id'
  | 'status'
  | 'leave_type'
  | 'start_date'
  | 'end_date'
  | 'current_recommended_days'
  | 'gd_departure_no'
  | 'departed_at'
  | 'return_deadline_at'
>;

interface TvBoardSnapshot {
  units: UnitRowSnippet[];
  ranksById: Record<string, RankSnippet>;
  profilesById: Record<string, ProfileSnippet>;
  allProfiles: ProfileSnippet[];
  seatsById: Record<string, SeatSnippet>;
  l1SeatIdByUnitId: Record<string, string>;
  l2SeatIdByUnitId: Record<string, string>;
  l3SeatIdByUnitId: Record<string, string>;
  leaves: LeaveSnippet[];
  dutyPosts: DutyPost[];
  externalDutyTypes: ExternalDutyType[];
  activeDeployments: ExternalDutyDeployment[];
  syncedAtIso: string;
}

type ShoDutyStatus =
  | 'ON_DUTY'
  | 'ON_LEAVE'
  | 'OVERSTAY'
  | 'APPROVED_READY'
  | 'VACANT'
  | 'OFFICE_DIRECT';

interface UnitBoardRow {
  unit: UnitRowSnippet;
  circle: CircleInfo;
  totalStrength: number;
  shoName: string | null;
  shoRankCode: string | null;
  actingShoName: string | null;
  ssiName: string | null;
  shoStatus: ShoDutyStatus;
  shoLeave: LeaveSnippet | null;
  constCount: number;
  hcCount: number;
  siCount: number;
  inspCount: number;
  otherCount: number;
  totalRankOut: number;
  totalWithShoOut: number;
  overstayCount: number;
  approvedReadyCount: number;
  pctOut: number;
  rjbCount: number;
  yellowCount: number;
  dedicatedCounts: Record<string, number>;
  otherExternalCount: number;
  externalOutTotal: number;
  externalBreakdown: Array<{ code: string; shortLabel: string; tone: string; count: number }>;
  stationDeskPills: Array<{ code: string; shortLabel: string; count: number }>;
  stationDeskPresent: number;
  actualPresent: number;
  pctPresent: number;
  rankStrength: {
    CONST: number;
    HC: number;
    SI: number;
    INSP: number;
    OTHER: number;
  };
}

function formatIstClock(nowMs: number, language: 'en' | 'hi'): {
  time: string;
  date: string;
} {
  const dt = new Date(nowMs);
  const time = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(dt);
  const date = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dt);
  return { time, date };
}

function computeBoardSignature(
  snap: TvBoardSnapshot,
  mode: LeaveCountMode,
  todayYmd: string
): Record<string, string> {
  const counts: Record<string, string> = {};
  const activeByApp: Record<string, LeaveSnippet> = {};
  for (const lv of snap.leaves) {
    activeByApp[lv.applicant_id] = lv;
  }
  const depsByUnit: Record<string, number> = {};
  for (const dep of snap.activeDeployments) {
    depsByUnit[dep.unit_id] = (depsByUnit[dep.unit_id] ?? 0) + 1;
  }

  for (const u of snap.units) {
    const l1Id = snap.l1SeatIdByUnitId[u.id];
    const l1Seat = l1Id ? snap.seatsById[l1Id] : undefined;
    const shoId = l1Seat?.user_id ?? null;
    const actingId = l1Seat?.acting_user_id ?? '';
    const shoLeave = shoId ? activeByApp[shoId] : undefined;
    const shoCounted = Boolean(
      shoLeave &&
        (shoLeave.status === 'DEPARTED' ||
          shoLeave.status === 'OVERSTAY' ||
          (mode === 'OUT_AND_APPROVED' &&
            shoLeave.status === 'APPROVED' &&
            shoLeave.start_date <= todayYmd))
    );
    let unitOut = 0;
    for (const lv of snap.leaves) {
      if (lv.unit_id !== u.id) continue;
      const isCounted =
        lv.status === 'DEPARTED' ||
        lv.status === 'OVERSTAY' ||
        (mode === 'OUT_AND_APPROVED' &&
          lv.status === 'APPROVED' &&
          lv.start_date <= todayYmd);
      if (isCounted) unitOut += 1;
    }
    counts[u.id] = `${unitOut}:${shoCounted ? 1 : 0}:${depsByUnit[u.id] ?? 0}:${actingId}`;
  }
  return counts;
}

async function fetchTvBoardSnapshot(): Promise<TvBoardSnapshot> {
  const supabase = createClient();

  await Promise.allSettled([
    supabase.rpc('flag_overstay_leaves'),
    supabase.rpc('expire_unactioned_leaves'),
  ]);

  const [
    unitsRes,
    ranksRes,
    seatsRes,
    routingRes,
    allProfiles,
    leaves,
    postsRes,
    typesRes,
    activeDeployments,
  ] = await Promise.all([
    supabase
      .from('units')
      .select('id, name_en, name_hi, unit_type, gd_unit_id, is_active')
      .eq('is_active', true)
      .order('unit_type', { ascending: true })
      .order('name_en', { ascending: true })
      .range(0, 999),
    supabase.from('ranks').select('id, code, name_en, name_hi'),
    supabase
      .from('seats')
      .select(
        'id, seat_code, title_en, title_hi, authority_level, user_id, acting_user_id, current_officer_name'
      )
      .range(0, 999),
    supabase
      .from('routing_matrix')
      .select('unit_id, level_1_seat_id, level_2_seat_id, level_3_seat_id')
      .range(0, 999),
    fetchAllRange<ProfileSnippet>((from, to) =>
      supabase
        .from('profiles')
        .select(
          'id, full_name, pno_number, rank_id, unit_id, role, is_active, duty_post_code, duty_post_note, mobile, cug_number'
        )
        .eq('is_active', true)
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRange<LeaveSnippet>((from, to) =>
      supabase
        .from('leave_applications')
        .select(
          'id, applicant_id, unit_id, status, leave_type, start_date, end_date, current_recommended_days, gd_departure_no, departed_at, return_deadline_at'
        )
        .in('status', ['APPROVED', 'DEPARTED', 'OVERSTAY'])
        .order('start_date', { ascending: true })
        .range(from, to)
    ),
    supabase
      .from('duty_posts')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
    supabase
      .from('external_duty_types')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
    fetchAllRange<ExternalDutyDeployment>((from, to) =>
      supabase
        .from('external_duty_deployments')
        .select('*')
        .eq('status', 'ACTIVE')
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (ranksRes.error) throw ranksRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (routingRes.error) throw routingRes.error;
  if (postsRes.error) throw postsRes.error;
  if (typesRes.error) throw typesRes.error;

  const ranksById: Record<string, RankSnippet> = {};
  for (const r of (ranksRes.data ?? []) as RankSnippet[]) {
    ranksById[r.id] = r;
  }

  const profilesById: Record<string, ProfileSnippet> = {};
  for (const p of allProfiles) {
    profilesById[p.id] = p;
  }

  const seatsById: Record<string, SeatSnippet> = {};
  for (const s of (seatsRes.data ?? []) as SeatSnippet[]) {
    seatsById[s.id] = s;
  }

  const l1SeatIdByUnitId: Record<string, string> = {};
  const l2SeatIdByUnitId: Record<string, string> = {};
  const l3SeatIdByUnitId: Record<string, string> = {};
  for (const rm of (routingRes.data ?? []) as RoutingSnippet[]) {
    if (rm.level_1_seat_id) {
      l1SeatIdByUnitId[rm.unit_id] = rm.level_1_seat_id;
    }
    if (rm.level_2_seat_id) {
      l2SeatIdByUnitId[rm.unit_id] = rm.level_2_seat_id;
    }
    if (rm.level_3_seat_id) {
      l3SeatIdByUnitId[rm.unit_id] = rm.level_3_seat_id;
    }
  }

  return {
    units: (unitsRes.data ?? []) as UnitRowSnippet[],
    ranksById,
    profilesById,
    allProfiles,
    seatsById,
    l1SeatIdByUnitId,
    l2SeatIdByUnitId,
    l3SeatIdByUnitId,
    leaves,
    dutyPosts: (postsRes.data ?? []) as DutyPost[],
    externalDutyTypes: (typesRes.data ?? []) as ExternalDutyType[],
    activeDeployments,
    syncedAtIso: new Date().toISOString(),
  };
}

export interface ForceStrengthBoardViewProps {
  initialTab?: string;
  initialCircle?: string;
  initialSearch?: string;
}

function parseUnitScopeTab(val?: string, hasSearch?: boolean): UnitScopeTab {
  const upper = (val ?? '').trim().toUpperCase();
  if (upper === 'THANA' || upper === 'OFFICES' || upper === 'ALL') {
    return upper;
  }
  return hasSearch ? 'ALL' : 'THANA';
}

export function ForceStrengthBoardView({
  initialTab,
  initialCircle,
  initialSearch,
}: ForceStrengthBoardViewProps = {}) {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const isSuperAdmin = profile?.role === 'SUPER_ADMIN';

  const [snapshot, setSnapshot] = useState<TvBoardSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [unitTab, setUnitTab] = useState<UnitScopeTab>(() =>
    parseUnitScopeTab(initialTab, Boolean(initialSearch?.trim()))
  );
  const [circleFilter, setCircleFilter] = useState<string>(initialCircle || 'ALL');
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [countMode, setCountMode] = useState<LeaveCountMode>('OUT');
  const [isTvFullscreen, setIsTvFullscreen] = useState(false);
  const [autoCycle, setAutoCycle] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [realtimeLive, setRealtimeLive] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [changedUnitIds, setChangedUnitIds] = useState<Record<string, boolean>>({});
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [dutyManagerState, setDutyManagerState] = useState<{
    open: boolean;
    unitId?: string;
  }>({ open: false });
  const [profileDrawerTarget, setProfileDrawerTarget] =
    useState<DrawerPersonnelProfile | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      if (initialTab !== undefined || initialSearch !== undefined) {
        setUnitTab(
          parseUnitScopeTab(initialTab, Boolean((initialSearch ?? '').trim()))
        );
      }
      if (initialCircle !== undefined) setCircleFilter(initialCircle || 'ALL');
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
    });
  }, [initialTab, initialCircle, initialSearch]);

  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const prevRowSignatureRef = useRef<Record<string, string>>({});
  const lastYmdRef = useRef<string>(getTodayIstYmd());
  const tvFullscreenRef = useRef(false);
  const selectedUnitIdRef = useRef<string | null>(null);
  const wasNativeFsRef = useRef(false);

  useEffect(() => {
    tvFullscreenRef.current = isTvFullscreen;
  }, [isTvFullscreen]);

  useEffect(() => {
    selectedUnitIdRef.current = selectedUnitId;
  }, [selectedUnitId]);

  const countModeRef = useRef(countMode);
  useEffect(() => {
    countModeRef.current = countMode;
  }, [countMode]);

  const syncBoardRef = useRef<
    ((source: 'initial' | 'manual' | 'realtime' | 'interval') => Promise<void>) | null
  >(null);

  const syncBoard = useCallback(
    async (source: 'initial' | 'manual' | 'realtime' | 'interval') => {
      if (inFlightRef.current) {
        pendingRef.current = true;
        return;
      }
      inFlightRef.current = true;
      if (source === 'manual') {
        setIsRefreshing(true);
      }

      try {
        const nextSnap = await fetchTvBoardSnapshot();
        const todayYmd = getTodayIstYmd();
        lastYmdRef.current = todayYmd;

        const nextSig = computeBoardSignature(nextSnap, countModeRef.current, todayYmd);
        const prevSig = prevRowSignatureRef.current;
        if (Object.keys(prevSig).length > 0) {
          const changed: Record<string, boolean> = {};
          for (const [uid, sig] of Object.entries(nextSig)) {
            if (prevSig[uid] && prevSig[uid] !== sig) {
              changed[uid] = true;
            }
          }
          if (Object.keys(changed).length > 0) {
            setChangedUnitIds(changed);
            if (flashTimerRef.current) {
              window.clearTimeout(flashTimerRef.current);
            }
            flashTimerRef.current = window.setTimeout(() => {
              setChangedUnitIds({});
            }, 8000);
          }
        }
        prevRowSignatureRef.current = nextSig;

        setLoadError(null);
        setSnapshot(nextSnap);
        setNowMs(Date.now());
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to load TV board data.';
        setLoadError(msg);
        if (source === 'manual') {
          toast.error('TV Board refresh failed', msg);
        }
      } finally {
        inFlightRef.current = false;
        setIsLoading(false);
        if (source === 'manual') {
          setIsRefreshing(false);
        }
        if (pendingRef.current) {
          pendingRef.current = false;
          window.setTimeout(() => {
            void syncBoardRef.current?.('realtime');
          }, 300);
        }
      }
    },
    [toast]
  );

  useEffect(() => {
    syncBoardRef.current = syncBoard;
  }, [syncBoard]);

  // Initial load + Realtime subscription + 60s safety refresh
  useEffect(() => {
    let isMounted = true;
    inFlightRef.current = true;

    fetchTvBoardSnapshot()
      .then((nextSnap) => {
        if (!isMounted) return;
        const todayYmd = getTodayIstYmd();
        lastYmdRef.current = todayYmd;
        prevRowSignatureRef.current = computeBoardSignature(
          nextSnap,
          countModeRef.current,
          todayYmd
        );
        setLoadError(null);
        setSnapshot(nextSnap);
        setNowMs(Date.now());
      })
      .catch((err) => {
        if (!isMounted) return;
        const msg =
          err instanceof Error ? err.message : 'Unable to load TV board data.';
        setLoadError(msg);
      })
      .finally(() => {
        inFlightRef.current = false;
        if (isMounted) {
          setIsLoading(false);
          if (pendingRef.current) {
            pendingRef.current = false;
            window.setTimeout(() => {
              void syncBoardRef.current?.('realtime');
            }, 300);
          }
        }
      });

    const queueRealtimeSync = () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void syncBoard('realtime');
      }, 1200);
    };

    const supabase = createClient();
    const channel = supabase
      .channel('ssp-tv-command-board-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'leave_applications' },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'external_duty_deployments' },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'seats' },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'duty_posts' },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'external_duty_types' },
        queueRealtimeSync
      )
      .subscribe((status) => {
        if (isMounted) {
          setRealtimeLive(status === 'SUBSCRIBED');
        }
      });

    const safetyInterval = window.setInterval(() => {
      if (tvFullscreenRef.current || document.visibilityState !== 'hidden') {
        void syncBoard('interval');
      }
    }, 60_000);

    return () => {
      isMounted = false;
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      window.clearInterval(safetyInterval);
      void supabase.removeChannel(channel);
    };
  }, [syncBoard]);

  // 1-second live IST clock + midnight date rollover auto-sync
  useEffect(() => {
    const clockTimer = window.setInterval(() => {
      const ts = Date.now();
      setNowMs(ts);
      const currentYmd = getTodayIstYmd();
      if (currentYmd !== lastYmdRef.current) {
        lastYmdRef.current = currentYmd;
        void syncBoard('interval');
      }
    }, 1000);
    return () => window.clearInterval(clockTimer);
  }, [syncBoard]);

  // Sync browser Fullscreen state on Esc
  useEffect(() => {
    function onFsChange() {
      if (document.fullscreenElement) {
        wasNativeFsRef.current = true;
      } else if (wasNativeFsRef.current && tvFullscreenRef.current) {
        wasNativeFsRef.current = false;
        setIsTvFullscreen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === 'Escape' &&
        tvFullscreenRef.current &&
        !selectedUnitIdRef.current
      ) {
        wasNativeFsRef.current = false;
        setIsTvFullscreen(false);
      }
    }
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  async function toggleTvFullscreen() {
    if (!isTvFullscreen) {
      setIsTvFullscreen(true);
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
          wasNativeFsRef.current = Boolean(document.fullscreenElement);
        }
      } catch {
        // Fallback overlay fullscreen works even when browser blocks requestFullscreen
        wasNativeFsRef.current = false;
      }
    } else {
      wasNativeFsRef.current = false;
      setIsTvFullscreen(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore
      }
    }
  }

  const todayYmd = getTodayIstYmd();
  const tomorrowYmd = addDaysToYmd(todayYmd, 1);

  const circleOptions = useMemo(() => {
    if (!snapshot) return [];
    const seen = new Map<string, CircleInfo>();
    for (const u of snapshot.units) {
      if (unitTab === 'THANA' && u.unit_type !== 'THANA') continue;
      if (unitTab === 'OFFICES' && u.unit_type === 'THANA') continue;
      const c = resolveUnitCircleInfo(
        u.id,
        u.unit_type,
        snapshot.l2SeatIdByUnitId,
        snapshot.seatsById,
        snapshot.profilesById
      );
      if (!seen.has(c.circleKey)) seen.set(c.circleKey, c);
    }
    return Array.from(seen.values()).sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.titleEn.localeCompare(b.titleEn);
    });
  }, [snapshot, unitTab]);

  const dedicatedDutyTypes = useMemo(() => {
    if (!snapshot) return [] as ExternalDutyType[];
    return snapshot.externalDutyTypes.filter((dt) => dt.show_dedicated_tv_col);
  }, [snapshot]);

  const boardRows: UnitBoardRow[] = useMemo(() => {
    if (!snapshot) return [];

    const staffByUnit: Record<string, ProfileSnippet[]> = {};
    for (const p of snapshot.allProfiles) {
      if (!p.unit_id) continue;
      if (!staffByUnit[p.unit_id]) staffByUnit[p.unit_id] = [];
      staffByUnit[p.unit_id].push(p);
    }

    const leaveByApplicant: Record<string, LeaveSnippet> = {};
    const leavesByUnit: Record<string, LeaveSnippet[]> = {};
    for (const lv of snapshot.leaves) {
      leaveByApplicant[lv.applicant_id] = lv;
      if (!leavesByUnit[lv.unit_id]) leavesByUnit[lv.unit_id] = [];
      leavesByUnit[lv.unit_id].push(lv);
    }

    const activeDepsByUnit: Record<string, ExternalDutyDeployment[]> = {};
    const activeDepByPerson: Record<string, ExternalDutyDeployment> = {};
    for (const dep of snapshot.activeDeployments) {
      activeDepByPerson[dep.personnel_id] = dep;
      if (!activeDepsByUnit[dep.unit_id]) activeDepsByUnit[dep.unit_id] = [];
      activeDepsByUnit[dep.unit_id].push(dep);
    }

    const dutyTypesByCode: Record<string, ExternalDutyType> = {};
    for (const dt of snapshot.externalDutyTypes) {
      dutyTypesByCode[dt.code] = dt;
    }
    const dedicatedCodes = new Set(dedicatedDutyTypes.map((dt) => dt.code));

    const stationDeskDefs = snapshot.dutyPosts.filter(
      (dp) => dp.is_station_desk && dp.code !== 'THANA_PRABHARI'
    );

    const q = searchQuery.trim().toLowerCase();
    const filteredUnits = snapshot.units.filter((u) => {
      if (unitTab === 'THANA' && u.unit_type !== 'THANA') return false;
      if (unitTab === 'OFFICES' && u.unit_type === 'THANA') return false;
      const c = resolveUnitCircleInfo(
        u.id,
        u.unit_type,
        snapshot.l2SeatIdByUnitId,
        snapshot.seatsById,
        snapshot.profilesById
      );
      if (circleFilter !== 'ALL' && c.circleKey !== circleFilter) return false;
      if (!q) return true;
      return `${u.name_en} ${u.name_hi} ${u.unit_type} ${c.titleEn} ${c.titleHi} ${
        c.coName ?? ''
      }`
        .toLowerCase()
        .includes(q);
    });

    const mapped = filteredUnits.map((unit) => {
      const circle = resolveUnitCircleInfo(
        unit.id,
        unit.unit_type,
        snapshot.l2SeatIdByUnitId,
        snapshot.seatsById,
        snapshot.profilesById
      );
      const unitStaff = staffByUnit[unit.id] ?? [];
      const rankStrength = { CONST: 0, HC: 0, SI: 0, INSP: 0, OTHER: 0 };
      for (const s of unitStaff) {
        const code = s.rank_id ? snapshot.ranksById[s.rank_id]?.code : null;
        if (code === 'CONST') rankStrength.CONST += 1;
        else if (code === 'HC') rankStrength.HC += 1;
        else if (code === 'SI') rankStrength.SI += 1;
        else if (code === 'INSP') rankStrength.INSP += 1;
        else rankStrength.OTHER += 1;
      }

      const l1SeatId = snapshot.l1SeatIdByUnitId[unit.id];
      const l1Seat = l1SeatId ? snapshot.seatsById[l1SeatId] : undefined;
      const l2SeatId = snapshot.l2SeatIdByUnitId[unit.id];
      const l3SeatId = snapshot.l3SeatIdByUnitId[unit.id];
      const officeHeadSeat =
        (l2SeatId ? snapshot.seatsById[l2SeatId] : undefined) ??
        (l3SeatId ? snapshot.seatsById[l3SeatId] : undefined);

      const isOfficeDirect = unit.unit_type !== 'THANA' && !l1Seat;

      const shoUserId = l1Seat?.user_id ?? null;
      const actingUserId = l1Seat?.acting_user_id ?? null;
      const shoProfile = shoUserId ? snapshot.profilesById[shoUserId] : undefined;
      const actingProfile = actingUserId
        ? snapshot.profilesById[actingUserId]
        : undefined;

      const officeHeadProfile = officeHeadSeat?.user_id
        ? snapshot.profilesById[officeHeadSeat.user_id]
        : undefined;
      const officeHeadName =
        officeHeadProfile?.full_name ??
        officeHeadSeat?.current_officer_name ??
        officeHeadSeat?.title_en ??
        null;

      const shoName = isOfficeDirect
        ? officeHeadName
        : shoProfile?.full_name ?? l1Seat?.current_officer_name ?? null;
      const shoRankCode =
        shoProfile?.rank_id
          ? snapshot.ranksById[shoProfile.rank_id]?.code ?? null
          : null;
      const ssiMember = unitStaff.find((m) => {
        if (m.duty_post_code !== 'SSI' || m.id === shoUserId) return false;
        const ssiLv = leaveByApplicant[m.id];
        if (ssiLv?.status === 'DEPARTED' || ssiLv?.status === 'OVERSTAY') {
          return false;
        }
        if (activeDepByPerson[m.id]) return false;
        return true;
      });
      const ssiName = ssiMember?.full_name ?? null;
      const actingShoName = actingProfile?.full_name ?? null;
      const shoLeave = !isOfficeDirect && shoUserId ? leaveByApplicant[shoUserId] ?? null : null;

      let shoStatus: ShoDutyStatus = 'ON_DUTY';
      let shoCountedAsOut = false;

      if (isOfficeDirect) {
        shoStatus = 'OFFICE_DIRECT';
      } else if (!shoUserId && !actingUserId && !l1Seat?.current_officer_name) {
        shoStatus = 'VACANT';
      } else if (shoLeave?.status === 'OVERSTAY') {
        shoStatus = 'OVERSTAY';
        shoCountedAsOut = true;
      } else if (shoLeave?.status === 'DEPARTED') {
        shoStatus = 'ON_LEAVE';
        shoCountedAsOut = true;
      } else if (
        shoLeave?.status === 'APPROVED' &&
        countMode === 'OUT_AND_APPROVED' &&
        shoLeave.start_date <= todayYmd
      ) {
        shoStatus = 'ON_LEAVE';
        shoCountedAsOut = true;
      } else if (
        shoLeave?.status === 'APPROVED' &&
        shoLeave.start_date <= tomorrowYmd
      ) {
        shoStatus = 'APPROVED_READY';
      }

      let constCount = 0;
      let hcCount = 0;
      let siCount = 0;
      let inspCount = 0;
      let otherCount = 0;
      let overstayCount = shoStatus === 'OVERSTAY' ? 1 : 0;
      let approvedReadyCount = shoStatus === 'APPROVED_READY' ? 1 : 0;

      const unitLeaveOutIds = new Set<string>();
      if (shoCountedAsOut && shoUserId) {
        unitLeaveOutIds.add(shoUserId);
      }

      const unitLeaves = leavesByUnit[unit.id] ?? [];
      for (const lv of unitLeaves) {
        const isShoApplicant = Boolean(
          !isOfficeDirect && shoUserId && lv.applicant_id === shoUserId
        );
        if (isShoApplicant) {
          // Thana Prabhari status & overstay/ready are tracked separately above
          continue;
        }

        if (lv.status === 'APPROVED' && lv.start_date <= tomorrowYmd) {
          approvedReadyCount += 1;
        }

        const countedInBoard =
          lv.status === 'DEPARTED' ||
          lv.status === 'OVERSTAY' ||
          (countMode === 'OUT_AND_APPROVED' &&
            lv.status === 'APPROVED' &&
            lv.start_date <= todayYmd);

        if (!countedInBoard) continue;

        unitLeaveOutIds.add(lv.applicant_id);
        if (lv.status === 'OVERSTAY') {
          overstayCount += 1;
        }

        const person = snapshot.profilesById[lv.applicant_id];
        const rankCode = person?.rank_id
          ? snapshot.ranksById[person.rank_id]?.code ?? 'OTHER'
          : 'OTHER';

        if (rankCode === 'CONST') constCount += 1;
        else if (rankCode === 'HC') hcCount += 1;
        else if (rankCode === 'SI') siCount += 1;
        else if (rankCode === 'INSP') inspCount += 1;
        else otherCount += 1;
      }

      // External deployments (skip anyone simultaneously counted on leave)
      const unitDeps = (activeDepsByUnit[unit.id] ?? []).filter(
        (d) => !unitLeaveOutIds.has(d.personnel_id)
      );
      const depCountByType: Record<string, number> = {};
      for (const d of unitDeps) {
        depCountByType[d.duty_type_code] = (depCountByType[d.duty_type_code] ?? 0) + 1;
      }
      const rjbCount = depCountByType['RJB_DUTY'] ?? 0;
      const yellowCount = depCountByType['YELLOW_ZONE'] ?? 0;
      const externalOutTotal = unitDeps.length;
      const dedicatedCounts: Record<string, number> = {};
      for (const dt of dedicatedDutyTypes) {
        dedicatedCounts[dt.code] = depCountByType[dt.code] ?? 0;
      }

      const externalBreakdown = Object.entries(depCountByType)
        .filter(([code]) => !dedicatedCodes.has(code))
        .map(([code, count]) => ({
          code,
          shortLabel: dutyTypesByCode[code]?.short_label ?? code,
          tone: dutyTypesByCode[code]?.badge_tone ?? 'indigo',
          count,
        }));
      const otherExternalCount = externalBreakdown.reduce(
        (acc, item) => acc + item.count,
        0
      );

      // Count stationary station desk posts among physically present staff
      // Auto-treat an active Own-GD Munshi without explicit duty_post_code as GD_OFFICE
      const deskCountByCode: Record<string, number> = {};
      for (const m of unitStaff) {
        if (unitLeaveOutIds.has(m.id)) continue;
        if (activeDepByPerson[m.id]) continue;
        const effectivePost =
          m.duty_post_code ||
          (m.role === 'MUNSHI' && !unit.gd_unit_id ? 'GD_OFFICE' : null);
        if (effectivePost) {
          deskCountByCode[effectivePost] =
            (deskCountByCode[effectivePost] ?? 0) + 1;
        }
      }
      const stationDeskPills = stationDeskDefs
        .map((dp) => ({
          code: dp.code,
          shortLabel: dp.short_label,
          count: deskCountByCode[dp.code] ?? 0,
        }))
        .filter((p) => p.count > 0);
      const stationDeskPresent = stationDeskPills.reduce(
        (acc, p) => acc + p.count,
        0
      );

      const totalRankOut = constCount + hcCount + siCount + inspCount + otherCount;
      const totalWithShoOut = totalRankOut + (shoCountedAsOut ? 1 : 0);
      const totalStrength = unitStaff.length;
      const pctOut =
        totalStrength > 0 ? Math.round((totalWithShoOut / totalStrength) * 100) : 0;
      const actualPresent = Math.max(
        0,
        totalStrength - totalWithShoOut - externalOutTotal
      );
      const pctPresent =
        totalStrength > 0 ? Math.round((actualPresent / totalStrength) * 100) : 0;

      return {
        unit,
        circle,
        totalStrength,
        shoName,
        shoRankCode,
        actingShoName,
        ssiName,
        shoStatus,
        shoLeave,
        constCount,
        hcCount,
        siCount,
        inspCount,
        otherCount,
        totalRankOut,
        totalWithShoOut,
        overstayCount,
        approvedReadyCount,
        pctOut,
        rjbCount,
        yellowCount,
        dedicatedCounts,
        otherExternalCount,
        externalOutTotal,
        externalBreakdown,
        stationDeskPills,
        stationDeskPresent,
        actualPresent,
        pctPresent,
        rankStrength,
      };
    });

    mapped.sort((a, b) => {
      if (a.circle.sortOrder !== b.circle.sortOrder) {
        return a.circle.sortOrder - b.circle.sortOrder;
      }
      const cCmp = a.circle.titleEn.localeCompare(b.circle.titleEn);
      if (cCmp !== 0) return cCmp;
      return a.unit.name_en.localeCompare(b.unit.name_en);
    });

    return mapped;
  }, [
    snapshot,
    unitTab,
    circleFilter,
    searchQuery,
    countMode,
    todayYmd,
    tomorrowYmd,
    dedicatedDutyTypes,
  ]);

  const circleTotalsByKey = useMemo(() => {
    const map: Record<
      string,
      {
        unitsCount: number;
        strength: number;
        leaveOut: number;
        rjb: number;
        yellow: number;
        present: number;
      }
    > = {};
    for (const r of boardRows) {
      const k = r.circle.circleKey;
      if (!map[k]) {
        map[k] = {
          unitsCount: 0,
          strength: 0,
          leaveOut: 0,
          rjb: 0,
          yellow: 0,
          present: 0,
        };
      }
      map[k].unitsCount += 1;
      map[k].strength += r.totalStrength;
      map[k].leaveOut += r.totalWithShoOut;
      map[k].rjb += r.rjbCount;
      map[k].yellow += r.yellowCount;
      map[k].present += r.actualPresent;
    }
    return map;
  }, [boardRows]);

  const pageSize = autoCycle ? 12 : 500;
  const totalPages = Math.max(1, Math.ceil(boardRows.length / pageSize));
  const safePageIndex = pageIndex % totalPages;

  useEffect(() => {
    if (!autoCycle || totalPages <= 1) return;
    const cycleTimer = window.setInterval(() => {
      setPageIndex((prev) => (prev + 1) % totalPages);
    }, 15_000);
    return () => window.clearInterval(cycleTimer);
  }, [autoCycle, totalPages]);

  const visibleRows = useMemo(() => {
    if (totalPages === 1) return boardRows;
    const start = safePageIndex * pageSize;
    return boardRows.slice(start, start + pageSize);
  }, [boardRows, pageSize, safePageIndex, totalPages]);

  const summary = useMemo(() => {
    let totalStrength = 0;
    let totalOut = 0;
    let constOut = 0;
    let hcOut = 0;
    let siOut = 0;
    let inspOut = 0;
    let otherOut = 0;
    let shoOutCount = 0;
    let overstayTotal = 0;
    let approvedReadyTotal = 0;
    let rjbTotal = 0;
    let yellowTotal = 0;
    let otherExternalTotal = 0;
    let externalOutTotal = 0;
    let stationDeskTotal = 0;
    let actualPresentTotal = 0;
    const shoOutThanaNames: string[] = [];
    const dedicatedTotals: Record<string, number> = {};

    for (const r of boardRows) {
      totalStrength += r.totalStrength;
      totalOut += r.totalWithShoOut;
      constOut += r.constCount;
      hcOut += r.hcCount;
      siOut += r.siCount;
      inspOut += r.inspCount;
      otherOut += r.otherCount;
      overstayTotal += r.overstayCount;
      approvedReadyTotal += r.approvedReadyCount;
      rjbTotal += r.rjbCount;
      yellowTotal += r.yellowCount;
      for (const dt of dedicatedDutyTypes) {
        dedicatedTotals[dt.code] =
          (dedicatedTotals[dt.code] ?? 0) + (r.dedicatedCounts[dt.code] ?? 0);
      }
      otherExternalTotal += r.otherExternalCount;
      externalOutTotal += r.externalOutTotal;
      stationDeskTotal += r.stationDeskPresent;
      actualPresentTotal += r.actualPresent;
      if (r.shoStatus === 'ON_LEAVE' || r.shoStatus === 'OVERSTAY') {
        shoOutCount += 1;
        shoOutThanaNames.push(language === 'hi' ? r.unit.name_hi : r.unit.name_en);
      }
    }

    const actualPresentPct =
      totalStrength > 0 ? Math.round((actualPresentTotal / totalStrength) * 100) : 0;

    return {
      totalUnits: boardRows.length,
      totalStrength,
      totalOut,
      constOut,
      hcOut,
      siOut,
      inspOut,
      otherOut,
      shoOutCount,
      overstayTotal,
      approvedReadyTotal,
      rjbTotal,
      yellowTotal,
      dedicatedTotals,
      otherExternalTotal,
      externalOutTotal,
      stationDeskTotal,
      actualPresentTotal,
      actualPresentPct,
      shoOutThanaNames,
    };
  }, [boardRows, language, dedicatedDutyTypes]);

  const selectedUnitDetails = useMemo(() => {
    if (!snapshot || !selectedUnitId) return null;
    const row = boardRows.find((r) => r.unit.id === selectedUnitId);
    if (!row) return null;

    const unitStaff = snapshot.allProfiles.filter((p) => p.unit_id === row.unit.id);
    const l1SeatId = snapshot.l1SeatIdByUnitId[row.unit.id];
    const shoUserId = l1SeatId ? snapshot.seatsById[l1SeatId]?.user_id ?? null : null;

    const leaveByApplicant: Record<string, LeaveSnippet> = {};
    for (const lv of snapshot.leaves) {
      if (lv.unit_id === row.unit.id) {
        leaveByApplicant[lv.applicant_id] = lv;
      }
    }

    const countedLeaveIds = new Set<string>();
    const leaveMembers: Array<{
      leave: LeaveSnippet;
      person: ProfileSnippet | undefined;
      rankCode: string;
      isSho: boolean;
      isCounted: boolean;
    }> = [];

    for (const lv of snapshot.leaves) {
      if (lv.unit_id !== row.unit.id) continue;
      const isCounted =
        lv.status === 'DEPARTED' ||
        lv.status === 'OVERSTAY' ||
        (countMode === 'OUT_AND_APPROVED' &&
          lv.status === 'APPROVED' &&
          lv.start_date <= todayYmd);
      if (isCounted) {
        countedLeaveIds.add(lv.applicant_id);
      }
      const person = snapshot.profilesById[lv.applicant_id];
      const rankCode = person?.rank_id
        ? snapshot.ranksById[person.rank_id]?.code ?? '—'
        : '—';
      leaveMembers.push({
        leave: lv,
        person,
        rankCode,
        isSho: Boolean(shoUserId && lv.applicant_id === shoUserId),
        isCounted,
      });
    }

    leaveMembers.sort((a, b) => {
      if (a.leave.status === 'OVERSTAY' && b.leave.status !== 'OVERSTAY') return -1;
      if (b.leave.status === 'OVERSTAY' && a.leave.status !== 'OVERSTAY') return 1;
      if (a.isCounted !== b.isCounted) return a.isCounted ? -1 : 1;
      return (a.person?.full_name ?? '').localeCompare(b.person?.full_name ?? '');
    });

    const dutyTypesByCode: Record<string, ExternalDutyType> = {};
    for (const dt of snapshot.externalDutyTypes) {
      dutyTypesByCode[dt.code] = dt;
    }

    const activeDepPersonIds = new Set<string>();
    const outDutyMembers = snapshot.activeDeployments
      .filter((d) => d.unit_id === row.unit.id)
      .map((dep) => {
        activeDepPersonIds.add(dep.personnel_id);
        const person = snapshot.profilesById[dep.personnel_id];
        const rankCode = person?.rank_id
          ? snapshot.ranksById[person.rank_id]?.code ?? '—'
          : '—';
        const dutyType = dutyTypesByCode[dep.duty_type_code] ?? null;
        return {
          dep,
          person,
          rankCode,
          dutyType,
          onLeaveAlso: countedLeaveIds.has(dep.personnel_id),
        };
      })
      .sort((a, b) =>
        (a.dutyType?.sort_order ?? 99) - (b.dutyType?.sort_order ?? 99)
      );

    const postsByCode: Record<string, DutyPost> = {};
    for (const dp of snapshot.dutyPosts) {
      postsByCode[dp.code] = dp;
    }

    const stationDeskMembers = unitStaff
      .filter(
        (m) =>
          Boolean(
            m.duty_post_code ||
              (m.role === 'MUNSHI' && !row.unit.gd_unit_id)
          ) &&
          !countedLeaveIds.has(m.id) &&
          !activeDepPersonIds.has(m.id)
      )
      .map((person) => {
        const effectivePostCode =
          person.duty_post_code ||
          (person.role === 'MUNSHI' && !row.unit.gd_unit_id
            ? 'GD_OFFICE'
            : null);
        const rankCode = person.rank_id
          ? snapshot.ranksById[person.rank_id]?.code ?? '—'
          : '—';
        const post = effectivePostCode ? postsByCode[effectivePostCode] : undefined;
        return {
          person,
          rankCode,
          post,
        };
      })
      .sort(
        (a, b) =>
          (a.post?.sort_order ?? 99) - (b.post?.sort_order ?? 99) ||
          a.person.full_name.localeCompare(b.person.full_name)
      );

    return {
      row,
      outDutyMembers,
      leaveMembers,
      stationDeskMembers,
    };
  }, [snapshot, selectedUnitId, boardRows, countMode, todayYmd]);

  const clock = useMemo(() => formatIstClock(nowMs, language), [nowMs, language]);
  const hasOtherColumn = summary.otherOut > 0;

  const wrapperClass = isTvFullscreen
    ? 'fixed inset-0 z-[90] flex flex-col overflow-y-auto bg-[#071121] p-3 text-slate-100 sm:p-5'
    : 'mx-auto max-w-[1600px] space-y-4 pb-20 md:pb-8';

  const cardSurface = isTvFullscreen
    ? 'border-slate-800 bg-[#0D1A30] text-slate-100'
    : 'border-slate-200 bg-white text-slate-900';

  return (
    <div className={wrapperClass}>
      {/* Top Command Header */}
      <header
        className={`flex flex-col gap-3 rounded-2xl border p-4 shadow-2xs lg:flex-row lg:items-center lg:justify-between ${
          isTvFullscreen
            ? 'border-slate-700/80 bg-gradient-to-r from-[#0B1930] via-[#0F2744] to-[#0B1930] text-white'
            : 'border-slate-200 bg-white text-slate-900'
        }`}
      >
        <div className="flex items-center gap-3.5">
          <EmblemPlaceholder size="md" label="Ayodhya Police Emblem" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight sm:text-xl">
                {language === 'hi'
                  ? 'अयोध्या पुलिस — संपूर्ण बल, बाहरी ड्यूटी (RJB / Yellow) व कार्य-पद बोर्ड'
                  : 'Ayodhya Police — Force Strength, Out-Duty & Station Posts'}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                  realtimeLive
                    ? isTvFullscreen
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : isTvFullscreen
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-amber-200 bg-amber-50 text-amber-700'
                }`}
              >
                {realtimeLive ? (
                  <>
                    <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                    <Wifi className="h-3 w-3" />
                    <span>LIVE</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3 w-3" />
                    <span>{language === 'hi' ? 'कनेक्ट हो रहा...' : 'SYNCING'}</span>
                  </>
                )}
              </span>
            </div>
            <p
              className={`mt-0.5 text-xs ${
                isTvFullscreen ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              {clock.date} ·{' '}
              <span className="font-mono font-bold text-amber-400">
                {isTvFullscreen ? clock.time : ''}
              </span>
              {!isTvFullscreen && (
                <span className="font-mono font-semibold text-[#0F2744]">
                  {clock.time} IST
                </span>
              )}{' '}
              {totalPages > 1 && (
                <span
                  className={`ml-2 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                    isTvFullscreen
                      ? 'bg-white/10 text-slate-200'
                      : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  Page {safePageIndex + 1}/{totalPages}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Controls: 2 structured rows */}
        <div className="flex flex-col gap-2 lg:items-end">
          {/* Row 1: Unit Scope Tabs + Circle Filter + Search */}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div
              className={`grid grid-cols-3 rounded-xl border p-0.5 text-xs sm:inline-flex ${
                isTvFullscreen
                  ? 'border-slate-700 bg-slate-900/70'
                  : 'border-slate-200 bg-slate-100'
              }`}
            >
              {(
                [
                  { key: 'ALL', en: 'All Units', hi: 'सभी इकाइयाँ' },
                  { key: 'THANA', en: '21 Thanas', hi: 'थाने (21)' },
                  { key: 'OFFICES', en: 'Lines / Offices', hi: 'लाइन / कार्यालय' },
                ] as const
              ).map((tab) => {
                const active = unitTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setUnitTab(tab.key);
                      setCircleFilter('ALL');
                      setPageIndex(0);
                    }}
                    className={`min-h-[36px] truncate rounded-lg px-2.5 py-1.5 font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                      active
                        ? isTvFullscreen
                          ? 'bg-amber-400 text-[#071121]'
                          : 'bg-[#0F2744] text-white'
                        : isTvFullscreen
                          ? 'text-slate-300 hover:text-white'
                          : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {language === 'hi' ? tab.hi : tab.en}
                  </button>
                );
              })}
            </div>

            {circleOptions.length > 1 && (
              <select
                aria-label="Filter by Circle"
                value={circleFilter}
                onChange={(e) => {
                  setCircleFilter(e.target.value);
                  setPageIndex(0);
                }}
                className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold outline-none sm:h-9 sm:min-h-0 ${
                  isTvFullscreen
                    ? 'border-slate-700 bg-slate-900 text-slate-100'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी सर्किल (Circle Wise)' : 'All Circles'}
                </option>
                {circleOptions.map((c) => (
                  <option key={c.circleKey} value={c.circleKey}>
                    {language === 'hi' ? c.titleHi : c.titleEn}
                  </option>
                ))}
              </select>
            )}

            <div className="relative w-full sm:w-52">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPageIndex(0);
                }}
                placeholder={
                  language === 'hi' ? 'थाना / कार्यालय खोजें...' : 'Search unit...'
                }
                className={`min-h-[40px] w-full rounded-xl border pr-3 pl-8 text-xs outline-none sm:h-9 sm:min-h-0 ${
                  isTvFullscreen
                    ? 'border-slate-700 bg-slate-900 text-white placeholder:text-slate-400'
                    : 'border-slate-200 bg-white text-slate-800'
                }`}
              />
            </div>
          </div>

          {/* Row 2: CSV, Mode, Auto Cycle, Refresh, Fullscreen TV */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              disabled={boardRows.length === 0}
              onClick={() => {
                const headers = [
                  'Unit',
                  'Type',
                  'Total Strength',
                  'SHO / Acting',
                  'On Leave',
                  ...dedicatedDutyTypes.map((dt) => dt.short_label),
                  'Other Out-Duty',
                  'Station Desk Roles',
                  'Actual Present',
                  'Actual %',
                ];
                const rows = boardRows.map((r) => [
                  r.unit.name_en,
                  r.unit.unit_type,
                  r.totalStrength,
                  r.actingShoName
                    ? `${r.shoName ?? '-'} (Acting: ${r.actingShoName})`
                    : r.shoName ?? '-',
                  r.totalWithShoOut,
                  ...dedicatedDutyTypes.map((dt) => r.dedicatedCounts[dt.code] ?? 0),
                  r.otherExternalCount,
                  r.stationDeskPills.map((p) => `${p.shortLabel}:${p.count}`).join(' '),
                  r.actualPresent,
                  `${r.pctPresent}%`,
                ]);
                downloadCsv(`ayodhya-force-strength-${getTodayIstYmd()}.csv`, headers, rows);
              }}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 sm:h-9 sm:min-h-0 ${
                isTvFullscreen
                  ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>CSV</span>
            </button>

            {/* Auto-Cycle Toggle */}
            <button
              type="button"
              onClick={() => setAutoCycle((prev) => !prev)}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:h-9 sm:min-h-0 ${
                autoCycle
                  ? isTvFullscreen
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : isTvFullscreen
                    ? 'border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {autoCycle ? <Pause className="h-3.5 w-3.5 shrink-0" /> : <Play className="h-3.5 w-3.5 shrink-0" />}
              <span>{language === 'hi' ? 'ऑटो स्लाइड' : 'Auto Cycle'}</span>
            </button>

            {/* Count Mode Toggle */}
            <button
              type="button"
              onClick={() =>
                setCountMode((m) => (m === 'OUT' ? 'OUT_AND_APPROVED' : 'OUT'))
              }
              className={`col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:col-span-1 sm:h-9 sm:min-h-0 ${
                countMode === 'OUT_AND_APPROVED'
                  ? isTvFullscreen
                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                    : 'border-sky-300 bg-sky-50 text-sky-900'
                  : isTvFullscreen
                    ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              title={
                language === 'hi'
                  ? 'रवाना हो चुके बनाम आज से स्वीकृत शामिल करें'
                  : 'Toggle between physically departed vs departed + approved today'
              }
            >
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span>
                {countMode === 'OUT'
                  ? language === 'hi'
                    ? 'मोड: केवल रवाना (GD Out)'
                    : 'Mode: Out on Leave (GD)'
                  : language === 'hi'
                    ? 'मोड: रवाना + आज स्वीकृत'
                    : 'Mode: Out + Approved Today'}
              </span>
            </button>

            {/* Manual Refresh */}
            <button
              type="button"
              disabled={isRefreshing || isLoading}
              onClick={() => void syncBoard('manual')}
              aria-label="Refresh TV Board"
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-60 sm:h-9 sm:min-h-0 sm:min-w-[36px] ${
                isTvFullscreen
                  ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="sm:hidden">{language === 'hi' ? 'रीफ़्रेश' : 'Refresh'}</span>
            </button>

            {/* Super Admin Direct Duty / RJB / Desk Assignment */}
            {isSuperAdmin && !isTvFullscreen && (
              <button
                type="button"
                onClick={() => setDutyManagerState({ open: true })}
                className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold whitespace-nowrap text-amber-900 transition-colors hover:bg-amber-100 sm:col-span-1 sm:h-9 sm:min-h-0"
              >
                <ClipboardList className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {language === 'hi'
                    ? 'ड्यूटी / डेस्क प्रबंधन'
                    : 'Manage RJB / Desk'}
                </span>
              </button>
            )}

            {/* TV Fullscreen Kiosk Toggle */}
            <button
              type="button"
              onClick={() => void toggleTvFullscreen()}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-bold whitespace-nowrap shadow-xs transition-colors sm:h-9 sm:min-h-0 ${
                isTvFullscreen
                  ? 'bg-amber-400 text-[#071121] hover:bg-amber-300'
                  : 'bg-[#0F2744] text-white hover:bg-[#16365C]'
              }`}
            >
              {isTvFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{language === 'hi' ? 'TV मोड बंद' : 'Exit TV Mode'}</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5 shrink-0" />
                  <Tv className="h-3.5 w-3.5 shrink-0" />
                  <span>{language === 'hi' ? 'TV फुलस्क्रीन' : 'Fullscreen TV'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Top District Summary Strip */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
        <div className={`rounded-2xl border p-3 shadow-2xs ${cardSurface}`}>
          <p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'कुल तैनात बल' : 'Total Strength'}
          </p>
          <p className="mt-1 text-2xl font-extrabold sm:text-3xl">
            {isLoading ? '—' : summary.totalStrength}
          </p>
          <p className="mt-0.5 text-[10px] opacity-70">
            {language === 'hi'
              ? `${summary.totalUnits} इकाइयाँ`
              : `${summary.totalUnits} units`}
          </p>
        </div>

        <div
          className={`rounded-2xl border p-3 shadow-2xs ${
            isTvFullscreen
              ? 'border-emerald-500/50 bg-emerald-950/45 text-emerald-100'
              : 'border-emerald-300 bg-emerald-50 text-emerald-950'
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider">
            {language === 'hi' ? 'वास्तविक उपलब्ध बल' : 'Actual Present'}
          </p>
          <div className="mt-1 flex items-baseline gap-1.5">
            <p className="text-2xl font-extrabold sm:text-3xl">
              {isLoading ? '—' : summary.actualPresentTotal}
            </p>
            <span className="text-xs font-bold opacity-85">
              ({summary.actualPresentPct}%)
            </span>
          </div>
          <p className="mt-0.5 text-[10px] opacity-80">
            {language === 'hi'
              ? `डेस्क: ${summary.stationDeskTotal}`
              : `Desk: ${summary.stationDeskTotal}`}
          </p>
        </div>

        <div className={`rounded-2xl border p-3 shadow-2xs ${cardSurface}`}>
          <p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'अवकाश पर कुल' : 'On Leave'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              isTvFullscreen ? 'text-sky-400' : 'text-sky-700'
            }`}
          >
            {isLoading ? '—' : summary.totalOut}
          </p>
          <p className="mt-0.5 truncate text-[10px] opacity-70">
            I:{summary.inspOut} · S:{summary.siOut} · H:{summary.hcOut} · C:{summary.constOut}
          </p>
        </div>

        <div
          className={`rounded-2xl border p-3 shadow-2xs ${
            isTvFullscreen
              ? 'border-amber-500/40 bg-amber-950/35 text-amber-100'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider">
            RJB Duty
          </p>
          <p className="mt-1 text-2xl font-extrabold sm:text-3xl">
            {isLoading ? '—' : summary.rjbTotal}
          </p>
          <p className="mt-0.5 text-[10px] opacity-80">
            {language === 'hi' ? 'राम जन्मभूमि ड्यूटी' : 'RJB deployed'}
          </p>
        </div>

        <div
          className={`rounded-2xl border p-3 shadow-2xs ${
            isTvFullscreen
              ? 'border-orange-500/40 bg-orange-950/35 text-orange-100'
              : 'border-orange-300 bg-orange-50 text-orange-950'
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider">
            Yellow Zone
          </p>
          <p className="mt-1 text-2xl font-extrabold sm:text-3xl">
            {isLoading ? '—' : summary.yellowTotal}
          </p>
          <p className="mt-0.5 text-[10px] opacity-80">
            {language === 'hi' ? 'येलो ज़ोन ड्यूटी' : 'Yellow zone'}
          </p>
        </div>

        <div className={`rounded-2xl border p-3 shadow-2xs ${cardSurface}`}>
          <p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'अन्य बाहरी ड्यूटी' : 'Other Out-Duty'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              isTvFullscreen ? 'text-indigo-400' : 'text-indigo-700'
            }`}
          >
            {isLoading ? '—' : summary.otherExternalTotal}
          </p>
          <p className="mt-0.5 text-[10px] opacity-70">
            {language === 'hi'
              ? `कुल बाहर: ${summary.externalOutTotal}`
              : `Total ext: ${summary.externalOutTotal}`}
          </p>
        </div>

        {/* Dedicated Thana Prabhari Card */}
        <div
          className={`rounded-2xl border p-3 shadow-2xs ${
            summary.shoOutCount > 0
              ? isTvFullscreen
                ? 'border-rose-500/50 bg-rose-950/50 text-rose-100'
                : 'border-rose-300 bg-rose-50 text-rose-950'
              : isTvFullscreen
                ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-100'
                : 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-bold uppercase tracking-wider">
              {language === 'hi' ? 'प्रभारी अवकाश' : 'SHO Out'}
            </p>
            <Shield className="h-3.5 w-3.5 shrink-0 opacity-80" />
          </div>
          <p className="mt-1 text-2xl font-extrabold sm:text-3xl">
            {isLoading ? '—' : summary.shoOutCount}
          </p>
          <p className="mt-0.5 truncate text-[10px] font-medium opacity-85">
            {summary.shoOutThanaNames.length > 0
              ? summary.shoOutThanaNames.join(', ')
              : language === 'hi'
                ? 'सभी प्रभारी मौजूद'
                : 'All SHOs on duty'}
          </p>
        </div>

        <div className={`rounded-2xl border p-3 shadow-2xs ${cardSurface}`}>
          <p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">
            {summary.overstayTotal > 0
              ? language === 'hi'
                ? 'ओवरस्टे अलर्ट'
                : 'Overstay Alert'
              : language === 'hi'
                ? 'रवानगी शेष'
                : 'Approved Ready'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              summary.overstayTotal > 0
                ? isTvFullscreen
                  ? 'text-rose-400'
                  : 'text-rose-600'
                : isTvFullscreen
                  ? 'text-slate-300'
                  : 'text-slate-600'
            }`}
          >
            {isLoading
              ? '—'
              : summary.overstayTotal > 0
                ? summary.overstayTotal
                : summary.approvedReadyTotal}
          </p>
          <p className="mt-0.5 text-[10px] opacity-70">
            {summary.overstayTotal > 0
              ? language === 'hi'
                ? 'तत्काल संज्ञान लें'
                : 'Late returnees'
              : language === 'hi'
                ? 'GD रवानगी प्रतीक्षित'
                : 'Pending GD dep.'}
          </p>
        </div>
      </section>

      {loadError && !snapshot && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void syncBoard('manual')}
            className="rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white"
          >
            {language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
          </button>
        </div>
      )}

      {/* Main Board */}
      {isLoading ? (
        <TableSkeleton rows={10} columns={8} />
      ) : visibleRows.length === 0 ? (
        <div
          className={`flex flex-col items-center justify-center gap-3 rounded-2xl border p-8 text-center shadow-2xs ${cardSurface}`}
        >
          <Users className="h-9 w-9 opacity-40" />
          <div>
            <p className="text-sm font-bold">
              {language === 'hi'
                ? 'चयनित फ़िल्टर से कोई इकाई नहीं मिली'
                : 'No units match the selected filters'}
            </p>
            <p className="mt-1 text-xs opacity-70">
              {language === 'hi'
                ? 'कृपया खोज शब्द, सर्किल या टैब बदलकर देखें।'
                : 'Try adjusting your search query, circle filter, or unit scope tab.'}
            </p>
          </div>
          {(searchQuery || circleFilter !== 'ALL' || unitTab !== 'ALL') && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {searchQuery && unitTab !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setUnitTab('ALL');
                    setCircleFilter('ALL');
                    setPageIndex(0);
                  }}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 transition-colors hover:bg-amber-100"
                >
                  {language === 'hi'
                    ? 'सभी इकाइयों (All Units) में खोजें'
                    : 'Search All Units'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCircleFilter('ALL');
                  setUnitTab('THANA');
                  setPageIndex(0);
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                  isTvFullscreen
                    ? 'bg-amber-400 text-[#071121] hover:bg-amber-300'
                    : 'bg-[#0F2744] text-white hover:bg-[#16365C]'
                }`}
              >
                {language === 'hi' ? 'फ़िल्टर हटाएँ' : 'Clear Filters'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Cards (< 768px) */}
          <div className="space-y-2.5 md:hidden">
            {visibleRows.map((row, idx) => {
              const isFlashing = Boolean(changedUnitIds[row.unit.id]);
              const showCircleHeader =
                idx === 0 ||
                visibleRows[idx - 1].circle.circleKey !== row.circle.circleKey;
              const cStats = circleTotalsByKey[row.circle.circleKey];
              const cPct =
                cStats && cStats.strength > 0
                  ? Math.round((cStats.present / cStats.strength) * 100)
                  : 0;
              return (
                <React.Fragment key={row.unit.id}>
                  {showCircleHeader && (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
                        isTvFullscreen
                          ? 'border-amber-400/30 bg-[#0F2744] text-amber-300'
                          : 'border-[#0F2744]/20 bg-[#0F2744]/5 text-[#0F2744]'
                      }`}
                    >
                      <span>
                        {language === 'hi' ? row.circle.titleHi : row.circle.titleEn}
                        {row.circle.coName ? ` · ${row.circle.coName}` : ''}
                      </span>
                      {cStats && (
                        <span className="font-mono text-[11px] opacity-85">
                          {cStats.present}/{cStats.strength} ({cPct}%)
                        </span>
                      )}
                    </div>
                  )}
                  <div
                    className={`rounded-2xl border p-3.5 space-y-2.5 transition-all ${
                      isFlashing ? 'ring-2 ring-amber-400' : ''
                    } ${cardSurface}`}
                  >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedUnitId(row.unit.id)}
                      className="group text-left"
                    >
                      <p className="inline-flex items-center gap-1 text-sm font-bold group-hover:underline">
                        <span>{language === 'hi' ? row.unit.name_hi : row.unit.name_en}</span>
                        <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                      </p>
                      <p className="text-[11px] opacity-70">
                        {language === 'hi' ? 'कुल बल:' : 'Strength:'} {row.totalStrength} ·{' '}
                        <span
                          className={
                            row.pctOut >= 20
                              ? 'font-bold text-rose-500'
                              : row.pctOut >= 15
                                ? 'font-bold text-amber-500'
                                : 'font-semibold'
                          }
                        >
                          {row.totalWithShoOut} ({row.pctOut}%)
                        </span>
                      </p>
                    </button>
                    {row.overstayCount > 0 && (
                      <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        {row.overstayCount} OVERSTAY
                      </span>
                    )}
                  </div>

                  {/* Thana Prabhari Dedicated Pill */}
                    <div
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        row.shoStatus === 'ON_LEAVE' || row.shoStatus === 'OVERSTAY'
                          ? isTvFullscreen
                            ? 'border-rose-500/40 bg-rose-950/50 text-rose-100'
                            : 'border-rose-200 bg-rose-50 text-rose-900'
                          : row.shoStatus === 'VACANT' ||
                              row.shoStatus === 'OFFICE_DIRECT'
                            ? isTvFullscreen
                              ? 'border-slate-700 bg-slate-800/60 text-slate-300'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                            : isTvFullscreen
                              ? 'border-emerald-500/30 bg-emerald-950/40 text-emerald-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider">
                          {row.shoStatus === 'OFFICE_DIRECT'
                            ? language === 'hi'
                              ? 'नियंत्रक अधिकारी'
                              : 'Reporting Head'
                            : language === 'hi'
                              ? 'थाना प्रभारी (SHO)'
                              : 'Thana Prabhari (SHO)'}
                        </span>
                        <span className="font-bold">
                          {row.shoStatus === 'OVERSTAY'
                            ? language === 'hi'
                              ? 'ओवरस्टे'
                              : 'OVERSTAY'
                            : row.shoStatus === 'ON_LEAVE'
                              ? language === 'hi'
                                ? 'अवकाश पर'
                                : 'ON LEAVE'
                              : row.shoStatus === 'APPROVED_READY'
                                ? language === 'hi'
                                  ? 'स्वीकृत (रवानगी शेष)'
                                  : 'Approved (Not Out)'
                                : row.shoStatus === 'OFFICE_DIRECT'
                                  ? language === 'hi'
                                    ? 'सीधा कार्यालय'
                                    : 'Office Direct'
                                  : row.shoStatus === 'VACANT'
                                    ? language === 'hi'
                                      ? 'पद रिक्त'
                                      : 'VACANT'
                                    : language === 'hi'
                                      ? 'ड्यूटी पर मौजूद'
                                      : 'ON DUTY'}
                        </span>
                      </div>
                    {row.shoName && <p className="mt-0.5 font-semibold">{row.shoName}</p>}
                    {(row.shoStatus === 'ON_LEAVE' || row.shoStatus === 'OVERSTAY') &&
                      row.shoLeave && (
                        <p className="mt-0.5 text-[11px] opacity-85">
                          {formatDisplayDate(row.shoLeave.start_date, language)} –{' '}
                          {formatDisplayDate(row.shoLeave.end_date, language)}
                          {row.actingShoName
                            ? ` · प्रभार: ${row.actingShoName}`
                            : row.ssiName
                              ? ` · कार्यवाहक SSI: ${row.ssiName}`
                              : ''}
                        </p>
                      )}
                  </div>

                  {/* Rank Leave Grid */}
                  <div className="grid grid-cols-4 gap-1.5 text-center text-xs">
                    <div className="rounded-lg bg-slate-500/10 py-1.5">
                      <p className="text-[10px] opacity-70">INSP</p>
                      <p className="font-bold">{row.inspCount}</p>
                    </div>
                    <div className="rounded-lg bg-slate-500/10 py-1.5">
                      <p className="text-[10px] opacity-70">SI</p>
                      <p className="font-bold">{row.siCount}</p>
                    </div>
                    <div className="rounded-lg bg-slate-500/10 py-1.5">
                      <p className="text-[10px] opacity-70">HC</p>
                      <p className="font-bold">{row.hcCount}</p>
                    </div>
                    <div className="rounded-lg bg-slate-500/10 py-1.5">
                      <p className="text-[10px] opacity-70">CONST</p>
                      <p className="font-bold">{row.constCount}</p>
                    </div>
                  </div>

                  {/* Mobile Actual Present + Out-Duty Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-slate-500/10 px-2.5 py-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {dedicatedDutyTypes.map((dt, dIdx) => (
                        <React.Fragment key={dt.code}>
                          {dIdx > 0 && <span>·</span>}
                          <span
                            className={`font-semibold ${
                              isTvFullscreen
                                ? 'text-amber-300'
                                : 'text-amber-800'
                            }`}
                          >
                            {dt.short_label}: {row.dedicatedCounts[dt.code] ?? 0}
                          </span>
                        </React.Fragment>
                      ))}
                      {row.otherExternalCount > 0 && (
                        <>
                          {dedicatedDutyTypes.length > 0 && <span>·</span>}
                          <span>
                            {language === 'hi' ? 'अन्य:' : 'Other:'}{' '}
                            {row.otherExternalCount}
                          </span>
                        </>
                      )}
                    </div>
                    <span
                      className={`font-bold ${
                        isTvFullscreen ? 'text-emerald-300' : 'text-emerald-700'
                      }`}
                    >
                      {language === 'hi' ? 'उपलब्ध:' : 'Present:'}{' '}
                      {row.actualPresent}/{row.totalStrength} ({row.pctPresent}%)
                    </span>
                  </div>

                  {row.stationDeskPills.length > 0 && (
                    <div className="flex flex-wrap gap-1 text-[10px]">
                      {row.stationDeskPills.map((p) => (
                        <span
                          key={p.code}
                          className="rounded border border-slate-500/30 px-1.5 py-0.5 font-semibold"
                        >
                          {p.shortLabel}: {p.count}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                </React.Fragment>
              );
            })}
          </div>

          {/* Desktop & TV Widescreen Matrix Table */}
          <div
            className={`hidden overflow-hidden rounded-2xl border shadow-xs md:block ${cardSurface}`}
          >
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200/20 text-left">
                <thead
                  className={
                    isTvFullscreen
                      ? 'bg-[#091528] text-xs font-bold uppercase tracking-wider text-slate-300'
                      : 'bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-600'
                  }
                >
                  <tr>
                    <th className="px-2.5 py-2.5">#</th>
                    <th className="px-3 py-2.5">
                      {language === 'hi' ? 'थाना / इकाई' : 'Thana / Unit'}
                    </th>
                    <th className="px-2 py-2.5 text-center">
                      {language === 'hi' ? 'कुल बल' : 'Total'}
                    </th>
                    <th className="px-3 py-2.5">
                      {language === 'hi'
                        ? 'थाना प्रभारी / कार्यवाहक SSI'
                        : 'Thana Prabhari / SSI'}
                    </th>
                    <th className="px-2 py-2.5 text-center">INSP</th>
                    <th className="px-2 py-2.5 text-center">SI</th>
                    <th className="px-2 py-2.5 text-center">HC</th>
                    <th className="px-2 py-2.5 text-center">CONST</th>
                    {hasOtherColumn && (
                      <th className="px-2 py-2.5 text-center">
                        {language === 'hi' ? 'अन्य' : 'Other'}
                      </th>
                    )}
                    <th className="px-2 py-2.5 text-center">
                      {language === 'hi' ? 'कुल छुट्टी' : 'Leave Out'}
                    </th>
                    {dedicatedDutyTypes.map((dt) => (
                      <th
                        key={dt.code}
                        className={`px-2 py-2.5 text-center ${
                          isTvFullscreen ? 'text-amber-300' : 'text-amber-800'
                        }`}
                      >
                        {dt.short_label}
                      </th>
                    ))}
                    <th className="px-2 py-2.5 text-center">
                      {language === 'hi' ? 'अन्य बाहर' : 'Ext. Oth'}
                    </th>
                    <th className="px-2.5 py-2.5">
                      {language === 'hi'
                        ? 'थाना डेस्क (SSI / CCTNS / GD / माल.)'
                        : 'Station Desk Roles'}
                    </th>
                    <th className="px-3 py-2.5 text-right text-emerald-500">
                      {language === 'hi' ? 'वास्तविक उपलब्ध (%)' : 'Actual Present (%)'}
                    </th>
                  </tr>
                </thead>
                <tbody
                  className={
                    isTvFullscreen
                      ? 'divide-y divide-slate-800/80'
                      : 'divide-y divide-slate-100'
                  }
                >
                  {visibleRows.map((row, idx) => {
                    const rowNumber = safePageIndex * pageSize + idx + 1;
                    const isFlashing = Boolean(changedUnitIds[row.unit.id]);
                    const isShoOut =
                      row.shoStatus === 'ON_LEAVE' || row.shoStatus === 'OVERSTAY';
                    const showCircleBanner =
                      idx === 0 ||
                      visibleRows[idx - 1].circle.circleKey !== row.circle.circleKey;
                    const cStats = circleTotalsByKey[row.circle.circleKey];
                    const cPct =
                      cStats && cStats.strength > 0
                        ? Math.round((cStats.present / cStats.strength) * 100)
                        : 0;

                    const rowBg = isFlashing
                      ? isTvFullscreen
                        ? 'bg-amber-500/20'
                        : 'bg-amber-50'
                      : isShoOut || row.overstayCount > 0
                        ? isTvFullscreen
                          ? 'bg-rose-950/30'
                          : 'bg-rose-50/40'
                        : idx % 2 === 1 && isTvFullscreen
                          ? 'bg-white/[0.02]'
                          : '';

                    const cellPad = isTvFullscreen ? 'py-2' : 'py-2.5';

                    return (
                      <React.Fragment key={row.unit.id}>
                        {showCircleBanner && (
                          <tr
                            className={
                              isTvFullscreen
                                ? 'bg-[#0F2744]/90 text-amber-300'
                                : 'bg-[#0F2744]/5 text-[#0F2744]'
                            }
                          >
                            <td
                              colSpan={12 + (hasOtherColumn ? 1 : 0) + dedicatedDutyTypes.length}
                              className="px-3.5 py-1.5 text-xs font-extrabold tracking-wide"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span>
                                  {language === 'hi'
                                    ? row.circle.titleHi
                                    : row.circle.titleEn}
                                  {row.circle.coName
                                    ? ` — ${row.circle.coName}`
                                    : ''}
                                </span>
                                {cStats && (
                                  <span className="font-mono text-[11px] font-bold opacity-90">
                                    {cStats.unitsCount}{' '}
                                    {language === 'hi' ? 'इकाइयाँ' : 'units'} ·{' '}
                                    {language === 'hi' ? 'बल:' : 'Strength:'}{' '}
                                    {cStats.strength} ·{' '}
                                    {language === 'hi' ? 'अवकाश:' : 'Leave:'}{' '}
                                    {cStats.leaveOut} · RJB: {cStats.rjb} · Yellow:{' '}
                                    {cStats.yellow} ·{' '}
                                    {language === 'hi' ? 'उपलब्ध:' : 'Present:'}{' '}
                                    {cStats.present} ({cPct}%)
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                        <tr
                          className={`transition-colors ${rowBg} ${
                            isTvFullscreen ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50/80'
                          }`}
                        >
                        <td
                          className={`px-3.5 ${cellPad} font-mono text-xs opacity-60`}
                        >
                          {rowNumber}
                        </td>
                        <td className={`px-3.5 ${cellPad}`}>
                          <button
                            type="button"
                            onClick={() => setSelectedUnitId(row.unit.id)}
                            className="group text-left"
                            title={
                              language === 'hi'
                                ? 'कार्मिक विवरण देखने के लिए क्लिक करें'
                                : 'Click to view unit personnel breakdown'
                            }
                          >
                            <p
                              className={`inline-flex items-center gap-1 font-bold group-hover:underline ${
                                isTvFullscreen ? 'text-sm text-white' : 'text-sm text-slate-900'
                              }`}
                            >
                              <span>
                                {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 opacity-45 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
                            </p>
                          </button>
                          {row.approvedReadyCount > 0 && countMode === 'OUT' && (
                            <p
                              className={`text-[10px] ${
                                isTvFullscreen ? 'text-sky-300' : 'text-sky-700'
                              }`}
                            >
                              {language === 'hi'
                                ? `रवानगी शेष (स्वीकृत): ${row.approvedReadyCount}`
                                : `Approved ready: ${row.approvedReadyCount}`}
                            </p>
                          )}
                        </td>
                        <td
                          className={`px-3 ${cellPad} text-center font-mono text-sm font-semibold opacity-80`}
                        >
                          <p>{row.totalStrength}</p>
                          {row.rankStrength.OTHER > 0 && (
                            <p
                              className="text-[9px] font-normal opacity-75"
                              title={
                                language === 'hi'
                                  ? 'कम्प्यूटर ऑपरेटर / अन्य रैंक (कुल बल में शामिल)'
                                  : 'Computer Operator / Other ranks (included in Total Strength)'
                              }
                            >
                              +{row.rankStrength.OTHER} {language === 'hi' ? 'अन्य' : 'CO/Oth'}
                            </p>
                          )}
                        </td>

                        {/* Separate Thana Prabhari Column */}
                        <td className={`px-3.5 ${cellPad}`}>
                          <div className="flex flex-wrap items-center gap-2">
                            {row.shoStatus === 'OVERSTAY' ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white">
                                <AlertTriangle className="h-3 w-3" />
                                <span>{language === 'hi' ? 'प्रभारी ओवरस्टे' : 'SHO OVERSTAY'}</span>
                              </span>
                            ) : row.shoStatus === 'ON_LEAVE' ? (
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                                  isTvFullscreen
                                    ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                                    : 'border-rose-300 bg-rose-50 text-rose-700'
                                }`}
                              >
                                {language === 'hi' ? 'अवकाश पर' : 'ON LEAVE'}
                              </span>
                            ) : row.shoStatus === 'OFFICE_DIRECT' ? (
                              <span
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                                  isTvFullscreen
                                    ? 'border-slate-700 bg-slate-800 text-slate-300'
                                    : 'border-slate-200 bg-slate-100 text-slate-600'
                                }`}
                              >
                                {language === 'hi' ? 'सीधा कार्यालय' : 'OFFICE'}
                              </span>
                            ) : row.shoStatus === 'VACANT' ? (
                              <span
                                className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                  isTvFullscreen
                                    ? 'bg-slate-800 text-slate-400'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {language === 'hi' ? 'सीट रिक्त' : 'VACANT'}
                              </span>
                            ) : (
                              <span
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                                  isTvFullscreen
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {language === 'hi' ? 'मौजूद' : 'ON DUTY'}
                              </span>
                            )}
                            {row.shoName && (
                              <span
                                className={`text-xs font-semibold ${
                                  isTvFullscreen ? 'text-slate-100' : 'text-slate-800'
                                }`}
                              >
                                {row.shoName}
                              </span>
                            )}
                          </div>
                          {isShoOut && row.shoLeave && (
                            <p
                              className={`mt-0.5 text-[11px] ${
                                isTvFullscreen ? 'text-rose-200' : 'text-rose-700'
                              }`}
                            >
                              {formatDisplayDate(row.shoLeave.start_date, language)} –{' '}
                              {formatDisplayDate(row.shoLeave.end_date, language)}
                              {row.actingShoName
                                ? ` · ${language === 'hi' ? 'कार्यवाहक:' : 'Acting:'} ${row.actingShoName}`
                                : row.ssiName
                                  ? ` · ${language === 'hi' ? 'कार्यवाहक SSI:' : 'Acting SSI:'} ${row.ssiName}`
                                  : ''}
                            </p>
                          )}
                          {!isShoOut && row.ssiName && (
                            <p className="mt-0.5 text-[10px] opacity-65">
                              SSI: {row.ssiName}
                            </p>
                          )}
                          {row.shoStatus === 'APPROVED_READY' && row.shoLeave && (
                            <p
                              className={`mt-0.5 text-[10px] ${
                                isTvFullscreen ? 'text-sky-300' : 'text-sky-700'
                              }`}
                            >
                              {language === 'hi' ? 'स्वीकृत अवकाश:' : 'Approved:'}{' '}
                              {formatDisplayDate(row.shoLeave.start_date, language)}
                            </p>
                          )}
                        </td>

                        {/* Rank Counts */}
                        {(
                          [
                            {
                              val: row.inspCount,
                              total: row.rankStrength.INSP,
                              color: isTvFullscreen ? 'text-indigo-300' : 'text-indigo-700',
                            },
                            {
                              val: row.siCount,
                              total: row.rankStrength.SI,
                              color: isTvFullscreen ? 'text-sky-300' : 'text-sky-700',
                            },
                            {
                              val: row.hcCount,
                              total: row.rankStrength.HC,
                              color: isTvFullscreen ? 'text-amber-300' : 'text-amber-700',
                            },
                            {
                              val: row.constCount,
                              total: row.rankStrength.CONST,
                              color: isTvFullscreen ? 'text-emerald-300' : 'text-emerald-700',
                            },
                          ] as const
                        ).map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-3 ${cellPad} text-center font-mono`}
                          >
                            <span
                              className={`text-base font-extrabold ${
                                cell.val > 0 ? cell.color : 'opacity-30'
                              }`}
                            >
                              {cell.val}
                            </span>
                            {cell.total > 0 && (
                              <span className="ml-1 text-[10px] opacity-45">
                                /{cell.total}
                              </span>
                            )}
                          </td>
                        ))}

                        {hasOtherColumn && (
                          <td
                            className={`px-2 ${cellPad} text-center font-mono text-sm font-bold`}
                          >
                            <span className={row.otherCount > 0 ? '' : 'opacity-30'}>
                              {row.otherCount}
                            </span>
                          </td>
                        )}

                        {/* Total On Leave */}
                        <td className={`px-2 ${cellPad} text-center font-mono`}>
                          <div className="inline-flex flex-col items-center">
                            <span
                              className={`text-sm font-extrabold ${
                                row.totalWithShoOut > 0 ? '' : 'opacity-30'
                              }`}
                            >
                              {row.totalWithShoOut}
                            </span>
                            {row.overstayCount > 0 && (
                              <span className="mt-0.5 rounded bg-rose-600 px-1 py-0.2 text-[9px] font-bold text-white">
                                {row.overstayCount} OS
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Dedicated External Duty Columns */}
                        {dedicatedDutyTypes.map((dt) => {
                          const cnt = row.dedicatedCounts[dt.code] ?? 0;
                          return (
                            <td key={dt.code} className={`px-2 ${cellPad} text-center font-mono`}>
                              <span
                                className={`text-base font-extrabold ${
                                  cnt > 0
                                    ? isTvFullscreen
                                      ? 'text-amber-300'
                                      : 'text-amber-800'
                                    : 'opacity-30'
                                }`}
                              >
                                {cnt}
                              </span>
                            </td>
                          );
                        })}

                        {/* Other External Duties */}
                        <td className={`px-2 ${cellPad} text-center font-mono`}>
                          {row.otherExternalCount > 0 ? (
                            <div className="flex flex-wrap justify-center gap-1">
                              {row.externalBreakdown.map((item) => (
                                <span
                                  key={item.code}
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                    isTvFullscreen
                                      ? getDutyToneTvDark(item.tone)
                                      : getDutyToneLight(item.tone)
                                  }`}
                                >
                                  {item.shortLabel}:{item.count}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-sm opacity-30">0</span>
                          )}
                        </td>

                        {/* Station Desk Breakup (SSI / CCTNS / GD / Malkhana) */}
                        <td className={`px-2.5 ${cellPad}`}>
                          {row.stationDeskPills.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {row.stationDeskPills.map((p) => (
                                <span
                                  key={p.code}
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                    isTvFullscreen
                                      ? 'border-slate-700 bg-slate-800/90 text-slate-200'
                                      : 'border-slate-200 bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {p.shortLabel}:{' '}
                                  <span className="font-bold">{p.count}</span>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] opacity-35">—</span>
                          )}
                        </td>

                        {/* Actual Present Strength */}
                        <td className={`px-3 ${cellPad} text-right`}>
                          <span
                            className={`inline-flex min-w-[78px] items-center justify-center rounded-lg border px-2 py-0.5 font-mono text-sm font-extrabold ${
                              row.pctPresent < 65
                                ? isTvFullscreen
                                  ? 'border-rose-500/50 bg-rose-500/25 text-rose-200'
                                  : 'border-rose-300 bg-rose-50 text-rose-800'
                                : row.pctPresent < 80
                                  ? isTvFullscreen
                                    ? 'border-amber-500/50 bg-amber-500/25 text-amber-200'
                                    : 'border-amber-300 bg-amber-50 text-amber-900'
                                  : isTvFullscreen
                                    ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            }`}
                          >
                            {row.actualPresent} ({row.pctPresent}%)
                          </span>
                        </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>

                {/* District Totals Footer Row */}
                <tfoot>
                  <tr
                    className={
                      isTvFullscreen
                        ? 'border-t-2 border-amber-400/50 bg-[#091528] text-sm font-extrabold text-white'
                        : 'border-t-2 border-slate-300 bg-slate-100 text-sm font-extrabold text-slate-900'
                    }
                  >
                    <td className="px-3 py-2.5" colSpan={2}>
                      {language === 'hi'
                        ? `कुल योग (${summary.totalUnits} इकाइयाँ)`
                        : `District Total (${summary.totalUnits} units)`}
                    </td>
                    <td className="px-2 py-2.5 text-center font-mono">
                      {summary.totalStrength}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={
                          summary.shoOutCount > 0
                            ? isTvFullscreen
                              ? 'text-rose-400'
                              : 'text-rose-700'
                            : isTvFullscreen
                              ? 'text-emerald-400'
                              : 'text-emerald-700'
                        }
                      >
                        {language === 'hi'
                          ? `${summary.shoOutCount} प्रभारी अवकाश पर`
                          : `${summary.shoOutCount} SHO(s) on leave`}
                      </span>
                    </td>
                    <td
                      className={`px-2 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-indigo-300' : 'text-indigo-700'
                      }`}
                    >
                      {summary.inspOut}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-sky-300' : 'text-sky-700'
                      }`}
                    >
                      {summary.siOut}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-amber-300' : 'text-amber-800'
                      }`}
                    >
                      {summary.hcOut}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-emerald-300' : 'text-emerald-700'
                      }`}
                    >
                      {summary.constOut}
                    </td>
                    {hasOtherColumn && (
                      <td className="px-2 py-2.5 text-center font-mono">
                        {summary.otherOut}
                      </td>
                    )}
                    <td className="px-2 py-2.5 text-center font-mono">
                      {summary.totalOut}
                    </td>
                    {dedicatedDutyTypes.map((dt) => (
                      <td
                        key={dt.code}
                        className={`px-2 py-2.5 text-center font-mono ${
                          isTvFullscreen ? 'text-amber-300' : 'text-amber-800'
                        }`}
                      >
                        {summary.dedicatedTotals[dt.code] ?? 0}
                      </td>
                    ))}
                    <td
                      className={`px-2 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-indigo-300' : 'text-indigo-700'
                      }`}
                    >
                      {summary.otherExternalTotal}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono text-xs">
                      {language === 'hi'
                        ? `डेस्क योग: ${summary.stationDeskTotal}`
                        : `Desk Total: ${summary.stationDeskTotal}`}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono ${
                        isTvFullscreen ? 'text-emerald-300' : 'text-emerald-700'
                      }`}
                    >
                      {summary.actualPresentTotal} ({summary.actualPresentPct}%)
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-1">
              {Array.from({ length: totalPages }).map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPageIndex(idx)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                    safePageIndex === idx
                      ? isTvFullscreen
                        ? 'bg-amber-400 text-[#071121]'
                        : 'bg-[#0F2744] text-white'
                      : isTvFullscreen
                        ? 'bg-slate-800 text-slate-300'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {language === 'hi' ? `पृष्ठ ${idx + 1}` : `Page ${idx + 1}`}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {/* Unit Personnel Breakdown Modal */}
      <Modal
        open={Boolean(selectedUnitDetails)}
        onClose={() => setSelectedUnitId(null)}
        maxWidthClass="max-w-4xl"
        title={
          selectedUnitDetails
            ? language === 'hi'
              ? `${selectedUnitDetails.row.unit.name_hi} — बल एवं ड्यूटी विवरण`
              : `${selectedUnitDetails.row.unit.name_en} — Personnel Breakdown`
            : ''
        }
        subtitle={
          selectedUnitDetails
            ? `${
                language === 'hi'
                  ? selectedUnitDetails.row.circle.titleHi
                  : selectedUnitDetails.row.circle.titleEn
              }${
                selectedUnitDetails.row.shoName
                  ? ` · ${
                      language === 'hi' ? 'प्रभारी:' : 'SHO:'
                    } ${selectedUnitDetails.row.shoName}`
                  : ''
              }`
            : undefined
        }
      >
        {selectedUnitDetails && (
          <div className="space-y-5">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold text-slate-500">
                  {language === 'hi' ? 'कुल तैनात बल' : 'Total Strength'}
                </p>
                <p className="mt-0.5 text-xl font-extrabold text-slate-900">
                  {selectedUnitDetails.row.totalStrength}
                </p>
                <p className="text-[10px] text-slate-500">
                  I:{selectedUnitDetails.row.rankStrength.INSP} · S:
                  {selectedUnitDetails.row.rankStrength.SI} · H:
                  {selectedUnitDetails.row.rankStrength.HC} · C:
                  {selectedUnitDetails.row.rankStrength.CONST}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-[11px] font-semibold text-emerald-700">
                  {language === 'hi' ? 'वास्तविक उपलब्ध' : 'Actual Present'}
                </p>
                <p className="mt-0.5 text-xl font-extrabold text-emerald-800">
                  {selectedUnitDetails.row.actualPresent} (
                  {selectedUnitDetails.row.pctPresent}%)
                </p>
                <p className="text-[10px] text-emerald-700">
                  {language === 'hi'
                    ? `डेस्क ड्यूटी: ${selectedUnitDetails.row.stationDeskPresent}`
                    : `Desk duty: ${selectedUnitDetails.row.stationDeskPresent}`}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-[11px] font-semibold text-amber-800">
                  {language === 'hi' ? 'बाहरी ड्यूटी पर' : 'Out-Duty'}
                </p>
                <p className="mt-0.5 text-xl font-extrabold text-amber-900">
                  {selectedUnitDetails.row.externalOutTotal}
                </p>
                <p className="text-[10px] text-amber-700">
                  RJB: {selectedUnitDetails.row.rjbCount} · Yellow:{' '}
                  {selectedUnitDetails.row.yellowCount}
                </p>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
                <p className="text-[11px] font-semibold text-sky-700">
                  {language === 'hi' ? 'अवकाश पर' : 'On Leave'}
                </p>
                <p className="mt-0.5 text-xl font-extrabold text-sky-900">
                  {selectedUnitDetails.row.totalWithShoOut}
                </p>
                <p className="text-[10px] text-sky-700">
                  {language === 'hi'
                    ? `रवानगी शेष: ${selectedUnitDetails.row.approvedReadyCount}`
                    : `Approved ready: ${selectedUnitDetails.row.approvedReadyCount}`}
                </p>
              </div>
            </div>

            {/* Out-Duty Personnel */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                {language === 'hi'
                  ? `बाहरी ड्यूटी पर कार्मिक (${selectedUnitDetails.outDutyMembers.length})`
                  : `External Out-Duty Personnel (${selectedUnitDetails.outDutyMembers.length})`}
              </h3>
              {selectedUnitDetails.outDutyMembers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                  {language === 'hi'
                    ? 'वर्तमान में कोई भी कार्मिक बाहरी ड्यूटी पर नहीं है।'
                    : 'No personnel currently deployed on out-duty.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {selectedUnitDetails.outDutyMembers.map(
                    ({ dep, person, rankCode, dutyType, onLeaveAlso }) => (
                      <div
                        key={dep.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {person ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setProfileDrawerTarget({
                                    id: person.id,
                                    full_name: person.full_name,
                                    pno_number: person.pno_number,
                                    mobile: person.mobile,
                                    cug_number: person.cug_number,
                                    rank: person.rank_id
                                      ? snapshot?.ranksById[person.rank_id] ?? null
                                      : null,
                                    unit: selectedUnitDetails.row.unit,
                                  })
                                }
                                className="text-left font-bold text-[#0F2744] underline-offset-2 hover:underline"
                              >
                                {person.full_name}
                              </button>
                            ) : (
                              <span className="font-bold text-slate-900">—</span>
                            )}
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                              {rankCode}
                            </span>
                            {person?.pno_number && (
                              <span className="font-mono text-[11px] text-slate-500">
                                PNO {person.pno_number}
                              </span>
                            )}
                            {(person?.mobile || person?.cug_number) && (
                              <a
                                href={`tel:${(person.mobile || person.cug_number || '').replace(/[^\d+]/g, '')}`}
                                className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <Phone className="h-2.5 w-2.5" />
                                <span>{person.mobile || person.cug_number}</span>
                              </a>
                            )}
                            {onLeaveAlso && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                {language === 'hi' ? 'अवकाश में गिनती' : 'Counted in Leave'}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            GD: <span className="font-mono">{dep.ravanagi_gd_no}</span> ·{' '}
                            {formatTimestampIst(dep.started_at, language)}
                            {dep.duty_location ? ` · ${dep.duty_location}` : ''}
                            {dep.expected_return_date
                              ? ` · ${
                                  language === 'hi' ? 'संभावित वापसी:' : 'Est. return:'
                                } ${formatDisplayDate(dep.expected_return_date, language)}`
                              : ''}
                          </p>
                        </div>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                            dutyType?.badge_tone ?? 'indigo'
                          )}`}
                        >
                          {dutyType
                            ? language === 'hi'
                              ? dutyType.name_hi
                              : dutyType.name_en
                            : dep.duty_type_code}
                        </span>
                      </div>
                    )
                  )}
                </div>
              )}
            </section>

            {/* On Leave / Overstay Personnel */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                {language === 'hi'
                  ? `अवकाश / ओवरस्टे एवं रवानगी शेष (${selectedUnitDetails.leaveMembers.length})`
                  : `On Leave, Overstay & Approved Ready (${selectedUnitDetails.leaveMembers.length})`}
              </h3>
              {selectedUnitDetails.leaveMembers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                  {language === 'hi'
                    ? 'कोई सक्रिय अवकाश रिकॉर्ड नहीं है।'
                    : 'No active leave records in this unit.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {selectedUnitDetails.leaveMembers.map(
                    ({ leave, person, rankCode, isSho, isCounted }) => (
                      <div
                        key={leave.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {person ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setProfileDrawerTarget({
                                    id: person.id,
                                    full_name: person.full_name,
                                    pno_number: person.pno_number,
                                    mobile: person.mobile,
                                    cug_number: person.cug_number,
                                    rank: person.rank_id
                                      ? snapshot?.ranksById[person.rank_id] ?? null
                                      : null,
                                    unit: selectedUnitDetails.row.unit,
                                  })
                                }
                                className="text-left font-bold text-[#0F2744] underline-offset-2 hover:underline"
                              >
                                {person.full_name}
                              </button>
                            ) : (
                              <span className="font-bold text-slate-900">—</span>
                            )}
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                              {rankCode}
                            </span>
                            {isSho && (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                                SHO
                              </span>
                            )}
                            {person?.pno_number && (
                              <span className="font-mono text-[11px] text-slate-500">
                                PNO {person.pno_number}
                              </span>
                            )}
                            {(person?.mobile || person?.cug_number) && (
                              <a
                                href={`tel:${(person.mobile || person.cug_number || '').replace(/[^\d+]/g, '')}`}
                                className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <Phone className="h-2.5 w-2.5" />
                                <span>{person.mobile || person.cug_number}</span>
                              </a>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {leave.leave_type} · {formatDisplayDate(leave.start_date, language)} –{' '}
                            {formatDisplayDate(leave.end_date, language)}
                            {leave.gd_departure_no
                              ? ` · GD ${leave.gd_departure_no}`
                              : ''}
                          </p>
                        </div>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                            leave.status === 'OVERSTAY'
                              ? 'border-rose-300 bg-rose-50 text-rose-700'
                              : leave.status === 'DEPARTED'
                                ? 'border-sky-300 bg-sky-50 text-sky-800'
                                : isCounted
                                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                          }`}
                        >
                          {leave.status === 'OVERSTAY'
                            ? language === 'hi'
                              ? 'ओवरस्टे'
                              : 'OVERSTAY'
                            : leave.status === 'DEPARTED'
                              ? language === 'hi'
                                ? 'अवकाश पर (GD Out)'
                                : 'ON LEAVE'
                              : language === 'hi'
                                ? 'स्वीकृत (रवानगी शेष)'
                                : 'APPROVED READY'}
                        </span>
                      </div>
                    )
                  )}
                </div>
              )}
            </section>

            {/* Station Desk Roles */}
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                {language === 'hi'
                  ? `थाना डेस्क ड्यूटी पर तैनात (${selectedUnitDetails.stationDeskMembers.length})`
                  : `Present Station Desk Roles (${selectedUnitDetails.stationDeskMembers.length})`}
              </h3>
              {selectedUnitDetails.stationDeskMembers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                  {language === 'hi'
                    ? 'कोई थाना डेस्क पद निर्दिष्ट नहीं है।'
                    : 'No station desk posts assigned among present personnel.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {selectedUnitDetails.stationDeskMembers.map(
                    ({ person, rankCode, post }) => (
                      <div
                        key={person.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setProfileDrawerTarget({
                                  id: person.id,
                                  full_name: person.full_name,
                                  pno_number: person.pno_number,
                                  mobile: person.mobile,
                                  cug_number: person.cug_number,
                                  rank: person.rank_id
                                    ? snapshot?.ranksById[person.rank_id] ?? null
                                    : null,
                                  unit: selectedUnitDetails.row.unit,
                                })
                              }
                              className="text-left font-bold text-[#0F2744] underline-offset-2 hover:underline"
                            >
                              {person.full_name}
                            </button>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                              {rankCode}
                            </span>
                            {person.pno_number && (
                              <span className="font-mono text-[11px] text-slate-500">
                                PNO {person.pno_number}
                              </span>
                            )}
                            {(person.mobile || person.cug_number) && (
                              <a
                                href={`tel:${(person.mobile || person.cug_number || '').replace(/[^\d+]/g, '')}`}
                                className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <Phone className="h-2.5 w-2.5" />
                                <span>{person.mobile || person.cug_number}</span>
                              </a>
                            )}
                          </div>
                          {person.duty_post_note && (
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {person.duty_post_note}
                            </p>
                          )}
                        </div>
                        <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {post
                            ? language === 'hi'
                              ? post.name_hi
                              : post.name_en
                            : person.duty_post_code}
                        </span>
                      </div>
                    )
                  )}
                </div>
              )}
            </section>

            {isSuperAdmin && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const uid = selectedUnitDetails.row.unit.id;
                    setSelectedUnitId(null);
                    setDutyManagerState({ open: true, unitId: uid });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  <span>
                    {language === 'hi'
                      ? 'डेस्क / RJB ड्यूटी संपादित करें'
                      : 'Edit Desk / Out-Duty'}
                  </span>
                </button>
                <Link
                  href={`/admin/users?unit=${selectedUnitDetails.row.unit.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Manage Unit Personnel</span>
                  <ExternalLink className="h-3 w-3 opacity-60" />
                </Link>
                <Link
                  href={`/admin/master-leaves?unit=${selectedUnitDetails.row.unit.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  <span>Unit Leave Tracker</span>
                  <ExternalLink className="h-3 w-3 opacity-60" />
                </Link>
                <Link
                  href={`/admin/units?search=${encodeURIComponent(selectedUnitDetails.row.unit.name_en)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  <span>Unit Setup</span>
                  <ExternalLink className="h-3 w-3 opacity-60" />
                </Link>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Super Admin Unit Desk & Out-Duty Manager Modal */}
      {isSuperAdmin && (
        <Modal
          open={dutyManagerState.open}
          onClose={() => setDutyManagerState({ open: false })}
          maxWidthClass="max-w-5xl"
          title={
            language === 'hi'
              ? 'इकाई डेस्क पद व बाहरी ड्यूटी (RJB / Yellow Zone) प्रबंधन'
              : 'Manage Unit Desk Posts & Out-Duty (RJB / Yellow Zone)'
          }
          subtitle={
            language === 'hi'
              ? 'किसी भी थाने या शाखा के कार्मिकों को SSI, CCTNS, GD, मालखाना या RJB / Yellow Zone ड्यूटी टैग करें'
              : 'Assign Station Desk roles (SSI, CCTNS, GD, Malkhana) or mark RJB / Yellow Zone deployments for any unit'
          }
        >
          {dutyManagerState.open && (
            <UnitDutiesWorkspace
              language={language}
              preferredUnitId={dutyManagerState.unitId}
              onDataChanged={() => void syncBoard('manual')}
            />
          )}
        </Modal>
      )}

      {profileDrawerTarget && (
        <PersonnelLeaveProfileDrawer
          profile={profileDrawerTarget}
          showAdminUserMgmtLink={isSuperAdmin}
          onClose={() => setProfileDrawerTarget(null)}
        />
      )}
    </div>
  );
}
