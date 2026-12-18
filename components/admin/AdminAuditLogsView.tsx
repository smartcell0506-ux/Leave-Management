'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import {
  downloadCsv,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import type { AdminAuditLog } from '@/types/database';

const KNOWN_ENTITY_TYPES = [
  'PROFILE',
  'SEAT',
  'UNIT',
  'GD_DESK',
  'ROUTING',
  'TRANSFER_REQUEST',
  'DISCREPANCY_REPORT',
  'PASSWORD_RESET',
  'NOTICE',
  'LEAVE_RULE',
  'BLACKOUT',
  'DUTY_CATALOG',
];

function getIstYmdFromIso(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

function formatAuditDetails(raw: string | null): string {
  if (!raw) return '—';
  // Clean legacy "Role: APPLICANT -> APPLICANT | Unit changed" redundancy visually
  const cleaned = raw
    .replace(/^Role:\s*([A-Z0-9_]+)\s*->\s*\1(?:\s*\|\s*)?/i, '')
    .trim();
  return cleaned || raw;
}

function buildAuditTargetHref(log: AdminAuditLog): string | null {
  const label = (log.target_label ?? '').trim();
  const parenMatch = /\(([^()]+)\)\s*$/.exec(label);
  const parenValue = parenMatch?.[1]?.trim() ?? '';

  switch (log.entity_type) {
    case 'PROFILE': {
      const q = parenValue || label;
      return q ? `/admin/users?search=${encodeURIComponent(q)}` : '/admin/users';
    }
    case 'SEAT': {
      const q = parenValue || label;
      return q ? `/admin/seats?search=${encodeURIComponent(q)}` : '/admin/seats';
    }
    case 'UNIT':
    case 'GD_DESK': {
      return label
        ? `/admin/units?search=${encodeURIComponent(label)}`
        : '/admin/units';
    }
    case 'ROUTING': {
      return label
        ? `/admin/routing?search=${encodeURIComponent(label)}`
        : '/admin/routing';
    }
    case 'PASSWORD_RESET': {
      const pnoMatch = /PNO:\s*([A-Za-z0-9_-]+)/i.exec(label);
      const q = pnoMatch?.[1]?.trim() || label;
      return q
        ? `/admin/transfer-requests?tab=PASSWORD_RESETS&search=${encodeURIComponent(q)}`
        : '/admin/transfer-requests?tab=PASSWORD_RESETS';
    }
    case 'DISCREPANCY_REPORT':
      return '/admin/transfer-requests?tab=DISCREPANCIES';
    case 'TRANSFER_REQUEST':
      return '/admin/transfer-requests?tab=TRANSFERS';
    case 'NOTICE':
      return '/admin/notices';
    case 'LEAVE_RULE':
    case 'BLACKOUT':
      return '/admin/leave-rules';
    default:
      return null;
  }
}

export function AdminAuditLogsView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [logLimit, setLogLimit] = useState(200);
  const [hasMoreLogs, setHasMoreLogs] = useState(false);

  const loadLogs = useCallback(
    async (
      limitCount: number = logLimit,
      nextFromDate: string = fromDate,
      nextToDate: string = toDate
    ) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const supabase = createClient();
        let query = supabase
          .from('admin_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(limitCount + 1);

        if (nextFromDate) {
          query = query.gte('created_at', `${nextFromDate}T00:00:00+05:30`);
        }
        if (nextToDate) {
          query = query.lte('created_at', `${nextToDate}T23:59:59+05:30`);
        }

        const { data, error } = await query;
        if (error) throw error;
        const rows = (data ?? []) as AdminAuditLog[];
        setHasMoreLogs(rows.length > limitCount);
        setLogs(rows.slice(0, limitCount));
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to fetch audit logs.';
        setLoadError(message);
        toast.error('Failed to load audit logs', message);
      } finally {
        setIsLoading(false);
      }
    },
    [logLimit, fromDate, toDate, toast]
  );

  useEffect(() => {
    if (!profile || profile.role !== 'SUPER_ADMIN') return;
    let cancelled = false;
    const supabase = createClient();

    (async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        let query = supabase
          .from('admin_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(logLimit + 1);

        if (fromDate) {
          query = query.gte('created_at', `${fromDate}T00:00:00+05:30`);
        }
        if (toDate) {
          query = query.lte('created_at', `${toDate}T23:59:59+05:30`);
        }

        const { data, error } = await query;
        if (cancelled) return;
        if (error) {
          setLoadError(error.message);
          toast.error('Failed to load audit logs', error.message);
        } else {
          const rows = (data ?? []) as AdminAuditLog[];
          setHasMoreLogs(rows.length > logLimit);
          setLogs(rows.slice(0, logLimit));
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile, logLimit, fromDate, toDate, toast]);

  const entityTypes = useMemo(() => {
    const merged = new Set(KNOWN_ENTITY_TYPES);
    for (const l of logs) {
      if (l.entity_type) merged.add(l.entity_type);
    }
    return Array.from(merged).sort();
  }, [logs]);

  const actionTypes = useMemo(
    () => Array.from(new Set(logs.map((l) => l.action_type))).sort(),
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (entityFilter !== 'ALL' && log.entity_type !== entityFilter) return false;
      if (actionFilter !== 'ALL' && log.action_type !== actionFilter) return false;
      if (fromDate || toDate) {
        const ymd = getIstYmdFromIso(log.created_at);
        if (fromDate && ymd && ymd < fromDate) return false;
        if (toDate && ymd && ymd > toDate) return false;
      }
      if (!q) return true;
      return (
        log.actor_name.toLowerCase().includes(q) ||
        log.action_type.toLowerCase().includes(q) ||
        log.entity_type.toLowerCase().includes(q) ||
        (log.target_label ?? '').toLowerCase().includes(q) ||
        (log.details ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, entityFilter, actionFilter, fromDate, toDate, searchQuery]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    entityFilter !== 'ALL' ||
    actionFilter !== 'ALL' ||
    fromDate !== '' ||
    toDate !== '';

  if (!profile) return null;
  if (profile.role !== 'SUPER_ADMIN') {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-amber-200 bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
        <p className="mt-3 text-sm font-semibold text-slate-900">
          Super Admin Access Only
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <ScrollText className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'सुरक्षा एवं प्रशासनिक ऑडिट लॉग'
                : 'Security & Admin Audit Logs'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'प्रोफ़ाइल, सीट, इकाई, रूटिंग, जीडी डेस्क, नियम व पासवर्ड बदलावों का अपरिवर्तनीय रिकॉर्ड'
                : 'Immutable activity trail across profile, seat, unit, routing, GD desk, rule, blackout, transfer, and password changes'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={() => {
              const headers = [
                'Timestamp (IST)',
                'Actor',
                'Action Type',
                'Entity',
                'Target',
                'Details',
              ];
              const rows = filteredLogs.map((l) => [
                formatTimestampIst(l.created_at, 'en'),
                l.actor_name,
                l.action_type,
                l.entity_type,
                l.target_label ?? '',
                l.details ?? '',
              ]);
              downloadCsv(`admin-audit-logs-${getTodayIstYmd()}.csv`, headers, rows);
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'CSV निर्यात' : 'Export CSV'}</span>
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={() => void loadLogs()}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रीफ़्रेश' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative sm:col-span-2">
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {language === 'hi' ? 'खोजें' : 'Search'}
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'अधिकारी, लक्ष्य, इकाई या विवरण खोजें...'
                    : 'Search actor, action, target, or details...'
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="audit-entity-filter"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'श्रेणी' : 'Category'}
            </label>
            <select
              id="audit-entity-filter"
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी श्रेणियाँ' : 'All Categories'}
              </option>
              {entityTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="audit-action-filter"
              className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
            >
              {language === 'hi' ? 'कार्यवाही' : 'Action Type'}
            </label>
            <select
              id="audit-action-filter"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी कार्रवाइयाँ' : 'All Actions'}
              </option>
              {actionTypes.map((at) => (
                <option key={at} value={at}>
                  {at}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="audit-from-date"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
              >
                {language === 'hi' ? 'कब से' : 'From'}
              </label>
              <input
                id="audit-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              />
            </div>
            <div>
              <label
                htmlFor="audit-to-date"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
              >
                {language === 'hi' ? 'कब तक' : 'To'}
              </label>
              <input
                id="audit-to-date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
          <span>
            {language === 'hi'
              ? `दिखाए जा रहे लॉग: ${filteredLogs.length} / ${logs.length}`
              : `Showing ${filteredLogs.length} of ${logs.length} loaded entries`}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setEntityFilter('ALL');
                setActionFilter('ALL');
                setFromDate('');
                setToDate('');
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{language === 'hi' ? 'फ़िल्टर रीसेट' : 'Reset Filters'}</span>
            </button>
          )}
        </div>
      </div>

      {loadError ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-red-200 bg-red-50/70 px-6 py-10 text-center">
          <AlertTriangle className="h-7 w-7 text-red-600" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-red-950">
              {language === 'hi'
                ? 'ऑडिट लॉग लोड करने में समस्या आई'
                : 'Unable to load security audit logs'}
            </p>
            <p className="text-xs text-red-700">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      ) : isLoading ? (
        <TableSkeleton rows={8} columns={5} />
      ) : filteredLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center text-xs text-slate-500">
          {language === 'hi'
            ? 'वर्तमान फ़िल्टर के लिए कोई प्रशासनिक ऑडिट लॉग नहीं मिला।'
            : 'No audit log entries match the current filter.'}
        </div>
      ) : (
        <div className="space-y-3 pb-24 md:pb-8">
          {/* Mobile Cards */}
          <div className="space-y-2.5 md:hidden">
            {filteredLogs.map((log) => {
              const targetHref = buildAuditTargetHref(log);
              const detailText = formatAuditDetails(log.details);
              return (
                <div
                  key={log.id}
                  className="space-y-1.5 rounded-2xl border border-slate-200 bg-white p-3.5 text-xs shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded border border-[#0F2744]/20 bg-[#0F2744]/5 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0F2744]">
                      {log.action_type}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {formatTimestampIst(log.created_at, language)}
                    </span>
                  </div>
                  {targetHref ? (
                    <Link
                      href={targetHref}
                      className="inline-flex items-center gap-1 font-semibold text-[#0F2744] hover:underline"
                    >
                      <span>{log.target_label || log.entity_type}</span>
                      <ArrowUpRight className="h-3 w-3 shrink-0" />
                    </Link>
                  ) : (
                    <p className="font-semibold text-slate-900">
                      {log.target_label || log.entity_type}
                    </p>
                  )}
                  <p className="text-slate-600">{detailText}</p>
                  <p className="text-[11px] text-slate-500">
                    {language === 'hi' ? 'कर्ता:' : 'By:'} {log.actor_name}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'दिनांक व समय' : 'Timestamp (IST)'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'कर्ता' : 'Actor'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'कार्यवाही' : 'Action & Entity'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'लक्ष्य' : 'Target'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'विवरण' : 'Details'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((log) => {
                  const targetHref = buildAuditTargetHref(log);
                  const detailText = formatAuditDetails(log.details);
                  return (
                    <tr key={log.id} className="align-top hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                        {formatTimestampIst(log.created_at, language)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {log.actor_name}
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded border border-[#0F2744]/20 bg-[#0F2744]/5 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0F2744]">
                          {log.action_type}
                        </span>
                        <span className="ml-1.5 text-[10px] font-semibold text-slate-500">
                          {log.entity_type}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800">
                        {targetHref && log.target_label ? (
                          <Link
                            href={targetHref}
                            className="inline-flex items-center gap-1 font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            <span>{log.target_label}</span>
                            <ArrowUpRight className="h-3 w-3 shrink-0 text-slate-400" />
                          </Link>
                        ) : (
                          log.target_label || '—'
                        )}
                      </td>
                      <td className="max-w-sm px-4 py-3 text-slate-600">
                        {detailText}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          </div>

          {hasMoreLogs && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setLogLimit((prev) => prev + 200)}
                disabled={isLoading}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {language === 'hi' ? 'और लॉग लोड करें (+200)' : 'Load More Logs (+200)'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
