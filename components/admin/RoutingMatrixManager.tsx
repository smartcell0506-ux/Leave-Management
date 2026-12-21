'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  GitBranch,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { recordAdminAuditLog, recordAdminAuditLogs } from '@/lib/admin/audit-log-client';
import { getUnitTypeBadgeClass, getUnitTypeLabel } from '@/lib/unit-types';
import type { RoutingMatrix, Seat, Unit, UnitType } from '@/types/database';

type RoutingUnitFilter = 'ALL' | UnitType;
type RoutingStatusFilter = 'ALL' | 'UNCONFIGURED' | 'CONFLICT';

function getReadableError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

function parseRoutingStatusFilter(val?: string): RoutingStatusFilter {
  const upper = (val ?? '').trim().toUpperCase();
  if (upper === 'UNCONFIGURED' || upper === 'MISSING') return 'UNCONFIGURED';
  if (upper === 'CONFLICT') return 'CONFLICT';
  return 'ALL';
}

interface RoutingDraft {
  level_1_seat_id: string;
  level_2_seat_id: string;
  level_3_seat_id: string;
  level_4_seat_id: string;
}

async function fetchRoutingData(): Promise<{
  units: Unit[];
  seats: Seat[];
  initialMap: Record<string, RoutingDraft>;
}> {
  const supabase = createClient();
  const [activeUnits, allSeats, matrixRows] = await Promise.all([
    fetchAllRange<Unit>((from, to) =>
      supabase
        .from('units')
        .select('*')
        .eq('is_active', true)
        .order('unit_type', { ascending: true })
        .order('name_en', { ascending: true })
        .range(from, to)
    ),
    fetchAllRange<Seat>((from, to) =>
      supabase
        .from('seats')
        .select('*')
        .order('authority_level', { ascending: true })
        .order('title_en', { ascending: true })
        .range(from, to)
    ),
    fetchAllRange<RoutingMatrix>((from, to) =>
      supabase.from('routing_matrix').select('*').range(from, to)
    ),
  ]);

  const matrixByUnit = new Map<string, RoutingMatrix>();
  matrixRows.forEach((row) => matrixByUnit.set(row.unit_id, row));

  const initialMap: Record<string, RoutingDraft> = {};
  activeUnits.forEach((unit) => {
    const existing = matrixByUnit.get(unit.id);
    initialMap[unit.id] = {
      level_1_seat_id: existing?.level_1_seat_id ?? '',
      level_2_seat_id: existing?.level_2_seat_id ?? '',
      level_3_seat_id: existing?.level_3_seat_id ?? '',
      level_4_seat_id: existing?.level_4_seat_id ?? '',
    };
  });

  return { units: activeUnits, seats: allSeats, initialMap };
}

function getDraftConflictMessage(
  draft: RoutingDraft,
  seatById: Map<string, Seat>,
  language: 'en' | 'hi'
): string | null {
  const chain: Array<{ stage: number; seat: Seat }> = [];
  const entries: Array<[number, string]> = [
    [1, draft.level_1_seat_id],
    [2, draft.level_2_seat_id],
    [3, draft.level_3_seat_id],
    [4, draft.level_4_seat_id],
  ];
  const seen = new Map<string, number>();

  for (const [stage, seatId] of entries) {
    if (!seatId) continue;
    const seat = seatById.get(seatId);
    if (!seat) continue;
    const prevStage = seen.get(seatId);
    if (prevStage !== undefined) {
      return language === 'hi'
        ? `डुप्लिकेट सीट: ${seat.seat_code} (L${prevStage} व L${stage})`
        : `Duplicate seat: ${seat.seat_code} in L${prevStage} & L${stage}`;
    }
    seen.set(seatId, stage);
    chain.push({ stage, seat });
  }

  for (let i = 1; i < chain.length; i += 1) {
    const prev = chain[i - 1];
    const curr = chain[i];
    if (curr.seat.authority_level <= prev.seat.authority_level) {
      return language === 'hi'
        ? `क्रम त्रुटि: L${prev.stage} (${prev.seat.seat_code}) के बाद L${curr.stage} (${curr.seat.seat_code}) उच्च स्तर का होना चाहिए`
        : `Invalid order: L${prev.stage} (${prev.seat.seat_code}) cannot route to L${curr.stage} (${curr.seat.seat_code})`;
    }
  }
  return null;
}

export interface RoutingMatrixManagerProps {
  initialSearch?: string;
  initialFilter?: string;
}

