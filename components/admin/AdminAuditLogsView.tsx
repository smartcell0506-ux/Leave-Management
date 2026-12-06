'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  RefreshCw,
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

export function AdminAuditLogsView() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState('ALL');

  const loadLogs = useCallback(async () => {
    setIsLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('admin_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      setLogs((data ?? []) as AdminAuditLog[]);
    } catch (err) {
      toast.error(
        'Failed to load audit logs',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!profile || profile.role !== 'SUPER_ADMIN') return;
    let cancelled = false;
    const supabase = createClient();

    (async () => {
      try {
        const { data, error } = await supabase
          .from('admin_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500);
        if (cancelled) return;
        if (error) {
          toast.error('Failed to load audit logs', error.message);
        } else {
          setLogs((data ?? []) as AdminAuditLog[]);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile, toast]);

  const entityTypes = useMemo(
    () => Array.from(new Set(logs.map((l) => l.entity_type))).sort(),
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (entityFilter !== 'ALL' && log.entity_type !== entityFilter) return false;
      if (!q) return true;
      return (
        log.actor_name.toLowerCase().includes(q) ||
        log.action_type.toLowerCase().includes(q) ||
        (log.target_label ?? '').toLowerCase().includes(q) ||
        (log.details ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, entityFilter, searchQuery]);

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
                ? 'प्रोफ़ाइल, सीट, अवकाश नियम, ब्लैकआउट व पासवर्ड बदलावों का अपरिवर्तनीय रिकॉर्ड'
                : 'Immutable activity trail across profile, seat, rule, blackout, transfer, and password changes'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'CSV निर्यात' : 'Export CSV'}</span>
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={loadLogs}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रीफ़्रेश' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              language === 'hi'
                ? 'अधिकारी, लक्ष्य या विवरण खोजें...'
                : 'Search actor, action, target, or details...'
            }
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter by entity type"
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none"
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

      {isLoading ? (
        <TableSkeleton rows={8} columns={5} />
      ) : filteredLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center text-xs text-slate-500">
          {language === 'hi'
            ? 'कोई प्रशासनिक ऑडिट लॉग उपलब्ध नहीं है।'
            : 'No audit log entries match the current filter.'}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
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
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="align-top hover:bg-slate-50/70">
                    <td className="px-4 py-3 whitespace-nowrap text-slate-500">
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
                      {log.target_label || '—'}
                    </td>
                    <td className="max-w-sm px-4 py-3 text-slate-600">
                      {log.details || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
