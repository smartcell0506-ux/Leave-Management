'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Tv,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import {
  addDaysToYmd,
  formatDisplayDate,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import {
  resolveUnitCircleInfo,
  type CircleInfo,
} from '@/lib/circle-grouping';
import type {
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
  'id' | 'name_en' | 'name_hi' | 'unit_type' | 'is_active'
>;
type RankSnippet = Pick<Rank, 'id' | 'code' | 'name_en' | 'name_hi'>;
type ProfileSnippet = Pick<
  Profile,
  'id' | 'full_name' | 'rank_id' | 'unit_id' | 'role' | 'is_active' | 'duty_post_code'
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
  for (const u of snap.units) {
    const l1Id = snap.l1SeatIdByUnitId[u.id];
    const l1Seat = l1Id ? snap.seatsById[l1Id] : undefined;
    const shoId = l1Seat?.user_id ?? null;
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
    counts[u.id] = `${unitOut}:${shoCounted ? 1 : 0}`;
  }
  return counts;
}

async function fetchTvBoardSnapshot(): Promise<TvBoardSnapshot> {
  const supabase = createClient();

  await Promise.allSettled([
    supabase.rpc('flag_overstay_leaves'),
    supabase.rpc('expire_unactioned_leaves'),
  ]);

  const [unitsRes, ranksRes, seatsRes, routingRes, allProfiles, leaves] =
    await Promise.all([
      supabase
        .from('units')
        .select('id, name_en, name_hi, unit_type, is_active')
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
          .select('id, full_name, rank_id, unit_id, role, is_active, duty_post_code')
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
    ]);

  if (unitsRes.error) throw unitsRes.error;
  if (ranksRes.error) throw ranksRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (routingRes.error) throw routingRes.error;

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
    syncedAtIso: new Date().toISOString(),
  };
}

export interface LiveTvBoardViewProps {
  initialTab?: string;
  initialCircle?: string;
}

function parseTvUnitTab(val?: string): UnitScopeTab {
  const upper = (val ?? '').trim().toUpperCase();
  if (upper === 'THANA' || upper === 'OFFICES' || upper === 'ALL') {
    return upper;
  }
  return 'THANA';
}

