'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface SearchableSelectProps {
  value: string;
  onChange: (nextValue: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  emptyLabel?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
}

interface MenuCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxListHeight: number;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  emptyLabel = 'None / Unassigned',
  searchPlaceholder = 'Search...',
  disabled = false,
  allowClear = true,
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuCoords, setMenuCoords] = useState<MenuCoords | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const portalMenuRef = useRef<HTMLDivElement | null>(null);

  const updateMenuPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxListHeight = Math.max(
      140,
      Math.min(260, (openAbove ? spaceAbove : spaceBelow) - 56)
    );
    const width = Math.min(rect.width, viewportW - 16);
    const left = Math.max(8, Math.min(rect.left, viewportW - width - 8));

    setMenuCoords(
      openAbove
        ? {
            left,
            width,
            bottom: viewportH - rect.top + 6,
            maxListHeight,
          }
        : {
            left,
            width,
            top: rect.bottom + 6,
            maxListHeight,
          }
    );
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (wrapperRef.current?.contains(target)) return;
      if (portalMenuRef.current?.contains(target)) return;
      setIsOpen(false);
    }
    function handleReposition() {
      updateMenuPosition();
    }

    const unregisterEscape = registerEscapeHandler(() => setIsOpen(false));
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      unregisterEscape();
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updateMenuPosition]);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel ?? '').toLowerCase().includes(q)
    );
  }, [options, query]);

  const portalMenu =
    isOpen && !disabled && menuCoords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={portalMenuRef}
            style={{
              position: 'fixed',
              left: `${menuCoords.left}px`,
              width: `${menuCoords.width}px`,
              ...(menuCoords.top !== undefined
                ? { top: `${menuCoords.top}px` }
                : { bottom: `${menuCoords.bottom}px` }),
            }}
            className="z-[130] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="border-b border-slate-100 p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div
              style={{ maxHeight: `${menuCoords.maxListHeight}px` }}
              className="overflow-y-auto"
            >
              {allowClear && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setQuery('');
                    setIsOpen(false);
                  }}
                  className="flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left text-xs text-slate-500 hover:bg-slate-50"
                >
                  <span>{emptyLabel}</span>
                  {!value && <Check className="h-3.5 w-3.5 text-[#0F2744]" />}
                </button>
              )}

              {filtered.length === 0 ? (
                <p className="px-3 py-3 text-xs text-slate-400">
                  No matching options.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {filtered.map((opt) => {
                    const active = opt.value === value;
                    return (
                      <li key={opt.value}>
                        <button
                          type="button"
                          onClick={() => {
                            onChange(opt.value);
                            setQuery('');
                            setIsOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50 ${
                            active
                              ? 'bg-[#0F2744]/5 font-semibold text-[#0F2744]'
                              : 'text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate">{opt.label}</p>
                            {opt.sublabel && (
                              <p className="truncate text-[11px] font-normal text-slate-500">
                                {opt.sublabel}
                              </p>
                            )}
                          </div>
                          {active && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[#0F2744]" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <div className="flex items-center">
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={() => {
            if (!isOpen) {
              updateMenuPosition();
            }
            setIsOpen((prev) => !prev);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-left text-sm text-slate-900 transition-colors hover:border-slate-400 focus:border-[#0F2744] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
        >
          <span
            className={`truncate ${selected ? 'text-slate-900' : 'text-slate-400'}`}
          >
            {selected ? selected.label : placeholder}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        </button>

        {allowClear && value && !disabled && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setQuery('');
            }}
            aria-label="Clear selection"
            className="ml-1.5 inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {portalMenu}
    </div>
  );
}
