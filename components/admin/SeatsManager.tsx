'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  Building2,
  ChevronDown,
  Edit2,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';
import { buildSeatAutoFill, syncProfileSeatLink } from '@/lib/admin/seat-sync';
import {
  OfficerSearchCombobox,
  normalizeOfficerRow,
  type OfficerOption,
} from '@/components/admin/OfficerSearchCombobox';
import type { AuthorityLevel, Seat, Unit } from '@/types/database';

type LevelFilter = 'ALL' | AuthorityLevel;

const AUTHORITY_LEVEL_LABELS: Record<AuthorityLevel, string> = {
  1: '1: SHO / Incharge',
  2: '2: CO',
  3: '3: Addl. SP',
  4: '4: SSP',
};

const LEVEL_BADGE_STYLES: Record<AuthorityLevel, string> = {
  1: 'border-sky-200 bg-sky-50 text-sky-700',
  2: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  3: 'border-purple-200 bg-purple-50 text-purple-700',
  4: 'border-amber-200 bg-amber-50 text-amber-800',
};

const UNIT_TYPE_LABELS: Record<Unit['unit_type'], string> = {
  THANA: 'Thana',
  OFFICE: 'Office / Branch',
  SSP_OFFICE: 'SSP Office',
};

const UNIT_TYPE_ORDER: Unit['unit_type'][] = ['THANA', 'OFFICE', 'SSP_OFFICE'];

async function fetchSeatsAndOfficers(): Promise<{
  seats: Seat[];
  officers: OfficerOption[];
  units: Unit[];
}> {
  const supabase = createClient();
  const [seatsRes, unitsRes] = await Promise.all([
    supabase
      .from('seats')
      .select('*')
      .order('authority_level', { ascending: true })
      .order('seat_code', { ascending: true })
      .range(0, 999),
    supabase
      .from('units')
      .select('*')
      .eq('is_active', true)
      .order('unit_type', { ascending: true })
      .order('name_en', { ascending: true })
      .range(0, 999),
  ]);

  if (seatsRes.error) throw seatsRes.error;
  if (unitsRes.error) throw unitsRes.error;
  const seats = (seatsRes.data ?? []) as Seat[];
  const units = (unitsRes.data ?? []) as Unit[];

  const linkedIds = Array.from(
    new Set(
      seats
        .flatMap((s) => [s.user_id, s.acting_user_id])
        .filter((id): id is string => Boolean(id))
    )
  );

  const [authorityRes, linkedRes] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        `
        id, pno_number, full_name, mobile, cug_number, role, seat_id, is_active,
        rank:ranks (id, name_en, name_hi, code),
        unit:units!profiles_unit_id_fkey (id, name_en, name_hi)
      `
      )
      .eq('is_active', true)
      .eq('role', 'AUTHORITY')
      .order('full_name', { ascending: true })
      .range(0, 999),
    linkedIds.length > 0
      ? supabase
          .from('profiles')
          .select(
            `
            id, pno_number, full_name, mobile, cug_number, role, seat_id, is_active,
            rank:ranks (id, name_en, name_hi, code),
            unit:units!profiles_unit_id_fkey (id, name_en, name_hi)
          `
          )
          .in('id', linkedIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (authorityRes.error) throw authorityRes.error;
  if (linkedRes.error) throw linkedRes.error;

  const byId = new Map<string, OfficerOption>();
  for (const r of [...(authorityRes.data ?? []), ...(linkedRes.data ?? [])]) {
    const normalized = normalizeOfficerRow(r as unknown as Record<string, unknown>);
    byId.set(normalized.id, normalized);
  }

  return {
    seats,
    officers: Array.from(byId.values()),
    units,
  };
}

export interface SeatsManagerProps {
  initialFilter?: string;
  initialSearch?: string;
}

type SeatsSpecialFilter = 'NONE' | 'VACANT' | 'MISSING_PHONE';

function parseSeatsSpecialFilter(val?: string): SeatsSpecialFilter {
  const lower = (val ?? '').trim().toLowerCase();
  if (lower === 'vacant') return 'VACANT';
  if (lower === 'missing_phone') return 'MISSING_PHONE';
  return 'NONE';
}

