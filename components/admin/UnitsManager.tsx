'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BookOpenCheck,
  Building2,
  CheckCircle2,
  Edit2,
  Layers,
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { buildSeatAutoFill, syncProfileSeatLink } from '@/lib/admin/seat-sync';
import { recordAdminAuditLog, recordAdminAuditLogs } from '@/lib/admin/audit-log-client';
import {
  OfficerSearchCombobox,
  normalizeOfficerRow,
  type OfficerOption,
} from '@/components/admin/OfficerSearchCombobox';
import {
  UNIT_TYPE_META,
  UNIT_TYPE_ORDER,
  getUnitTypeBadgeClass,
  getUnitTypeLabel,
  getUnitTypeSortRank,
} from '@/lib/unit-types';
import type { RoutingMatrix, Seat, Unit, UnitType } from '@/types/database';

type FilterCategory =
  | 'ALL'
  | 'GD_DESKS'
  | 'THANA'
  | 'POLICE_LINE'
  | 'WING'
  | 'PESHI'
  | 'OFFICE';

interface ResolvedUnitAuthority {
  hasRoute: boolean;
  l1Kind: 'DEDICATED' | 'DIRECT_SENIOR' | 'UNASSIGNED';
  directLevelLabel: string;
  l1Seat: Seat | null;
  l1OfficerDisplay: string | null;
  chainSeats: Array<{ lvl: string; seat: Seat }>;
}

function resolveUnitAuthorityDisplay(
  route: RoutingMatrix | undefined,
  seatsById: Map<string, Seat>,
  officersById: Record<string, OfficerOption>
): ResolvedUnitAuthority {
  if (!route) {
    return {
      hasRoute: false,
      l1Kind: 'UNASSIGNED',
      directLevelLabel: 'L2',
      l1Seat: null,
      l1OfficerDisplay: null,
      chainSeats: [],
    };
  }

  const l1Seat = route.level_1_seat_id
    ? seatsById.get(route.level_1_seat_id) ?? null
    : null;
  const l1Officer = l1Seat?.user_id ? officersById[l1Seat.user_id] ?? null : null;
  const l1OfficerDisplay =
    l1Seat?.current_officer_name || l1Officer?.full_name || null;

  const isDirectSeniorL1 = Boolean(l1Seat && l1Seat.authority_level > 1);

  const rawChain: Array<{ lvl: string; seat: Seat } | null> = [
    isDirectSeniorL1 && l1Seat
      ? { lvl: `L${l1Seat.authority_level}`, seat: l1Seat }
      : null,
    route.level_2_seat_id
      ? { lvl: 'L2', seat: seatsById.get(route.level_2_seat_id) as Seat }
      : null,
    route.level_3_seat_id
      ? { lvl: 'L3', seat: seatsById.get(route.level_3_seat_id) as Seat }
      : null,
    route.level_4_seat_id
      ? { lvl: 'L4', seat: seatsById.get(route.level_4_seat_id) as Seat }
      : null,
  ];

  const seenSeatIds = new Set<string>();
  const chainSeats: Array<{ lvl: string; seat: Seat }> = [];
  for (const item of rawChain) {
    if (!item || !item.seat) continue;
    if (seenSeatIds.has(item.seat.id)) continue;
    seenSeatIds.add(item.seat.id);
    chainSeats.push(item);
  }

  if (l1Seat && l1Seat.authority_level === 1) {
    return {
      hasRoute: true,
      l1Kind: 'DEDICATED',
      directLevelLabel: 'L1',
      l1Seat,
      l1OfficerDisplay,
      chainSeats,
    };
  }

  const directLevelLabel = isDirectSeniorL1 && l1Seat
    ? `L${l1Seat.authority_level}`
    : chainSeats[0]?.lvl ?? 'L2';

  return {
    hasRoute: true,
    l1Kind: 'DIRECT_SENIOR',
    directLevelLabel,
    l1Seat,
    l1OfficerDisplay,
    chainSeats,
  };
}

function getUnitCategory(unit: Unit): Exclude<FilterCategory, 'ALL' | 'GD_DESKS'> {
  if (unit.unit_type === 'THANA') return 'THANA';
  if (unit.unit_type === 'POLICE_LINE') return 'POLICE_LINE';
  if (unit.unit_type === 'WING') return 'WING';
  if (unit.unit_type === 'PESHI') return 'PESHI';
  return 'OFFICE';
}

function getSeatSuggestionIds(unit: Unit, seats: Seat[]): {
  level2Id: string;
  level3Id: string;
  level4Id: string;
} {
  const byCode = new Map<string, Seat>();
  seats.forEach((s) => byCode.set(s.seat_code.toUpperCase(), s));

  const findCode = (candidates: string[]) => {
    for (const c of candidates) {
      const hit = byCode.get(c.toUpperCase());
      if (hit) return hit.id;
    }
    return '';
  };

  const defaultSsp =
    seats.find((s) => s.seat_code.toUpperCase() === 'SSP') ??
    seats.find((s) => s.seat_code.toUpperCase() === 'SSP_AYODHYA') ??
    seats.find((s) => s.authority_level === 4);

  let level2Id = '';
  let level3Id = '';

  const nameLower = unit.name_en.toLowerCase();
  if (nameLower.includes('traffic')) {
    level2Id = findCode(['CO_TRAFFIC']);
    level3Id = findCode(['ASP_PROTOCOL_TRAFFIC', 'ASP_TRAFFIC', 'ASP_CITY']);
  } else if (unit.unit_type === 'POLICE_LINE' || nameLower.includes('line')) {
    level2Id = findCode(['CO_LINES']);
    level3Id = findCode(['ASP_CITY']);
  } else if (nameLower.includes('up-112') || nameLower.includes('up 112')) {
    level2Id = findCode(['CO_OFFICE', 'CO_LINES']);
    level3Id = findCode(['ASP_CITY']);
  } else if (
    unit.unit_type === 'PESHI' ||
    unit.unit_type === 'WING' ||
    unit.unit_type === 'OFFICE'
  ) {
    const mapPairs: Array<[string, string, string]> = [
      ['co city', 'CO_CITY', 'ASP_CITY'],
      ['co ayodhya', 'CO_AYODHYA', 'ASP_CITY'],
      ['co bikapur', 'CO_BIKAPUR', 'ASP_RURAL'],
      ['co milkipur', 'CO_MILKIPUR', 'ASP_RURAL'],
      ['co sadar', 'CO_SADAR', 'ASP_RURAL'],
      ['co rudauli', 'CO_RUDAULI', 'ASP_RURAL'],
      ['co parisar', 'CO_PARISAR', 'ASP_SECURITY'],
      ['co office', 'CO_OFFICE', 'ASP_CITY'],
      ['parisar', 'CO_PARISAR', 'ASP_SECURITY'],
      ['yellow zone', 'CO_PARISAR', 'ASP_SECURITY'],
      ['addl. sp city', '', 'ASP_CITY'],
      ['addl. sp rural', '', 'ASP_RURAL'],
      ['addl. sp security', '', 'ASP_SECURITY'],
      ['addl. sp protocol', '', 'ASP_PROTOCOL_TRAFFIC'],
    ];
    for (const [needle, l2Code, l3Code] of mapPairs) {
      if (nameLower.includes(needle)) {
        if (l2Code) level2Id = findCode([l2Code]);
        if (l3Code) level3Id = findCode([l3Code]);
        break;
      }
    }
    if (!level2Id && !nameLower.startsWith('addl. sp')) {
      level2Id = findCode(['CO_OFFICE']);
    }
    if (!level3Id) {
      level3Id = findCode(['ASP_RURAL', 'ASP_CITY']);
    }
  }

  return {
    level2Id,
    level3Id,
    level4Id: defaultSsp?.id ?? '',
  };
}

function getReadableError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message: unknown }).message) || fallback;
  }
  return fallback;
}

