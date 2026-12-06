'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Edit2,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import type { AuthorityLevel, Profile, Rank, Seat, Unit } from '@/types/database';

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

type OfficerOption = Pick<
  Profile,
  'id' | 'pno_number' | 'full_name' | 'mobile' | 'role' | 'seat_id' | 'is_active'
> & {
  rank?: Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'> | null;
  unit?: Pick<Unit, 'id' | 'name_en' | 'name_hi'> | null;
};

function normalizeOfficerRow(row: Record<string, unknown>): OfficerOption {
  const rankRaw = row.rank as OfficerOption['rank'] | OfficerOption['rank'][] | undefined;
  const unitRaw = row.unit as OfficerOption['unit'] | OfficerOption['unit'][] | undefined;
  return {
    id: row.id as string,
    pno_number: row.pno_number as string,
    full_name: row.full_name as string,
    mobile: (row.mobile as string | null) ?? null,
    role: row.role as OfficerOption['role'],
    seat_id: (row.seat_id as string | null) ?? null,
    is_active: Boolean(row.is_active),
    rank: Array.isArray(rankRaw) ? rankRaw[0] ?? null : rankRaw ?? null,
    unit: Array.isArray(unitRaw) ? unitRaw[0] ?? null : unitRaw ?? null,
  };
}