export function SeatsManager({
  initialFilter,
  initialSearch,
}: SeatsManagerProps = {}) {
  const { language } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [seats, setSeats] = useState<Seat[]>([]);
  const [officers, setOfficers] = useState<OfficerOption[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');
  const [specialFilter, setSpecialFilter] = useState<SeatsSpecialFilter>(() =>
    parseSeatsSpecialFilter(initialFilter)
  );

  useEffect(() => {
    queueMicrotask(() => {
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
      if (initialFilter !== undefined) {
        setSpecialFilter(parseSeatsSpecialFilter(initialFilter));
      }
    });
  }, [initialFilter, initialSearch]);

  // Add / Edit Seat Modal
  const [isSeatModalOpen, setIsSeatModalOpen] = useState(false);
  const [editingSeat, setEditingSeat] = useState<Seat | null>(null);
  const [seatCode, setSeatCode] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [titleHi, setTitleHi] = useState('');
  const [authorityLevel, setAuthorityLevel] = useState<AuthorityLevel>(1);
  const [selectedAutoUnitId, setSelectedAutoUnitId] = useState('');
  const [unitSearchQuery, setUnitSearchQuery] = useState('');
  const [isUnitDropdownOpen, setIsUnitDropdownOpen] = useState(false);
  const [autoAssignLevel1Routing, setAutoAssignLevel1Routing] = useState(true);
  const [officerName, setOfficerName] = useState('');
  const [officerMobile, setOfficerMobile] = useState('');
  const [linkedUserId, setLinkedUserId] = useState('');
  const [selectedSeatOfficer, setSelectedSeatOfficer] = useState<OfficerOption | null>(null);
  const [actingUserId, setActingUserId] = useState('');
  const [selectedActingOfficer, setSelectedActingOfficer] = useState<OfficerOption | null>(null);
  const [isSavingSeat, setIsSavingSeat] = useState(false);
  const unitPickerRef = useRef<HTMLDivElement | null>(null);

  // Quick Transfer / Change Officer Modal
  const [transferSeat, setTransferSeat] = useState<Seat | null>(null);
  const [transferUserId, setTransferUserId] = useState('');
  const [selectedTransferOfficer, setSelectedTransferOfficer] =
    useState<OfficerOption | null>(null);
  const [transferName, setTransferName] = useState('');
  const [transferMobile, setTransferMobile] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);

  // Gazetted Officers Provisioning state
  const [isProvisioningGazetted, setIsProvisioningGazetted] = useState(false);
  const [gazettedProvisionResult, setGazettedProvisionResult] = useState<{
    createdCount: number;
    updatedCount: number;
    linkedSeatsCount: number;
    defaultPassword: string;
    failed: Array<{ seat_code: string; error: string }>;
  } | null>(null);

  const handlePersonnelSearchError = useCallback(
    (message: string) => {
      toast.error('Personnel search failed', message);
    },
    [toast]
  );

  const loadData = useCallback(async () => {
    try {
      const data = await fetchSeatsAndOfficers();
      setSeats(data.seats);
      setOfficers(data.officers);
      setUnits(data.units);
    } catch (err) {
      toast.error(
        'Failed to load authority seats',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchSeatsAndOfficers()
      .then((data) => {
        if (!cancelled) {
          setSeats(data.seats);
          setOfficers(data.officers);
          setUnits(data.units);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load authority seats',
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

  useEffect(() => {
    if (!isUnitDropdownOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (unitPickerRef.current && !unitPickerRef.current.contains(e.target as Node)) {
        setIsUnitDropdownOpen(false);
      }
    }
    const unregisterEscape = registerEscapeHandler(() =>
      setIsUnitDropdownOpen(false)
    );
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      unregisterEscape();
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [isUnitDropdownOpen]);

  const unitById = useMemo(() => {
    const map = new Map<string, Unit>();
    units.forEach((u) => map.set(u.id, u));
    return map;
  }, [units]);

  const groupedFilteredUnits = useMemo(() => {
    const q = unitSearchQuery.trim().toLowerCase();
    const filtered = q
      ? units.filter(
          (u) =>
            u.name_en.toLowerCase().includes(q) ||
            u.name_hi.toLowerCase().includes(q) ||
            UNIT_TYPE_LABELS[u.unit_type].toLowerCase().includes(q)
        )
      : units;

    return UNIT_TYPE_ORDER.map((type) => ({
      type,
      label: UNIT_TYPE_LABELS[type],
      items: filtered.filter((u) => u.unit_type === type),
    })).filter((group) => group.items.length > 0);
  }, [units, unitSearchQuery]);

  const selectedAutoUnit = selectedAutoUnitId
    ? unitById.get(selectedAutoUnitId) ?? null
    : null;

  const officerById = useMemo(() => {
    const map = new Map<string, OfficerOption>();
    officers.forEach((o) => map.set(o.id, o));
    return map;
  }, [officers]);

  const seatCountByUserId = useMemo(() => {
    const counts = new Map<string, number>();
    seats.forEach((s) => {
      if (s.user_id) {
        counts.set(s.user_id, (counts.get(s.user_id) ?? 0) + 1);
      }
    });
    return counts;
  }, [seats]);

  const filteredSeats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return seats.filter((seat) => {
      if (levelFilter !== 'ALL' && seat.authority_level !== levelFilter) return false;
      if (specialFilter === 'VACANT' && (seat.user_id || seat.acting_user_id)) {
        return false;
      }
      if (
        specialFilter === 'MISSING_PHONE' &&
        (Boolean(seat.cug_number?.trim()) || Boolean(seat.current_officer_mobile?.trim()))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        seat.seat_code.toLowerCase().includes(q) ||
        seat.title_en.toLowerCase().includes(q) ||
        seat.title_hi.toLowerCase().includes(q) ||
        (seat.current_officer_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [seats, searchQuery, levelFilter, specialFilter]);

  function openAddModal() {
    setEditingSeat(null);
    setSeatCode('');
    setTitleEn('');
    setTitleHi('');
    setAuthorityLevel(1);
    setSelectedAutoUnitId('');
    setUnitSearchQuery('');
    setIsUnitDropdownOpen(false);
    setAutoAssignLevel1Routing(true);
    setOfficerName('');
    setOfficerMobile('');
    setLinkedUserId('');
    setSelectedSeatOfficer(null);
    setActingUserId('');
    setSelectedActingOfficer(null);
    setIsSeatModalOpen(true);
  }

  function openEditModal(seat: Seat) {
    const currentOfficer = seat.user_id ? officerById.get(seat.user_id) ?? null : null;
    const currentActing = seat.acting_user_id
      ? officerById.get(seat.acting_user_id) ?? null
      : null;
    setEditingSeat(seat);
    setSeatCode(seat.seat_code);
    setTitleEn(seat.title_en);
    setTitleHi(seat.title_hi);
    setAuthorityLevel(seat.authority_level);
    setSelectedAutoUnitId('');
    setUnitSearchQuery('');
    setIsUnitDropdownOpen(false);
    setAutoAssignLevel1Routing(seat.authority_level === 1);
    setOfficerName(seat.current_officer_name ?? '');
    setOfficerMobile(seat.current_officer_mobile ?? seat.cug_number ?? '');
    setLinkedUserId(seat.user_id ?? '');
    setSelectedSeatOfficer(currentOfficer);
    setActingUserId(seat.acting_user_id ?? '');
    setSelectedActingOfficer(currentActing);
    setIsSeatModalOpen(true);
  }

  function handleSelectAutoUnit(unit: Unit) {
    const nextFields = buildSeatAutoFill(unit, authorityLevel);
    setSelectedAutoUnitId(unit.id);
    setSeatCode(nextFields.seatCode);
    setTitleEn(nextFields.titleEn);
    setTitleHi(nextFields.titleHi);
    setUnitSearchQuery('');
    setIsUnitDropdownOpen(false);
    if (authorityLevel === 1) {
      setAutoAssignLevel1Routing(true);
    }
  }

  function handleClearAutoUnit() {
    setSelectedAutoUnitId('');
    setUnitSearchQuery('');
    setIsUnitDropdownOpen(false);
  }

  function handleAuthorityLevelChange(nextLevel: AuthorityLevel) {
    setAuthorityLevel(nextLevel);
    if (nextLevel === 1) {
      setAutoAssignLevel1Routing(true);
    }
    if (selectedAutoUnitId) {
      const unit = unitById.get(selectedAutoUnitId);
      if (unit) {
        const nextFields = buildSeatAutoFill(unit, nextLevel);
        setSeatCode(nextFields.seatCode);
        setTitleEn(nextFields.titleEn);
        setTitleHi(nextFields.titleHi);
      }
    }
  }

  function handleSelectSeatOfficer(officer: OfficerOption) {
    setLinkedUserId(officer.id);
    setSelectedSeatOfficer(officer);
    setOfficerName(officer.full_name);
    if (actingUserId === officer.id) {
      setActingUserId('');
      setSelectedActingOfficer(null);
      toast.info(
        'Additional charge cleared',
        'Same officer cannot hold both primary and additional charge on the same seat.'
      );
    }
    // Keep existing Seat Official CUG intact across officer changes; only fill if currently blank
    setOfficerMobile((prev) =>
      prev.trim() ? prev : officer.cug_number || ''
    );
  }

  function handleClearSeatOfficer() {
    setLinkedUserId('');
    setSelectedSeatOfficer(null);
    setOfficerName('');
    // Preserve permanent Seat CUG Number when clearing officer
  }

  function handleSelectActingOfficer(officer: OfficerOption) {
    if (linkedUserId && officer.id === linkedUserId) {
      toast.error(
        'Invalid additional charge',
        'Select a different officer from the primary seat holder.'
      );
      return;
    }
    setActingUserId(officer.id);
    setSelectedActingOfficer(officer);
  }

  function handleClearActingOfficer() {
    setActingUserId('');
    setSelectedActingOfficer(null);
  }

  function openTransferModal(seat: Seat) {
    const currentOfficer = seat.user_id ? officerById.get(seat.user_id) ?? null : null;
    setTransferSeat(seat);
    setTransferUserId(seat.user_id ?? '');
    setSelectedTransferOfficer(currentOfficer);
    setTransferName(seat.current_officer_name ?? currentOfficer?.full_name ?? '');
    setTransferMobile(seat.current_officer_mobile ?? seat.cug_number ?? '');
  }

  function handleSelectTransferOfficer(officer: OfficerOption) {
    setTransferUserId(officer.id);
    setSelectedTransferOfficer(officer);
    setTransferName(officer.full_name);
    // Do not overwrite existing Seat CUG with the officer's personal mobile
    setTransferMobile((prev) =>
      prev.trim() ? prev : officer.cug_number || ''
    );
  }

  function handleUnlinkTransferOfficer() {
    setTransferUserId('');
    setSelectedTransferOfficer(null);
    setTransferName('');
    // Preserve Thana / Seat permanent CUG number when unlinking officer
  }

  async function handleSaveSeat(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const normalizedCode = seatCode.trim().toUpperCase().replace(/\s+/g, '_');
    const trimmedEn = titleEn.trim();
    const trimmedHi = titleHi.trim();

    if (!normalizedCode || !trimmedEn || !trimmedHi) {
      toast.error(
        'Validation error',
        'Seat Code, English Title, and Hindi Title are required.'
      );
      return;
    }

    setIsSavingSeat(true);
    try {
      const supabase = createClient();
      const nextUserId = linkedUserId || null;
      const nextActingUserId =
        actingUserId && actingUserId !== nextUserId ? actingUserId : null;

      let savedSeatId: string | null = null;

      if (editingSeat) {
        const cleanSeatPhone = officerMobile.trim() || null;
        const { error } = await supabase
          .from('seats')
          .update({
            seat_code: normalizedCode,
            title_en: trimmedEn,
            title_hi: trimmedHi,
            authority_level: authorityLevel,
            current_officer_name: officerName.trim() || null,
            current_officer_mobile: cleanSeatPhone,
            cug_number: cleanSeatPhone,
            user_id: nextUserId,
            acting_user_id: nextActingUserId,
          })
          .eq('id', editingSeat.id);
        if (error) throw error;

        savedSeatId = editingSeat.id;
        await syncProfileSeatLink(
          editingSeat.id,
          editingSeat.user_id,
          nextUserId,
          editingSeat.acting_user_id ?? null,
          nextActingUserId
        );
      } else {
        const cleanSeatPhone = officerMobile.trim() || null;
        const { data: inserted, error } = await supabase
          .from('seats')
          .insert({
            seat_code: normalizedCode,
            title_en: trimmedEn,
            title_hi: trimmedHi,
            authority_level: authorityLevel,
            current_officer_name: officerName.trim() || null,
            current_officer_mobile: cleanSeatPhone,
            cug_number: cleanSeatPhone,
            user_id: nextUserId,
            acting_user_id: nextActingUserId,
          })
          .select('id')
          .single();
        if (error) throw error;

        savedSeatId = inserted?.id ?? null;
        if (savedSeatId && (nextUserId || nextActingUserId)) {
          await syncProfileSeatLink(
            savedSeatId,
            null,
            nextUserId,
            null,
            nextActingUserId
          );
        }
      }

      let routingUpdated = false;
      let routingWarning: string | null = null;
      if (
        savedSeatId &&
        authorityLevel === 1 &&
        selectedAutoUnitId &&
        autoAssignLevel1Routing
      ) {
        const { data: existingRouting, error: routingLookupErr } = await supabase
          .from('routing_matrix')
          .select('id')
          .eq('unit_id', selectedAutoUnitId)
          .maybeSingle();

        if (routingLookupErr) {
          routingWarning = routingLookupErr.message;
        } else if (existingRouting?.id) {
          const { error: routingUpdateErr } = await supabase
            .from('routing_matrix')
            .update({ level_1_seat_id: savedSeatId })
            .eq('id', existingRouting.id);
          if (routingUpdateErr) {
            routingWarning = routingUpdateErr.message;
          } else {
            routingUpdated = true;
          }
        } else {
          const defaultSspSeat =
            seats.find((s) => s.seat_code === 'SSP_AYODHYA') ??
            seats.find((s) => s.authority_level === 4);
          if (defaultSspSeat) {
            const { error: routingInsertErr } = await supabase
              .from('routing_matrix')
              .insert({
                unit_id: selectedAutoUnitId,
                level_1_seat_id: savedSeatId,
                level_4_seat_id: defaultSspSeat.id,
              });
            if (routingInsertErr) {
              routingWarning = routingInsertErr.message;
            } else {
              routingUpdated = true;
            }
          } else {
            routingWarning = 'No Level 4 (SSP) seat found to initialize routing matrix row.';
          }
        }
      }

      const unitName = selectedAutoUnit?.name_en;
      const baseTitle = editingSeat ? 'Seat updated' : 'Seat created';
      const baseDetail = editingSeat
        ? `${normalizedCode} saved successfully.`
        : `${normalizedCode} added to authority directory.`;
      toast.success(
        baseTitle,
        routingUpdated && unitName
          ? `${baseDetail} Assigned as Level 1 in Routing Matrix for ${unitName}.`
          : baseDetail
      );
      if (routingWarning) {
        toast.error('Routing Matrix sync skipped', routingWarning);
      }

      setIsSeatModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(
        'Unable to save seat',
        err instanceof Error ? err.message : 'Please verify Seat Code uniqueness.'
      );
    } finally {
      setIsSavingSeat(false);
    }
  }

  async function handleTransferSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!transferSeat) return;

    setIsTransferring(true);
    try {
      const supabase = createClient();
      const nextUserId = transferUserId || null;

      const { error } = await supabase
        .from('seats')
        .update({
          current_officer_name: transferName.trim() || null,
          current_officer_mobile: transferMobile.trim() || null,
          user_id: nextUserId,
        })
        .eq('id', transferSeat.id);

      if (error) throw error;

      await syncProfileSeatLink(transferSeat.id, transferSeat.user_id, nextUserId);

      toast.success(
        'Officer updated on seat',
        `${transferSeat.seat_code} reassigned without altering pending leave routing.`
      );
      setTransferSeat(null);
      await loadData();
    } catch (err) {
      toast.error(
        'Transfer update failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsTransferring(false);
    }
  }

  async function handleProvisionGazettedOfficers() {
    setIsProvisioningGazetted(true);
    try {
      const res = await fetch('/api/admin/seed-gazetted-officers', {
        method: 'POST',
      });
      const data = (await res.json()) as {
        createdCount?: number;
        updatedCount?: number;
        linkedSeatsCount?: number;
        defaultPassword?: string;
        failed?: Array<{ seat_code: string; error: string }>;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'Failed to provision Gazetted Officers.');
      }

      const summary = {
        createdCount: data.createdCount ?? 0,
        updatedCount: data.updatedCount ?? 0,
        linkedSeatsCount: data.linkedSeatsCount ?? 0,
        defaultPassword: data.defaultPassword ?? 'Ayodhya@2026',
        failed: Array.isArray(data.failed) ? data.failed : [],
      };
      setGazettedProvisionResult(summary);

      if (summary.failed.length === 0) {
        toast.success(
          'Gazetted Officers Provisioned',
          `Created ${summary.createdCount}, updated ${summary.updatedCount}, linked ${summary.linkedSeatsCount} seat(s).`
        );
      } else {
        toast.error(
          'Completed with some errors',
          `Linked ${summary.linkedSeatsCount} seat(s), ${summary.failed.length} failed.`
        );
      }

      await loadData();
    } catch (err) {
      toast.error(
        'Provisioning failed',
        err instanceof Error ? err.message : 'Unable to provision officers.'
      );
    } finally {
      setIsProvisioningGazetted(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'अधिकारी पद (सीटें)' : 'Authority Seats'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'पद-आधारित सीटें तबादले के बाद भी अवकाश रूटिंग को सुरक्षित रखती हैं'
                : 'Designation-based seats keep leave routing intact across officer transfers'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            disabled={isProvisioningGazetted}
            onClick={handleProvisionGazettedOfficers}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-800 shadow-2xs transition-colors hover:bg-indigo-100 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            {isProvisioningGazetted ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserCheck className="h-4 w-4" />
            )}
            <span className="sm:hidden">
              {language === 'hi' ? 'राजपत्रित खाते बनाएँ' : 'Provision Gazetted'}
            </span>
            <span className="hidden sm:inline">
              {language === 'hi'
                ? 'राजपत्रित अधिकारी खाते बनाएँ (Addl. SP / CO)'
                : 'Provision Gazetted Officers (Addl. SP / CO)'}
            </span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] sm:h-9 sm:min-h-0"
          >
            <Plus className="h-4 w-4" />
            <span>{language === 'hi' ? 'नई सीट जोड़ें' : 'Add Seat'}</span>
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(['ALL', 1, 2, 3, 4] as const).map((lvl) => {
            const active = levelFilter === lvl;
            const label = lvl === 'ALL' ? 'All Levels' : AUTHORITY_LEVEL_LABELS[lvl];
            return (
              <button
                key={String(lvl)}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`inline-flex min-h-[36px] items-center whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                  active
                    ? 'bg-[#0F2744] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search seat code, title, or officer..."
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
            {specialFilter === 'VACANT'
              ? `Showing vacant authority seats (${filteredSeats.length})`
              : `Showing seats missing CUG / mobile number (${filteredSeats.length})`}
          </span>
          <button
            type="button"
            onClick={() => {
              setSpecialFilter('NONE');
              router.replace('/admin/seats', { scroll: false });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
          >
            <X className="h-3 w-3" />
            <span>Show All Seats</span>
          </button>
        </div>
      )}

      {/* Seats Table */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={6} />
      ) : filteredSeats.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {seats.length === 0
              ? 'No authority seats configured yet'
              : 'No matching authority seats'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {seats.length === 0
              ? 'Add designation seats such as SHO_KOTWALI, CO_CITY, SP_CITY, and SSP_AYODHYA.'
              : 'Try adjusting your authority level filter or search term.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 pb-24 md:pb-8">
          {/* Mobile Seats Cards (< 768px) */}
          <div className="space-y-3 md:hidden">
            {filteredSeats.map((seat) => {
              const linkedOfficer = seat.user_id
                ? officerById.get(seat.user_id)
                : undefined;
              const actingOfficer = seat.acting_user_id
                ? officerById.get(seat.acting_user_id)
                : undefined;

              return (
                <div
                  key={seat.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                        {seat.seat_code}
                      </span>
                      <p className="mt-1 text-sm font-semibold text-slate-900">
                        {seat.title_en}
                      </p>
                      <p className="text-xs text-slate-500">{seat.title_hi}</p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                        LEVEL_BADGE_STYLES[seat.authority_level]
                      }`}
                    >
                      {AUTHORITY_LEVEL_LABELS[seat.authority_level]}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 space-y-1">
                    <p>
                      <span className="font-medium text-slate-800">
                        {seat.current_officer_name ||
                          linkedOfficer?.full_name ||
                          (language === 'hi' ? 'रिक्त / अनियुक्त' : 'Vacant')}
                      </span>
                      {linkedOfficer?.pno_number
                        ? ` · PNO: ${linkedOfficer.pno_number}`
                        : ''}
                    </p>
                    {actingOfficer && (
                      <p className="text-[11px] font-medium text-indigo-700">
                        Addl. Charge: {actingOfficer.full_name}
                      </p>
                    )}
                    <p className="font-mono text-[11px] text-slate-500">
                      CUG/Mob:{' '}
                      {seat.current_officer_mobile ||
                        linkedOfficer?.mobile ||
                        seat.cug_number ||
                        '—'}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5">
                    <button
                      type="button"
                      onClick={() => openTransferModal(seat)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#0F2744]/20 bg-[#0F2744]/5 px-3 text-xs font-semibold text-[#0F2744]"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      <span>Transfer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(seat)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden -mx-3.5 overflow-x-auto px-3.5 sm:mx-0 sm:px-0 md:block">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="overflow-x-auto">
                <table className="min-w-[760px] w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="sticky left-0 z-10 bg-slate-50 px-5 py-3.5 md:static">
                      {language === 'hi' ? 'सीट कोड' : 'Seat Code'}
                    </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'पद नाम (EN / HI)' : 'Title (EN / HI)'}
                  </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'अधिकार स्तर' : 'Authority Level'}
                  </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'वर्तमान अधिकारी' : 'Current Officer'}
                  </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'मोबाइल' : 'Mobile'}
                  </th>
                  <th className="px-5 py-3.5 text-right">
                    {language === 'hi' ? 'कार्रवाई' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSeats.map((seat) => {
                  const linkedOfficer = seat.user_id
                    ? officerById.get(seat.user_id)
                    : undefined;
                  const heldCount = seat.user_id
                    ? seatCountByUserId.get(seat.user_id) ?? 0
                    : 0;
                  const actingOfficer = seat.acting_user_id
                    ? officerById.get(seat.acting_user_id)
                    : undefined;

                  return (
                    <tr key={seat.id} className="transition-colors hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white px-5 py-3.5 md:static md:bg-transparent">
                        <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                          {seat.seat_code}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-slate-900">{seat.title_en}</p>
                        <p className="text-xs text-slate-500">{seat.title_hi}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
                            LEVEL_BADGE_STYLES[seat.authority_level]
                          }`}
                        >
                          {AUTHORITY_LEVEL_LABELS[seat.authority_level]}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {seat.current_officer_name || linkedOfficer ? (
                          <div>
                            <p className="font-medium text-slate-900">
                              {seat.current_officer_name || linkedOfficer?.full_name}
                            </p>
                            {linkedOfficer && (
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                                  <UserCheck className="h-3 w-3" />
                                  {linkedOfficer.pno_number
                                    ? `PNO: ${linkedOfficer.pno_number}`
                                    : `Linked Login: ${linkedOfficer.full_name}`}
                                </span>
                                {heldCount > 1 && (
                                  <span className="inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                    {language === 'hi'
                                      ? `${heldCount} पद प्रभार`
                                      : `${heldCount} Charges`}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs italic text-slate-400">
                            {language === 'hi' ? 'रिक्त / अनियुक्त' : 'Vacant / Unassigned'}
                          </span>
                        )}
                        {actingOfficer && (
                          <p className="mt-1 inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {language === 'hi' ? 'अतिरिक्त प्रभार:' : 'Addl. Charge:'}{' '}
                            {actingOfficer.full_name}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-600">
                        {seat.current_officer_mobile ||
                          linkedOfficer?.mobile ||
                          seat.cug_number ||
                          '—'}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openTransferModal(seat)}
                            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#0F2744]/10"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                            <span>Transfer / Change Officer</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(seat)}
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                            <span>Edit</span>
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
          </div>
        </div>
      )}

      {/* Add / Edit Seat Modal */}
      <Modal
        open={isSeatModalOpen}
        onClose={() => !isSavingSeat && setIsSeatModalOpen(false)}
        title={editingSeat ? 'Edit Authority Seat' : 'Add Authority Seat'}
        subtitle="Seats represent permanent designations (not individual persons)."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSaveSeat} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Authority Level <span className="text-red-500">*</span>
            </label>
            <select
              value={authorityLevel}
              onChange={(e) =>
                handleAuthorityLevelChange(Number(e.target.value) as AuthorityLevel)
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              <option value={1}>1: SHO / Branch Incharge</option>
              <option value={2}>2: CO (Circle Officer)</option>
              <option value={3}>3: Addl. SP</option>
              <option value={4}>4: SSP</option>
            </select>
          </div>

          {/* Searchable Unit / Thana / Office Auto-fill */}
          <div ref={unitPickerRef} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                <Building2 className="h-3.5 w-3.5 text-[#0F2744]" />
                <span>Select Unit / Thana / Office (Auto-fill Seat Details)</span>
              </label>
              {selectedAutoUnit && (
                <button
                  type="button"
                  onClick={handleClearAutoUnit}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                >
                  Clear unit
                </button>
              )}
            </div>

            {selectedAutoUnit && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-sky-950">
                    {selectedAutoUnit.name_en}
                  </span>
                  <span className="ml-1.5 text-sky-800">
                    ({selectedAutoUnit.name_hi})
                  </span>
                  <span className="ml-2 rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-700">
                    {selectedAutoUnit.unit_type}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleClearAutoUnit}
                  aria-label="Clear selected unit"
                  className="rounded p-0.5 text-sky-700 hover:bg-sky-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={unitSearchQuery}
                onFocus={() => setIsUnitDropdownOpen(true)}
                onChange={(e) => {
                  setUnitSearchQuery(e.target.value);
                  setIsUnitDropdownOpen(true);
                }}
                placeholder="Search Thana, Office, or SSP Office to auto-fill..."
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-8 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setIsUnitDropdownOpen((prev) => !prev)}
                aria-label="Toggle unit list"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>

            {isUnitDropdownOpen && (
              <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
                {groupedFilteredUnits.length === 0 ? (
                  <p className="px-3 py-2.5 text-xs text-slate-500">
                    No active unit or thana matched your search.
                  </p>
                ) : (
                  groupedFilteredUnits.map((group) => (
                    <div key={group.type}>
                      <div className="sticky top-0 border-b border-slate-100 bg-slate-100/95 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                        {group.label} ({group.items.length})
                      </div>
                      <ul className="divide-y divide-slate-100">
                        {group.items.map((unit) => {
                          const isSelected = selectedAutoUnitId === unit.id;
                          return (
                            <li key={unit.id}>
                              <button
                                type="button"
                                onClick={() => handleSelectAutoUnit(unit)}
                                className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-slate-50 ${
                                  isSelected ? 'bg-[#0F2744]/5 font-semibold' : ''
                                }`}
                              >
                                <div className="min-w-0 truncate">
                                  <span className="font-medium text-slate-900">
                                    {unit.name_en}
                                  </span>
                                  <span className="ml-1.5 text-[11px] text-slate-500">
                                    · {unit.name_hi}
                                  </span>
                                </div>
                                <span className="shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  {unit.unit_type}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))
                )}
              </div>
            )}

            {authorityLevel === 1 && selectedAutoUnitId && (
              <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={autoAssignLevel1Routing}
                  onChange={(e) => setAutoAssignLevel1Routing(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#0F2744] focus:ring-[#0F2744]"
                />
                <span>
                  Automatically assign this seat as Level 1 in Routing Matrix for this unit
                </span>
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Seat Code <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={seatCode}
              onChange={(e) => setSeatCode(e.target.value.toUpperCase())}
              placeholder="e.g. SHO_KOTWALI"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Title (English) <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                placeholder="e.g. SHO Kotwali Nagar"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Title (Hindi) <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={titleHi}
                onChange={(e) => setTitleHi(e.target.value)}
                placeholder="उदा. थानाध्यक्ष कोतवाली नगर"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Current Officer Name
              </label>
              <input
                type="text"
                value={officerName}
                onChange={(e) => setOfficerName(e.target.value)}
                placeholder="Optional"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                OFFICIAL SEAT CUG NUMBER (10-DIGIT)
              </label>
              <input
                type="tel"
                value={officerMobile}
                onChange={(e) => setOfficerMobile(e.target.value)}
                placeholder="10-digit Official Seat CUG (e.g. 9454403306)"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Thana / Seat permanent CUG used for login. Preserved when officers transfer.
              </p>
            </div>
          </div>

          <OfficerSearchCombobox
            key={isSeatModalOpen ? editingSeat?.id ?? 'new-seat' : 'closed-seat'}
            active={isSeatModalOpen}
            authorityLevel={authorityLevel}
            label="Linked Login Account (User)"
            selectedUserId={linkedUserId}
            selectedOfficer={selectedSeatOfficer}
            fallbackName={officerName}
            unlinkLabel="Clear / Unlink"
            helperText="Search any active personnel by Name, PNO, CUG/Mobile, or Seat Email. Level 2–4 seats pre-load Gazetted Officers."
            defaultDropdownOpen={authorityLevel >= 2}
            onSelect={handleSelectSeatOfficer}
            onClear={handleClearSeatOfficer}
            onSearchError={handlePersonnelSearchError}
          />

          <OfficerSearchCombobox
            key={isSeatModalOpen ? `acting-${editingSeat?.id ?? 'new'}` : 'closed-acting'}
            active={isSeatModalOpen}
            authorityLevel={authorityLevel}
            label="Additional Charge / Link Officer (Optional)"
            selectedUserId={actingUserId}
            selectedOfficer={selectedActingOfficer}
            unlinkLabel="Remove Link Officer"
            helperText="Assign an existing AUTHORITY officer to also view & approve pending files for this seat (without losing their primary seat)."
            defaultDropdownOpen={false}
            onSelect={handleSelectActingOfficer}
            onClear={handleClearActingOfficer}
            onSearchError={handlePersonnelSearchError}
          />

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSavingSeat}
              onClick={() => setIsSeatModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingSeat}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isSavingSeat && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{editingSeat ? 'Save Seat' : 'Create Seat'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Transfer / Change Officer Modal */}
      <Modal
        open={Boolean(transferSeat)}
        onClose={() => !isTransferring && setTransferSeat(null)}
        title="Transfer / Change Officer"
        subtitle={
          transferSeat
            ? `Seat ${transferSeat.seat_code} (${transferSeat.title_en}) — pending leave approvals stay routed to this seat.`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleTransferSubmit} className="space-y-4">
          <OfficerSearchCombobox
            key={transferSeat?.id ?? 'closed-transfer'}
            active={Boolean(transferSeat)}
            authorityLevel={transferSeat?.authority_level ?? 1}
            label="Assign Officer Account"
            selectedUserId={transferUserId}
            selectedOfficer={selectedTransferOfficer}
            fallbackName={transferName}
            unlinkLabel="Unlink / Mark Seat Vacant"
            helperText="Search any active personnel across all 3,559+ records. Confirming automatically sets their role to AUTHORITY and links this seat."
            defaultDropdownOpen
            onSelect={handleSelectTransferOfficer}
            onClear={handleUnlinkTransferOfficer}
            onSearchError={handlePersonnelSearchError}
          />

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Current Officer Name
            </label>
            <input
              type="text"
              value={transferName}
              onChange={(e) => setTransferName(e.target.value)}
              placeholder="Enter incoming officer name"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              OFFICIAL SEAT CUG NUMBER (10-DIGIT)
            </label>
            <input
              type="tel"
              value={transferMobile}
              onChange={(e) => setTransferMobile(e.target.value)}
              placeholder="10-digit Official Seat CUG (e.g. 9454403306)"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Permanent Thana / Seat CUG — not overwritten by the incoming officer&apos;s personal mobile.
            </p>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isTransferring}
              onClick={() => setTransferSeat(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isTransferring}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isTransferring && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Confirm Officer Assignment</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Gazetted Officers Provisioning Summary Modal */}
      <Modal
        open={Boolean(gazettedProvisionResult)}
        onClose={() => setGazettedProvisionResult(null)}
        title="Gazetted Officers (Addl. SP / CO) Provisioning Summary"
        subtitle="Idempotent Auth + Profile + Seat Link Results"
        maxWidthClass="max-w-lg"
      >
        {gazettedProvisionResult && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
                <p className="text-lg font-bold text-emerald-800">
                  {gazettedProvisionResult.createdCount}
                </p>
                <p className="font-semibold text-emerald-700">Created</p>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-center">
                <p className="text-lg font-bold text-sky-800">
                  {gazettedProvisionResult.updatedCount}
                </p>
                <p className="font-semibold text-sky-700">Updated</p>
              </div>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-center">
                <p className="text-lg font-bold text-indigo-800">
                  {gazettedProvisionResult.linkedSeatsCount}
                </p>
                <p className="font-semibold text-indigo-700">Seats Linked</p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-slate-700">
              <p className="font-semibold text-slate-900">
                Login Credentials Summary
              </p>
              <p className="mt-1">
                Officers can sign in with their <strong>Seat Code</strong> (e.g.{' '}
                <code className="font-mono">CO_CITY</code>,{' '}
                <code className="font-mono">ASP_CITY</code>) or their{' '}
                <strong>10-digit Official CUG Number</strong>.
              </p>
              <p className="mt-1">
                Default temp password for newly created accounts:{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-[#0F2744] ring-1 ring-slate-200">
                  {gazettedProvisionResult.defaultPassword}
                </code>
              </p>
            </div>

            {gazettedProvisionResult.failed.length > 0 && (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-red-200 bg-red-50 p-3 text-red-800">
                <p className="font-semibold">Failed Items:</p>
                {gazettedProvisionResult.failed.map((item) => (
                  <p key={item.seat_code} className="font-mono text-[11px]">
                    {item.seat_code}: {item.error}
                  </p>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setGazettedProvisionResult(null)}
                className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
