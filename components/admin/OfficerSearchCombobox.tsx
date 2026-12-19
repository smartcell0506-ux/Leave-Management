'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Search, UserMinus, X } from 'lucide-react';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';
import type { AuthorityLevel, Profile, Rank, Unit } from '@/types/database';

export type OfficerOption = Pick<
  Profile,
  | 'id'
  | 'pno_number'
  | 'full_name'
  | 'mobile'
  | 'cug_number'
  | 'role'
  | 'seat_id'
  | 'is_active'
> & {
  email?: string | null;
  held_seat_codes?: string[];
  rank?: Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'> | null;
  unit?: Pick<Unit, 'id' | 'name_en' | 'name_hi'> | null;
};

export function normalizeOfficerRow(row: Record<string, unknown>): OfficerOption {
  const rankRaw = row.rank as
    | OfficerOption['rank']
    | OfficerOption['rank'][]
    | undefined;
  const unitRaw = row.unit as
    | OfficerOption['unit']
    | OfficerOption['unit'][]
    | undefined;
  const heldRaw = row.held_seat_codes;
  return {
    id: row.id as string,
    pno_number: (row.pno_number as string | null) ?? null,
    full_name: row.full_name as string,
    mobile: (row.mobile as string | null) ?? null,
    cug_number: (row.cug_number as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    role: row.role as OfficerOption['role'],
    seat_id: (row.seat_id as string | null) ?? null,
    held_seat_codes: Array.isArray(heldRaw) ? (heldRaw as string[]) : [],
    is_active: Boolean(row.is_active),
    rank: Array.isArray(rankRaw) ? rankRaw[0] ?? null : rankRaw ?? null,
    unit: Array.isArray(unitRaw) ? unitRaw[0] ?? null : unitRaw ?? null,
  };
}

export async function searchActivePersonnel(
  query: string,
  authorityLevel: AuthorityLevel = 1,
  signal?: AbortSignal
): Promise<OfficerOption[]> {
  const params = new URLSearchParams();
  if (query.trim()) {
    params.set('q', query.trim());
  }
  params.set('level', String(authorityLevel));

  const res = await fetch(`/api/admin/officers?${params.toString()}`, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });

  const json = (await res.json()) as {
    officers?: OfficerOption[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(json.error || 'Unable to search personnel.');
  }

  return (json.officers ?? []).map((r) =>
    normalizeOfficerRow(r as unknown as Record<string, unknown>)
  );
}

interface OfficerSearchComboboxProps {
  active: boolean;
  authorityLevel?: AuthorityLevel;
  label: string;
  selectedUserId: string;
  selectedOfficer: OfficerOption | null;
  fallbackName?: string;
  unlinkLabel?: string;
  helperText?: string;
  defaultDropdownOpen?: boolean;
  onSelect: (officer: OfficerOption) => void;
  onClear: () => void;
  onSearchError: (message: string) => void;
}

export function OfficerSearchCombobox({
  active,
  authorityLevel = 1,
  label,
  selectedUserId,
  selectedOfficer,
  fallbackName,
  unlinkLabel = 'Clear',
  helperText,
  defaultDropdownOpen = false,
  onSelect,
  onClear,
  onSearchError,
}: OfficerSearchComboboxProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [results, setResults] = useState<OfficerOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isOpen, setIsOpen] = useState(defaultDropdownOpen);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    const unregisterEscape = registerEscapeHandler(() => setIsOpen(false));
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      unregisterEscape();
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsSearching(true);
      searchActivePersonnel(searchQuery, authorityLevel, controller.signal)
        .then((rows) => {
          if (!controller.signal.aborted) setResults(rows);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setResults([]);
          onSearchError(
            err instanceof Error ? err.message : 'Unable to search personnel.'
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsSearching(false);
        });
    }, 220);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, searchQuery, authorityLevel, onSearchError]);

  return (
    <div ref={wrapperRef} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
          {label}
        </label>
        {(selectedUserId || fallbackName) && (
          <button
            type="button"
            onClick={() => {
              onClear();
              setIsOpen(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
          >
            <UserMinus className="h-3.5 w-3.5" />
            <span>{unlinkLabel}</span>
          </button>
        )}
      </div>

      {selectedUserId && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-emerald-950">
              {selectedOfficer?.full_name || fallbackName || 'Linked Officer'}
            </p>
            <p className="truncate text-[11px] text-emerald-800">
              {selectedOfficer
                ? selectedOfficer.pno_number
                  ? [
                      `PNO: ${selectedOfficer.pno_number}`,
                      selectedOfficer.rank?.name_en,
                      selectedOfficer.unit?.name_en,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : [
                      selectedOfficer.cug_number || selectedOfficer.mobile
                        ? `Gazetted (CUG: ${selectedOfficer.cug_number || selectedOfficer.mobile})`
                        : 'Gazetted Officer',
                      selectedOfficer.email,
                      selectedOfficer.rank?.name_en,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                : `User ID linked (${selectedUserId.slice(0, 8)}...)`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onClear();
              setIsOpen(false);
            }}
            aria-label="Clear selected officer"
            className="rounded-md p-1 text-emerald-700 hover:bg-emerald-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={searchQuery}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setIsOpen(true);
          }}
          placeholder="Search by Name, PNO, CUG/Mobile, or Seat/Email (e.g. co_city)..."
          className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none"
        />
        {isSearching && (
          <Loader2 className="absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
        )}
      </div>

      {isOpen && (
        <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          {isSearching && results.length === 0 ? (
            <p className="px-3.5 py-3 text-xs text-slate-500">
              Searching personnel directory...
            </p>
          ) : results.length === 0 ? (
            <p className="px-3.5 py-3 text-xs text-slate-500">
              No active personnel matched your search.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {results.map((off) => {
                const isSelected = selectedUserId === off.id;
                const rankLabel = off.rank ? off.rank.name_en : null;
                const unitLabel = off.unit ? off.unit.name_en : null;
                const phoneOrCug = off.cug_number || off.mobile || null;
                const primaryMeta = off.pno_number
                  ? [
                      `PNO: ${off.pno_number}`,
                      rankLabel,
                      unitLabel,
                      phoneOrCug,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : [
                      phoneOrCug ? `Gazetted (CUG: ${phoneOrCug})` : 'Gazetted',
                      off.email,
                      rankLabel,
                      unitLabel,
                    ]
                      .filter(Boolean)
                      .join(' · ');

                return (
                  <li key={off.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(off);
                        setIsOpen(false);
                      }}
                      className={`flex min-h-[42px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs transition-colors hover:bg-slate-50 ${
                        isSelected ? 'bg-[#0F2744]/5' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                          <span className="truncate">{off.full_name}</span>
                          {!off.pno_number && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              Gazetted
                            </span>
                          )}
                          {off.held_seat_codes && off.held_seat_codes.length > 0 && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                              Holds: {off.held_seat_codes.slice(0, 2).join(', ')}
                              {off.held_seat_codes.length > 2 ? ` +${off.held_seat_codes.length - 2}` : ''}
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {primaryMeta || off.role}
                        </p>
                      </div>
                      {isSelected && <Check className="h-4 w-4 shrink-0 text-[#0F2744]" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {helperText && <p className="text-[11px] text-slate-500">{helperText}</p>}
    </div>
  );
}