async function fetchSeatsAndOfficers(): Promise<{
  seats: Seat[];
  officers: OfficerOption[];
}> {
  const supabase = createClient();
  const seatsRes = await supabase
    .from('seats')
    .select('*')
    .order('authority_level', { ascending: true })
    .order('seat_code', { ascending: true })
    .range(0, 999);

  if (seatsRes.error) throw seatsRes.error;
  const seats = (seatsRes.data ?? []) as Seat[];

  const linkedIds = Array.from(
    new Set(seats.map((s) => s.user_id).filter((id): id is string => Boolean(id)))
  );

  const [authorityRes, linkedRes] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        `
        id, pno_number, full_name, mobile, role, seat_id, is_active,
        rank:ranks (id, name_en, name_hi, code),
        unit:units (id, name_en, name_hi)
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
            id, pno_number, full_name, mobile, role, seat_id, is_active,
            rank:ranks (id, name_en, name_hi, code),
            unit:units (id, name_en, name_hi)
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
  };
}

async function searchActivePersonnel(query: string): Promise<OfficerOption[]> {
  const supabase = createClient();
  let req = supabase
    .from('profiles')
    .select(
      `
      id, pno_number, full_name, mobile, role, seat_id, is_active,
      rank:ranks (id, name_en, name_hi, code),
      unit:units (id, name_en, name_hi)
    `
    )
    .eq('is_active', true)
    .neq('role', 'SUPER_ADMIN')
    .order('full_name', { ascending: true })
    .limit(20);

  const cleaned = query.trim().replace(/[(),]/g, ' ').trim();
  if (cleaned) {
    req = req.or(
      `pno_number.ilike.%${cleaned}%,full_name.ilike.%${cleaned}%,mobile.ilike.%${cleaned}%`
    );
  }

  const { data, error } = await req;
  if (error) throw error;

  return (data ?? []).map((r) =>
    normalizeOfficerRow(r as unknown as Record<string, unknown>)
  );
}

export function SeatsManager() {
  const { language } = useLanguage();
  const toast = useToast();
  const [seats, setSeats] = useState<Seat[]>([]);
  const [officers, setOfficers] = useState<OfficerOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');

  // Add / Edit Seat Modal
  const [isSeatModalOpen, setIsSeatModalOpen] = useState(false);
  const [editingSeat, setEditingSeat] = useState<Seat | null>(null);
  const [seatCode, setSeatCode] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [titleHi, setTitleHi] = useState('');
  const [authorityLevel, setAuthorityLevel] = useState<AuthorityLevel>(1);
  const [officerName, setOfficerName] = useState('');
  const [officerMobile, setOfficerMobile] = useState('');
  const [linkedUserId, setLinkedUserId] = useState('');
  const [isSavingSeat, setIsSavingSeat] = useState(false);

  // Quick Transfer / Change Officer Modal
  const [transferSeat, setTransferSeat] = useState<Seat | null>(null);
  const [transferUserId, setTransferUserId] = useState('');
  const [selectedTransferOfficer, setSelectedTransferOfficer] =
    useState<OfficerOption | null>(null);
  const [transferSearchQuery, setTransferSearchQuery] = useState('');
  const [transferSearchResults, setTransferSearchResults] = useState<
    OfficerOption[]
  >([]);
  const [isSearchingOfficers, setIsSearchingOfficers] = useState(false);
  const [isComboboxOpen, setIsComboboxOpen] = useState(false);
  const [transferName, setTransferName] = useState('');
  const [transferMobile, setTransferMobile] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const data = await fetchSeatsAndOfficers();
      setSeats(data.seats);
      setOfficers(data.officers);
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

  // Debounced (300ms) live Supabase search across all active personnel (3,559+ scalable)
  useEffect(() => {
    if (!transferSeat) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setIsSearchingOfficers(true);
      searchActivePersonnel(transferSearchQuery)
        .then((rows) => {
          if (!cancelled) setTransferSearchResults(rows);
        })
        .catch((err) => {
          if (!cancelled) {
            setTransferSearchResults([]);
            toast.error(
              'Personnel search failed',
              err instanceof Error ? err.message : 'Unable to search personnel.'
            );
          }
        })
        .finally(() => {
          if (!cancelled) setIsSearchingOfficers(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [transferSeat, transferSearchQuery, toast]);

  const officerById = useMemo(() => {
    const map = new Map<string, OfficerOption>();
    officers.forEach((o) => map.set(o.id, o));
    return map;
  }, [officers]);

  const filteredSeats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return seats.filter((seat) => {
      if (levelFilter !== 'ALL' && seat.authority_level !== levelFilter) return false;
      if (!q) return true;
      return (
        seat.seat_code.toLowerCase().includes(q) ||
        seat.title_en.toLowerCase().includes(q) ||
        seat.title_hi.toLowerCase().includes(q) ||
        (seat.current_officer_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [seats, searchQuery, levelFilter]);

  async function syncProfileSeatLink(
    seatId: string,
    previousUserId: string | null,
    nextUserId: string | null
  ) {
    const supabase = createClient();

    if (previousUserId && previousUserId !== nextUserId) {
      const { data: otherSeats } = await supabase
        .from('seats')
        .select('id')
        .eq('user_id', previousUserId)
        .neq('id', seatId)
        .limit(1);

      const remainingSeatId = otherSeats?.[0]?.id ?? null;
      await supabase
        .from('profiles')
        .update({
          seat_id: remainingSeatId,
          role: remainingSeatId ? 'AUTHORITY' : 'APPLICANT',
        })
        .eq('id', previousUserId);
    }

    if (nextUserId) {
      // Ensure this officer is not left linked on another seat
      await supabase
        .from('seats')
        .update({ user_id: null })
        .eq('user_id', nextUserId)
        .neq('id', seatId);

      await supabase
        .from('profiles')
        .update({
          role: 'AUTHORITY',
          seat_id: seatId,
        })
        .eq('id', nextUserId);
    }
  }

  function openAddModal() {
    setEditingSeat(null);
    setSeatCode('');
    setTitleEn('');
    setTitleHi('');
    setAuthorityLevel(1);
    setOfficerName('');
    setOfficerMobile('');
    setLinkedUserId('');
    setIsSeatModalOpen(true);
  }

  function openEditModal(seat: Seat) {
    setEditingSeat(seat);
    setSeatCode(seat.seat_code);
    setTitleEn(seat.title_en);
    setTitleHi(seat.title_hi);
    setAuthorityLevel(seat.authority_level);
    setOfficerName(seat.current_officer_name ?? '');
    setOfficerMobile(seat.current_officer_mobile ?? '');
    setLinkedUserId(seat.user_id ?? '');
    setIsSeatModalOpen(true);
  }

  function openTransferModal(seat: Seat) {
    const currentOfficer = seat.user_id ? officerById.get(seat.user_id) ?? null : null;
    setTransferSeat(seat);
    setTransferUserId(seat.user_id ?? '');
    setSelectedTransferOfficer(currentOfficer);
    setTransferSearchQuery('');
    setTransferSearchResults([]);
    setIsComboboxOpen(true);
    setTransferName(seat.current_officer_name ?? currentOfficer?.full_name ?? '');
    setTransferMobile(seat.current_officer_mobile ?? currentOfficer?.mobile ?? seat.cug_number ?? '');
  }

  function handleSelectTransferOfficer(officer: OfficerOption) {
    setTransferUserId(officer.id);
    setSelectedTransferOfficer(officer);
    setTransferName(officer.full_name);
    setTransferMobile(officer.mobile ?? '');
    setIsComboboxOpen(false);
  }

  function handleUnlinkTransferOfficer() {
    setTransferUserId('');
    setSelectedTransferOfficer(null);
    setTransferName('');
    setTransferMobile('');
    setIsComboboxOpen(false);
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

      if (editingSeat) {
        const { error } = await supabase
          .from('seats')
          .update({
            seat_code: normalizedCode,
            title_en: trimmedEn,
            title_hi: trimmedHi,
            authority_level: authorityLevel,
            current_officer_name: officerName.trim() || null,
            current_officer_mobile: officerMobile.trim() || null,
            user_id: nextUserId,
          })
          .eq('id', editingSeat.id);
        if (error) throw error;

        await syncProfileSeatLink(editingSeat.id, editingSeat.user_id, nextUserId);
        toast.success('Seat updated', `${normalizedCode} saved successfully.`);
      } else {
        const { data: inserted, error } = await supabase
          .from('seats')
          .insert({
            seat_code: normalizedCode,
            title_en: trimmedEn,
            title_hi: trimmedHi,
            authority_level: authorityLevel,
            current_officer_name: officerName.trim() || null,
            current_officer_mobile: officerMobile.trim() || null,
            user_id: nextUserId,
          })
          .select('id')
          .single();
        if (error) throw error;

        if (inserted?.id && nextUserId) {
          await syncProfileSeatLink(inserted.id, null, nextUserId);
        }
        toast.success('Seat created', `${normalizedCode} added to authority directory.`);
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

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C]"
        >
          <Plus className="h-4 w-4" />
          <span>{language === 'hi' ? 'नई सीट जोड़ें' : 'Add Seat'}</span>
        </button>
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
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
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
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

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
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">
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

                  return (
                    <tr key={seat.id} className="transition-colors hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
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
                              <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                <UserCheck className="h-3 w-3" />
                                PNO: {linkedOfficer.pno_number}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs italic text-slate-400">
                            Vacant / Unassigned
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-600">
                        {seat.current_officer_mobile ||
                          linkedOfficer?.mobile ||
                          seat.cug_number ||
                          '—'}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openTransferModal(seat)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F2744]/20 bg-[#0F2744]/5 px-2.5 py-1.5 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#0F2744]/10"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                            <span>Transfer / Change Officer</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(seat)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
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
      )}

      {/* Add / Edit Seat Modal */}
      <Modal
        open={isSeatModalOpen}
        onClose={() => !isSavingSeat && setIsSeatModalOpen(false)}
        title={editingSeat ? 'Edit Authority Seat' : 'Add Authority Seat'}
        subtitle="Seats represent permanent designations (not individual persons)."
      >
        <form onSubmit={handleSaveSeat} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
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

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Authority Level <span className="text-red-500">*</span>
              </label>
              <select
                value={authorityLevel}
                onChange={(e) =>
                  setAuthorityLevel(Number(e.target.value) as AuthorityLevel)
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value={1}>1: SHO / Branch Incharge</option>
                <option value={2}>2: CO (Circle Officer)</option>
                <option value={3}>3: Addl. SP</option>
                <option value={4}>4: SSP</option>
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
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

          <div className="grid gap-4 sm:grid-cols-2">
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
                Officer Mobile
              </label>
              <input
                type="tel"
                value={officerMobile}
                onChange={(e) => setOfficerMobile(e.target.value)}
                placeholder="10-digit mobile"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Linked Login Account (User)
            </label>
            <select
              value={linkedUserId}
              onChange={(e) => {
                const nextId = e.target.value;
                setLinkedUserId(nextId);
                const selected = officerById.get(nextId);
                if (selected) {
                  if (!officerName.trim()) setOfficerName(selected.full_name);
                  if (!officerMobile.trim() && selected.mobile) {
                    setOfficerMobile(selected.mobile);
                  }
                }
              }}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              <option value="">None (Unlinked)</option>
              {officers.map((off) => (
                <option key={off.id} value={off.id}>
                  {off.full_name} ({off.pno_number}) — {off.role}
                </option>
              ))}
            </select>
          </div>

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
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Assign Officer Account
              </label>
              {(transferUserId || transferName) && (
                <button
                  type="button"
                  onClick={handleUnlinkTransferOfficer}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <UserMinus className="h-3.5 w-3.5" />
                  <span>Unlink / Mark Seat Vacant</span>
                </button>
              )}
            </div>

            {/* Selected Officer Summary Chip */}
            {transferUserId && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-emerald-950">
                    {selectedTransferOfficer?.full_name || transferName || 'Linked Officer'}
                  </p>
                  <p className="truncate text-[11px] text-emerald-800">
                    {selectedTransferOfficer
                      ? `PNO: ${selectedTransferOfficer.pno_number}${
                          selectedTransferOfficer.rank
                            ? ` · ${selectedTransferOfficer.rank.name_en}`
                            : ''
                        }${
                          selectedTransferOfficer.unit
                            ? ` · ${selectedTransferOfficer.unit.name_en}`
                            : ''
                        }`
                      : `User ID linked (${transferUserId.slice(0, 8)}...)`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleUnlinkTransferOfficer}
                  aria-label="Clear selected officer"
                  className="rounded-md p-1 text-emerald-700 hover:bg-emerald-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Live Searchable Combobox */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={transferSearchQuery}
                onFocus={() => setIsComboboxOpen(true)}
                onChange={(e) => {
                  setTransferSearchQuery(e.target.value);
                  setIsComboboxOpen(true);
                }}
                placeholder="Search by PNO Number, Officer Name, or Mobile..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none"
              />
              {isSearchingOfficers && (
                <Loader2 className="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
              )}
            </div>

            {isComboboxOpen && (
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                {isSearchingOfficers && transferSearchResults.length === 0 ? (
                  <p className="px-3.5 py-3 text-xs text-slate-500">
                    Searching personnel directory...
                  </p>
                ) : transferSearchResults.length === 0 ? (
                  <p className="px-3.5 py-3 text-xs text-slate-500">
                    No active personnel matched your search.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {transferSearchResults.map((off) => {
                      const isSelected = transferUserId === off.id;
                      const rankLabel = off.rank ? off.rank.name_en : null;
                      const unitLabel = off.unit ? off.unit.name_en : null;
                      return (
                        <li key={off.id}>
                          <button
                            type="button"
                            onClick={() => handleSelectTransferOfficer(off)}
                            className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-slate-50 ${
                              isSelected ? 'bg-[#0F2744]/5' : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-900">
                                {off.full_name}
                                {off.pno_number && (
                                  <span className="ml-1.5 font-mono text-[11px] font-medium text-slate-600">
                                    · PNO: {off.pno_number}
                                  </span>
                                )}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                {[rankLabel, unitLabel, off.mobile]
                                  .filter(Boolean)
                                  .join(' · ') || off.role}
                              </p>
                            </div>
                            {isSelected && (
                              <Check className="h-4 w-4 shrink-0 text-[#0F2744]" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Search any active personnel across all 3,559+ records. Confirming automatically sets their role to AUTHORITY and links this seat.
            </p>
          </div>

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
              Current Officer Mobile
            </label>
            <input
              type="tel"
              value={transferMobile}
              onChange={(e) => setTransferMobile(e.target.value)}
              placeholder="10-digit mobile number"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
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
    </div>
  );
}