export function RoutingMatrixManager({
  initialSearch = '',
  initialFilter,
}: RoutingMatrixManagerProps = {}) {
  const { language } = useLanguage();
  const toast = useToast();
  const [units, setUnits] = useState<Unit[]>([]);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [savedMatrix, setSavedMatrix] = useState<Record<string, RoutingDraft>>({});
  const [drafts, setDrafts] = useState<Record<string, RoutingDraft>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [unitFilter, setUnitFilter] = useState<RoutingUnitFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<RoutingStatusFilter>(() =>
    parseRoutingStatusFilter(initialFilter)
  );
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [savingUnitIds, setSavingUnitIds] = useState<Set<string>>(() => new Set());
  const [isBulkSaving, setIsBulkSaving] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
      if (initialFilter !== undefined) {
        setStatusFilter(parseRoutingStatusFilter(initialFilter));
      }
    });
  }, [initialSearch, initialFilter]);

  const loadData = useCallback(
    async (manual = false) => {
      if (manual) setIsRefreshing(true);
      try {
        const data = await fetchRoutingData();
        setLoadError(null);
        setUnits(data.units);
        setSeats(data.seats);
        setSavedMatrix(data.initialMap);
        setDrafts(data.initialMap);
        if (manual) {
          toast.success(
            language === 'hi' ? 'रूटिंग मैट्रिक्स अपडेट हुआ' : 'Routing matrix refreshed'
          );
        }
      } catch (err) {
        const msg = getReadableError(err, 'Please try again.');
        setLoadError(msg);
        toast.error('Failed to load routing matrix', msg);
      } finally {
        setIsLoading(false);
        if (manual) setIsRefreshing(false);
      }
    },
    [language, toast]
  );

  useEffect(() => {
    let cancelled = false;
    fetchRoutingData()
      .then((data) => {
        if (!cancelled) {
          setLoadError(null);
          setUnits(data.units);
          setSeats(data.seats);
          setSavedMatrix(data.initialMap);
          setDrafts(data.initialMap);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = getReadableError(err, 'Please try again.');
          setLoadError(msg);
          toast.error('Failed to load routing matrix', msg);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const seatById = useMemo(() => {
    const map = new Map<string, Seat>();
    seats.forEach((s) => map.set(s.id, s));
    return map;
  }, [seats]);

  const seatsByLevel = useMemo(() => {
    return {
      1: seats.filter((s) => s.authority_level === 1),
      2: seats.filter((s) => s.authority_level === 2),
      3: seats.filter((s) => s.authority_level === 3),
      4: seats.filter((s) => s.authority_level === 4),
    };
  }, [seats]);

  const vacantSeatIds = useMemo(
    () =>
      new Set(
        seats
          .filter((s) => !s.user_id && !s.acting_user_id)
          .map((s) => s.id)
      ),
    [seats]
  );

  const getVacantLevels = (draft: RoutingDraft): string[] => {
    const out: string[] = [];
    if (draft.level_1_seat_id && vacantSeatIds.has(draft.level_1_seat_id)) out.push('L1');
    if (draft.level_2_seat_id && vacantSeatIds.has(draft.level_2_seat_id)) out.push('L2');
    if (draft.level_3_seat_id && vacantSeatIds.has(draft.level_3_seat_id)) out.push('L3');
    if (draft.level_4_seat_id && vacantSeatIds.has(draft.level_4_seat_id)) out.push('L4');
    return out;
  };

  const getSeatSelectTooltip = (seatId: string): string => {
    if (!seatId) return '';
    const s = seatById.get(seatId);
    if (!s) return '';
    const title = language === 'hi' ? s.title_hi : s.title_en;
    const vacantText = vacantSeatIds.has(s.id)
      ? language === 'hi'
        ? ' — रिक्त'
        : ' — VACANT'
      : s.current_officer_name
        ? ` — ${s.current_officer_name}`
        : '';
    return `${title} (${s.seat_code})${vacantText}`;
  };

  const conflictUnitIds = useMemo(() => {
    const set = new Set<string>();
    for (const unit of units) {
      const draft = drafts[unit.id] ?? savedMatrix[unit.id];
      if (!draft) continue;
      if (getDraftConflictMessage(draft, seatById, language)) {
        set.add(unit.id);
      }
    }
    return set;
  }, [units, drafts, savedMatrix, seatById, language]);

  const unitCounts = useMemo(() => {
    const counts: Record<RoutingUnitFilter, number> = {
      ALL: units.length,
      THANA: 0,
      POLICE_LINE: 0,
      WING: 0,
      PESHI: 0,
      OFFICE: 0,
    };
    for (const u of units) {
      if (u.unit_type in counts) {
        counts[u.unit_type] += 1;
      }
    }
    return counts;
  }, [units]);

  const filteredUnits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return units.filter((unit) => {
      if (unitFilter !== 'ALL' && unit.unit_type !== unitFilter) {
        return false;
      }
      if (statusFilter === 'UNCONFIGURED' && savedMatrix[unit.id]?.level_4_seat_id) {
        return false;
      }
      if (statusFilter === 'CONFLICT' && !conflictUnitIds.has(unit.id)) {
        return false;
      }
      if (!q) return true;
      return (
        unit.name_en.toLowerCase().includes(q) ||
        unit.name_hi.toLowerCase().includes(q)
      );
    });
  }, [units, unitFilter, statusFilter, savedMatrix, conflictUnitIds, searchQuery]);

  const isRowDirty = useCallback(
    (unitId: string): boolean => {
      const saved = savedMatrix[unitId];
      const draft = drafts[unitId];
      if (!saved || !draft) return false;
      return (
        saved.level_1_seat_id !== draft.level_1_seat_id ||
        saved.level_2_seat_id !== draft.level_2_seat_id ||
        saved.level_3_seat_id !== draft.level_3_seat_id ||
        saved.level_4_seat_id !== draft.level_4_seat_id
      );
    },
    [drafts, savedMatrix]
  );

  const dirtyUnitIds = useMemo(
    () => units.filter((u) => isRowDirty(u.id)).map((u) => u.id),
    [units, isRowDirty]
  );

  useEffect(() => {
    if (dirtyUnitIds.length === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyUnitIds.length]);

  const unconfiguredUnits = useMemo(
    () => units.filter((u) => !savedMatrix[u.id]?.level_4_seat_id),
    [units, savedMatrix]
  );

  function handleDiscardChanges() {
    setDrafts(savedMatrix);
    toast.info(
      language === 'hi' ? 'असहेजे बदलाव रद्द किए गए' : 'Unsaved changes discarded'
    );
  }

  function handleAutoFillUnconfigured() {
    const defaultSspSeat =
      seatsByLevel[4].find((s) => s.seat_code === 'SSP_AYODHYA') ??
      seatsByLevel[4].find((s) => s.seat_code === 'SSP') ??
      seatsByLevel[4][0];
    if (!defaultSspSeat) {
      toast.error(
        'Missing Level 4 seat',
        'Create SSP_AYODHYA in Authority Seats first.'
      );
      return;
    }

    const aspCitySeat = seatsByLevel[3].find(
      (s) => s.seat_code === 'ASP_CITY' || s.seat_code === 'SP_CITY'
    );
    const aspRuralSeat = seatsByLevel[3].find(
      (s) => s.seat_code === 'ASP_RURAL' || s.seat_code === 'SP_RURAL'
    );
    const aspSecuritySeat = seatsByLevel[3].find(
      (s) => s.seat_code === 'ASP_SECURITY' || s.seat_code === 'SP_SECURITY'
    );
    const aspTrafficSeat = seatsByLevel[3].find(
      (s) => s.seat_code === 'ASP_TRAFFIC' || s.seat_code === 'ASP_PROTOCOL_TRAFFIC'
    );
    const coOfficeSeat = seatsByLevel[2].find((s) => s.seat_code === 'CO_OFFICE');
    const headClerkSeat = seatsByLevel[1].find(
      (s) => s.seat_code === 'INCHARGE_HEAD_CLERK_OFFICE' || s.seat_code === 'HEAD_CLERK'
    );

    const next = { ...drafts };
    let filledCount = 0;

    for (const unit of unconfiguredUnits) {
      const currentDraft = next[unit.id] ?? {
        level_1_seat_id: '',
        level_2_seat_id: '',
        level_3_seat_id: '',
        level_4_seat_id: '',
      };
      if (currentDraft.level_4_seat_id) continue;

      const unitNameLower = unit.name_en.toLowerCase();
      const unitSlug = unit.name_en
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

      const isCoOfficeUnit = unitNameLower.startsWith('co ');
      const isAspOfficeUnit =
        unitNameLower.startsWith('addl. sp') || unitNameLower.startsWith('sp ');

      const matchingL1 =
        isCoOfficeUnit || isAspOfficeUnit
          ? undefined
          : seatsByLevel[1].find(
              (s) =>
                s.seat_code === `SHO_${unitSlug}` ||
                s.seat_code === `INCHARGE_${unitSlug}`
            ) ?? (unit.unit_type === 'OFFICE' ? headClerkSeat : undefined);

      const matchingL2 = isAspOfficeUnit
        ? undefined
        : seatsByLevel[2].find((s) => {
            if (unitNameLower.includes('parisar')) return s.seat_code === 'CO_PARISAR';
            if (unitNameLower.includes('rudauli')) return s.seat_code === 'CO_RUDAULI';
            if (unitNameLower.includes('sadar')) return s.seat_code === 'CO_SADAR';
            if (unitNameLower.includes('bikapur')) return s.seat_code === 'CO_BIKAPUR';
            if (unitNameLower.includes('milkipur')) return s.seat_code === 'CO_MILKIPUR';
            if (unitNameLower.includes('ayodhya')) return s.seat_code === 'CO_AYODHYA';
            if (unitNameLower.includes('city')) return s.seat_code === 'CO_CITY';
            if (unitNameLower.includes('traffic')) return s.seat_code === 'CO_TRAFFIC';
            if (unitNameLower.includes('line')) return s.seat_code === 'CO_LINES';
            if (unitNameLower.includes('cyber')) return s.seat_code === 'CO_CYBER_CRIME';
            if (unitNameLower.includes('crime')) return s.seat_code === 'CO_CRIME';
            if (unitNameLower.includes('liu')) return s.seat_code === 'CO_LIU';
            return false;
          }) ?? (unit.unit_type !== 'THANA' ? coOfficeSeat : undefined);

      const matchingL3 = unitNameLower.includes('traffic') || unitNameLower.includes('protocol')
        ? aspTrafficSeat ?? aspCitySeat
        : unitNameLower.includes('parisar') || unitNameLower.includes('security')
          ? aspSecuritySeat ?? aspCitySeat
          : unitNameLower.includes('rural') ||
              unitNameLower.includes('bikapur') ||
              unitNameLower.includes('milkipur') ||
              unitNameLower.includes('rudauli') ||
              unitNameLower.includes('sadar')
            ? aspRuralSeat ?? aspCitySeat
            : aspCitySeat ?? aspRuralSeat;

      next[unit.id] = {
        level_1_seat_id: currentDraft.level_1_seat_id || matchingL1?.id || '',
        level_2_seat_id: currentDraft.level_2_seat_id || matchingL2?.id || '',
        level_3_seat_id: currentDraft.level_3_seat_id || matchingL3?.id || '',
        level_4_seat_id: defaultSspSeat.id,
      };
      filledCount += 1;
    }

    if (filledCount === 0) {
      toast.info(
        language === 'hi'
          ? 'सभी अपूर्ण इकाइयों में पहले से ड्राफ़्ट भरा है'
          : 'All unconfigured units already have Level 4 selected in drafts'
      );
      return;
    }

    setDrafts(next);
    toast.info(
      `Pre-filled ${filledCount} unconfigured unit(s)`,
      'Review the Level 1–4 assignments below and click "Save All Modified" to commit.'
    );
  }

  function updateDraft(
    unitId: string,
    field: keyof RoutingDraft,
    value: string
  ) {
    setDrafts((prev) => {
      const current = prev[unitId] ?? {
        level_1_seat_id: '',
        level_2_seat_id: '',
        level_3_seat_id: '',
        level_4_seat_id: '',
      };
      const updated: RoutingDraft = { ...current, [field]: value };

      // Auto-clear skipped intermediate levels when Level 1 uses Direct Senior Mode (L2 or L3)
      if (field === 'level_1_seat_id' && value) {
        const pickedSeat = seatById.get(value);
        if (pickedSeat && pickedSeat.authority_level >= 2) {
          updated.level_2_seat_id = '';
          if (pickedSeat.authority_level >= 3) {
            updated.level_3_seat_id = '';
          }
        }
      }

      return { ...prev, [unitId]: updated };
    });
  }

  async function saveUnitRouting(unit: Unit, overrideDraft?: RoutingDraft) {
    const draft = overrideDraft ?? drafts[unit.id];
    if (!draft) return;

    if (!draft.level_4_seat_id) {
      toast.error(
        'Level 4 (SSP) seat required',
        `Please select an SSP seat for ${unit.name_en} before saving.`
      );
      return;
    }

    const conflictErr = getDraftConflictMessage(draft, seatById, language);
    if (conflictErr) {
      toast.error('Routing conflict detected', `${unit.name_en}: ${conflictErr}`);
      return;
    }

    setSavingUnitIds((prev) => new Set(prev).add(unit.id));
    try {
      const supabase = createClient();
      const payload = {
        unit_id: unit.id,
        level_1_seat_id: draft.level_1_seat_id || null,
        level_2_seat_id: draft.level_2_seat_id || null,
        level_3_seat_id: draft.level_3_seat_id || null,
        level_4_seat_id: draft.level_4_seat_id,
      };

      const { error } = await supabase
        .from('routing_matrix')
        .upsert(payload, { onConflict: 'unit_id' });

      if (error) throw error;

      const seatTitle = (seatId: string) =>
        seatById.get(seatId)?.title_en ?? null;
      const chainParts = [
        payload.level_1_seat_id ? `L1: ${seatTitle(payload.level_1_seat_id) ?? 'Custom'}` : null,
        payload.level_2_seat_id ? `L2: ${seatTitle(payload.level_2_seat_id) ?? 'CO'}` : null,
        payload.level_3_seat_id ? `L3: ${seatTitle(payload.level_3_seat_id) ?? 'Addl. SP'}` : null,
        `L4: ${seatTitle(payload.level_4_seat_id) ?? 'SSP'}`,
      ].filter(Boolean);

      void recordAdminAuditLog({
        actionType: 'ROUTING_UPDATED',
        entityType: 'ROUTING',
        entityId: unit.id,
        targetLabel: unit.name_en,
        details: chainParts.join(' -> '),
      });

      setDrafts((prev) => ({ ...prev, [unit.id]: { ...draft } }));
      setSavedMatrix((prev) => ({
        ...prev,
        [unit.id]: { ...draft },
      }));

      toast.success('Routing saved', `Authority chain updated for ${unit.name_en}.`);
    } catch (err) {
      toast.error(
        'Failed to save routing',
        getReadableError(err, 'Please try again.')
      );
    } finally {
      setSavingUnitIds((prev) => {
        const next = new Set(prev);
        next.delete(unit.id);
        return next;
      });
    }
  }

  async function handleFixConflictRow(unit: Unit) {
    const draft = drafts[unit.id];
    if (!draft) return;
    const l1Seat = draft.level_1_seat_id ? seatById.get(draft.level_1_seat_id) : null;
    const fixed: RoutingDraft = {
      ...draft,
      level_2_seat_id:
        draft.level_2_seat_id === draft.level_1_seat_id ||
        (l1Seat && l1Seat.authority_level >= 2)
          ? ''
          : draft.level_2_seat_id,
      level_3_seat_id:
        draft.level_3_seat_id === draft.level_1_seat_id ||
        (l1Seat && l1Seat.authority_level >= 3)
          ? ''
          : draft.level_3_seat_id,
    };
    await saveUnitRouting(unit, fixed);
  }

  async function handleSaveAllDirty() {
    const invalidUnits = dirtyUnitIds.filter((id) => !drafts[id]?.level_4_seat_id);
    if (invalidUnits.length > 0) {
      const names = invalidUnits
        .slice(0, 3)
        .map((id) => units.find((u) => u.id === id)?.name_en || id)
        .join(', ');
      toast.error(
        'Missing Level 4 (SSP) seat',
        `Required on: ${names}${invalidUnits.length > 3 ? ` (+${invalidUnits.length - 3})` : ''}`
      );
      return;
    }

    for (const id of dirtyUnitIds) {
      const conflictMsg = getDraftConflictMessage(drafts[id], seatById, language);
      if (conflictMsg) {
        const uName = units.find((u) => u.id === id)?.name_en ?? 'selected unit';
        toast.error('Routing conflict', `${uName}: ${conflictMsg}`);
        return;
      }
    }

    const targetsSnapshot = dirtyUnitIds.map((unitId) => ({
      unitId,
      draftSnapshot: { ...drafts[unitId] },
    }));

    setIsBulkSaving(true);
    try {
      const supabase = createClient();
      const rows = targetsSnapshot.map(({ unitId, draftSnapshot }) => ({
        unit_id: unitId,
        level_1_seat_id: draftSnapshot.level_1_seat_id || null,
        level_2_seat_id: draftSnapshot.level_2_seat_id || null,
        level_3_seat_id: draftSnapshot.level_3_seat_id || null,
        level_4_seat_id: draftSnapshot.level_4_seat_id,
      }));

      const { error } = await supabase
        .from('routing_matrix')
        .upsert(rows, { onConflict: 'unit_id' });

      if (error) throw error;

      const seatTitle = (seatId: string) =>
        seatById.get(seatId)?.title_en ?? null;
      const auditEntries = rows.map((row) => {
        const targetUnit = units.find((u) => u.id === row.unit_id);
        const chainParts = [
          row.level_1_seat_id ? `L1: ${seatTitle(row.level_1_seat_id) ?? 'Custom'}` : null,
          row.level_2_seat_id ? `L2: ${seatTitle(row.level_2_seat_id) ?? 'CO'}` : null,
          row.level_3_seat_id ? `L3: ${seatTitle(row.level_3_seat_id) ?? 'Addl. SP'}` : null,
          `L4: ${seatTitle(row.level_4_seat_id) ?? 'SSP'}`,
        ].filter(Boolean);
        return {
          actionType: 'ROUTING_UPDATED',
          entityType: 'ROUTING' as const,
          entityId: row.unit_id,
          targetLabel: targetUnit?.name_en ?? row.unit_id,
          details: chainParts.join(' -> '),
        };
      });
      for (let i = 0; i < auditEntries.length; i += 100) {
        void recordAdminAuditLogs(auditEntries.slice(i, i + 100));
      }

      setSavedMatrix((prev) => {
        const next = { ...prev };
        targetsSnapshot.forEach(({ unitId, draftSnapshot }) => {
          next[unitId] = draftSnapshot;
        });
        return next;
      });

      toast.success(
        'Bulk routing saved',
        `Updated routing matrix for ${rows.length} unit(s).`
      );
    } catch (err) {
      toast.error(
        'Bulk save failed',
        getReadableError(err, 'Please try again.')
      );
    } finally {
      setIsBulkSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <GitBranch className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'रूटिंग मैट्रिक्स' : 'Routing Matrix'}
            </h1>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            disabled={isRefreshing || isLoading || isBulkSaving}
            onClick={() => void loadData(true)}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रिफ़्रेश' : 'Refresh'}</span>
          </button>

          {!isLoading && unconfiguredUnits.length > 0 && (
            <button
              type="button"
              disabled={isBulkSaving}
              onClick={handleAutoFillUnconfigured}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-70 sm:h-9 sm:min-h-0"
            >
              <span>
                {language === 'hi'
                  ? `अपूर्ण स्वतः भरें (${unconfiguredUnits.length})`
                  : `Auto-Fill Unconfigured (${unconfiguredUnits.length})`}
              </span>
            </button>
          )}

          {dirtyUnitIds.length > 0 && (
            <>
              <button
                type="button"
                disabled={isBulkSaving}
                onClick={handleDiscardChanges}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-70 sm:h-9 sm:min-h-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{language === 'hi' ? 'बदलाव रद्द करें' : 'Discard'}</span>
              </button>
              <button
                type="button"
                disabled={isBulkSaving}
                onClick={handleSaveAllDirty}
                className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-70 sm:col-span-1 sm:h-9 sm:min-h-0"
              >
                {isBulkSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                <span>
                  {language === 'hi'
                    ? `सभी बदलाव सेव करें (${dirtyUnitIds.length})`
                    : `Save All Modified (${dirtyUnitIds.length})`}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Conflict Alert Banner */}
      {!isLoading && conflictUnitIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>
              {language === 'hi'
                ? `${conflictUnitIds.size} इकाई में रूटिंग त्रुटि है।`
                : `${conflictUnitIds.size} unit(s) have routing conflicts.`}
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === 'CONFLICT' ? 'ALL' : 'CONFLICT'))
            }
            className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
          >
            {statusFilter === 'CONFLICT'
              ? language === 'hi'
                ? 'सभी दिखाएँ'
                : 'Show All Units'
              : language === 'hi'
                ? `त्रुटियाँ देखें (${conflictUnitIds.size})`
                : `View Conflicts (${conflictUnitIds.size})`}
          </button>
        </div>
      )}

      {/* Missing Level 4 Warning */}
      {!isLoading && seatsByLevel[4].length === 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>
            Create a Level 4 (SSP) seat in{' '}
            <span className="font-semibold">Authority Seats</span> before saving routing.
          </p>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'ALL', en: 'All Active Units', hi: 'सभी सक्रिय इकाइयाँ' },
              { key: 'THANA', en: 'Thana', hi: 'थाना' },
              { key: 'POLICE_LINE', en: 'Police Line', hi: 'पुलिस लाइन' },
              { key: 'WING', en: 'Wing', hi: 'विंग' },
              { key: 'PESHI', en: 'Peshi', hi: 'पेशी' },
              { key: 'OFFICE', en: 'Office', hi: 'कार्यालय' },
            ] as const
          ).map((tab) => {
            const active = unitFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setUnitFilter(tab.key)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                  active
                    ? 'bg-[#0F2744] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                <span>{language === 'hi' ? tab.hi : tab.en}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-white text-slate-700'
                  }`}
                >
                  {unitCounts[tab.key]}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) =>
                prev === 'UNCONFIGURED' ? 'ALL' : 'UNCONFIGURED'
              )
            }
            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
              statusFilter === 'UNCONFIGURED'
                ? 'border-amber-500 bg-amber-500 text-white'
                : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            <span>
              {language === 'hi' ? 'केवल अपूर्ण रूटिंग' : 'Missing Routing Only'}
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                statusFilter === 'UNCONFIGURED'
                  ? 'bg-white/25 text-white'
                  : 'bg-white text-amber-800'
              }`}
            >
              {unconfiguredUnits.length}
            </span>
          </button>
          {conflictUnitIds.size > 0 && (
            <button
              type="button"
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === 'CONFLICT' ? 'ALL' : 'CONFLICT'
                )
              }
              className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                statusFilter === 'CONFLICT'
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
              }`}
            >
              <span>{language === 'hi' ? 'त्रुटि / स्व-रूटिंग' : 'Conflicts'}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  statusFilter === 'CONFLICT'
                    ? 'bg-white/25 text-white'
                    : 'bg-white text-rose-800'
                }`}
              >
                {conflictUnitIds.size}
              </span>
            </button>
          )}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={language === 'hi' ? 'सक्रिय इकाई खोजें...' : 'Search active unit...'}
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

      {/* Routing Matrix Table */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={6} />
      ) : loadError && units.length === 0 ? (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'रूटिंग मैट्रिक्स लोड नहीं हो सका'
              : 'Could Not Load Routing Matrix'}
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
      ) : filteredUnits.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <GitBranch className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {units.length === 0
              ? language === 'hi'
                ? 'कोई सक्रिय इकाई नहीं मिली'
                : 'No active units found'
              : language === 'hi'
                ? 'फ़िल्टर से मेल खाती कोई इकाई नहीं मिली'
                : 'No matching units'}
          </p>
          {units.length === 0 && (
            <p className="mt-1 text-xs text-slate-500">
              Add active units in Units first.
            </p>
          )}
          {(unitFilter !== 'ALL' || statusFilter !== 'ALL' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setUnitFilter('ALL');
                setStatusFilter('ALL');
                setSearchQuery('');
              }}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <span>{language === 'hi' ? 'सभी इकाइयाँ दिखाएँ' : 'Show All Units'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3 pb-6">
          {/* Mobile Routing Cards (< 768px) */}
          <div className="space-y-3 md:hidden">
            {filteredUnits.map((unit) => {
              const draft = drafts[unit.id] ?? {
                level_1_seat_id: '',
                level_2_seat_id: '',
                level_3_seat_id: '',
                level_4_seat_id: '',
              };
              const dirty = isRowDirty(unit.id);
              const isConfigured = Boolean(savedMatrix[unit.id]?.level_4_seat_id);
              const isRowSaving = savingUnitIds.has(unit.id);
              const vacantLvls = getVacantLevels(draft);
              const conflictMsg = getDraftConflictMessage(draft, seatById, language);

              return (
                <div
                  key={unit.id}
                  className={`rounded-2xl border p-4 shadow-2xs space-y-2.5 text-xs ${
                    conflictMsg
                      ? 'border-rose-300 bg-rose-50/40'
                      : dirty
                        ? 'border-amber-300 bg-amber-50/30'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {language === 'hi' ? unit.name_hi : unit.name_en}
                      </p>
                      <span
                        className={`mt-1 inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getUnitTypeBadgeClass(
                          unit.unit_type
                        )}`}
                      >
                        {getUnitTypeLabel(unit.unit_type, language)}
                      </span>
                    </div>
                    {conflictMsg ? (
                      <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                        {language === 'hi' ? 'त्रुटि' : 'Conflict'}
                      </span>
                    ) : dirty ? (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {language === 'hi' ? 'असहेजा' : 'Unsaved'}
                      </span>
                    ) : isConfigured ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                        <Check className="h-3 w-3" />
                        {language === 'hi' ? 'सहेजा गया' : 'Configured'}
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        {language === 'hi' ? 'अपूर्ण' : 'Not set'}
                      </span>
                    )}
                  </div>
                  {conflictMsg && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-800">
                      <span>{conflictMsg}</span>
                      <button
                        type="button"
                        disabled={isRowSaving || isBulkSaving}
                        onClick={() => void handleFixConflictRow(unit)}
                        className="rounded border border-rose-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-rose-800"
                      >
                        {language === 'hi' ? 'सुधारें व सेव करें' : 'Fix & Save'}
                      </button>
                    </div>
                  )}
                  {vacantLvls.length > 0 && (
                    <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      {language === 'hi'
                        ? `रिक्त सीट: ${vacantLvls.join(', ')}`
                        : `Vacant seat: ${vacantLvls.join(', ')}`}
                    </span>
                  )}
                  <div className="space-y-2">
                    {([1, 2, 3, 4] as const).map((lvl) => {
                      const field =
                        lvl === 1
                          ? 'level_1_seat_id'
                          : lvl === 2
                            ? 'level_2_seat_id'
                            : lvl === 3
                              ? 'level_3_seat_id'
                              : 'level_4_seat_id';
                      const label =
                        lvl === 1
                          ? 'Level 1 (SHO / Incharge)'
                          : lvl === 2
                            ? 'Level 2 (CO)'
                            : lvl === 3
                              ? 'Level 3 (Addl. SP)'
                              : 'Level 4 (SSP) *';
                      const selectId = `mob-${unit.id}-l${lvl}`;
                      return (
                        <div key={lvl}>
                          <label
                            htmlFor={selectId}
                            className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
                          >
                            {label}
                          </label>
                          <select
                            id={selectId}
                            aria-label={`${unit.name_en} ${label}`}
                            disabled={isRowSaving || isBulkSaving}
                            value={draft[field]}
                            title={getSeatSelectTooltip(draft[field])}
                            onChange={(e) => updateDraft(unit.id, field, e.target.value)}
                            className={`mt-1 min-h-[38px] w-full rounded-xl border px-2.5 text-xs text-slate-800 disabled:opacity-60 ${
                              lvl === 4 && !draft[field]
                                ? 'border-amber-300 bg-amber-50/40'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <option value="">
                              {lvl === 4 ? 'Select SSP (Required)' : 'Skip / None'}
                            </option>
                            {lvl === 1 ? (
                              <>
                                <optgroup label="Level 1 Seats (SHO / Incharge)">
                                  {seatsByLevel[1].map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                      {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                                    </option>
                                  ))}
                                </optgroup>
                                <optgroup label="Direct Senior Mode (Level 2–3)">
                                  {[...seatsByLevel[2], ...seatsByLevel[3]].map((s) => (
                                    <option key={s.id} value={s.id}>
                                      L{s.authority_level}: {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                      {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                                    </option>
                                  ))}
                                </optgroup>
                              </>
                            ) : (
                              seatsByLevel[lvl].map((s) => (
                                <option key={s.id} value={s.id}>
                                  {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                  {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                                </option>
                              ))
                            )}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={isRowSaving || isBulkSaving || (!dirty && isConfigured && !conflictMsg)}
                    onClick={() => void saveUnitRouting(unit)}
                    className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold ${
                      dirty || conflictMsg
                        ? 'bg-[#0F2744] text-white'
                        : 'border border-slate-200 bg-white text-slate-600 disabled:opacity-50'
                    }`}
                  >
                    {isRowSaving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>{language === 'hi' ? 'रूटिंग सेव करें' : 'Save Routing'}</span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="max-h-[72vh] overflow-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="sticky top-0 z-20 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 shadow-2xs">
                  <tr>
                    <th className="sticky left-0 z-30 min-w-[205px] bg-slate-50 px-3.5 py-3">
                      {language === 'hi' ? 'इकाई' : 'Unit'}
                    </th>
                    <th className="min-w-[185px] px-2.5 py-3">
                      Level 1 (SHO / Incharge)
                    </th>
                    <th className="min-w-[175px] px-2.5 py-3">Level 2 (CO)</th>
                    <th className="min-w-[175px] px-2.5 py-3">Level 3 (Addl. SP)</th>
                    <th className="min-w-[175px] px-2.5 py-3">
                      Level 4 (SSP) <span className="text-red-500">*</span>
                    </th>
                    <th className="sticky right-0 z-30 bg-slate-50 px-3.5 py-3 text-right">
                      {language === 'hi' ? 'कार्रवाई' : 'Action'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUnits.map((unit) => {
                    const draft = drafts[unit.id] ?? {
                      level_1_seat_id: '',
                      level_2_seat_id: '',
                      level_3_seat_id: '',
                      level_4_seat_id: '',
                    };
                    const dirty = isRowDirty(unit.id);
                    const isConfigured = Boolean(savedMatrix[unit.id]?.level_4_seat_id);
                    const isRowSaving = savingUnitIds.has(unit.id);
                    const vacantLvls = getVacantLevels(draft);
                    const conflictMsg = getDraftConflictMessage(draft, seatById, language);

                    return (
                      <tr
                        key={unit.id}
                        className={`transition-colors ${
                          conflictMsg
                            ? 'bg-rose-50/40'
                            : dirty
                              ? 'bg-amber-50/40'
                              : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td
                          className={`sticky left-0 z-10 px-3.5 py-3 ${
                            conflictMsg
                              ? 'bg-rose-50'
                              : dirty
                                ? 'bg-amber-50'
                                : 'bg-white'
                          }`}
                        >
                          <p className="font-medium text-slate-900">
                            {language === 'hi' ? unit.name_hi : unit.name_en}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getUnitTypeBadgeClass(
                                unit.unit_type
                              )}`}
                            >
                              {getUnitTypeLabel(unit.unit_type, language)}
                            </span>
                            {conflictMsg ? (
                              <span
                                title={conflictMsg}
                                className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800"
                              >
                                {language === 'hi' ? 'त्रुटि' : 'Conflict'}
                              </span>
                            ) : dirty ? (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                {language === 'hi' ? 'असहेजा' : 'Unsaved'}
                              </span>
                            ) : isConfigured ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                                <Check className="h-3 w-3" />
                                {language === 'hi' ? 'सहेजा गया' : 'Configured'}
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium text-slate-400">
                                {language === 'hi' ? 'अपूर्ण' : 'Not set'}
                              </span>
                            )}
                            {vacantLvls.length > 0 && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                {language === 'hi'
                                  ? `रिक्त: ${vacantLvls.join(',')}`
                                  : `Vacant: ${vacantLvls.join(',')}`}
                              </span>
                            )}
                          </div>
                          {conflictMsg && (
                            <p className="mt-1 text-[10px] font-medium text-rose-700">
                              {conflictMsg}
                            </p>
                          )}
                        </td>

                        {/* Level 1 */}
                        <td className="px-2.5 py-3">
                          <select
                            aria-label={`${unit.name_en} Level 1 Seat`}
                            disabled={isRowSaving || isBulkSaving}
                            value={draft.level_1_seat_id}
                            title={getSeatSelectTooltip(draft.level_1_seat_id)}
                            onChange={(e) =>
                              updateDraft(unit.id, 'level_1_seat_id', e.target.value)
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none disabled:opacity-60"
                          >
                            <option value="">Skip / None</option>
                            <optgroup label="Level 1 Seats (SHO / Incharge)">
                              {seatsByLevel[1].map((s) => (
                                <option key={s.id} value={s.id}>
                                  {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                  {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Direct Senior Mode (Level 2–3)">
                              {[...seatsByLevel[2], ...seatsByLevel[3]].map((s) => (
                                <option key={s.id} value={s.id}>
                                  L{s.authority_level}: {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                  {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </td>

                        {/* Level 2 */}
                        <td className="px-2.5 py-3">
                          <select
                            aria-label={`${unit.name_en} Level 2 Seat`}
                            disabled={isRowSaving || isBulkSaving}
                            value={draft.level_2_seat_id}
                            title={getSeatSelectTooltip(draft.level_2_seat_id)}
                            onChange={(e) =>
                              updateDraft(unit.id, 'level_2_seat_id', e.target.value)
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none disabled:opacity-60"
                          >
                            <option value="">Skip / None</option>
                            {seatsByLevel[2].map((s) => (
                              <option key={s.id} value={s.id}>
                                {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                              </option>
                            ))}
                          </select>
                        </td>

                        {/* Level 3 */}
                        <td className="px-2.5 py-3">
                          <select
                            aria-label={`${unit.name_en} Level 3 Seat`}
                            disabled={isRowSaving || isBulkSaving}
                            value={draft.level_3_seat_id}
                            title={getSeatSelectTooltip(draft.level_3_seat_id)}
                            onChange={(e) =>
                              updateDraft(unit.id, 'level_3_seat_id', e.target.value)
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none disabled:opacity-60"
                          >
                            <option value="">Skip / None</option>
                            {seatsByLevel[3].map((s) => (
                              <option key={s.id} value={s.id}>
                                {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                              </option>
                            ))}
                          </select>
                        </td>

                        {/* Level 4 (Required) */}
                        <td className="px-2.5 py-3">
                          <select
                            aria-label={`${unit.name_en} Level 4 Seat`}
                            disabled={isRowSaving || isBulkSaving}
                            value={draft.level_4_seat_id}
                            title={getSeatSelectTooltip(draft.level_4_seat_id)}
                            onChange={(e) =>
                              updateDraft(unit.id, 'level_4_seat_id', e.target.value)
                            }
                            className={`w-full rounded-lg border px-2 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none disabled:opacity-60 ${
                              !draft.level_4_seat_id
                                ? 'border-amber-300 bg-amber-50/40'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <option value="">Select SSP (Required)</option>
                            {seatsByLevel[4].map((s) => (
                              <option key={s.id} value={s.id}>
                                {language === 'hi' ? s.title_hi : s.title_en} ({s.seat_code})
                                {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                              </option>
                            ))}
                          </select>
                        </td>

                        {/* Save Action */}
                        <td
                          className={`sticky right-0 z-10 px-3.5 py-3 text-right whitespace-nowrap ${
                            conflictMsg
                              ? 'bg-rose-50'
                              : dirty
                                ? 'bg-amber-50'
                                : 'bg-white'
                          }`}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            {conflictMsg && (
                              <button
                                type="button"
                                disabled={isRowSaving || isBulkSaving}
                                onClick={() => void handleFixConflictRow(unit)}
                                className="inline-flex h-8 items-center rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                              >
                                {language === 'hi' ? 'सुधारें' : 'Fix'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={
                                isRowSaving ||
                                isBulkSaving ||
                                (!dirty && isConfigured && !conflictMsg)
                              }
                              onClick={() => void saveUnitRouting(unit)}
                              className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors ${
                                dirty
                                  ? 'bg-[#0F2744] text-white hover:bg-[#16365C]'
                                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50'
                              }`}
                            >
                              {isRowSaving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              <span>{language === 'hi' ? 'सेव' : 'Save'}</span>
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

          {/* Sticky Unsaved Floating Bar */}
          {dirtyUnitIds.length > 0 && (
            <div className="sticky bottom-[68px] z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50/95 px-4 py-2.5 shadow-lg backdrop-blur md:bottom-4">
              <span className="text-xs font-semibold text-amber-950">
                {language === 'hi'
                  ? `${dirtyUnitIds.length} इकाई में असहेजे बदलाव हैं`
                  : `${dirtyUnitIds.length} modified unit(s) awaiting save`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBulkSaving}
                  onClick={handleDiscardChanges}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{language === 'hi' ? 'रद्द करें' : 'Discard'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBulkSaving}
                  onClick={handleSaveAllDirty}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F2744] px-3.5 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
                >
                  {isBulkSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {language === 'hi'
                      ? `सभी सेव करें (${dirtyUnitIds.length})`
                      : `Save All (${dirtyUnitIds.length})`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
