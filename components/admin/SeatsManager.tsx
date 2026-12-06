'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Edit2,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import type { AuthorityLevel, Profile, Seat } from '@/types/database';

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
>;

async function fetchSeatsAndOfficers(): Promise<{
  seats: Seat[];
  officers: OfficerOption[];
}> {
  const supabase = createClient();
  const [seatsRes, officersRes] = await Promise.all([
    supabase
      .from('seats')
      .select('*')
      .order('authority_level', { ascending: true })
      .order('seat_code', { ascending: true }),
    supabase
      .from('profiles')
      .select('id, pno_number, full_name, mobile, role, seat_id, is_active')
      .eq('is_active', true)
      .order('full_name', { ascending: true }),
  ]);

  if (seatsRes.error) throw seatsRes.error;
  if (officersRes.error) throw officersRes.error;

  return {
    seats: (seatsRes.data ?? []) as Seat[],
    officers: (officersRes.data ?? []) as OfficerOption[],
  };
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
      await supabase
        .from('profiles')
        .update({ seat_id: null })
        .eq('id', previousUserId)
        .eq('seat_id', seatId);
    }
    if (nextUserId) {
      await supabase
        .from('profiles')
        .update({ seat_id: seatId })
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
    setTransferSeat(seat);
    setTransferUserId(seat.user_id ?? '');
    setTransferName(seat.current_officer_name ?? '');
    setTransferMobile(seat.current_officer_mobile ?? '');
  }

  function handleSelectTransferOfficer(nextId: string) {
    setTransferUserId(nextId);
    if (!nextId) return;
    const selected = officerById.get(nextId);
    if (selected) {
      setTransferName(selected.full_name);
      setTransferMobile(selected.mobile ?? '');
    }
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
                        {seat.current_officer_name ? (
                          <div>
                            <p className="font-medium text-slate-900">
                              {seat.current_officer_name}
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
                        {seat.current_officer_mobile || '—'}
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
      >
        <form onSubmit={handleTransferSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Assign Officer Account (`user_id`)
            </label>
            <select
              value={transferUserId}
              onChange={(e) => handleSelectTransferOfficer(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              <option value="">Unlink User Account (Vacant Seat)</option>
              {officers.map((off) => (
                <option key={off.id} value={off.id}>
                  {off.full_name} ({off.pno_number}
                  {off.mobile ? ` · ${off.mobile}` : ''})
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              Selecting an officer auto-fills their name and mobile below.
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