async function fetchUnitsAuthorityData(): Promise<{
  units: Unit[];
  seats: Seat[];
  routingRows: RoutingMatrix[];
  officersById: Record<string, OfficerOption>;
}> {
  const supabase = createClient();
  const [unitsRes, seatsRes, routingRes] = await Promise.all([
    supabase
      .from('units')
      .select('*')
      .order('unit_type', { ascending: true })
      .order('name_en', { ascending: true })
      .range(0, 999),
    supabase
      .from('seats')
      .select('*')
      .order('authority_level', { ascending: true })
      .order('seat_code', { ascending: true })
      .range(0, 999),
    supabase.from('routing_matrix').select('*').range(0, 999),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (routingRes.error) throw routingRes.error;

  const units = ((unitsRes.data ?? []) as Unit[]).sort((a, b) => {
    const rankDiff =
      getUnitTypeSortRank(a.unit_type) - getUnitTypeSortRank(b.unit_type);
    if (rankDiff !== 0) return rankDiff;
    return a.name_en.localeCompare(b.name_en);
  });
  const seats = (seatsRes.data ?? []) as Seat[];
  const linkedUserIds = Array.from(
    new Set([
      ...seats.flatMap((s) => [s.user_id, s.acting_user_id ?? null]),
      ...units.map((u) => u.munshi_user_id ?? null),
    ].filter((id): id is string => Boolean(id)))
  );

  const officersById: Record<string, OfficerOption> = {};
  if (linkedUserIds.length > 0) {
    const chunks: string[][] = [];
    for (let i = 0; i < linkedUserIds.length; i += 250) {
      chunks.push(linkedUserIds.slice(i, i + 250));
    }
    const profileResults = await Promise.all(
      chunks.map((chunk) =>
        supabase
          .from('profiles')
          .select(
            `
            id, pno_number, full_name, mobile, cug_number, role, seat_id, is_active,
            rank:ranks (id, name_en, name_hi, code),
            unit:units!profiles_unit_id_fkey (id, name_en, name_hi)
          `
          )
          .in('id', chunk)
      )
    );
    for (const res of profileResults) {
      if (res.error) throw res.error;
      for (const row of res.data ?? []) {
        const normalized = normalizeOfficerRow(
          row as unknown as Record<string, unknown>
        );
        officersById[normalized.id] = normalized;
      }
    }
  }

  return {
    units,
    seats,
    routingRows: (routingRes.data ?? []) as RoutingMatrix[],
    officersById,
  };
}

export interface UnitsManagerProps {
  initialFilter?: string;
  initialSearch?: string;
}

type UnitsSpecialFilter = 'NONE' | 'UNCONFIGURED' | 'MISSING_MUNSHI';

function parseUnitsSpecialFilter(val?: string): UnitsSpecialFilter {
  const lower = (val ?? '').trim().toLowerCase();
  if (lower === 'unconfigured') return 'UNCONFIGURED';
  if (lower === 'missing_munshi') return 'MISSING_MUNSHI';
  return 'NONE';
}

export function UnitsManager({
  initialFilter,
  initialSearch,
}: UnitsManagerProps = {}) {
  const { language } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [units, setUnits] = useState<Unit[]>([]);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [routingRows, setRoutingRows] = useState<RoutingMatrix[]>([]);
  const [officersById, setOfficersById] = useState<Record<string, OfficerOption>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [categoryFilter, setCategoryFilter] = useState<FilterCategory>('ALL');
  const [specialFilter, setSpecialFilter] = useState<UnitsSpecialFilter>(() =>
    parseUnitsSpecialFilter(initialFilter)
  );

  useEffect(() => {
    queueMicrotask(() => {
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
      if (initialFilter !== undefined) {
        setSpecialFilter(parseUnitsSpecialFilter(initialFilter));
      }
    });
  }, [initialFilter, initialSearch]);

  // Add / Edit Unit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<Unit | null>(null);
  const [nameEn, setNameEn] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [unitType, setUnitType] = useState<UnitType>('THANA');
  const [isActive, setIsActive] = useState(true);
  const [autoSetupNewUnit, setAutoSetupNewUnit] = useState(true);
  const [createGdMode, setCreateGdMode] = useState<'OWN' | 'POLICE_LINE'>('OWN');
  const [createCoSeatId, setCreateCoSeatId] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Set Unit Authority / Incharge Modal
  const [authorityUnit, setAuthorityUnit] = useState<Unit | null>(null);
  const [level1Mode, setLevel1Mode] = useState<'DEDICATED' | 'DIRECT_SENIOR'>(
    'DEDICATED'
  );
  const [inchargeUserId, setInchargeUserId] = useState('');
  const [inchargeOfficer, setInchargeOfficer] = useState<OfficerOption | null>(null);
  const [inchargeOfficerName, setInchargeOfficerName] = useState('');
  const [inchargeCugMobile, setInchargeCugMobile] = useState('');
  const [directSeniorSeatId, setDirectSeniorSeatId] = useState('');
  const [chainLevel2Id, setChainLevel2Id] = useState('');
  const [chainLevel3Id, setChainLevel3Id] = useState('');
  const [chainLevel4Id, setChainLevel4Id] = useState('');
  const [isSavingAuthority, setIsSavingAuthority] = useState(false);

  // Bulk Configure SSP Office Branches Modal
  const [isBulkSspModalOpen, setIsBulkSspModalOpen] = useState(false);
  const [bulkLevel2Id, setBulkLevel2Id] = useState('');
  const [bulkLevel3Id, setBulkLevel3Id] = useState('');
  const [bulkLevel4Id, setBulkLevel4Id] = useState('');
  const [isRunningBulkSsp, setIsRunningBulkSsp] = useState(false);

  // Manage GD Desk / Appoint Munshi Modal
  const [gdUnit, setGdUnit] = useState<Unit | null>(null);
  const [gdMode, setGdMode] = useState<'OWN' | 'SHARED'>('OWN');
  const [sharedGdUnitId, setSharedGdUnitId] = useState('');
  const [munshiUserId, setMunshiUserId] = useState('');
  const [munshiOfficer, setMunshiOfficer] = useState<OfficerOption | null>(null);
  const [isSavingGd, setIsSavingGd] = useState(false);

  const handlePersonnelSearchError = useCallback(
    (message: string) => {
      toast.error('Personnel search failed', message);
    },
    [toast]
  );

  const loadUnits = useCallback(async () => {
    try {
      const next = await fetchUnitsAuthorityData();
      setUnits(next.units);
      setSeats(next.seats);
      setRoutingRows(next.routingRows);
      setOfficersById(next.officersById);
    } catch (err) {
      toast.error(
        'Failed to load units & authorities',
        getReadableError(err, 'Please try again.')
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchUnitsAuthorityData()
      .then((next) => {
        if (!cancelled) {
          setUnits(next.units);
          setSeats(next.seats);
          setRoutingRows(next.routingRows);
          setOfficersById(next.officersById);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load units & authorities',
            getReadableError(err, 'Please try again.')
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const seatsById = useMemo(() => {
    const map = new Map<string, Seat>();
    seats.forEach((s) => map.set(s.id, s));
    return map;
  }, [seats]);

  const seatsByCode = useMemo(() => {
    const map = new Map<string, Seat>();
    seats.forEach((s) => map.set(s.seat_code.toUpperCase(), s));
    return map;
  }, [seats]);

  const routingByUnitId = useMemo(() => {
    const map = new Map<string, RoutingMatrix>();
    routingRows.forEach((r) => map.set(r.unit_id, r));
    return map;
  }, [routingRows]);

  const level2Seats = useMemo(
    () => seats.filter((s) => s.authority_level === 2),
    [seats]
  );
  const level3Seats = useMemo(
    () => seats.filter((s) => s.authority_level === 3),
    [seats]
  );
  const level4Seats = useMemo(
    () => seats.filter((s) => s.authority_level === 4),
    [seats]
  );

  const directSeniorSeatOptions = useMemo(() => {
    return [...seats].sort((a, b) => {
      const priority = (s: Seat) =>
        s.seat_code === 'CO_OFFICE'
          ? 0
          : s.seat_code === 'ASP_CITY'
            ? 1
            : s.authority_level === 2 || s.authority_level === 3
              ? 2
              : 3;
      const diff = priority(a) - priority(b);
      if (diff !== 0) return diff;
      return a.title_en.localeCompare(b.title_en);
    });
  }, [seats]);

  const unitsById = useMemo(() => {
    const map = new Map<string, Unit>();
    units.forEach((u) => map.set(u.id, u));
    return map;
  }, [units]);

  const ownGdUnits = useMemo(
    () => units.filter((u) => u.is_active && !u.gd_unit_id),
    [units]
  );

  const linkedCountByGdUnit = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of units) {
      if (u.gd_unit_id) {
        counts.set(u.gd_unit_id, (counts.get(u.gd_unit_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [units]);

  const categoryCounts = useMemo(() => {
    const activeUnits = units.filter((u) => u.is_active);
    const counts: Record<FilterCategory, number> = {
      ALL: activeUnits.length,
      GD_DESKS: 0,
      THANA: 0,
      POLICE_LINE: 0,
      WING: 0,
      PESHI: 0,
      OFFICE: 0,
    };
    for (const u of activeUnits) {
      if (!u.gd_unit_id) {
        counts.GD_DESKS += 1;
      }
      counts[getUnitCategory(u)] += 1;
    }
    return counts;
  }, [units]);

  const unconfiguredSspBranches = useMemo(
    () =>
      units.filter(
        (u) =>
          u.is_active &&
          (u.unit_type === 'OFFICE' || u.unit_type === 'PESHI' || u.unit_type === 'WING') &&
          !routingByUnitId.has(u.id)
      ),
    [units, routingByUnitId]
  );

  const filteredUnits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return units.filter((unit) => {
      if (!unit.is_active && !q) return false;
      if (specialFilter === 'UNCONFIGURED') {
        if (!unit.is_active || routingByUnitId.has(unit.id)) return false;
      } else if (specialFilter === 'MISSING_MUNSHI') {
        if (!unit.is_active || Boolean(unit.gd_unit_id) || Boolean(unit.munshi_user_id)) {
          return false;
        }
      }
      if (categoryFilter === 'GD_DESKS') {
        if (!unit.is_active || unit.gd_unit_id) return false;
      } else if (
        categoryFilter !== 'ALL' &&
        (!unit.is_active || getUnitCategory(unit) !== categoryFilter)
      ) {
        return false;
      }
      if (!q) return true;
      const route = routingByUnitId.get(unit.id);
      const l1Seat = route?.level_1_seat_id
        ? seatsById.get(route.level_1_seat_id)
        : undefined;
      const officerName = l1Seat?.user_id
        ? officersById[l1Seat.user_id]?.full_name ?? l1Seat.current_officer_name ?? ''
        : l1Seat?.current_officer_name ?? '';
      const munshi = unit.munshi_user_id
        ? officersById[unit.munshi_user_id]
        : undefined;
      return (
        unit.name_en.toLowerCase().includes(q) ||
        unit.name_hi.toLowerCase().includes(q) ||
        (l1Seat?.title_en ?? '').toLowerCase().includes(q) ||
        (l1Seat?.seat_code ?? '').toLowerCase().includes(q) ||
        officerName.toLowerCase().includes(q) ||
        (munshi?.full_name ?? '').toLowerCase().includes(q) ||
        (munshi?.pno_number ?? '').toLowerCase().includes(q)
      );
    });
  }, [units, searchQuery, categoryFilter, specialFilter, routingByUnitId, seatsById, officersById]);

  function getDefaultGdForType(type: UnitType): 'OWN' | 'POLICE_LINE' {
    return type === 'THANA' || type === 'POLICE_LINE' || type === 'WING'
      ? 'OWN'
      : 'POLICE_LINE';
  }

  function openAddModal() {
    const preselectedType: UnitType =
      categoryFilter === 'THANA' ||
      categoryFilter === 'POLICE_LINE' ||
      categoryFilter === 'WING' ||
      categoryFilter === 'PESHI' ||
      categoryFilter === 'OFFICE'
        ? categoryFilter
        : 'OFFICE';
    setEditingUnit(null);
    setNameEn('');
    setNameHi('');
    setUnitType(preselectedType);
    setCreateGdMode(getDefaultGdForType(preselectedType));
    setCreateCoSeatId('');
    setAutoSetupNewUnit(true);
    setIsActive(true);
    setIsModalOpen(true);
  }

  function openEditModal(unit: Unit) {
    setEditingUnit(unit);
    setNameEn(unit.name_en);
    setNameHi(unit.name_hi);
    setUnitType(unit.unit_type);
    setIsActive(unit.is_active);
    setIsModalOpen(true);
  }

  function findDedicatedSeatForUnit(unit: Unit, route?: RoutingMatrix): Seat | null {
    const autoFill = buildSeatAutoFill(unit, 1);
    const byAutoCode = seatsByCode.get(autoFill.seatCode.toUpperCase());
    if (byAutoCode) return byAutoCode;

    if (route?.level_1_seat_id) {
      const currentL1 = seatsById.get(route.level_1_seat_id);
      if (
        currentL1 &&
        currentL1.authority_level === 1 &&
        (currentL1.seat_code.startsWith('SHO_') ||
          currentL1.seat_code.startsWith('INCHARGE_'))
      ) {
        return currentL1;
      }
    }
    return null;
  }

  function openSetAuthorityModal(unit: Unit) {
    const route = routingByUnitId.get(unit.id);
    const dedicatedSeat = findDedicatedSeatForUnit(unit, route);
    const currentL1Seat = route?.level_1_seat_id
      ? seatsById.get(route.level_1_seat_id) ?? null
      : null;

    const isDirectSenior = Boolean(
      currentL1Seat && (!dedicatedSeat || currentL1Seat.id !== dedicatedSeat.id)
    );

    const suggestions = getSeatSuggestionIds(unit, seats);

    setAuthorityUnit(unit);
    setLevel1Mode(isDirectSenior ? 'DIRECT_SENIOR' : 'DEDICATED');

    const seatForDedicated = dedicatedSeat;
    const uid = seatForDedicated?.user_id ?? '';
    setInchargeUserId(uid);
    setInchargeOfficer(uid ? officersById[uid] ?? null : null);
    setInchargeOfficerName(
      seatForDedicated?.current_officer_name ??
        (uid ? officersById[uid]?.full_name ?? '' : '')
    );
    setInchargeCugMobile(
      seatForDedicated?.current_officer_mobile ??
        seatForDedicated?.cug_number ??
        ''
    );

    const nextL2Raw = route ? route.level_2_seat_id ?? '' : suggestions.level2Id;
    const nextL3Raw = route ? route.level_3_seat_id ?? '' : suggestions.level3Id;
    const nextL4Raw = route?.level_4_seat_id || suggestions.level4Id;

    const seniorDupId = isDirectSenior && currentL1Seat ? currentL1Seat.id : '';
    const nextL2 = seniorDupId && nextL2Raw === seniorDupId ? '' : nextL2Raw;
    const nextL3 = seniorDupId && nextL3Raw === seniorDupId ? '' : nextL3Raw;
    const nextL4 = seniorDupId && nextL4Raw === seniorDupId ? suggestions.level4Id : nextL4Raw;

    setDirectSeniorSeatId(
      isDirectSenior && currentL1Seat ? currentL1Seat.id : ''
    );

    setChainLevel2Id(nextL2);
    setChainLevel3Id(nextL3);
    setChainLevel4Id(nextL4);
  }

  function openGdMunshiModal(unit: Unit) {
    const policeLines =
      ownGdUnits.find((u) => u.name_en.toLowerCase().includes('police lines')) ??
      ownGdUnits.find((u) => u.id !== unit.id) ??
      null;

    const isShared = Boolean(unit.gd_unit_id);
    const validSavedSharedId =
      unit.gd_unit_id &&
      ownGdUnits.some((u) => u.id === unit.gd_unit_id && u.id !== unit.id)
        ? unit.gd_unit_id
        : '';
    setGdUnit(unit);
    setGdMode(isShared ? 'SHARED' : 'OWN');
    setSharedGdUnitId(validSavedSharedId || policeLines?.id || '');
    const mId = !isShared ? unit.munshi_user_id ?? '' : '';
    setMunshiUserId(mId);
    setMunshiOfficer(mId ? officersById[mId] ?? null : null);
  }

  async function handleSaveGdMapping(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!gdUnit) return;

    if (gdMode === 'SHARED' && (!sharedGdUnitId || sharedGdUnitId === gdUnit.id)) {
      toast.error(
        'Invalid GD Desk',
        'Please select another Own-GD unit (such as Reserve Police Lines).'
      );
      return;
    }

    setIsSavingGd(true);
    try {
      const supabase = createClient();
      const previousMunshiId = gdUnit.munshi_user_id ?? null;
      const nextGdUnitId = gdMode === 'SHARED' ? sharedGdUnitId : null;
      const nextMunshiId = gdMode === 'OWN' ? munshiUserId || null : null;

      const { error: unitErr } = await supabase
        .from('units')
        .update({
          gd_unit_id: nextGdUnitId,
          munshi_user_id: nextMunshiId,
        })
        .eq('id', gdUnit.id);
      if (unitErr) throw unitErr;

      // If previous Munshi was removed/replaced, revert to APPLICANT if they hold no other GD desk
      if (previousMunshiId && previousMunshiId !== nextMunshiId) {
        const [{ data: prevProfile }, { data: otherGdUnits }] = await Promise.all([
          supabase
            .from('profiles')
            .select('role, duty_post_code')
            .eq('id', previousMunshiId)
            .maybeSingle(),
          supabase
            .from('units')
            .select('id')
            .eq('munshi_user_id', previousMunshiId)
            .neq('id', gdUnit.id)
            .limit(1),
        ]);

        if (
          (!otherGdUnits || otherGdUnits.length === 0) &&
          prevProfile?.role === 'MUNSHI'
        ) {
          const { error: revertError } = await supabase
            .from('profiles')
            .update({
              role: 'APPLICANT',
              ...(prevProfile.duty_post_code === 'GD_OFFICE'
                ? { duty_post_code: null }
                : {}),
            })
            .eq('id', previousMunshiId);
          if (revertError) throw revertError;
        }
      }

      // Set newly appointed officer's role to MUNSHI (preserve SUPER_ADMIN)
      if (nextMunshiId) {
        const { data: nextProfile, error: nextProfileErr } = await supabase
          .from('profiles')
          .select('role, unit_id')
          .eq('id', nextMunshiId)
          .maybeSingle();

        if (nextProfileErr) throw nextProfileErr;

        if (nextProfile && nextProfile.role !== 'SUPER_ADMIN') {
          if (nextProfile.role === 'AUTHORITY') {
            const [{ error: clearUserSeatErr }, { error: clearActingSeatErr }] =
              await Promise.all([
                supabase
                  .from('seats')
                  .update({ user_id: null })
                  .eq('user_id', nextMunshiId),
                supabase
                  .from('seats')
                  .update({ acting_user_id: null })
                  .eq('acting_user_id', nextMunshiId),
              ]);
            if (clearUserSeatErr) throw clearUserSeatErr;
            if (clearActingSeatErr) throw clearActingSeatErr;
          }

          const { error: promoteError } = await supabase
            .from('profiles')
            .update({
              role: 'MUNSHI',
              duty_post_code: 'GD_OFFICE',
              unit_id: nextProfile.unit_id ?? gdUnit.id,
              ...(nextProfile.role === 'AUTHORITY' ? { seat_id: null } : {}),
            })
            .eq('id', nextMunshiId);
          if (promoteError) throw promoteError;
        }
      }

      const prevMunshiLabel = previousMunshiId
        ? officersById[previousMunshiId]?.full_name ?? previousMunshiId
        : 'None';
      const nextMunshiLabel = nextMunshiId
        ? munshiOfficer?.full_name ??
          officersById[nextMunshiId]?.full_name ??
          nextMunshiId
        : 'Unassigned';
      const sharedGdLabel = nextGdUnitId
        ? unitsById.get(nextGdUnitId)?.name_en ?? 'Shared Unit'
        : null;

      void recordAdminAuditLog({
        actionType: 'GD_DESK_UPDATED',
        entityType: 'GD_DESK',
        entityId: gdUnit.id,
        targetLabel: gdUnit.name_en,
        details:
          gdMode === 'OWN'
            ? `Own Independent GD | Munshi: ${prevMunshiLabel} -> ${nextMunshiLabel}`
            : `Shared GD -> ${sharedGdLabel}`,
      });

      toast.success(
        language === 'hi' ? 'जीडी डेस्क व मुंशी अपडेट हुआ' : 'GD Desk & Munshi Updated',
        gdMode === 'OWN'
          ? nextMunshiId
            ? `${gdUnit.name_en} linked to Own GD & Munshi appointed.`
            : `${gdUnit.name_en} set to Own Independent GD.`
          : `${gdUnit.name_en} mapped to ${unitsById.get(sharedGdUnitId)?.name_en ?? 'Shared'} GD.`
      );
      setGdUnit(null);
      await loadUnits();
    } catch (err) {
      toast.error(
        'Failed to save GD desk mapping',
        getReadableError(err, 'Please verify permissions and try again.')
      );
    } finally {
      setIsSavingGd(false);
    }
  }

  function openBulkSspModal() {
    const coOffice =
      seatsByCode.get('CO_OFFICE') ?? level2Seats[0] ?? null;
    const aspCity =
      seatsByCode.get('ASP_CITY') ?? level3Seats[0] ?? null;
    const ssp =
      seatsByCode.get('SSP') ??
      seatsByCode.get('SSP_AYODHYA') ??
      level4Seats[0] ??
      null;

    setBulkLevel2Id(coOffice?.id ?? '');
    setBulkLevel3Id(aspCity?.id ?? '');
    setBulkLevel4Id(ssp?.id ?? '');
    setIsBulkSspModalOpen(true);
  }

  async function handleSaveUnitAuthority(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!authorityUnit) return;

    if (!chainLevel4Id) {
      toast.error(
        'Level 4 (SSP) Seat Required',
        'Every unit approval chain must end at a Level 4 SSP seat.'
      );
      return;
    }

    const previewL1 =
      level1Mode === 'DIRECT_SENIOR' ? directSeniorSeatId || null : null;
    const selectedChain = [
      previewL1,
      chainLevel2Id || null,
      chainLevel3Id || null,
      chainLevel4Id,
    ].filter(Boolean) as string[];
    if (new Set(selectedChain).size !== selectedChain.length) {
      toast.error(
        language === 'hi' ? 'समान सीट दो बार चयनित' : 'Duplicate Seat in Chain',
        language === 'hi'
          ? 'एक ही अधिकारी सीट को दो अलग-अलग स्तरों (Level 1–4) पर नहीं चुना जा सकता।'
          : 'The same authority seat cannot appear at multiple approval levels.'
      );
      return;
    }

    setIsSavingAuthority(true);
    try {
      const supabase = createClient();
      const existingRoute = routingByUnitId.get(authorityUnit.id);
      let resolvedLevel1SeatId: string | null = null;

      if (level1Mode === 'DEDICATED') {
        const autoFill = buildSeatAutoFill(authorityUnit, 1);
        const existingSeat = findDedicatedSeatForUnit(authorityUnit, existingRoute);
        const nextUserId = inchargeUserId || null;
        const nextName =
          inchargeOfficerName.trim() || inchargeOfficer?.full_name || null;
        const nextMobile = inchargeCugMobile.trim() || null;

        if (existingSeat) {
          const { error: seatUpdateError } = await supabase
            .from('seats')
            .update({
              current_officer_name: nextName,
              current_officer_mobile: nextMobile,
              user_id: nextUserId,
            })
            .eq('id', existingSeat.id);
          if (seatUpdateError) throw seatUpdateError;

          await syncProfileSeatLink(
            existingSeat.id,
            existingSeat.user_id,
            nextUserId
          );
          resolvedLevel1SeatId = existingSeat.id;
        } else {
          const { data: insertedSeat, error: seatInsertError } = await supabase
            .from('seats')
            .insert({
              seat_code: autoFill.seatCode,
              title_en: autoFill.titleEn,
              title_hi: autoFill.titleHi,
              authority_level: 1,
              current_officer_name: nextName,
              current_officer_mobile: nextMobile,
              user_id: nextUserId,
            })
            .select('id')
            .single();
          if (seatInsertError) throw seatInsertError;

          const newSeatId = insertedSeat.id as string;
          resolvedLevel1SeatId = newSeatId;
          if (nextUserId) {
            await syncProfileSeatLink(newSeatId, null, nextUserId);
          }
        }
      } else {
        resolvedLevel1SeatId = directSeniorSeatId || null;
      }

      const { error: routingError } = await supabase
        .from('routing_matrix')
        .upsert(
          {
            unit_id: authorityUnit.id,
            level_1_seat_id: resolvedLevel1SeatId,
            level_2_seat_id: chainLevel2Id || null,
            level_3_seat_id: chainLevel3Id || null,
            level_4_seat_id: chainLevel4Id,
          },
          { onConflict: 'unit_id' }
        );

      if (routingError) throw routingError;

      const l1Title = resolvedLevel1SeatId
        ? seatsById.get(resolvedLevel1SeatId)?.title_en ??
          (level1Mode === 'DEDICATED' ? buildSeatAutoFill(authorityUnit, 1).titleEn : 'Direct Senior')
        : 'Direct Senior Skip';
      const l2Title = chainLevel2Id ? seatsById.get(chainLevel2Id)?.title_en : null;
      const l3Title = chainLevel3Id ? seatsById.get(chainLevel3Id)?.title_en : null;
      const l4Title = seatsById.get(chainLevel4Id)?.title_en ?? 'SSP';

      void recordAdminAuditLog({
        actionType: 'ROUTING_UPDATED',
        entityType: 'ROUTING',
        entityId: authorityUnit.id,
        targetLabel: authorityUnit.name_en,
        details: [
          `L1: ${l1Title}`,
          l2Title ? `L2: ${l2Title}` : null,
          l3Title ? `L3: ${l3Title}` : null,
          `L4: ${l4Title}`,
        ]
          .filter(Boolean)
          .join(' -> '),
      });

      toast.success(
        language === 'hi' ? 'इकाई अधिकार सहेजा गया' : 'Unit authority saved',
        `${authorityUnit.name_en} Incharge & approval chain updated.`
      );
      setAuthorityUnit(null);
      await loadUnits();
    } catch (err) {
      toast.error(
        'Failed to save unit authority',
        getReadableError(err, 'Please verify permissions and try again.')
      );
    } finally {
      setIsSavingAuthority(false);
    }
  }

  async function handleBulkConfigureSsp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bulkLevel4Id) {
      toast.error('SSP Seat Required', 'Select a default Level 4 SSP seat.');
      return;
    }

    if (unconfiguredSspBranches.length === 0) {
      setIsBulkSspModalOpen(false);
      return;
    }

    setIsRunningBulkSsp(true);
    try {
      const supabase = createClient();
      let configuredCount = 0;
      const auditEntries: Array<{
        actionType: string;
        entityType: 'ROUTING';
        entityId: string;
        targetLabel: string;
        details: string;
      }> = [];

      for (const unit of unconfiguredSspBranches) {
        const autoFill = buildSeatAutoFill(unit, 1);
        let level1SeatId: string | null =
          seatsByCode.get(autoFill.seatCode.toUpperCase())?.id ?? null;

        if (!level1SeatId) {
          const { data: existingCheck, error: seatLookupErr } = await supabase
            .from('seats')
            .select('id')
            .eq('seat_code', autoFill.seatCode)
            .maybeSingle();

          if (seatLookupErr) throw seatLookupErr;

          if (existingCheck?.id) {
            level1SeatId = existingCheck.id;
          } else {
            const { data: createdSeat, error: seatErr } = await supabase
              .from('seats')
              .insert({
                seat_code: autoFill.seatCode,
                title_en: autoFill.titleEn,
                title_hi: autoFill.titleHi,
                authority_level: 1,
              })
              .select('id')
              .single();
            if (seatErr) throw seatErr;
            level1SeatId = createdSeat.id;
          }
        }

        const { error: routeErr } = await supabase
          .from('routing_matrix')
          .upsert(
            {
              unit_id: unit.id,
              level_1_seat_id: level1SeatId,
              level_2_seat_id: bulkLevel2Id || null,
              level_3_seat_id: bulkLevel3Id || null,
              level_4_seat_id: bulkLevel4Id,
            },
            { onConflict: 'unit_id' }
          );
        if (routeErr) throw routeErr;
        configuredCount += 1;
        auditEntries.push({
          actionType: 'ROUTING_BULK_CONFIGURED',
          entityType: 'ROUTING',
          entityId: unit.id,
          targetLabel: unit.name_en,
          details: `SSP branch configured with L1 (${autoFill.seatCode}) -> L4 (${seatsById.get(bulkLevel4Id)?.title_en ?? 'SSP'})`,
        });
      }

      void recordAdminAuditLogs(auditEntries);

      toast.success(
        language === 'hi'
          ? 'SSP कार्यालय शाखाएँ कॉन्फ़िगर हुईं'
          : 'SSP Office Branches Configured',
        `${configuredCount} SSP Office branch(es) linked with Level 1 seats & routing matrix.`
      );
      setIsBulkSspModalOpen(false);
      await loadUnits();
    } catch (err) {
      toast.error(
        'Bulk configuration failed',
        getReadableError(err, 'Please verify permissions and try again.')
      );
    } finally {
      setIsRunningBulkSsp(false);
    }
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedEn = nameEn.trim();
    const trimmedHi = nameHi.trim() || trimmedEn;

    if (!trimmedEn) {
      toast.error(
        language === 'hi' ? 'यूनिट का नाम आवश्यक है' : 'Unit Name Required',
        language === 'hi'
          ? 'कृपया इकाई / थाना / ऑफिस / विंग का नाम लिखें।'
          : 'Please enter the English name of the unit.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const supabase = createClient();
      if (editingUnit) {
        const { error } = await supabase
          .from('units')
          .update({
            name_en: trimmedEn,
            name_hi: trimmedHi,
            unit_type: unitType,
            is_active: isActive,
          })
          .eq('id', editingUnit.id);
        if (error) throw error;
        void recordAdminAuditLog({
          actionType: 'UNIT_UPDATED',
          entityType: 'UNIT',
          entityId: editingUnit.id,
          targetLabel: trimmedEn,
          details: [
            editingUnit.name_en !== trimmedEn
              ? `Name: ${editingUnit.name_en} -> ${trimmedEn}`
              : null,
            editingUnit.unit_type !== unitType
              ? `Type: ${editingUnit.unit_type} -> ${unitType}`
              : `Type: ${unitType}`,
            editingUnit.is_active !== isActive
              ? `Active: ${editingUnit.is_active} -> ${isActive}`
              : null,
          ]
            .filter(Boolean)
            .join(' | '),
        });
        toast.success(
          language === 'hi' ? 'इकाई अपडेट हो गई' : 'Unit updated',
          `${trimmedEn} saved successfully.`
        );
      } else {
        const duplicate = units.find(
          (u) => u.name_en.trim().toLowerCase() === trimmedEn.toLowerCase()
        );
        if (duplicate) {
          toast.error(
            language === 'hi' ? 'यूनिट पहले से मौजूद है' : 'Unit Already Exists',
            `${duplicate.name_en} (${getUnitTypeLabel(duplicate.unit_type, language)}) is already in the directory.`
          );
          setIsSaving(false);
          return;
        }

        const policeLinesUnit =
          units.find((u) => u.is_active && u.unit_type === 'POLICE_LINE') ??
          units.find((u) => u.is_active && u.name_en.toLowerCase().includes('police lines')) ??
          null;

        const nextGdUnitId =
          autoSetupNewUnit && createGdMode === 'POLICE_LINE' && policeLinesUnit
            ? policeLinesUnit.id
            : null;

        const { data: createdUnit, error } = await supabase
          .from('units')
          .insert({
            name_en: trimmedEn,
            name_hi: trimmedHi,
            unit_type: unitType,
            gd_unit_id: nextGdUnitId,
            is_active: isActive,
          })
          .select('*')
          .single();
        if (error) throw error;

        const inserted = createdUnit as Unit;
        let autoConfiguredNote = '';

        if (autoSetupNewUnit && inserted?.id) {
          const suggested = getSeatSuggestionIds(inserted, seats);
          const resolvedL4Id =
            suggested.level4Id || level4Seats[0]?.id || '';

          if (resolvedL4Id) {
            const nameLower = inserted.name_en.toLowerCase();
            const isSeniorPeshi =
              inserted.unit_type === 'PESHI' &&
              (nameLower.startsWith('co ') ||
                nameLower.startsWith('addl. sp') ||
                nameLower.startsWith('sp '));

            let resolvedL1SeatId: string | null = null;
            if (!isSeniorPeshi) {
              const autoFill = buildSeatAutoFill(inserted, 1);
              const existingL1 = seatsByCode.get(autoFill.seatCode.toUpperCase());
              if (existingL1) {
                resolvedL1SeatId = existingL1.id;
              } else {
                const { data: existingCheck } = await supabase
                  .from('seats')
                  .select('id')
                  .eq('seat_code', autoFill.seatCode)
                  .maybeSingle();

                if (existingCheck?.id) {
                  resolvedL1SeatId = existingCheck.id;
                } else {
                  const { data: createdSeat, error: seatErr } = await supabase
                    .from('seats')
                    .insert({
                      seat_code: autoFill.seatCode,
                      title_en: autoFill.titleEn,
                      title_hi: autoFill.titleHi,
                      authority_level: 1,
                    })
                    .select('id')
                    .single();
                  if (!seatErr && createdSeat?.id) {
                    resolvedL1SeatId = createdSeat.id as string;
                  }
                }
              }
            }

            const resolvedL2Id = createCoSeatId || suggested.level2Id || null;
            const resolvedL3Id = suggested.level3Id || null;

            const { error: routeErr } = await supabase
              .from('routing_matrix')
              .upsert(
                {
                  unit_id: inserted.id,
                  level_1_seat_id: resolvedL1SeatId,
                  level_2_seat_id: resolvedL2Id,
                  level_3_seat_id: resolvedL3Id,
                  level_4_seat_id: resolvedL4Id,
                },
                { onConflict: 'unit_id' }
              );
            if (!routeErr) {
              autoConfiguredNote =
                language === 'hi'
                  ? ' (प्रभारी सीट, रूटिंग व जीडी स्वतः सेट)'
                  : ' (Incharge Seat, Routing & GD ready)';
            }
          }
        }

        void recordAdminAuditLog({
          actionType: 'UNIT_CREATED',
          entityType: 'UNIT',
          entityId: inserted?.id ?? null,
          targetLabel: trimmedEn,
          details: `Type: ${unitType} | Active: ${isActive}${autoConfiguredNote}`,
        });
        toast.success(
          language === 'hi' ? 'नई इकाई जुड़ गई' : 'Unit added',
          `${trimmedEn}${autoConfiguredNote}`
        );
      }

      setIsModalOpen(false);
      await loadUnits();
    } catch (err) {
      toast.error(
        'Unable to save unit',
        getReadableError(err, 'Check permissions and try again.')
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleToggleActive(unit: Unit) {
    setTogglingId(unit.id);
    try {
      const supabase = createClient();
      const nextState = !unit.is_active;
      const { error } = await supabase
        .from('units')
        .update({ is_active: nextState })
        .eq('id', unit.id);
      if (error) throw error;

      void recordAdminAuditLog({
        actionType: nextState ? 'UNIT_ACTIVATED' : 'UNIT_DEACTIVATED',
        entityType: 'UNIT',
        entityId: unit.id,
        targetLabel: unit.name_en,
        details: `Status changed to ${nextState ? 'Active' : 'Inactive'}`,
      });

      setUnits((prev) =>
        prev.map((u) => (u.id === unit.id ? { ...u, is_active: nextState } : u))
      );
      toast.success(
        nextState ? 'Unit activated' : 'Unit deactivated',
        `${unit.name_en} is now ${nextState ? 'Active' : 'Inactive'}.`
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

  const authorityAutoSeat = authorityUnit
    ? buildSeatAutoFill(authorityUnit, 1)
    : null;
  const existingDedicatedPreviewSeat = authorityUnit
    ? findDedicatedSeatForUnit(authorityUnit, routingByUnitId.get(authorityUnit.id))
    : null;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'इकाइयाँ, थाने एवं शाखा अधिकार'
                : 'Units, Offices & Branch Authorities'}
            </h1>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={openBulkSspModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 shadow-2xs transition-colors hover:bg-amber-100 sm:h-9 sm:min-h-0"
          >
            <Layers className="h-4 w-4 text-amber-700" />
            <span>
              {language === 'hi'
                ? 'अपूर्ण ऑफिस / विंग एक साथ सेट करें'
                : 'Bulk Configure Offices / Wings'}
            </span>
            {unconfiguredSspBranches.length > 0 && (
              <span className="rounded-full bg-amber-200 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-950">
                {unconfiguredSspBranches.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-9 sm:min-h-0"
          >
            <Plus className="h-4 w-4" />
            <span>
              {language === 'hi' ? 'थाना / ऑफिस / विंग जोड़ें' : 'Add Thana / Office / Wing'}
            </span>
          </button>
        </div>
      </div>

      {/* Category Filter Tabs & Search */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'ALL', en: 'All Units', hi: 'सभी इकाइयाँ' },
              { key: 'GD_DESKS', en: 'GD Desks & Munshis', hi: 'जीडी डेस्क व मुंशी' },
              { key: 'THANA', en: 'Thanas', hi: 'थाने' },
              { key: 'POLICE_LINE', en: 'Police Line', hi: 'पुलिस लाइन' },
              { key: 'WING', en: 'Wings', hi: 'विंग' },
              { key: 'PESHI', en: 'Peshi', hi: 'पेशी' },
              { key: 'OFFICE', en: 'Offices', hi: 'कार्यालय' },
            ] as const
          ).map((tab) => {
            const active = categoryFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setCategoryFilter(tab.key)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                  active
                    ? 'bg-[#0F2744] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                <span>{language === 'hi' ? tab.hi : tab.en}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  {categoryCounts[tab.key]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              language === 'hi'
                ? 'इकाई, सीट या प्रभारी खोजें...'
                : 'Search unit, seat, or officer...'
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
      </div>

      {specialFilter !== 'NONE' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-900">
          <span>
            {specialFilter === 'UNCONFIGURED'
              ? `Showing active units without routing setup (${filteredUnits.length})`
              : `Showing GD desk units missing a linked Munshi (${filteredUnits.length})`}
          </span>
          <button
            type="button"
            onClick={() => {
              setSpecialFilter('NONE');
              router.replace('/admin/units', { scroll: false });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
          >
            <X className="h-3 w-3" />
            <span>Show All Units</span>
          </button>
        </div>
      )}

      {/* Units Table & Mobile Cards */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={5} />
      ) : filteredUnits.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Building2 className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {units.length === 0
              ? 'No units configured yet'
              : 'No matching units found'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Card View (< 768px) */}
          <div className="space-y-3 md:hidden">
            {filteredUnits.map((unit) => {
              const route = routingByUnitId.get(unit.id);
              const authorityInfo = resolveUnitAuthorityDisplay(
                route,
                seatsById,
                officersById
              );
              const sharedGdUnit = unit.gd_unit_id
                ? unitsById.get(unit.gd_unit_id) ?? null
                : null;
              const appointedMunshi = unit.munshi_user_id
                ? officersById[unit.munshi_user_id] ?? null
                : null;
              const linkedBranchCount = linkedCountByGdUnit.get(unit.id) ?? 0;

              return (
                <div
                  key={unit.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {unit.name_en}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getUnitTypeBadgeClass(
                          unit.unit_type
                        )}`}
                      >
                        {getUnitTypeLabel(unit.unit_type, language)}
                      </span>
                      <span className="text-xs text-slate-500">{unit.name_hi}</span>
                    </div>
                  </div>

                  <div className="mt-2.5 space-y-2 rounded-xl bg-slate-50 p-3 text-xs">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {language === 'hi' ? 'प्रथम स्तर / प्रभारी' : 'Level 1 / Reporting'}
                      </p>
                      {authorityInfo.l1Kind === 'DEDICATED' && authorityInfo.l1Seat ? (
                        <div className="mt-0.5">
                          <p className="font-semibold text-slate-900">
                            {language === 'hi'
                              ? authorityInfo.l1Seat.title_hi
                              : authorityInfo.l1Seat.title_en}
                          </p>
                          {authorityInfo.l1OfficerDisplay ? (
                            <p className="text-[11px] font-medium text-emerald-700">
                              {authorityInfo.l1OfficerDisplay}
                            </p>
                          ) : (
                            <span className="mt-1 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              {language === 'hi' ? 'अधिकारी अनियुक्त' : 'Officer Not Assigned'}
                            </span>
                          )}
                        </div>
                      ) : authorityInfo.l1Kind === 'DIRECT_SENIOR' ? (
                        <div className="mt-1 space-y-0.5">
                          <span className="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {language === 'hi'
                              ? `सीधा ${authorityInfo.directLevelLabel} रिपोर्टिंग`
                              : `Direct ${authorityInfo.directLevelLabel} Reporting`}
                          </span>
                          {authorityInfo.l1Seat && (
                            <p className="text-[11px] text-slate-600">
                              {language === 'hi'
                                ? authorityInfo.l1Seat.title_hi
                                : authorityInfo.l1Seat.title_en}
                              {authorityInfo.l1OfficerDisplay
                                ? ` · ${authorityInfo.l1OfficerDisplay}`
                                : ''}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="mt-1 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          {language === 'hi' ? 'सेट नहीं है' : 'Not Assigned'}
                        </span>
                      )}
                    </div>

                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {language === 'hi' ? 'स्वीकृति श्रृंखला' : 'Approval Chain'}
                      </p>
                      {authorityInfo.hasRoute && authorityInfo.chainSeats.length > 0 ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {authorityInfo.chainSeats.map((item, idx) => (
                            <React.Fragment key={`${item.lvl}-${item.seat.id}`}>
                              {idx > 0 && (
                                <ArrowRight className="h-3 w-3 text-slate-400" />
                              )}
                              <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                {item.lvl}: {item.seat.title_en}
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      ) : (
                        <span className="mt-1 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          {language === 'hi' ? 'रूटिंग लंबित' : 'Routing Pending'}
                        </span>
                      )}
                    </div>

                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {language === 'hi' ? 'जीडी डेस्क व मुंशी' : 'GD Desk & Munshi'}
                      </p>
                      {unit.gd_unit_id ? (
                        <span className="mt-1 inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                          {language === 'hi'
                            ? `उपयोग: ${sharedGdUnit?.name_hi ?? 'साझा'} जीडी`
                            : `Uses: ${sharedGdUnit?.name_en ?? 'Shared'} GD`}
                        </span>
                      ) : (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            {language === 'hi' ? 'स्वतंत्र जीडी' : 'Own GD'}
                            {linkedBranchCount > 0 ? ` (+${linkedBranchCount})` : ''}
                          </span>
                          {appointedMunshi ? (
                            <span className="text-[11px] font-semibold text-slate-800">
                              {appointedMunshi.full_name}
                              {appointedMunshi.pno_number
                                ? ` (${appointedMunshi.pno_number})`
                                : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              {language === 'hi' ? 'मुंशी अनियुक्त' : 'No Munshi'}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => openSetAuthorityModal(unit)}
                      className="col-span-2 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-3 text-xs font-semibold text-white hover:bg-[#16365C] sm:col-span-1"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>
                        {language === 'hi' ? 'अधिकार तय करें' : 'Set Authority'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openGdMunshiModal(unit)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                    >
                      <BookOpenCheck className="h-3.5 w-3.5" />
                      <span>
                        {unit.gd_unit_id
                          ? language === 'hi'
                            ? 'जीडी बदलें'
                            : 'Change GD'
                          : language === 'hi'
                            ? 'जीडी / मुंशी'
                            : 'GD / Munshi'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(unit)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                      <span>{language === 'hi' ? 'संपादित करें' : 'Edit'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-3.5">
                      {language === 'hi' ? 'इकाई नाम (EN / HI)' : 'Unit Name (EN / HI)'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi'
                        ? 'लेवल 1 प्रभारी / अधिकारी'
                        : 'Level 1 Authority / Incharge'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'स्वीकृति श्रृंखला' : 'Approval Chain'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'जीडी डेस्क व मुंशी' : 'GD Desk & Munshi'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'स्थिति' : 'Status'}
                    </th>
                    <th className="px-5 py-3.5 text-right">
                      {language === 'hi' ? 'कार्रवाई' : 'Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUnits.map((unit) => {
                    const route = routingByUnitId.get(unit.id);
                    const authorityInfo = resolveUnitAuthorityDisplay(
                      route,
                      seatsById,
                      officersById
                    );
                    const sharedGdUnit = unit.gd_unit_id
                      ? unitsById.get(unit.gd_unit_id) ?? null
                      : null;
                    const appointedMunshi = unit.munshi_user_id
                      ? officersById[unit.munshi_user_id] ?? null
                      : null;
                    const linkedBranchCount = linkedCountByGdUnit.get(unit.id) ?? 0;

                    return (
                      <tr key={unit.id} className="transition-colors hover:bg-slate-50/70">
                        <td className="px-5 py-3.5">
                          <p className="font-semibold text-slate-900">{unit.name_en}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getUnitTypeBadgeClass(
                                unit.unit_type
                              )}`}
                            >
                              {getUnitTypeLabel(unit.unit_type, language)}
                            </span>
                            <span className="text-xs text-slate-500">{unit.name_hi}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5 text-xs">
                          {authorityInfo.l1Kind === 'DEDICATED' && authorityInfo.l1Seat ? (
                            <div>
                              <p className="font-semibold text-slate-800">
                                {language === 'hi'
                                  ? authorityInfo.l1Seat.title_hi
                                  : authorityInfo.l1Seat.title_en}
                              </p>
                              {authorityInfo.l1OfficerDisplay ? (
                                <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                  <UserCheck className="h-3 w-3" />
                                  <span>{authorityInfo.l1OfficerDisplay}</span>
                                </p>
                              ) : (
                                <span className="mt-1 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                  {language === 'hi' ? 'अधिकारी अनियुक्त' : 'Not Assigned'}
                                </span>
                              )}
                            </div>
                          ) : authorityInfo.l1Kind === 'DIRECT_SENIOR' ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                {language === 'hi'
                                  ? `सीधा ${authorityInfo.directLevelLabel} रिपोर्टिंग`
                                  : `Direct ${authorityInfo.directLevelLabel} Reporting`}
                              </span>
                              {authorityInfo.l1Seat && (
                                <p className="text-[11px] text-slate-600">
                                  <span className="font-semibold text-slate-800">
                                    {language === 'hi'
                                      ? authorityInfo.l1Seat.title_hi
                                      : authorityInfo.l1Seat.title_en}
                                  </span>
                                  {authorityInfo.l1OfficerDisplay ? (
                                    <span className="text-emerald-700">
                                      {' '}
                                      · {authorityInfo.l1OfficerDisplay}
                                    </span>
                                  ) : null}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              <ShieldAlert className="h-3 w-3" />
                              <span>
                                {language === 'hi' ? 'नियुक्त नहीं' : 'Not Assigned'}
                              </span>
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-xs">
                          {authorityInfo.hasRoute && authorityInfo.chainSeats.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {authorityInfo.chainSeats.map((item, idx) => (
                                <React.Fragment key={`${item.lvl}-${item.seat.id}`}>
                                  {idx > 0 && (
                                    <ArrowRight className="h-3 w-3 text-slate-400" />
                                  )}
                                  <span
                                    title={item.seat.title_en}
                                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                                  >
                                    {item.lvl}: {item.seat.title_en}
                                  </span>
                                </React.Fragment>
                              ))}
                            </div>
                          ) : (
                            <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              {language === 'hi' ? 'रूटिंग लंबित' : 'Routing Pending'}
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-xs">
                          {unit.gd_unit_id ? (
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              {language === 'hi'
                                ? `उपयोग: ${sharedGdUnit?.name_hi ?? 'साझा'} जीडी`
                                : `Uses: ${sharedGdUnit?.name_en ?? 'Shared'} GD`}
                            </span>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                  {language === 'hi' ? 'स्वतंत्र जीडी' : 'Own GD'}
                                </span>
                                {linkedBranchCount > 0 && (
                                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                    +{linkedBranchCount}{' '}
                                    {language === 'hi' ? 'संबद्ध' : 'linked'}
                                  </span>
                                )}
                              </div>
                              {appointedMunshi ? (
                                <p className="text-[11px] font-semibold text-slate-800">
                                  {appointedMunshi.full_name}
                                  {appointedMunshi.pno_number
                                    ? ` · ${appointedMunshi.pno_number}`
                                    : ''}
                                </p>
                              ) : (
                                <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  {language === 'hi' ? 'मुंशी अनियुक्त' : 'No Munshi'}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <button
                            type="button"
                            disabled={togglingId === unit.id}
                            onClick={() => handleToggleActive(unit)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors ${
                              unit.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                unit.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                            />
                            <span>
                              {unit.is_active
                                ? language === 'hi'
                                  ? 'सक्रिय'
                                  : 'Active'
                                : language === 'hi'
                                  ? 'निष्क्रिय'
                                  : 'Inactive'}
                            </span>
                          </button>
                        </td>

                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openSetAuthorityModal(unit)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg bg-[#0F2744] px-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#16365C]"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              <span>
                                {language === 'hi' ? 'अधिकार तय करें' : 'Set Authority'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openGdMunshiModal(unit)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100"
                            >
                              <BookOpenCheck className="h-3.5 w-3.5" />
                              <span>
                                {unit.gd_unit_id
                                  ? language === 'hi'
                                    ? 'जीडी बदलें'
                                    : 'Change GD'
                                  : language === 'hi'
                                    ? 'जीडी / मुंशी'
                                    : 'GD / Munshi'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(unit)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              <span>{language === 'hi' ? 'संपादित' : 'Edit'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Unified Set Unit Authority / Incharge Modal */}
      <Modal
        open={Boolean(authorityUnit)}
        onClose={() => !isSavingAuthority && setAuthorityUnit(null)}
        closeOnBackdrop={false}
        title={
          language === 'hi'
            ? 'इकाई अधिकारी एवं स्वीकृति श्रृंखला सेट करें'
            : 'Set Unit Authority / Incharge'
        }
        subtitle={
          authorityUnit
            ? `${authorityUnit.name_en} (${authorityUnit.name_hi})`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {authorityUnit && (
          <form onSubmit={handleSaveUnitAuthority} className="space-y-5">
            {/* Section A: Level 1 Authority */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2744]">
                {language === 'hi'
                  ? 'भाग A — इकाई प्रभारी (लेवल 1 अधिकार)'
                  : 'Section A — Unit Incharge (Level 1 Authority)'}
              </h3>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setLevel1Mode('DEDICATED')}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    level1Mode === 'DEDICATED'
                      ? 'border-[#0F2744] bg-white ring-2 ring-[#0F2744]/15'
                      : 'border-slate-200 bg-white/70 hover:bg-white'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">
                    Dedicated Unit / Branch Incharge
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Auto-creates/uses{' '}
                    <code className="font-mono text-[#0F2744]">
                      {existingDedicatedPreviewSeat?.seat_code ||
                        authorityAutoSeat?.seatCode}
                    </code>
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setLevel1Mode('DIRECT_SENIOR')}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    level1Mode === 'DIRECT_SENIOR'
                      ? 'border-[#0F2744] bg-white ring-2 ring-[#0F2744]/15'
                      : 'border-slate-200 bg-white/70 hover:bg-white'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">
                    Direct Reporting to Senior Seat
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Skip separate Level 1 (e.g. CO Office / Addl. SP City / RI)
                  </p>
                </button>
              </div>

              {level1Mode === 'DEDICATED' ? (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">
                        {existingDedicatedPreviewSeat?.title_en ||
                          authorityAutoSeat?.titleEn}
                      </span>
                      <span className="ml-2 text-slate-500">
                        (
                        {existingDedicatedPreviewSeat?.title_hi ||
                          authorityAutoSeat?.titleHi}
                        )
                      </span>
                    </div>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                      {existingDedicatedPreviewSeat?.seat_code ||
                        authorityAutoSeat?.seatCode}
                    </span>
                  </div>

                  <OfficerSearchCombobox
                    key={`unit-incharge-${authorityUnit.id}`}
                    active={Boolean(authorityUnit)}
                    authorityLevel={1}
                    label="Incharge Officer (Optional)"
                    selectedUserId={inchargeUserId}
                    selectedOfficer={inchargeOfficer}
                    fallbackName={inchargeOfficerName || undefined}
                    unlinkLabel="Mark Vacant"
                    defaultDropdownOpen={false}
                    onSelect={(off) => {
                      setInchargeUserId(off.id);
                      setInchargeOfficer(off);
                      setInchargeOfficerName(off.full_name);
                    }}
                    onClear={() => {
                      setInchargeUserId('');
                      setInchargeOfficer(null);
                      setInchargeOfficerName('');
                    }}
                    onSearchError={handlePersonnelSearchError}
                  />

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Official CUG Number (Optional, 10-Digit)
                    </label>
                    <input
                      type="tel"
                      value={inchargeCugMobile}
                      onChange={(e) => setInchargeCugMobile(e.target.value)}
                      placeholder="10-digit Official Seat CUG (if applicable)"
                      className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Direct Reporting Seat (Level 1 Slot in Routing)
                  </label>
                  <select
                    value={directSeniorSeatId}
                    onChange={(e) => setDirectSeniorSeatId(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">
                      — Skip Level 1 (Route directly to Level 2 / CO) —
                    </option>
                    {directSeniorSeatOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        L{s.authority_level}: {s.title_en} ({s.seat_code})
                        {s.current_officer_name ? ` — ${s.current_officer_name}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Section B: Higher Approval Chain */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2744]">
                {language === 'hi'
                  ? 'भाग B — उच्च स्वीकृति श्रृंखला (Routing Matrix)'
                  : 'Section B — Higher Approval Chain (Routing Matrix)'}
              </h3>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Level 2 (CO)
                  </label>
                  <select
                    value={chainLevel2Id}
                    onChange={(e) => setChainLevel2Id(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">— Skip Level 2 —</option>
                    {level2Seats.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title_en} ({s.seat_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Level 3 (Addl. SP)
                  </label>
                  <select
                    value={chainLevel3Id}
                    onChange={(e) => setChainLevel3Id(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">— Skip Level 3 —</option>
                    {level3Seats.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title_en} ({s.seat_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Level 4 (SSP) <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={chainLevel4Id}
                    onChange={(e) => setChainLevel4Id(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">Select SSP Seat...</option>
                    {level4Seats.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title_en} ({s.seat_code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={isSavingAuthority}
                onClick={() => setAuthorityUnit(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSavingAuthority}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-5 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
              >
                {isSavingAuthority && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {language === 'hi' ? 'अधिकार सहेजें' : 'Save Unit Authority'}
                </span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Bulk Configure Unconfigured Peshi / Wing Branches Modal */}
      <Modal
        open={isBulkSspModalOpen}
        onClose={() => !isRunningBulkSsp && setIsBulkSspModalOpen(false)}
        closeOnBackdrop={false}
        title={
          language === 'hi'
            ? 'अपूर्ण ऑफिस / विंग एक साथ कॉन्फ़िगर करें'
            : 'Bulk Configure Unconfigured Offices / Wings'
        }
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleBulkConfigureSsp} className="space-y-4">
          {unconfiguredSspBranches.length === 0 ? (
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <p className="font-semibold">All Offices, Peshi &amp; Wings Configured</p>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
                <p className="font-semibold">
                  {unconfiguredSspBranches.length} Office / Peshi / Wing unit(s) currently have no routing matrix:
                </p>
                <p className="mt-1 max-h-24 overflow-y-auto text-[11px] leading-relaxed text-amber-800">
                  {unconfiguredSspBranches.map((u) => u.name_en).join(' · ')}
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Default Level 2 (CO)
                  </label>
                  <select
                    value={bulkLevel2Id}
                    onChange={(e) => setBulkLevel2Id(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">— Skip Level 2 —</option>
                    {level2Seats.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title_en} ({s.seat_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Default Level 3 (Addl. SP)
                  </label>
                  <select
                    value={bulkLevel3Id}
                    onChange={(e) => setBulkLevel3Id(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">— Skip Level 3 —</option>
                    {level3Seats.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title_en} ({s.seat_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Default Level 4 (SSP) <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={bulkLevel4Id}
                    onChange={(e) => setBulkLevel4Id(e.target.value)}
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                  >
                    <option value="">Select SSP Seat...</option>
                    {level4Seats.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title_en} ({s.seat_code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          )}

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={isRunningBulkSsp}
              onClick={() => setIsBulkSspModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            {unconfiguredSspBranches.length > 0 && (
              <button
                type="submit"
                disabled={isRunningBulkSsp}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
              >
                {isRunningBulkSsp && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  Configure {unconfiguredSspBranches.length} Branches
                </span>
              </button>
            )}
          </div>
        </form>
      </Modal>

      {/* Add / Edit Unit Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => !isSaving && setIsModalOpen(false)}
        closeOnBackdrop={false}
        title={
          editingUnit
            ? language === 'hi'
              ? 'इकाई विवरण संपादित करें'
              : 'Edit Unit'
            : language === 'hi'
              ? 'नया थाना / ऑफिस / विंग जोड़ें'
              : 'Add Thana / Office / Wing'
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'प्रकार चुनें (Unit Type)' : 'Unit Type'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
              {UNIT_TYPE_ORDER.map((t) => {
                const selected = unitType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setUnitType(t);
                      if (!editingUnit) {
                        setCreateGdMode(getDefaultGdForType(t));
                      }
                    }}
                    className={`rounded-xl border px-2.5 py-2 text-center text-xs font-semibold transition-all ${
                      selected
                        ? 'border-[#0F2744] bg-[#0F2744] text-white shadow-xs'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {language === 'hi' ? UNIT_TYPE_META[t].hi : UNIT_TYPE_META[t].en}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'नाम (अंग्रेज़ी में) *' : 'Unit Name (English) *'}
            </label>
            <input
              type="text"
              required
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              placeholder={
                unitType === 'THANA'
                  ? 'e.g. Thana Kotwali / Cyber Thana'
                  : unitType === 'WING'
                    ? 'e.g. Fire Service / Water Police Wing'
                    : unitType === 'PESHI'
                      ? 'e.g. CO City Office'
                      : unitType === 'POLICE_LINE'
                        ? 'e.g. Reserve Police Lines'
                        : 'e.g. Narcotics Cell / Special Office'
              }
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi'
                ? 'हिन्दी नाम (वैकल्पिक — खाली छोड़ने पर ऊपर वाला नाम रहेगा)'
                : 'Hindi Name (Optional — defaults to English if blank)'}
            </label>
            <input
              type="text"
              value={nameHi}
              onChange={(e) => setNameHi(e.target.value)}
              placeholder={
                unitType === 'THANA'
                  ? 'उदा. थाना कोतवाली'
                  : unitType === 'WING'
                    ? 'उदा. फायर सर्विस'
                    : 'उदा. कार्यालय / प्रकोष्ठ नाम'
              }
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          {!editingUnit && (
            <div className="space-y-3 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5">
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0F2744]">
                  {language === 'hi'
                    ? 'अधिकारी सीट, रूटिंग व जीडी स्वतः तैयार करें'
                    : 'Auto-setup Officer Seat, Routing & GD Desk'}
                </span>
                <input
                  type="checkbox"
                  checked={autoSetupNewUnit}
                  onChange={(e) => setAutoSetupNewUnit(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
                />
              </label>

              {autoSetupNewUnit && (
                <div className="grid gap-3 pt-1 sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-600">
                      {language === 'hi' ? 'जीडी डेस्क' : 'GD Desk'}
                    </p>
                    <div className="mt-1 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCreateGdMode('OWN')}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold ${
                          createGdMode === 'OWN'
                            ? 'border-[#0F2744] bg-[#0F2744] text-white'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        {language === 'hi' ? 'अपना GD' : 'Own GD'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateGdMode('POLICE_LINE')}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold ${
                          createGdMode === 'POLICE_LINE'
                            ? 'border-[#0F2744] bg-[#0F2744] text-white'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        {language === 'hi' ? 'पुलिस लाइन GD' : 'Lines GD'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      {language === 'hi' ? 'CO / क्षेत्र (वैकल्पिक)' : 'CO Circle (Optional)'}
                    </label>
                    <select
                      value={createCoSeatId}
                      onChange={(e) => setCreateCoSeatId(e.target.value)}
                      className="mt-1 min-h-[34px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                    >
                      <option value="">
                        {language === 'hi' ? 'स्वतः चुनें (Auto)' : 'Auto-detect'}
                      </option>
                      {level2Seats.map((s) => (
                        <option key={s.id} value={s.id}>
                          {language === 'hi' ? s.title_hi : s.title_en}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Active Status</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isActive}
              onClick={() => setIsActive((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                isActive ? 'bg-[#0F2744]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  isActive ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setIsModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{editingUnit ? 'Save Changes' : 'Create Unit'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Manage GD Desk & Appoint Munshi Modal */}
      <Modal
        open={Boolean(gdUnit)}
        onClose={() => !isSavingGd && setGdUnit(null)}
        title={
          language === 'hi'
            ? 'जीडी डेस्क मैपिंग एवं मुंशी नियुक्ति'
            : 'Manage GD Desk & Appoint Munshi'
        }
        subtitle={
          gdUnit ? `${gdUnit.name_en} (${gdUnit.name_hi})` : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {gdUnit && (
          <form onSubmit={handleSaveGdMapping} className="space-y-4">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setGdMode('OWN')}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  gdMode === 'OWN'
                    ? 'border-[#0F2744] bg-white ring-2 ring-[#0F2744]/15'
                    : 'border-slate-200 bg-slate-50/70 hover:bg-white'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">
                  {language === 'hi'
                    ? 'स्वतंत्र जीडी'
                    : 'Own Independent GD'}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'अलग जीडी व मुंशी'
                    : 'Separate GD & Munshi'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setGdMode('SHARED')}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  gdMode === 'SHARED'
                    ? 'border-[#0F2744] bg-white ring-2 ring-[#0F2744]/15'
                    : 'border-slate-200 bg-slate-50/70 hover:bg-white'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">
                  {language === 'hi'
                    ? 'अन्य इकाई की जीडी उपयोग करें'
                    : "Use Another Unit's GD"}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'साझा इकाई जीडी द्वारा'
                    : 'Via shared host unit GD'}
                </p>
              </button>
            </div>

            {gdMode === 'OWN' ? (
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                <OfficerSearchCombobox
                  key={`gd-munshi-${gdUnit.id}`}
                  active={Boolean(gdUnit) && gdMode === 'OWN'}
                  authorityLevel={1}
                  label={
                    language === 'hi'
                      ? 'जीडी मुंशी नियुक्त करें'
                      : 'Appoint GD Munshi'
                  }
                  selectedUserId={munshiUserId}
                  selectedOfficer={munshiOfficer}
                  fallbackName={
                    gdUnit.munshi_user_id
                      ? officersById[gdUnit.munshi_user_id]?.full_name
                      : undefined
                  }
                  unlinkLabel={language === 'hi' ? 'मुंशी हटाएं' : 'Unassign Munshi'}
                  defaultDropdownOpen={false}
                  helperText={
                    language === 'hi'
                      ? 'नियुक्ति पर भूमिका APPLICANT से MUNSHI (व हटने पर वापस) बदल जाएगी।'
                      : 'Updates role between APPLICANT and MUNSHI.'
                  }
                  onSelect={(off) => {
                    setMunshiUserId(off.id);
                    setMunshiOfficer(off);
                  }}
                  onClear={() => {
                    setMunshiUserId('');
                    setMunshiOfficer(null);
                  }}
                  onSearchError={handlePersonnelSearchError}
                />
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                  {language === 'hi' ? 'साझा जीडी इकाई चुनें' : 'Select Shared GD Unit'}
                </label>
                <select
                  required
                  value={sharedGdUnitId}
                  onChange={(e) => setSharedGdUnitId(e.target.value)}
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                >
                  <option value="">Select Own-GD Unit...</option>
                  {ownGdUnits
                    .filter((u) => u.id !== gdUnit.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name_en} ({u.name_hi})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={isSavingGd}
                onClick={() => setGdUnit(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSavingGd}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-5 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
              >
                {isSavingGd && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {language === 'hi' ? 'जीडी / मुंशी सहेजें' : 'Save GD / Munshi'}
                </span>
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
