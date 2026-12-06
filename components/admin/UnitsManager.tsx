'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Edit2,
  Loader2,
  Plus,
  Search,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import type { Unit, UnitType } from '@/types/database';

type FilterType = 'ALL' | UnitType;

const UNIT_TYPE_LABELS: Record<UnitType, string> = {
  THANA: 'Thana',
  OFFICE: 'Office',
  SSP_OFFICE: 'SSP Office',
};

const UNIT_TYPE_BADGE_STYLES: Record<UnitType, string> = {
  THANA: 'border-blue-200 bg-blue-50 text-blue-700',
  OFFICE: 'border-violet-200 bg-violet-50 text-violet-700',
  SSP_OFFICE: 'border-amber-200 bg-amber-50 text-amber-800',
};

async function fetchUnitsData(): Promise<Unit[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('units')
    .select('*')
    .order('unit_type', { ascending: true })
    .order('name_en', { ascending: true })
    .range(0, 999);

  if (error) throw error;
  return (data ?? []) as Unit[];
}

export function UnitsManager() {
  const { language } = useLanguage();
  const toast = useToast();
  const [units, setUnits] = useState<Unit[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<FilterType>('ALL');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<Unit | null>(null);
  const [nameEn, setNameEn] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [unitType, setUnitType] = useState<UnitType>('THANA');
  const [isActive, setIsActive] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadUnits = useCallback(async () => {
    try {
      const data = await fetchUnitsData();
      setUnits(data);
    } catch (err) {
      toast.error(
        'Failed to load units',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchUnitsData()
      .then((data) => {
        if (!cancelled) setUnits(data);
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load units',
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

  const unitCounts = useMemo(() => {
    const counts: Record<FilterType, number> = {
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
      if (typeFilter !== 'ALL' && unit.unit_type !== typeFilter) return false;
      if (!q) return true;
      return (
        unit.name_en.toLowerCase().includes(q) ||
        unit.name_hi.toLowerCase().includes(q)
      );
    });
  }, [units, searchQuery, typeFilter]);

  function openAddModal() {
    setEditingUnit(null);
    setNameEn('');
    setNameHi('');
    setUnitType('THANA');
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

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedEn = nameEn.trim();
    const trimmedHi = nameHi.trim();

    if (!trimmedEn || !trimmedHi) {
      toast.error('Validation error', 'Both English and Hindi unit names are required.');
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
        toast.success('Unit updated', `${trimmedEn} saved successfully.`);
      } else {
        const { error } = await supabase.from('units').insert({
          name_en: trimmedEn,
          name_hi: trimmedHi,
          unit_type: unitType,
          is_active: isActive,
        });
        if (error) throw error;
        toast.success('Unit created', `${trimmedEn} added to directory.`);
      }

      setIsModalOpen(false);
      await loadUnits();
    } catch (err) {
      toast.error(
        'Unable to save unit',
        err instanceof Error ? err.message : 'Check permissions and try again.'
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
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'इकाइयाँ एवं थाने' : 'Units & Thanas'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'पुलिस थाने, कार्यालय एवं एसएसपी कार्यालय शाखाएं प्रबंधित करें'
                : 'Manage police stations, offices, and SSP office branches'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C]"
        >
          <Plus className="h-4 w-4" />
          <span>{language === 'hi' ? 'नई इकाई जोड़ें' : 'Add Unit'}</span>
        </button>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'ALL', en: 'All', hi: 'सभी' },
              { key: 'THANA', en: 'THANA', hi: 'थाना' },
              { key: 'OFFICE', en: 'OFFICE', hi: 'कार्यालय' },
              { key: 'SSP_OFFICE', en: 'SSP_OFFICE', hi: 'एसएसपी कार्यालय' },
            ] as const
          ).map((tab) => {
            const active = typeFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setTypeFilter(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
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
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search English or Hindi name..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {/* Units Table */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={5} />
      ) : filteredUnits.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Building2 className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {units.length === 0 ? 'No units configured yet' : 'No matching units found'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {units.length === 0
              ? 'Click "Add Unit" to register your first Thana, Office, or SSP Office branch.'
              : 'Try adjusting your unit type filter or search query.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'इकाई नाम (EN)' : 'Unit Name (EN)'}
                  </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'इकाई नाम (HI)' : 'Unit Name (HI)'}
                  </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'प्रकार' : 'Type'}
                  </th>
                  <th className="px-5 py-3.5">
                    {language === 'hi' ? 'स्थिति' : 'Status'}
                  </th>
                  <th className="px-5 py-3.5 text-right">
                    {language === 'hi' ? 'कार्रवाई' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUnits.map((unit) => (
                  <tr key={unit.id} className="transition-colors hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 font-medium text-slate-900">
                      {unit.name_en}
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">{unit.name_hi}</td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
                          UNIT_TYPE_BADGE_STYLES[unit.unit_type]
                        }`}
                      >
                        {UNIT_TYPE_LABELS[unit.unit_type]}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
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
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openEditModal(unit)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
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

      {/* Add / Edit Unit Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => !isSaving && setIsModalOpen(false)}
        title={editingUnit ? 'Edit Unit' : 'Add New Unit'}
        subtitle="Configure police station, office, or SSP office branch details."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              English Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              placeholder="e.g. Kotwali Nagar"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Hindi Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={nameHi}
              onChange={(e) => setNameHi(e.target.value)}
              placeholder="उदा. कोतवाली नगर"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Unit Type <span className="text-red-500">*</span>
            </label>
            <select
              value={unitType}
              onChange={(e) => setUnitType(e.target.value as UnitType)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            >
              <option value="THANA">THANA (Police Station)</option>
              <option value="OFFICE">OFFICE (Branch / Cell)</option>
              <option value="SSP_OFFICE">SSP_OFFICE (SSP Office Unit)</option>
            </select>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">Active Status</p>
              <p className="text-xs text-slate-500">
                Inactive units are hidden from routing &amp; new personnel assignment
              </p>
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
              disabled={isSaving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{editingUnit ? 'Save Changes' : 'Create Unit'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
