'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  GitBranch,
  Loader2,
  Save,
  Search,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { recordAdminAuditLog, recordAdminAuditLogs } from '@/lib/admin/audit-log-client';
import type { RoutingMatrix, Seat, Unit } from '@/types/database';

type RoutingUnitFilter = 'ALL' | 'THANA' | 'OFFICE' | 'SSP_OFFICE';
type RoutingStatusFilter = 'ALL' | 'UNCONFIGURED';

function parseRoutingStatusFilter(val?: string): RoutingStatusFilter {
  const upper = (val ?? '').trim().toUpperCase();
  if (upper === 'UNCONFIGURED' || upper === 'MISSING') return 'UNCONFIGURED';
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
  const [unitsRes, seatsRes, matrixRes] = await Promise.all([
    supabase
      .from('units')
      .select('*')
      .eq('is_active', true)
      .order('unit_type', { ascending: true })
      .order('name_en', { ascending: true })
      .range(0, 999),
    supabase
      .from('seats')
      .select('*')
      .order('authority_level', { ascending: true })
      .order('title_en', { ascending: true })
      .range(0, 999),
    supabase.from('routing_matrix').select('*').range(0, 999),
  ]);

  if (unitsRes.error) throw unitsRes.error;
  if (seatsRes.error) throw seatsRes.error;
  if (matrixRes.error) throw matrixRes.error;

  const activeUnits = (unitsRes.data ?? []) as Unit[];
  const allSeats = (seatsRes.data ?? []) as Seat[];
  const matrixRows = (matrixRes.data ?? []) as RoutingMatrix[];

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
  const [unitFilter, setUnitFilter] = useState<RoutingUnitFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<RoutingStatusFilter>(() =>
    parseRoutingStatusFilter(initialFilter)
  );
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [savingUnitId, setSavingUnitId] = useState<string | null>(null);
  const [isBulkSaving, setIsBulkSaving] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
      if (initialFilter !== undefined) {
        setStatusFilter(parseRoutingStatusFilter(initialFilter));
      }
    });
  }, [initialSearch, initialFilter]);

  useEffect(() => {
    let cancelled = false;
    fetchRoutingData()
      .then((data) => {
        if (!cancelled) {
          setUnits(data.units);
          setSeats(data.seats);
          setSavedMatrix(data.initialMap);
          setDrafts(data.initialMap);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load routing matrix',
            err instanceof Error ? err.message : 'Please try again.'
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

  const unitHasVacantSeat = (draft: RoutingDraft) =>
    [
      draft.level_1_seat_id,
      draft.level_2_seat_id,
      draft.level_3_seat_id,
      draft.level_4_seat_id,
    ].some((id) => Boolean(id) && vacantSeatIds.has(id));

  const unitCounts = useMemo(() => {
    const counts: Record<RoutingUnitFilter, number> = {
      ALL: units.length,
      THANA: 0,
      OFFICE: 0,
      SSP_OFFICE: 0,
    };
    for (const u of units) {
      counts[u.unit_type] += 1;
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
      if (!q) return true;
      return (
        unit.name_en.toLowerCase().includes(q) ||
        unit.name_hi.toLowerCase().includes(q)
      );
    });
  }, [units, unitFilter, statusFilter, savedMatrix, searchQuery]);

  function isRowDirty(unitId: string): boolean {
    const saved = savedMatrix[unitId];
    const draft = drafts[unitId];
    if (!saved || !draft) return false;
    return (
      saved.level_1_seat_id !== draft.level_1_seat_id ||
      saved.level_2_seat_id !== draft.level_2_seat_id ||
      saved.level_3_seat_id !== draft.level_3_seat_id ||
      saved.level_4_seat_id !== draft.level_4_seat_id
    );
  }

  const dirtyUnitIds = useMemo(
    () => units.filter((u) => isRowDirty(u.id)).map((u) => u.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [units, drafts, savedMatrix]
  );

  const unconfiguredUnits = useMemo(
    () => units.filter((u) => !savedMatrix[u.id]?.level_4_seat_id),
    [units, savedMatrix]
  );

  function handleAutoFillUnconfigured() {
    const defaultSspSeat =
      seatsByLevel[4].find((s) => s.seat_code === 'SSP_AYODHYA') ??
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
    const coOfficeSeat = seatsByLevel[2].find((s) => s.seat_code === 'CO_OFFICE');
    const headClerkSeat = seatsByLevel[1].find((s) => s.seat_code === 'HEAD_CLERK');

    let filledCount = 0;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const unit of unconfiguredUnits) {
        if (next[unit.id]?.level_4_seat_id) continue;
        const unitNameLower = unit.name_en.toLowerCase();
        const unitSlug = unit.name_en
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '');

        const matchingL1 =
          seatsByLevel[1].find(
            (s) =>
              s.seat_code === `SHO_${unitSlug}` ||
              s.seat_code === `INCHARGE_${unitSlug}` ||
              s.title_en.toLowerCase().includes(unitNameLower)
          ) ??
          (unit.unit_type === 'SSP_OFFICE' ? headClerkSeat : undefined);

        const matchingL2 =
          seatsByLevel[2].find((s) =>
            unitNameLower.includes('traffic')
              ? s.seat_code === 'CO_TRAFFIC'
              : unitNameLower.includes('line')
                ? s.seat_code === 'CO_LINES'
                : unitNameLower.includes('cyber')
                  ? s.seat_code === 'CO_CYBER_CRIME'
                  : unitNameLower.includes('crime')
                    ? s.seat_code === 'CO_CRIME'
                    : false
          ) ?? (unit.unit_type !== 'THANA' ? coOfficeSeat : undefined);

        const matchingL3 = unitNameLower.includes('rural')
          ? aspRuralSeat
          : aspCitySeat ?? aspRuralSeat;

        next[unit.id] = {
          level_1_seat_id: matchingL1?.id ?? '',
          level_2_seat_id: matchingL2?.id ?? '',
          level_3_seat_id: matchingL3?.id ?? '',
          level_4_seat_id: defaultSspSeat.id,
        };
        filledCount += 1;
      }
      return next;
    });

    if (filledCount > 0) {
      toast.info(
        `Pre-filled ${filledCount} unconfigured unit(s)`,
        'Review the Level 1–4 assignments below and click "Save All Modified" to commit.'
      );
    }
  }

  function updateDraft(
    unitId: string,
    field: keyof RoutingDraft,
    value: string
  ) {
    setDrafts((prev) => ({
      ...prev,
      [unitId]: {
        ...(prev[unitId] ?? {
          level_1_seat_id: '',
          level_2_seat_id: '',
          level_3_seat_id: '',
          level_4_seat_id: '',
        }),
        [field]: value,
      },
    }));
  }

  const findDuplicateSeatLabel = (draft: RoutingDraft): string | null => {
    const selected = [
      draft.level_1_seat_id,
      draft.level_2_seat_id,
      draft.level_3_seat_id,
      draft.level_4_seat_id,
    ].filter(Boolean);
    if (new Set(selected).size === selected.length) return null;
    const seen = new Set<string>();
    for (const id of selected) {
      if (seen.has(id)) {
        const s = seats.find((x) => x.id === id);
        return s ? `${s.title_en} (${s.seat_code})` : id;
      }
      seen.add(id);
    }
    return null;
  };

  async function saveUnitRouting(unit: Unit) {
    const draft = drafts[unit.id];
    if (!draft) return;

    if (!draft.level_4_seat_id) {
      toast.error(
        'Level 4 (SSP) seat required',
        `Please select an SSP seat for ${unit.name_en} before saving.`
      );
      return;
    }

    const dupSeat = findDuplicateSeatLabel(draft);
    if (dupSeat) {
      toast.error(
        'Duplicate authority seat',
        `${dupSeat} cannot be assigned to multiple levels in ${unit.name_en}.`
      );
      return;
    }

    setSavingUnitId(unit.id);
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
        seats.find((s) => s.id === seatId)?.title_en ?? null;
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

      setSavedMatrix((prev) => ({
        ...prev,
        [unit.id]: { ...draft },
      }));

      toast.success('Routing saved', `Authority chain updated for ${unit.name_en}.`);
    } catch (err) {
      toast.error(
        'Failed to save routing',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSavingUnitId(null);
    }
  }

  async function handleSaveAllDirty() {
    const invalidUnits = dirtyUnitIds.filter((id) => !drafts[id]?.level_4_seat_id);
    if (invalidUnits.length > 0) {
      toast.error(
        'Missing Level 4 (SSP) seat',
        'Every modified unit must have a Level 4 (SSP) seat selected.'
      );
      return;
    }

    const dupUnitId = dirtyUnitIds.find((id) => Boolean(findDuplicateSeatLabel(drafts[id])));
    if (dupUnitId) {
      const dupUnit = units.find((u) => u.id === dupUnitId);
      const dupLabel = findDuplicateSeatLabel(drafts[dupUnitId]);
      toast.error(
        'Duplicate authority seat',
        `${dupLabel ?? 'A seat'} appears more than once in ${dupUnit?.name_en ?? 'selected unit'}.`
      );
      return;
    }

    setIsBulkSaving(true);
    try {
      const supabase = createClient();
      const rows = dirtyUnitIds.map((unitId) => ({
        unit_id: unitId,
        level_1_seat_id: drafts[unitId].level_1_seat_id || null,
        level_2_seat_id: drafts[unitId].level_2_seat_id || null,
        level_3_seat_id: drafts[unitId].level_3_seat_id || null,
        level_4_seat_id: drafts[unitId].level_4_seat_id,
      }));

      const { error } = await supabase
        .from('routing_matrix')
        .upsert(rows, { onConflict: 'unit_id' });

      if (error) throw error;

      const seatTitle = (seatId: string) =>
        seats.find((s) => s.id === seatId)?.title_en ?? null;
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
      void recordAdminAuditLogs(auditEntries);

      setSavedMatrix((prev) => {
        const next = { ...prev };
        dirtyUnitIds.forEach((id) => {
          next[id] = { ...drafts[id] };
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
        err instanceof Error ? err.message : 'Please try again.'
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
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'प्रत्येक सक्रिय इकाई को स्तर 1–4 अधिकारी सीटों से जोड़ें'
                : 'Map each active unit to designation seats across approval Levels 1–4'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          {!isLoading && unconfiguredUnits.length > 0 && (
            <button
              type="button"
              disabled={isBulkSaving}
              onClick={handleAutoFillUnconfigured}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-70 sm:h-9 sm:min-h-0"
            >
              <span>
                Auto-Fill Unconfigured ({unconfiguredUnits.length})
              </span>
            </button>
          )}

          {dirtyUnitIds.length > 0 && (
            <button
              type="button"
              disabled={isBulkSaving}
              onClick={handleSaveAllDirty}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-70 sm:h-9 sm:min-h-0"
            >
              {isBulkSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              <span>Save All Modified ({dirtyUnitIds.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Missing Level 4 Warning */}
      {!isLoading && seatsByLevel[4].length === 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>
            No Level 4 (SSP) authority seat exists yet. Create at least one Level 4 seat in{' '}
            <span className="font-semibold">Authority Seats</span> before saving routing rows.
          </p>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'ALL', en: 'All Active Units', hi: 'सभी सक्रिय इकाइयाँ' },
              { key: 'THANA', en: 'THANA', hi: 'थाना' },
              { key: 'OFFICE', en: 'OFFICE', hi: 'कार्यालय' },
              { key: 'SSP_OFFICE', en: 'SSP_OFFICE', hi: 'एसएसपी कार्यालय' },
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
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search active unit..."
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
      ) : filteredUnits.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <GitBranch className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {units.length === 0 ? 'No active units found' : 'No matching units'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {units.length === 0
              ? 'Add and activate units in Units & Thanas first to configure their routing chain.'
              : 'Try changing the unit filter or search term.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 pb-24 md:pb-8">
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
              const isRowSaving = savingUnitId === unit.id;
              return (
                <div
                  key={unit.id}
                  className={`rounded-2xl border p-4 shadow-2xs space-y-2.5 text-xs ${
                    dirty ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{unit.name_en}</p>
                      <p className="text-[11px] text-slate-500">{unit.unit_type}</p>
                    </div>
                    {dirty ? (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        Unsaved
                      </span>
                    ) : isConfigured ? (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                        <Check className="h-3 w-3" />
                        Configured
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        Not set
                      </span>
                    )}
                  </div>
                  {unitHasVacantSeat(draft) && (
                    <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      {language === 'hi'
                        ? 'चयनित सीट में से कोई रिक्त है'
                        : 'Assigned seat currently vacant'}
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
                          ? 'Level 1 (SHO)'
                          : lvl === 2
                            ? 'Level 2 (CO)'
                            : lvl === 3
                              ? 'Level 3 (Addl. SP)'
                              : 'Level 4 (SSP) *';
                      return (
                        <div key={lvl}>
                          <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                            {label}
                          </label>
                          <select
                            value={draft[field]}
                            onChange={(e) => updateDraft(unit.id, field, e.target.value)}
                            className="mt-1 min-h-[38px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="">
                              {lvl === 4 ? 'Select SSP (Required)' : 'Skip / None'}
                            </option>
                            {seatsByLevel[lvl].map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.title_en} ({s.seat_code})
                                {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={isRowSaving || isBulkSaving || (!dirty && isConfigured)}
                    onClick={() => saveUnitRouting(unit)}
                    className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold ${
                      dirty
                        ? 'bg-[#0F2744] text-white'
                        : 'border border-slate-200 bg-white text-slate-600 disabled:opacity-50'
                    }`}
                  >
                    {isRowSaving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    <span>Save Routing</span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="min-w-[200px] px-4 py-3.5">
                    {language === 'hi' ? 'इकाई' : 'Unit'}
                  </th>
                  <th className="min-w-[190px] px-3 py-3.5">
                    Level 1 (SHO / Incharge)
                  </th>
                  <th className="min-w-[180px] px-3 py-3.5">Level 2 (CO)</th>
                  <th className="min-w-[180px] px-3 py-3.5">Level 3 (Addl. SP)</th>
                  <th className="min-w-[190px] px-3 py-3.5">
                    Level 4 (SSP) <span className="text-red-500">*</span>
                  </th>
                  <th className="px-4 py-3.5 text-right">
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
                  const isRowSaving = savingUnitId === unit.id;

                  return (
                    <tr
                      key={unit.id}
                      className={`transition-colors ${
                        dirty ? 'bg-amber-50/40' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-slate-900">{unit.name_en}</p>
                        <div className="mt-0.5 flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-slate-500">
                            {unit.unit_type}
                          </span>
                          {dirty ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Unsaved
                            </span>
                          ) : isConfigured ? (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                              <Check className="h-3 w-3" />
                              Configured
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium text-slate-400">
                              Not set
                            </span>
                          )}
                          {unitHasVacantSeat(draft) && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              {language === 'hi' ? 'सीट रिक्त' : 'Vacant seat'}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Level 1 */}
                      <td className="px-3 py-3.5">
                        <select
                          aria-label={`${unit.name_en} Level 1 Seat`}
                          value={draft.level_1_seat_id}
                          onChange={(e) =>
                            updateDraft(unit.id, 'level_1_seat_id', e.target.value)
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                        >
                          <option value="">Skip / None</option>
                          <optgroup label="Level 1 Seats (SHO / Incharge)">
                            {seatsByLevel[1].map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.title_en} ({s.seat_code})
                                {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Direct Senior Mode (Level 2–4)">
                            {[
                              ...seatsByLevel[2],
                              ...seatsByLevel[3],
                              ...seatsByLevel[4],
                            ].map((s) => (
                              <option key={s.id} value={s.id}>
                                L{s.authority_level}: {s.title_en} ({s.seat_code})
                                {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </td>

                      {/* Level 2 */}
                      <td className="px-3 py-3.5">
                        <select
                          aria-label={`${unit.name_en} Level 2 Seat`}
                          value={draft.level_2_seat_id}
                          onChange={(e) =>
                            updateDraft(unit.id, 'level_2_seat_id', e.target.value)
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                        >
                          <option value="">Skip / None</option>
                          {seatsByLevel[2].map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title_en} ({s.seat_code})
                              {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Level 3 */}
                      <td className="px-3 py-3.5">
                        <select
                          aria-label={`${unit.name_en} Level 3 Seat`}
                          value={draft.level_3_seat_id}
                          onChange={(e) =>
                            updateDraft(unit.id, 'level_3_seat_id', e.target.value)
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                        >
                          <option value="">Skip / None</option>
                          {seatsByLevel[3].map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title_en} ({s.seat_code})
                              {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Level 4 (Required) */}
                      <td className="px-3 py-3.5">
                        <select
                          aria-label={`${unit.name_en} Level 4 Seat`}
                          value={draft.level_4_seat_id}
                          onChange={(e) =>
                            updateDraft(unit.id, 'level_4_seat_id', e.target.value)
                          }
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none ${
                            !draft.level_4_seat_id
                              ? 'border-amber-300 bg-amber-50/40'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <option value="">Select SSP (Required)</option>
                          {seatsByLevel[4].map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title_en} ({s.seat_code})
                              {vacantSeatIds.has(s.id) ? ' — VACANT' : ''}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Save Action */}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isRowSaving || isBulkSaving || (!dirty && isConfigured)}
                          onClick={() => saveUnitRouting(unit)}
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
                          <span>Save Routing</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
