'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Edit2,
  Loader2,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import type {
  ProfileWithDetails,
  Rank,
  Seat,
  Unit,
  UserRole,
} from '@/types/database';

type RoleFilter = 'ALL' | UserRole;

const ROLE_OPTIONS: UserRole[] = [
  'APPLICANT',
  'MUNSHI',
  'AUTHORITY',
  'SUPER_ADMIN',
];

const ROLE_BADGE_STYLES: Record<UserRole, string> = {
  SUPER_ADMIN: 'border-amber-200 bg-amber-50 text-amber-800',
  AUTHORITY: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  MUNSHI: 'border-sky-200 bg-sky-50 text-sky-700',
  APPLICANT: 'border-slate-200 bg-slate-100 text-slate-700',
};

interface UsersManagerProps {
  canCreateAuthUsers: boolean;
}

async function fetchPersonnelDirectory(): Promise<{
  profiles: ProfileWithDetails[];
  activeRanks: Rank[];
  units: Unit[];
  seats: Seat[];
}> {
  const supabase = createClient();
  const [profilesRes, ranksRes, unitsRes, seatsRes] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        `
        id,
        pno_number,
        full_name,
        rank_id,
        unit_id,
        role,
        seat_id,
        mobile,
        is_active,
        created_at,
        updated_at,
        rank:ranks (id, name_en, name_hi, code),
        unit:units (id, name_en, name_hi, unit_type),
        seat:seats (id, seat_code, title_en, title_hi, authority_level)
      `
      )
      .order('created_at', { ascending: false }),
    supabase
      .from('ranks')
      .select('*')
      .eq('is_active', true)
      .order('is_gazetted', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('units')
      .select('*')
      .eq('is_active', true)
      .order('name_en', { ascending: true }),
    supabase
      .from('seats')
      .select('*')
      .order('authority_level', { ascending: true })
      .order('seat_code', { ascending: true }),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (ranksRes.error) throw ranksRes.error;
  if (unitsRes.error) throw unitsRes.error;
  if (seatsRes.error) throw seatsRes.error;

  const normalizedProfiles = (profilesRes.data ?? []).map((row) => ({
    ...row,
    rank: Array.isArray(row.rank) ? row.rank[0] ?? null : row.rank ?? null,
    unit: Array.isArray(row.unit) ? row.unit[0] ?? null : row.unit ?? null,
    seat: Array.isArray(row.seat) ? row.seat[0] ?? null : row.seat ?? null,
  })) as ProfileWithDetails[];

  return {
    profiles: normalizedProfiles,
    activeRanks: (ranksRes.data ?? []) as Rank[],
    units: (unitsRes.data ?? []) as Unit[],
    seats: (seatsRes.data ?? []) as Seat[],
  };
}