export function LiveTvBoardView({
  initialTab,
  initialCircle,
}: LiveTvBoardViewProps = {}) {
  const { language } = useLanguage();
  const toast = useToast();

  const [snapshot, setSnapshot] = useState<TvBoardSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [unitTab, setUnitTab] = useState<UnitScopeTab>(() =>
    parseTvUnitTab(initialTab)
  );
  const [circleFilter, setCircleFilter] = useState<string>(initialCircle || 'ALL');

  useEffect(() => {
    queueMicrotask(() => {
      if (initialTab !== undefined) setUnitTab(parseTvUnitTab(initialTab));
      if (initialCircle !== undefined) setCircleFilter(initialCircle || 'ALL');
    });
  }, [initialTab, initialCircle]);
  const [countMode, setCountMode] = useState<LeaveCountMode>('OUT');
  const [isTvFullscreen, setIsTvFullscreen] = useState(false);
  const [autoCycle, setAutoCycle] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [realtimeLive, setRealtimeLive] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [changedUnitIds, setChangedUnitIds] = useState<Record<string, boolean>>({});

  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const prevRowSignatureRef = useRef<Record<string, string>>({});
  const lastYmdRef = useRef<string>(getTodayIstYmd());
  const tvFullscreenRef = useRef(false);

  useEffect(() => {
    tvFullscreenRef.current = isTvFullscreen;
  }, [isTvFullscreen]);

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
        {
          event: '*',
          schema: 'public',
          table: 'leave_applications',
        },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'seats',
        },
        queueRealtimeSync
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'profiles',
        },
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
      if (!document.fullscreenElement && tvFullscreenRef.current) {
        setIsTvFullscreen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && tvFullscreenRef.current) {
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
        }
      } catch {
        // Fallback overlay fullscreen works even when browser blocks requestFullscreen
      }
    } else {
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

    const filteredUnits = snapshot.units.filter((u) => {
      if (unitTab === 'THANA' && u.unit_type !== 'THANA') return false;
      if (unitTab === 'OFFICES' && u.unit_type === 'THANA') return false;
      if (circleFilter !== 'ALL') {
        const c = resolveUnitCircleInfo(
          u.id,
          u.unit_type,
          snapshot.l2SeatIdByUnitId,
          snapshot.seatsById,
          snapshot.profilesById
        );
        if (c.circleKey !== circleFilter) return false;
      }
      return true;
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
      const actingShoName = actingProfile?.full_name ?? null;
      const ssiMember = unitStaff.find((m) => {
        if (m.duty_post_code !== 'SSI' || m.id === shoUserId) return false;
        const lv = leaveByApplicant[m.id];
        return !(lv && (lv.status === 'DEPARTED' || lv.status === 'OVERSTAY'));
      });
      const ssiName = ssiMember?.full_name ?? null;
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

      const totalRankOut = constCount + hcCount + siCount + inspCount + otherCount;
      const totalWithShoOut = totalRankOut + (shoCountedAsOut ? 1 : 0);
      const totalStrength = unitStaff.length;
      const pctOut =
        totalStrength > 0 ? Math.round((totalWithShoOut / totalStrength) * 100) : 0;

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
  }, [snapshot, unitTab, circleFilter, countMode, todayYmd, tomorrowYmd]);

  const circleTotalsByKey = useMemo(() => {
    const map: Record<
      string,
      { unitsCount: number; strength: number; out: number }
    > = {};
    for (const r of boardRows) {
      const k = r.circle.circleKey;
      if (!map[k]) map[k] = { unitsCount: 0, strength: 0, out: 0 };
      map[k].unitsCount += 1;
      map[k].strength += r.totalStrength;
      map[k].out += r.totalWithShoOut;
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
    const shoOutThanaNames: string[] = [];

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
      if (r.shoStatus === 'ON_LEAVE' || r.shoStatus === 'OVERSTAY') {
        shoOutCount += 1;
        shoOutThanaNames.push(language === 'hi' ? r.unit.name_hi : r.unit.name_en);
      }
    }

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
      shoOutThanaNames,
    };
  }, [boardRows, language]);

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
                  ? 'अयोध्या पुलिस — रैंक-वार लाइव अवकाश कमांड बोर्ड'
                  : 'Ayodhya Police — Live Rank-Wise Leave Board'}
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
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  Page {safePageIndex + 1}/{totalPages}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Controls: 2 clean uniform rows */}
        <div className="flex flex-col gap-2 lg:items-end">
          {/* Row 1: Unit Scope Tabs + Circle Filter */}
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
                  { key: 'THANA', en: '21 Thanas', hi: 'थाने (21)' },
                  { key: 'OFFICES', en: 'Lines / Offices', hi: 'लाइन / कार्यालय' },
                  { key: 'ALL', en: 'All Units', hi: 'सभी इकाइयाँ' },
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
          </div>

          {/* Row 2: Mode, Auto Cycle, Refresh, Fullscreen TV */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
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

            {/* TV Fullscreen Kiosk Toggle */}
            <button
              type="button"
              onClick={() => void toggleTvFullscreen()}
              className={`col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-bold whitespace-nowrap shadow-xs transition-colors sm:col-span-1 sm:h-9 sm:min-h-0 ${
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
                  <span>{language === 'hi' ? 'TV फुलस्क्रीन मोड' : 'Fullscreen TV Mode'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Top District Summary Strip */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className={`rounded-2xl border p-3.5 shadow-2xs ${cardSurface}`}>
          <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'कुल अवकाश पर' : 'Total Out on Leave'}
          </p>
          <p className="mt-1 text-2xl font-extrabold sm:text-3xl">
            {isLoading ? '—' : summary.totalOut}
          </p>
          <p className="mt-0.5 text-[11px] opacity-70">
            {language === 'hi'
              ? `कुल बल: ${summary.totalStrength} (${summary.totalUnits} इकाइयाँ)`
              : `of ${summary.totalStrength} strength (${summary.totalUnits} units)`}
          </p>
        </div>

        {/* Dedicated Thana Prabhari Card */}
        <div
          className={`rounded-2xl border p-3.5 shadow-2xs ${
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
            <p className="text-[11px] font-bold uppercase tracking-wider">
              {language === 'hi' ? 'थाना प्रभारी अवकाश पर' : 'Thana Prabhari Out'}
            </p>
            <Shield className="h-4 w-4 shrink-0 opacity-80" />
          </div>
          <p className="mt-1 text-2xl font-extrabold sm:text-3xl">
            {isLoading ? '—' : summary.shoOutCount}
          </p>
          <p className="mt-0.5 truncate text-[11px] font-medium opacity-85">
            {summary.shoOutThanaNames.length > 0
              ? summary.shoOutThanaNames.join(', ')
              : language === 'hi'
                ? 'सभी प्रभारी ड्यूटी पर'
                : 'All SHOs on duty'}
          </p>
        </div>

        <div className={`rounded-2xl border p-3.5 shadow-2xs ${cardSurface}`}>
          <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'निरीक्षक (INSP)' : 'Inspector (INSP)'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              isTvFullscreen ? 'text-indigo-400' : 'text-indigo-700'
            }`}
          >
            {isLoading ? '—' : summary.inspOut}
          </p>
          <p className="mt-0.5 text-[11px] opacity-65">
            {language === 'hi' ? 'प्रभारी के अतिरिक्त' : 'Excl. Prabhari col'}
          </p>
        </div>

        <div className={`rounded-2xl border p-3.5 shadow-2xs ${cardSurface}`}>
          <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'उप-निरीक्षक (SI)' : 'Sub-Inspector (SI)'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              isTvFullscreen ? 'text-sky-400' : 'text-sky-700'
            }`}
          >
            {isLoading ? '—' : summary.siOut}
          </p>
          <p className="mt-0.5 text-[11px] opacity-65">
            {language === 'hi' ? 'अवकाश पर उ०नि०' : 'SIs out on leave'}
          </p>
        </div>

        <div className={`rounded-2xl border p-3.5 shadow-2xs ${cardSurface}`}>
          <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'मुख्य आरक्षी (HC)' : 'Head Constable (HC)'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              isTvFullscreen ? 'text-amber-400' : 'text-amber-700'
            }`}
          >
            {isLoading ? '—' : summary.hcOut}
          </p>
          <p className="mt-0.5 text-[11px] opacity-65">
            {language === 'hi' ? 'अवकाश पर मुख्य आरक्षी' : 'HCs out on leave'}
          </p>
        </div>

        <div className={`rounded-2xl border p-3.5 shadow-2xs ${cardSurface}`}>
          <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
            {language === 'hi' ? 'आरक्षी (CONST)' : 'Constable (CONST)'}
          </p>
          <p
            className={`mt-1 text-2xl font-extrabold sm:text-3xl ${
              isTvFullscreen ? 'text-emerald-400' : 'text-emerald-700'
            }`}
          >
            {isLoading ? '—' : summary.constOut}
          </p>
          <p className="mt-0.5 text-[11px] opacity-65">
            {summary.overstayTotal > 0 ? (
              <span className="font-bold text-rose-500">
                {summary.overstayTotal} OVERSTAY
              </span>
            ) : (
              <span>
                {language === 'hi'
                  ? `रवानगी हेतु तैयार: ${summary.approvedReadyTotal}`
                  : `Approved ready: ${summary.approvedReadyTotal}`}
              </span>
            )}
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
          className={`rounded-2xl border border-dashed p-10 text-center text-xs ${cardSurface}`}
        >
          {language === 'hi'
            ? 'चयनित सर्किल/फ़िल्टर में कोई इकाई नहीं मिली।'
            : 'No units match the selected filter.'}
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
              return (
                <React.Fragment key={row.unit.id}>
                  {showCircleHeader && (
                    <div
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-bold ${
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
                          {cStats.out}/{cStats.strength}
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
                    <div>
                      {isTvFullscreen ? (
                        <p className="text-sm font-bold">
                          {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                        </p>
                      ) : (
                        <Link
                          href={`/admin/force-strength?search=${encodeURIComponent(row.unit.name_en)}`}
                          className="text-sm font-bold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                        </Link>
                      )}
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
                    </div>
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
                        : row.shoStatus === 'VACANT' || row.shoStatus === 'OFFICE_DIRECT'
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

                  {/* Rank Grid */}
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
                    <th className="px-3.5 py-2.5">#</th>
                    <th className="px-3.5 py-2.5">
                      {language === 'hi' ? 'थाना / इकाई' : 'Thana / Unit'}
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      {language === 'hi' ? 'कुल बल' : 'Strength'}
                    </th>
                    <th className="px-3.5 py-2.5">
                      {language === 'hi'
                        ? 'थाना प्रभारी / प्रमुख (SHO)'
                        : 'Thana Prabhari (SHO)'}
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      {language === 'hi' ? 'निरीक्षक (INSP)' : 'Inspector'}
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      {language === 'hi' ? 'उ०नि० (SI)' : 'SI'}
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      {language === 'hi' ? 'मु०आ० (HC)' : 'Head Const.'}
                    </th>
                    <th className="px-3 py-2.5 text-center">
                      {language === 'hi' ? 'आरक्षी (CONST)' : 'Constable'}
                    </th>
                    {hasOtherColumn && (
                      <th className="px-3 py-2.5 text-center">
                        {language === 'hi' ? 'अन्य' : 'Other'}
                      </th>
                    )}
                    <th className="px-3.5 py-2.5 text-right">
                      {language === 'hi' ? 'कुल अवकाश (%)' : 'Total Out (%)'}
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
                              colSpan={hasOtherColumn ? 10 : 9}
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
                                  <span className="font-mono text-[11px] font-bold opacity-85">
                                    {cStats.unitsCount}{' '}
                                    {language === 'hi' ? 'इकाइयाँ' : 'units'} ·{' '}
                                    {language === 'hi' ? 'कुल बल:' : 'Strength:'}{' '}
                                    {cStats.strength} ·{' '}
                                    {language === 'hi' ? 'अवकाश पर:' : 'Out:'}{' '}
                                    {cStats.out}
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
                          {isTvFullscreen ? (
                            <p className="text-sm font-bold text-white">
                              {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                            </p>
                          ) : (
                            <Link
                              href={`/admin/force-strength?search=${encodeURIComponent(row.unit.name_en)}`}
                              className="text-sm font-bold text-slate-900 underline-offset-2 hover:text-[#0F2744] hover:underline"
                            >
                              {language === 'hi' ? row.unit.name_hi : row.unit.name_en}
                            </Link>
                          )}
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
                                  ? 'कम्प्यूटर ऑपरेटर / अन्य रैंक (मुख्य 4 रैंक्स के अतिरिक्त)'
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
                                    ? 'border-rose-400/60 bg-rose-600/35 text-rose-100'
                                    : 'border-rose-300 bg-rose-100 text-rose-800'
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
                            className={`px-3 ${cellPad} text-center font-mono text-sm font-bold`}
                          >
                            <span className={row.otherCount > 0 ? '' : 'opacity-30'}>
                              {row.otherCount}
                            </span>
                          </td>
                        )}

                        <td className={`px-3.5 ${cellPad} text-right`}>
                          <div className="inline-flex items-center justify-end gap-2">
                            {row.overstayCount > 0 && (
                              <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {row.overstayCount} OVERSTAY
                              </span>
                            )}
                            <span
                              className={`inline-flex min-w-[68px] items-center justify-center rounded-lg border px-2 py-0.5 font-mono text-sm font-extrabold ${
                                row.pctOut >= 20
                                  ? isTvFullscreen
                                    ? 'border-rose-500/50 bg-rose-500/25 text-rose-200'
                                    : 'border-rose-300 bg-rose-50 text-rose-800'
                                  : row.pctOut >= 15
                                    ? isTvFullscreen
                                      ? 'border-amber-500/50 bg-amber-500/25 text-amber-200'
                                      : 'border-amber-300 bg-amber-50 text-amber-900'
                                    : row.totalWithShoOut > 0
                                      ? isTvFullscreen
                                        ? 'border-slate-700 bg-slate-800 text-white'
                                        : 'border-slate-200 bg-slate-100 text-slate-900'
                                      : 'border-transparent opacity-45'
                              }`}
                            >
                              {row.totalWithShoOut} ({row.pctOut}%)
                            </span>
                          </div>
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
                    <td className="px-3.5 py-2.5" colSpan={2}>
                      {language === 'hi'
                        ? `कुल योग (${summary.totalUnits} इकाइयाँ)`
                        : `District Total (${summary.totalUnits} units)`}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono">
                      {summary.totalStrength}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={
                          summary.shoOutCount > 0
                            ? isTvFullscreen
                              ? 'text-rose-300'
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
                      className={`px-3 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-indigo-300' : 'text-indigo-700'
                      }`}
                    >
                      {summary.inspOut}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-sky-300' : 'text-sky-700'
                      }`}
                    >
                      {summary.siOut}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-amber-300' : 'text-amber-700'
                      }`}
                    >
                      {summary.hcOut}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-center font-mono ${
                        isTvFullscreen ? 'text-emerald-300' : 'text-emerald-700'
                      }`}
                    >
                      {summary.constOut}
                    </td>
                    {hasOtherColumn && (
                      <td className="px-3 py-2.5 text-center font-mono">
                        {summary.otherOut}
                      </td>
                    )}
                    <td className="px-3.5 py-2.5 text-right font-mono">
                      {summary.totalOut} (
                      {summary.totalStrength > 0
                        ? Math.round((summary.totalOut / summary.totalStrength) * 100)
                        : 0}
                      %)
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
    </div>
  );
}
