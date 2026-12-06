'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Edit2,
  Loader2,
  Plus,
  Save,
  Scale,
  Shield,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import type { LeaveRule, LeaveType, Rank } from '@/types/database';

const LEAVE_TYPES: LeaveType[] = ['CL', 'EL', 'CCL', 'MEDICAL'];

const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  CL: 'Casual Leave (CL)',
  EL: 'Earned Leave (EL)',
  CCL: 'Child Care Leave (CCL)',
  MEDICAL: 'Medical Leave',
};

interface RuleDraft {
  max_days_per_application: number;
  annual_quota_days: number | null;
  level_1_max_days: number;
  level_2_max_days: number;
  level_3_max_days: number;
  level_4_max_days: number;
  is_active: boolean;
}

function ruleKey(rankId: string, leaveType: LeaveType): string {
  return `${rankId}::${leaveType}`;
}

async function fetchRulesAndRanks(): Promise<{
  ranks: Rank[];
  rules: LeaveRule[];
  draftMap: Record<string, RuleDraft>;
}> {
  const supabase = createClient();
  const [ranksRes, rulesRes] = await Promise.all([
    supabase
      .from('ranks')
      .select('*')
      .order('is_gazetted', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase.from('leave_rules').select('*'),
  ]);

  if (ranksRes.error) throw ranksRes.error;
  if (rulesRes.error) throw rulesRes.error;

  const loadedRanks = (ranksRes.data ?? []) as Rank[];
  const loadedRules = (rulesRes.data ?? []) as LeaveRule[];

  const draftMap: Record<string, RuleDraft> = {};
  loadedRules.forEach((rule) => {
    draftMap[ruleKey(rule.rank_id, rule.leave_type)] = {
      max_days_per_application: rule.max_days_per_application,
      annual_quota_days: rule.annual_quota_days ?? null,
      level_1_max_days: rule.level_1_max_days,
      level_2_max_days: rule.level_2_max_days,
      level_3_max_days: rule.level_3_max_days,
      level_4_max_days: rule.level_4_max_days,
      is_active: rule.is_active,
    };
  });

  return { ranks: loadedRanks, rules: loadedRules, draftMap };
}

export function LeaveRulesManager() {
  const { language } = useLanguage();
  const toast = useToast();
  const [ranks, setRanks] = useState<Rank[]>([]);
  const [rules, setRules] = useState<LeaveRule[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RuleDraft>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isRanksOpen, setIsRanksOpen] = useState(true);
  const [togglingRankId, setTogglingRankId] = useState<string | null>(null);
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);

  // Add / Edit Rule Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalRankId, setModalRankId] = useState('');
  const [modalLeaveType, setModalLeaveType] = useState<LeaveType>('CL');
  const [modalMaxDays, setModalMaxDays] = useState(14);
  const [modalAnnualQuota, setModalAnnualQuota] = useState<string>('');
  const [modalL1, setModalL1] = useState(3);
  const [modalL2, setModalL2] = useState(7);
  const [modalL3, setModalL3] = useState(14);
  const [modalL4, setModalL4] = useState(14);
  const [modalIsActive, setModalIsActive] = useState(true);
  const [isModalSaving, setIsModalSaving] = useState(false);

  // Add Rank Modal
  const [isRankModalOpen, setIsRankModalOpen] = useState(false);
  const [rankNameEn, setRankNameEn] = useState('');
  const [rankNameHi, setRankNameHi] = useState('');
  const [rankCode, setRankCode] = useState('');
  const [rankIsGazetted, setRankIsGazetted] = useState(false);
  const [rankIsActive, setRankIsActive] = useState(true);
  const [isRankSaving, setIsRankSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const data = await fetchRulesAndRanks();
      setRanks(data.ranks);
      setRules(data.rules);
      setDrafts(data.draftMap);
    } catch (err) {
      toast.error(
        'Failed to load leave rules',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchRulesAndRanks()
      .then((data) => {
        if (!cancelled) {
          setRanks(data.ranks);
          setRules(data.rules);
          setDrafts(data.draftMap);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Failed to load leave rules',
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

  const activeRanks = useMemo(() => ranks.filter((r) => r.is_active), [ranks]);

  const ruleByKey = useMemo(() => {
    const map = new Map<string, LeaveRule>();
    rules.forEach((r) => map.set(ruleKey(r.rank_id, r.leave_type), r));
    return map;
  }, [rules]);

  function validateRuleValues(
    leaveType: LeaveType,
    draft: RuleDraft
  ): string | null {
    if (!Number.isInteger(draft.max_days_per_application) || draft.max_days_per_application < 1) {
      return 'Max days per application must be at least 1.';
    }
    if (leaveType === 'CL' && draft.max_days_per_application > 14) {
      return 'Casual Leave (CL) cannot exceed 14 days per application.';
    }
    if (
      draft.annual_quota_days !== null &&
      (!Number.isInteger(draft.annual_quota_days) || draft.annual_quota_days < 1)
    ) {
      return 'Annual quota must be empty (unlimited) or a positive whole number.';
    }
    const levels = [
      draft.level_1_max_days,
      draft.level_2_max_days,
      draft.level_3_max_days,
      draft.level_4_max_days,
    ];
    if (levels.some((v) => !Number.isInteger(v) || v < 0)) {
      return 'Level limits must be 0 or positive whole numbers.';
    }
    return null;
  }

  async function handleToggleRankActive(rank: Rank) {
    setTogglingRankId(rank.id);
    try {
      const supabase = createClient();
      const nextState = !rank.is_active;
      const { error } = await supabase
        .from('ranks')
        .update({ is_active: nextState })
        .eq('id', rank.id);
      if (error) throw error;

      setRanks((prev) =>
        prev.map((r) => (r.id === rank.id ? { ...r, is_active: nextState } : r))
      );
      toast.success(
        nextState ? 'Rank enabled' : 'Rank disabled',
        `${rank.name_en} (${rank.code}) is now ${nextState ? 'Active' : 'Inactive'}.`
      );
    } catch (err) {
      toast.error(
        'Failed to update rank',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setTogglingRankId(null);
    }
  }

  function updateDraftField(
    key: string,
    field: keyof RuleDraft,
    value: number | boolean | null
  ) {
    setDrafts((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        [field]: value,
      },
    }));
  }

  function isRuleDirty(key: string): boolean {
    const existing = ruleByKey.get(key);
    const draft = drafts[key];
    if (!existing || !draft) return false;
    return (
      existing.max_days_per_application !== draft.max_days_per_application ||
      (existing.annual_quota_days ?? null) !== draft.annual_quota_days ||
      existing.level_1_max_days !== draft.level_1_max_days ||
      existing.level_2_max_days !== draft.level_2_max_days ||
      existing.level_3_max_days !== draft.level_3_max_days ||
      existing.level_4_max_days !== draft.level_4_max_days ||
      existing.is_active !== draft.is_active
    );
  }

  async function handleInlineSave(rank: Rank, leaveType: LeaveType) {
    const key = ruleKey(rank.id, leaveType);
    const draft = drafts[key];
    if (!draft) return;

    const validationError = validateRuleValues(leaveType, draft);
    if (validationError) {
      toast.error('Rule validation failed', validationError);
      return;
    }

    setSavingRuleKey(key);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('leave_rules').upsert(
        {
          rank_id: rank.id,
          leave_type: leaveType,
          max_days_per_application: draft.max_days_per_application,
          annual_quota_days: draft.annual_quota_days,
          level_1_max_days: draft.level_1_max_days,
          level_2_max_days: draft.level_2_max_days,
          level_3_max_days: draft.level_3_max_days,
          level_4_max_days: draft.level_4_max_days,
          is_active: draft.is_active,
        },
        { onConflict: 'rank_id,leave_type' }
      );
      if (error) throw error;

      toast.success('Rule saved', `${rank.name_en} — ${leaveType} updated.`);
      await loadData();
    } catch (err) {
      toast.error(
        'Failed to save rule',
        err instanceof Error ? err.message : 'Please check constraints and try again.'
      );
    } finally {
      setSavingRuleKey(null);
    }
  }

  function openRuleModal(rankId?: string, leaveType?: LeaveType) {
    const targetRankId = rankId || activeRanks[0]?.id || ranks[0]?.id || '';
    const targetType = leaveType || 'CL';
    const existing = targetRankId
      ? ruleByKey.get(ruleKey(targetRankId, targetType))
      : undefined;

    setModalRankId(targetRankId);
    setModalLeaveType(targetType);
    if (existing) {
      setModalMaxDays(existing.max_days_per_application);
      setModalAnnualQuota(
        existing.annual_quota_days !== null && existing.annual_quota_days !== undefined
          ? String(existing.annual_quota_days)
          : ''
      );
      setModalL1(existing.level_1_max_days);
      setModalL2(existing.level_2_max_days);
      setModalL3(existing.level_3_max_days);
      setModalL4(existing.level_4_max_days);
      setModalIsActive(existing.is_active);
    } else {
      setModalMaxDays(targetType === 'CL' ? 14 : 30);
      setModalAnnualQuota('');
      setModalL1(targetType === 'CL' ? 3 : 0);
      setModalL2(targetType === 'CL' ? 7 : 0);
      setModalL3(targetType === 'CL' ? 14 : 15);
      setModalL4(targetType === 'CL' ? 14 : 30);
      setModalIsActive(true);
    }
    setIsModalOpen(true);
  }

  function handleModalSelectionChange(nextRankId: string, nextType: LeaveType) {
    setModalRankId(nextRankId);
    setModalLeaveType(nextType);
    const existing = ruleByKey.get(ruleKey(nextRankId, nextType));
    if (existing) {
      setModalMaxDays(existing.max_days_per_application);
      setModalAnnualQuota(
        existing.annual_quota_days !== null && existing.annual_quota_days !== undefined
          ? String(existing.annual_quota_days)
          : ''
      );
      setModalL1(existing.level_1_max_days);
      setModalL2(existing.level_2_max_days);
      setModalL3(existing.level_3_max_days);
      setModalL4(existing.level_4_max_days);
      setModalIsActive(existing.is_active);
    } else if (nextType === 'CL' && modalMaxDays > 14) {
      setModalMaxDays(14);
    }
  }

  async function handleModalSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!modalRankId) {
      toast.error('Select a rank', 'Please choose an active rank.');
      return;
    }

    const trimmedQuota = modalAnnualQuota.trim();
    const payload: RuleDraft = {
      max_days_per_application: Number(modalMaxDays),
      annual_quota_days: trimmedQuota ? Number(trimmedQuota) : null,
      level_1_max_days: Number(modalL1),
      level_2_max_days: Number(modalL2),
      level_3_max_days: Number(modalL3),
      level_4_max_days: Number(modalL4),
      is_active: modalIsActive,
    };

    const validationError = validateRuleValues(modalLeaveType, payload);
    if (validationError) {
      toast.error('Validation error', validationError);
      return;
    }

    setIsModalSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('leave_rules').upsert(
        {
          rank_id: modalRankId,
          leave_type: modalLeaveType,
          ...payload,
        },
        { onConflict: 'rank_id,leave_type' }
      );
      if (error) throw error;

      toast.success('Leave rule saved', `${modalLeaveType} rule updated successfully.`);
      setIsModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(
        'Failed to save rule',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsModalSaving(false);
    }
  }

  function openAddRankModal() {
    setRankNameEn('');
    setRankNameHi('');
    setRankCode('');
    setRankIsGazetted(false);
    setRankIsActive(true);
    setIsRankModalOpen(true);
  }

  async function handleAddRankSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedEn = rankNameEn.trim();
    const trimmedHi = rankNameHi.trim();
    const normalizedCode = rankCode.trim().toUpperCase().replace(/\s+/g, '_');

    if (!trimmedEn || !trimmedHi || !normalizedCode) {
      toast.error(
        'Validation error',
        'English Name, Hindi Name, and Code are required.'
      );
      return;
    }

    setIsRankSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('ranks').insert({
        name_en: trimmedEn,
        name_hi: trimmedHi,
        code: normalizedCode,
        is_gazetted: rankIsGazetted,
        is_active: rankIsActive,
      });

      if (error) throw error;

      toast.success(
        language === 'hi' ? 'नई रैंक जोड़ी गई' : 'Rank created',
        `${trimmedEn} (${normalizedCode}) added.`
      );
      setIsRankModalOpen(false);
      setIsRanksOpen(true);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      toast.error(
        'Failed to add rank',
        msg.toLowerCase().includes('duplicate') || msg.includes('23505')
          ? `Rank code "${normalizedCode}" already exists.`
          : msg
      );
    } finally {
      setIsRankSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi' ? 'अवकाश नियम एवं रैंक' : 'Leave Rules & Ranks'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'सक्रिय पुलिस रैंक एवं रैंक-वार अवकाश स्वीकृति सीमाएं प्रबंधित करें (CL अधिकतम 14 दिन)'
                : 'Manage active police ranks and rank-wise approval limits (CL capped at 14 days)'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => openRuleModal()}
          disabled={activeRanks.length === 0}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          <span>{language === 'hi' ? 'नियम जोड़ें / बदलें' : 'Add / Edit Rule'}</span>
        </button>
      </div>

      {/* Collapsible Ranks Section */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <button
            type="button"
            onClick={() => setIsRanksOpen((prev) => !prev)}
            className="flex flex-1 items-center gap-3 text-left transition-opacity hover:opacity-80"
          >
            <Shield className="h-4 w-4 text-[#0F2744]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Police Ranks Directory
              </h2>
              <p className="text-xs text-slate-500">
                {activeRanks.length} of {ranks.length} ranks active (toggle DSP on when needed)
              </p>
            </div>
            {isRanksOpen ? (
              <ChevronUp className="ml-1 h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="ml-1 h-4 w-4 text-slate-500" />
            )}
          </button>

          <button
            type="button"
            onClick={openAddRankModal}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5 text-[#0F2744]" />
            <span>{language === 'hi' ? 'नई रैंक जोड़ें' : 'Add Rank'}</span>
          </button>
        </div>

        {isRanksOpen && (
          <div className="border-t border-slate-200">
            {isLoading ? (
              <div className="p-4">
                <TableSkeleton rows={4} columns={4} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
                  <thead className="bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Rank (EN / HI)</th>
                      <th className="px-5 py-3">Code</th>
                      <th className="px-5 py-3">Category</th>
                      <th className="px-5 py-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ranks.map((rank) => (
                      <tr key={rank.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3">
                          <span className="font-medium text-slate-900">
                            {rank.name_en}
                          </span>{' '}
                          <span className="text-xs text-slate-500">
                            ({rank.name_hi})
                          </span>
                        </td>
                        <td className="px-5 py-3">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                            {rank.code}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600">
                          {rank.is_gazetted ? 'Gazetted' : 'Non-Gazetted'}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            disabled={togglingRankId === rank.id}
                            onClick={() => handleToggleRankActive(rank)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                              rank.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                rank.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                            />
                            <span>{rank.is_active ? 'Active' : 'Inactive'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Main Section: Leave Rules Matrix by Active Rank */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={7} />
      ) : activeRanks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-semibold text-slate-900">No active ranks</p>
          <p className="mt-1 text-xs text-slate-500">
            Activate at least one rank above to configure leave rules.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {activeRanks.map((rank) => (
            <section
              key={rank.id}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
            >
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="rounded-md bg-[#0F2744] px-2 py-0.5 font-mono text-xs font-semibold text-white">
                    {rank.code}
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {rank.name_en}
                  </h3>
                  <span className="text-xs text-slate-500">{rank.name_hi}</span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                  <thead className="bg-white text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Leave Type</th>
                      <th className="px-3 py-3">Max Days / App</th>
                      <th className="px-3 py-3">Annual Quota</th>
                      <th className="px-3 py-3">L1 (SHO)</th>
                      <th className="px-3 py-3">L2 (CO)</th>
                      <th className="px-3 py-3">L3 (Addl. SP)</th>
                      <th className="px-3 py-3">L4 (SSP)</th>
                      <th className="px-3 py-3">Active</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {LEAVE_TYPES.map((leaveType) => {
                      const key = ruleKey(rank.id, leaveType);
                      const existing = ruleByKey.get(key);
                      const draft = drafts[key];

                      if (!existing || !draft) {
                        return (
                          <tr key={leaveType} className="hover:bg-slate-50/50">
                            <td className="px-4 py-3 font-semibold text-slate-800">
                              {LEAVE_TYPE_LABELS[leaveType]}
                            </td>
                            <td
                              colSpan={7}
                              className="px-3 py-3 italic text-slate-400"
                            >
                              Not configured for {rank.name_en}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openRuleModal(rank.id, leaveType)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Plus className="h-3 w-3" />
                                <span>Configure</span>
                              </button>
                            </td>
                          </tr>
                        );
                      }

                      const dirty = isRuleDirty(key);
                      const isRowSaving = savingRuleKey === key;
                      const clViolation =
                        leaveType === 'CL' && draft.max_days_per_application > 14;

                      return (
                        <tr
                          key={leaveType}
                          className={dirty ? 'bg-amber-50/40' : 'hover:bg-slate-50/50'}
                        >
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {LEAVE_TYPE_LABELS[leaveType]}
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={1}
                              max={leaveType === 'CL' ? 14 : undefined}
                              value={draft.max_days_per_application}
                              onChange={(e) =>
                                updateDraftField(
                                  key,
                                  'max_days_per_application',
                                  Number(e.target.value)
                                )
                              }
                              className={`w-20 rounded-lg border px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none ${
                                clViolation
                                  ? 'border-red-400 bg-red-50 text-red-700'
                                  : 'border-slate-200 bg-white focus:border-[#0F2744]'
                              }`}
                            />
                            {clViolation && (
                              <p className="mt-0.5 text-[10px] font-medium text-red-600">
                                Max 14
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={1}
                              placeholder="∞"
                              value={draft.annual_quota_days ?? ''}
                              onChange={(e) =>
                                updateDraftField(
                                  key,
                                  'annual_quota_days',
                                  e.target.value.trim() === ''
                                    ? null
                                    : Number(e.target.value)
                                )
                              }
                              title="Blank = Unlimited annual quota"
                              className="w-18 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={0}
                              value={draft.level_1_max_days}
                              onChange={(e) =>
                                updateDraftField(
                                  key,
                                  'level_1_max_days',
                                  Number(e.target.value)
                                )
                              }
                              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={0}
                              value={draft.level_2_max_days}
                              onChange={(e) =>
                                updateDraftField(
                                  key,
                                  'level_2_max_days',
                                  Number(e.target.value)
                                )
                              }
                              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={0}
                              value={draft.level_3_max_days}
                              onChange={(e) =>
                                updateDraftField(
                                  key,
                                  'level_3_max_days',
                                  Number(e.target.value)
                                )
                              }
                              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={0}
                              value={draft.level_4_max_days}
                              onChange={(e) =>
                                updateDraftField(
                                  key,
                                  'level_4_max_days',
                                  Number(e.target.value)
                                )
                              }
                              className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={draft.is_active}
                              onChange={(e) =>
                                updateDraftField(key, 'is_active', e.target.checked)
                              }
                              aria-label={`${rank.name_en} ${leaveType} active`}
                              className="h-4 w-4 rounded border-slate-300 text-[#0F2744] focus:ring-[#0F2744]"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={!dirty || isRowSaving || clViolation}
                                onClick={() => handleInlineSave(rank, leaveType)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                  dirty && !clViolation
                                    ? 'bg-[#0F2744] text-white hover:bg-[#16365C]'
                                    : 'border border-slate-200 bg-white text-slate-400 disabled:opacity-50'
                                }`}
                              >
                                {isRowSaving ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Save className="h-3 w-3" />
                                )}
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openRuleModal(rank.id, leaveType)}
                                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
                                title="Edit in modal"
                              >
                                <Edit2 className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add / Edit Rule Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => !isModalSaving && setIsModalOpen(false)}
        title="Add / Edit Leave Rule"
        subtitle="Set per-application maximum days and authority sanction limits (0 = forward-only)."
      >
        <form onSubmit={handleModalSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Rank
              </label>
              <select
                value={modalRankId}
                onChange={(e) =>
                  handleModalSelectionChange(e.target.value, modalLeaveType)
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                {activeRanks.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name_en} ({r.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Leave Type
              </label>
              <select
                value={modalLeaveType}
                onChange={(e) =>
                  handleModalSelectionChange(modalRankId, e.target.value as LeaveType)
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                {LEAVE_TYPES.map((lt) => (
                  <option key={lt} value={lt}>
                    {LEAVE_TYPE_LABELS[lt]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Max Days Per App{' '}
                {modalLeaveType === 'CL' && (
                  <span className="text-amber-700">(Hard Cap: 14)</span>
                )}
              </label>
              <input
                type="number"
                min={1}
                max={modalLeaveType === 'CL' ? 14 : undefined}
                required
                value={modalMaxDays}
                onChange={(e) => setModalMaxDays(Number(e.target.value))}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              {modalLeaveType === 'CL' && modalMaxDays > 14 && (
                <p className="mt-1 text-xs font-medium text-red-600">
                  Casual Leave (CL) cannot exceed 14 days per application.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Annual Quota (Days / Year)
              </label>
              <input
                type="number"
                min={1}
                value={modalAnnualQuota}
                onChange={(e) => setModalAnnualQuota(e.target.value)}
                placeholder="Blank = Unlimited"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Level 1 (SHO)
              </label>
              <input
                type="number"
                min={0}
                required
                value={modalL1}
                onChange={(e) => setModalL1(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Level 2 (CO)
              </label>
              <input
                type="number"
                min={0}
                required
                value={modalL2}
                onChange={(e) => setModalL2(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Level 3 (Addl. SP)
              </label>
              <input
                type="number"
                min={0}
                required
                value={modalL3}
                onChange={(e) => setModalL3(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Level 4 (SSP)
              </label>
              <input
                type="number"
                min={0}
                required
                value={modalL4}
                onChange={(e) => setModalL4(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <span className="text-sm font-medium text-slate-900">Rule Active</span>
            <input
              type="checkbox"
              checked={modalIsActive}
              onChange={(e) => setModalIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isModalSaving}
              onClick={() => setIsModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isModalSaving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isModalSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Save Rule</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Rank Modal */}
      <Modal
        open={isRankModalOpen}
        onClose={() => !isRankSaving && setIsRankModalOpen(false)}
        title={language === 'hi' ? 'नई पुलिस रैंक जोड़ें' : 'Add Police Rank'}
        subtitle="Create a new rank so it becomes available for leave rules and personnel assignment."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAddRankSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              English Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={rankNameEn}
              onChange={(e) => setRankNameEn(e.target.value)}
              placeholder="e.g. Computer Operator Grade A"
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
              value={rankNameHi}
              onChange={(e) => setRankNameHi(e.target.value)}
              placeholder="e.g. कम्प्यूटर ऑपरेटर ग्रेड ए"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Code <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={rankCode}
              onChange={(e) => setRankCode(e.target.value.toUpperCase())}
              placeholder="e.g. CO_GRADE_A"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900">
              <span>Is Gazetted</span>
              <input
                type="checkbox"
                checked={rankIsGazetted}
                onChange={(e) => setRankIsGazetted(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900">
              <span>Is Active</span>
              <input
                type="checkbox"
                checked={rankIsActive}
                onChange={(e) => setRankIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isRankSaving}
              onClick={() => setIsRankModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isRankSaving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isRankSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'रैंक सहेजें' : 'Save Rank'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