export function UsersManager({ canCreateAuthUsers }: UsersManagerProps) {
  const { language } = useLanguage();
  const toast = useToast();
  const [profiles, setProfiles] = useState<ProfileWithDetails[]>([]);
  const [activeRanks, setActiveRanks] = useState<Rank[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [unitFilter, setUnitFilter] = useState('ALL');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');

  // Add / Edit Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<ProfileWithDetails | null>(
    null
  );
  const [pnoNumber, setPnoNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [rankId, setRankId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [role, setRole] = useState<UserRole>('APPLICANT');
  const [seatId, setSeatId] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const data = await fetchPersonnelDirectory();
      setProfiles(data.profiles);
      setActiveRanks(data.activeRanks);
      setUnits(data.units);
      setSeats(data.seats);
    } catch (err) {
      toast.error(
        'Failed to load personnel directory',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchPersonnelDirectory()
      .then((data) => {
        if (!cancelled) {
          setProfiles(data.profiles);
          setActiveRanks(data.activeRanks);
          setUnits(data.units);
          setSeats(data.seats);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load personnel directory',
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

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles.filter((p) => {
      if (roleFilter !== 'ALL' && p.role !== roleFilter) return false;
      if (unitFilter !== 'ALL' && p.unit_id !== unitFilter) return false;
      if (!q) return true;
      return (
        p.pno_number.toLowerCase().includes(q) ||
        p.full_name.toLowerCase().includes(q) ||
        (p.mobile ?? '').toLowerCase().includes(q)
      );
    });
  }, [profiles, searchQuery, unitFilter, roleFilter]);

  function openAddModal() {
    setEditingProfile(null);
    setPnoNumber('');
    setFullName('');
    setMobile('');
    setRankId(activeRanks[0]?.id ?? '');
    setUnitId(units[0]?.id ?? '');
    setRole('APPLICANT');
    setSeatId('');
    setPassword('');
    setEmail('');
    setIsActive(true);
    setIsModalOpen(true);
  }

  function openEditModal(profile: ProfileWithDetails) {
    setEditingProfile(profile);
    setPnoNumber(profile.pno_number);
    setFullName(profile.full_name);
    setMobile(profile.mobile ?? '');
    setRankId(profile.rank_id ?? '');
    setUnitId(profile.unit_id ?? '');
    setRole(profile.role);
    setSeatId(profile.seat_id ?? '');
    setPassword('');
    setEmail('');
    setIsActive(profile.is_active);
    setIsModalOpen(true);
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedPno = pnoNumber.trim().toUpperCase();
    const trimmedName = fullName.trim();
    const mobileDigits = mobile.replace(/\D/g, '');
    const normalizedMobile =
      mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';

    if (!trimmedPno || !trimmedName) {
      toast.error('Validation error', 'PNO Number and Full Name are required.');
      return;
    }

    if (mobile.trim() && !normalizedMobile) {
      toast.error(
        'Invalid mobile number',
        'Please enter a valid 10-digit mobile number.'
      );
      return;
    }

    setIsSaving(true);
    try {
      if (editingProfile) {
        const supabase = createClient();
        const nextSeatId = role === 'AUTHORITY' && seatId ? seatId : null;

        const { error } = await supabase
          .from('profiles')
          .update({
            pno_number: trimmedPno,
            full_name: trimmedName,
            mobile: normalizedMobile || null,
            rank_id: rankId || null,
            unit_id: unitId || null,
            role,
            seat_id: nextSeatId,
            is_active: isActive,
          })
          .eq('id', editingProfile.id);

        if (error) throw error;

        // Keep Seat assignment in sync
        if (editingProfile.seat_id && editingProfile.seat_id !== nextSeatId) {
          await supabase
            .from('seats')
            .update({ user_id: null })
            .eq('id', editingProfile.seat_id)
            .eq('user_id', editingProfile.id);
        }
        if (nextSeatId) {
          await supabase
            .from('seats')
            .update({
              user_id: editingProfile.id,
              current_officer_name: trimmedName,
              current_officer_mobile: normalizedMobile || null,
            })
            .eq('id', nextSeatId);
        }

        toast.success('Personnel updated', `${trimmedName} (${trimmedPno}) saved.`);
      } else {
        if (!normalizedMobile) {
          toast.error(
            'Mobile required',
            'Enter a 10-digit mobile number for personnel login.'
          );
          setIsSaving(false);
          return;
        }
        if (password.length < 6) {
          toast.error(
            'Password required',
            'Initial password must be at least 6 characters.'
          );
          setIsSaving(false);
          return;
        }

        const res = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pno_number: trimmedPno,
            full_name: trimmedName,
            mobile: normalizedMobile,
            email: email.trim() || undefined,
            password,
            rank_id: rankId || null,
            unit_id: unitId || null,
            role,
            seat_id: role === 'AUTHORITY' && seatId ? seatId : null,
            is_active: isActive,
          }),
        });

        const result = (await res.json()) as { error?: string };
        if (!res.ok) {
          throw new Error(result.error || 'Unable to create personnel account.');
        }

        toast.success('Personnel created', `${trimmedName} (${trimmedPno}) added.`);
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

  async function handleToggleActive(profile: ProfileWithDetails) {
    setTogglingId(profile.id);
    try {
      const supabase = createClient();
      const nextState = !profile.is_active;
      const { error } = await supabase
        .from('profiles')
        .update({ is_active: nextState })
        .eq('id', profile.id);
      if (error) throw error;

      setProfiles((prev) =>
        prev.map((p) => (p.id === profile.id ? { ...p, is_active: nextState } : p))
      );
      toast.success(
        nextState ? 'Account activated' : 'Account deactivated',
        `${profile.full_name} is now ${nextState ? 'Active' : 'Inactive'}.`
      );
    } catch (err) {
      toast.error(
        'Status update failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setTogglingId(null);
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
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'कार्मिक प्रोफ़ाइल, रैंक, इकाई, भूमिका एवं सीट आवंटन प्रबंधित करें'
                : 'Manage police personnel profiles, ranks, units, roles, and seat assignments'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C]"
        >
          <Plus className="h-4 w-4" />
          <span>{language === 'hi' ? 'नया कार्मिक जोड़ें' : 'Add Personnel'}</span>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 lg:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by PNO, Name, or Mobile..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by Unit"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          >
            <option value="ALL">All Units</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name_en}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as RoleFilter)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          >
            <option value="ALL">All Roles</option>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Personnel Table */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={7} />
      ) : filteredProfiles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {profiles.length === 0
              ? 'No personnel profiles found'
              : 'No matching personnel'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {profiles.length === 0
              ? 'Add police personnel to assign ranks, units, and roles.'
              : 'Try adjusting your PNO/name search or role/unit filters.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'पीएनओ संख्या' : 'PNO Number'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'पूरा नाम' : 'Full Name'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'मोबाइल' : 'Mobile'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'पद' : 'Rank'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'इकाई' : 'Unit'}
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
                {filteredProfiles.map((p) => (
                  <tr key={p.id} className="transition-colors hover:bg-slate-50/70">
                    <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-800">
                      {p.pno_number}
                    </td>
                    <td className="px-4 py-3.5 font-medium text-slate-900">
                      {p.full_name}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-slate-600">
                      {p.mobile || '—'}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-700">
                      {p.rank ? `${p.rank.name_en} (${p.rank.code})` : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-700">
                      {p.unit ? p.unit.name_en : '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            ROLE_BADGE_STYLES[p.role]
                          }`}
                        >
                          {p.role}
                        </span>
                        {p.role === 'AUTHORITY' && p.seat && (
                          <span className="font-mono text-[11px] text-slate-500">
                            {p.seat.seat_code}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        disabled={togglingId === p.id}
                        onClick={() => handleToggleActive(p)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors ${
                          p.is_active
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            p.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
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
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                        <span>{language === 'hi' ? 'संपादित करें' : 'Edit'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Personnel Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => !isSaving && setIsModalOpen(false)}
        title={editingProfile ? 'Edit Personnel Profile' : 'Add Personnel'}
        subtitle={
          editingProfile
            ? `Updating PNO ${editingProfile.pno_number}`
            : 'Create an authenticated personnel account and assign role & unit.'
        }
        maxWidthClass="max-w-xl"
      >
        {!editingProfile && !canCreateAuthUsers && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Service Role Key Required for New Users</p>
              <p className="mt-0.5 text-amber-800">
                Add <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> to{' '}
                <code className="font-mono">.env.local</code> and restart the server to
                create new Auth accounts directly from this form.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                PNO Number <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={pnoNumber}
                onChange={(e) => setPnoNumber(e.target.value.toUpperCase())}
                placeholder="e.g. 192340567"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Full Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Officer / Personnel Name"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Mobile Number {!editingProfile && <span className="text-red-500">*</span>}
              </label>
              <input
                type="tel"
                required={!editingProfile}
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="10-digit mobile (for login)"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Rank (Active Only)
              </label>
              <select
                value={rankId}
                onChange={(e) => setRankId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="">None / Unassigned</option>
                {activeRanks.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name_en} ({r.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Unit
              </label>
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="">None / Unassigned</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name_en} ({u.unit_type})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Role <span className="text-red-500">*</span>
              </label>
              <select
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as UserRole;
                  setRole(nextRole);
                  if (nextRole !== 'AUTHORITY') {
                    setSeatId('');
                  }
                }}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Seat Assignment shown ONLY if Role === AUTHORITY */}
          {role === 'AUTHORITY' && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Seat Assignment
              </label>
              <select
                value={seatId}
                onChange={(e) => setSeatId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="">Unassigned (Select Authority Seat)</option>
                {seats.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.seat_code} — {s.title_en} (L{s.authority_level})
                  </option>
                ))}
              </select>
            </div>
          )}

          {!editingProfile && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Initial Password <span className="text-red-500">*</span>
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Auth Email (Optional)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Auto-generated if blank"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Account Active</p>
              <p className="text-xs text-slate-500">
                Inactive accounts cannot sign in to the portal
              </p>
            </div>
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setIsModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || (!editingProfile && !canCreateAuthUsers)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{editingProfile ? 'Save Changes' : 'Create Personnel'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
