'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit2,
  Infinity as InfinityIcon,
  Loader2,
  Plus,
  Save,
  Scale,
  Shield,
  Trash2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { DutyCatalogManager } from '@/components/admin/DutyCatalogManager';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { formatDisplayDate, getTodayIstYmd } from '@/lib/leave-schedule';
import {
  DEFAULT_SLA_CONFIG,
  parsePositiveHours,
  parseSlaSettingsRows,
  SLA_QUICK_CHIPS,
  SLA_SETTING_KEYS,
  type SlaBreachAction,
  type SlaConfig,
} from '@/lib/sla';
import type {
  BlackoutEnforcementMode,
  BlackoutPeriod,
  LeaveRule,
  LeaveType,
  Rank,
  Unit,
} from '@/types/database';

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
  blackouts: BlackoutPeriod[];
  units: Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>[];
  slaConfig: SlaConfig;
}> {
  const supabase = createClient();
  const [ranksRes, rulesRes, blackoutRes, unitsRes, settingsRes] = await Promise.all([
    supabase
      .from('ranks')
      .select('*')
      .order('is_gazetted', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase.from('leave_rules').select('*'),
    supabase
      .from('blackout_periods')
      .select('*')
      .order('start_date', { ascending: false }),
    supabase
      .from('units')
      .select('id, name_en, name_hi, unit_type')
      .eq('is_active', true)
      .order('name_en', { ascending: true }),
    supabase
      .from('system_settings')
      .select('key, value')
      .in('key', [
        SLA_SETTING_KEYS.L1_HOURS,
        SLA_SETTING_KEYS.L2_HOURS,
        SLA_SETTING_KEYS.L3_HOURS,
        SLA_SETTING_KEYS.BREACH_ACTION,
      ]),
  ]);

  if (ranksRes.error) throw ranksRes.error;
  if (rulesRes.error) throw rulesRes.error;
  if (blackoutRes.error) throw blackoutRes.error;
  if (unitsRes.error) throw unitsRes.error;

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

  const slaConfig = parseSlaSettingsRows(
    settingsRes.error
      ? null
      : ((settingsRes.data ?? []) as Array<{ key: string; value: string }>)
  );

  return {
    ranks: loadedRanks,
    rules: loadedRules,
    draftMap,
    blackouts: (blackoutRes.data ?? []) as BlackoutPeriod[],
    units: (unitsRes.data ?? []) as Pick<
      Unit,
      'id' | 'name_en' | 'name_hi' | 'unit_type'
    >[],
    slaConfig,
  };
}

export function LeaveRulesManager() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const [ranks, setRanks] = useState<Rank[]>([]);
  const [rules, setRules] = useState<LeaveRule[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RuleDraft>>({});
  const [blackouts, setBlackouts] = useState<BlackoutPeriod[]>([]);
  const [units, setUnits] = useState<
    Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>[]
  >([]);
  const [isBlackoutsOpen, setIsBlackoutsOpen] = useState(true);
  const [isBlackoutModalOpen, setIsBlackoutModalOpen] = useState(false);
  const [bpTitleEn, setBpTitleEn] = useState('');
  const [bpTitleHi, setBpTitleHi] = useState('');
  const [bpUnitId, setBpUnitId] = useState('');
  const [bpStartDate, setBpStartDate] = useState(() => getTodayIstYmd());
  const [bpEndDate, setBpEndDate] = useState(() => getTodayIstYmd());
  const [bpMode, setBpMode] = useState<BlackoutEnforcementMode>('BLOCK_NON_MEDICAL');
  const [bpReason, setBpReason] = useState('');
  const [isSavingBlackout, setIsSavingBlackout] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRanksOpen, setIsRanksOpen] = useState(true);
  const [togglingRankId, setTogglingRankId] = useState<string | null>(null);
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);

  // Configurable SLA Rules (L1, L2, L3 ONLY; L4 SSP strictly Unlimited)
  const [savedSla, setSavedSla] = useState<SlaConfig>(DEFAULT_SLA_CONFIG);
  const [slaL1Hours, setSlaL1Hours] = useState<number>(DEFAULT_SLA_CONFIG.l1Hours);
  const [slaL2Hours, setSlaL2Hours] = useState<number>(DEFAULT_SLA_CONFIG.l2Hours);
  const [slaL3Hours, setSlaL3Hours] = useState<number>(DEFAULT_SLA_CONFIG.l3Hours);
  const [slaBreachAction, setSlaBreachAction] = useState<SlaBreachAction>(
    DEFAULT_SLA_CONFIG.breachAction
  );
  const [isSavingSla, setIsSavingSla] = useState(false);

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
      setBlackouts(data.blackouts);
      setUnits(data.units);
      setSavedSla(data.slaConfig);
      setSlaL1Hours(data.slaConfig.l1Hours);
      setSlaL2Hours(data.slaConfig.l2Hours);
      setSlaL3Hours(data.slaConfig.l3Hours);
      setSlaBreachAction(data.slaConfig.breachAction);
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
          setBlackouts(data.blackouts);
          setUnits(data.units);
          setSavedSla(data.slaConfig);
          setSlaL1Hours(data.slaConfig.l1Hours);
          setSlaL2Hours(data.slaConfig.l2Hours);
          setSlaL3Hours(data.slaConfig.l3Hours);
          setSlaBreachAction(data.slaConfig.breachAction);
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

  async function handleSaveSlaSettings() {
    if (
      !Number.isInteger(slaL1Hours) ||
      slaL1Hours < 1 ||
      !Number.isInteger(slaL2Hours) ||
      slaL2Hours < 1 ||
      !Number.isInteger(slaL3Hours) ||
      slaL3Hours < 1
    ) {
      toast.error(
        language === 'hi' ? 'अमान्य समय सीमा' : 'Invalid SLA Hours',
        language === 'hi'
          ? 'स्तर 1, 2 और 3 के लिए कम से कम 1 घंटा (पूर्णांक) दर्ज करें।'
          : 'Please enter positive whole hours (at least 1h) for Level 1, Level 2, and Level 3.'
      );
      return;
    }

    const cleanL1 = parsePositiveHours(slaL1Hours, 24);
    const cleanL2 = parsePositiveHours(slaL2Hours, 24);
    const cleanL3 = parsePositiveHours(slaL3Hours, 24);

    setIsSavingSla(true);
    try {
      const supabase = createClient();
      const nowIso = new Date().toISOString();
      const payload = [
        {
          key: SLA_SETTING_KEYS.L1_HOURS,
          value: String(cleanL1),
          description: 'Level 1 (SHO / Branch Incharge) pending approval time limit in hours',
          updated_at: nowIso,
          updated_by: profile?.id ?? null,
        },
        {
          key: SLA_SETTING_KEYS.L2_HOURS,
          value: String(cleanL2),
          description: 'Level 2 (CO) pending approval time limit in hours',
          updated_at: nowIso,
          updated_by: profile?.id ?? null,
        },
        {
          key: SLA_SETTING_KEYS.L3_HOURS,
          value: String(cleanL3),
          description: 'Level 3 (Addl. SP) pending approval time limit in hours',
          updated_at: nowIso,
          updated_by: profile?.id ?? null,
        },
        {
          key: SLA_SETTING_KEYS.BREACH_ACTION,
          value: slaBreachAction,
          description:
            'SLA breach action: ALERT_ONLY or AUTO_ESCALATE (L4 SSP always unlimited)',
          updated_at: nowIso,
          updated_by: profile?.id ?? null,
        },
      ];

      const { error } = await supabase
        .from('system_settings')
        .upsert(payload, { onConflict: 'key' });

      if (error) throw error;

      const nextConfig: SlaConfig = {
        l1Hours: cleanL1,
        l2Hours: cleanL2,
        l3Hours: cleanL3,
        breachAction: slaBreachAction,
      };
      setSavedSla(nextConfig);
      setSlaL1Hours(cleanL1);
      setSlaL2Hours(cleanL2);
      setSlaL3Hours(cleanL3);

      toast.success(
        language === 'hi' ? 'SLA नियम सुरक्षित किए गए' : 'SLA Rules Saved',
        language === 'hi'
          ? `L1: ${cleanL1}घं · L2: ${cleanL2}घं · L3: ${cleanL3}घं · L4 SSP: असीमित`
          : `L1: ${cleanL1}h · L2: ${cleanL2}h · L3: ${cleanL3}h · L4 SSP: Unlimited`
      );
    } catch (err) {
      toast.error(
        language === 'hi' ? 'SLA नियम सुरक्षित करने में त्रुटि' : 'Failed to save SLA rules',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingSla(false);
    }
  }

  const isSlaDirty =
    slaL1Hours !== savedSla.l1Hours ||
    slaL2Hours !== savedSla.l2Hours ||
    slaL3Hours !== savedSla.l3Hours ||
    slaBreachAction !== savedSla.breachAction;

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

  async function handleSaveBlackout(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bpTitleEn.trim() || !bpStartDate || !bpEndDate) return;
    if (bpEndDate < bpStartDate) {
      toast.error('Invalid date range', 'End date must be on or after start date.');
      return;
    }

    setIsSavingBlackout(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('blackout_periods').insert({
        title_en: bpTitleEn.trim(),
        title_hi: bpTitleHi.trim() || bpTitleEn.trim(),
        unit_id: bpUnitId || null,
        start_date: bpStartDate,
        end_date: bpEndDate,
        enforcement_mode: bpMode,
        reason: bpReason.trim() || null,
        created_by: profile?.id ?? null,
      });
      if (error) throw error;

      toast.success(
        language === 'hi'
          ? 'अवकाश प्रतिबंध अवधि जोड़ी गई'
          : 'Blackout / Alert Period Created'
      );
      setIsBlackoutModalOpen(false);
      setBpTitleEn('');
      setBpTitleHi('');
      setBpUnitId('');
      setBpReason('');
      await loadData();
    } catch (err) {
      toast.error(
        'Failed to create blackout period',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingBlackout(false);
    }
  }

  async function handleToggleBlackout(bp: BlackoutPeriod) {
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('blackout_periods')
        .update({ is_active: !bp.is_active })
        .eq('id', bp.id);
      if (error) throw error;
      setBlackouts((prev) =>
        prev.map((item) =>
          item.id === bp.id ? { ...item, is_active: !bp.is_active } : item
        )
      );
    } catch (err) {
      toast.error(
        'Update failed',
        err instanceof Error ? err.message : 'Unable to update blackout period.'
      );
    }
  }

  async function handleDeleteBlackout(bpId: string) {
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('blackout_periods')
        .delete()
        .eq('id', bpId);
      if (error) throw error;
      setBlackouts((prev) => prev.filter((item) => item.id !== bpId));
      toast.success(language === 'hi' ? 'अवधि हटाई गई' : 'Blackout period removed');
    } catch (err) {
      toast.error(
        'Delete failed',
        err instanceof Error ? err.message : 'Unable to delete blackout period.'
      );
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

      {/* Approval Time Limit (SLA) Rules Card — Strictly L1, L2, L3 ONLY; L4 SSP Unlimited */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#0F2744]/15 bg-[#0F2744]/5 text-[#0F2744]">
              <Clock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'निस्तारण समय-सीमा (SLA) नियम'
                  : 'Approval Time Limit (SLA) Rules'}
              </h2>
              <p className="text-xs text-slate-500">
                {language === 'hi'
                  ? 'स्तर 1, 2 और 3 अधिकारियों के लिए लंबित समय-सीमा तय करें (SSP स्तर असीमित रहेगा)'
                  : 'Configure pending action time limits for Levels 1–3 only (Level 4 SSP has Unlimited Time)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveSlaSettings}
            disabled={isSavingSla || !isSlaDirty}
            className={`inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-xs font-semibold shadow-2xs transition-colors sm:h-9 sm:min-h-0 ${
              isSlaDirty
                ? 'bg-[#0F2744] text-white hover:bg-[#16365C]'
                : 'border border-slate-200 bg-slate-100 text-slate-400 disabled:opacity-60'
            }`}
          >
            {isSavingSla ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>{language === 'hi' ? 'SLA नियम सेव करें' : 'Save SLA Rules'}</span>
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid gap-3 lg:grid-cols-4">
            {[
              {
                level: 1,
                titleEn: 'Level 1 (SHO / Branch Incharge)',
                titleHi: 'स्तर 1 (SHO / शाखा प्रभारी)',
                value: slaL1Hours,
                setter: setSlaL1Hours,
              },
              {
                level: 2,
                titleEn: 'Level 2 (CO)',
                titleHi: 'स्तर 2 (क्षेत्राधिकारी / CO)',
                value: slaL2Hours,
                setter: setSlaL2Hours,
              },
              {
                level: 3,
                titleEn: 'Level 3 (Addl. SP)',
                titleHi: 'स्तर 3 (अपर पुलिस अधीक्षक / Addl. SP)',
                value: slaL3Hours,
                setter: setSlaL3Hours,
              },
            ].map((item) => (
              <div
                key={item.level}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
              >
                <div>
                  <span className="inline-flex rounded-md border border-[#0F2744]/15 bg-white px-2 py-0.5 text-[10px] font-bold text-[#0F2744]">
                    L{item.level}
                  </span>
                  <p className="mt-1.5 text-xs font-semibold text-slate-900">
                    {language === 'hi' ? item.titleHi : item.titleEn}
                  </p>
                </div>

                <div className="mt-3 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={item.value || ''}
                      onChange={(e) => item.setter(Number(e.target.value))}
                      aria-label={item.titleEn}
                      className="min-h-[38px] w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 focus:border-[#0F2744] focus:outline-none"
                    />
                    <span className="text-xs font-medium text-slate-600">
                      {language === 'hi' ? 'घंटे (Hours)' : 'hours'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {SLA_QUICK_CHIPS.map((hrs) => {
                      const active = item.value === hrs;
                      return (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() => item.setter(hrs)}
                          className={`inline-flex min-h-[30px] min-w-[40px] items-center justify-center rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                            active
                              ? 'border-[#0F2744] bg-[#0F2744] text-white'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                          }`}
                        >
                          {hrs}h
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}

            {/* Level 4 (SSP) Read-Only Unlimited Card */}
            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-100/70 p-3.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    L4
                  </span>
                  <InfinityIcon className="h-4 w-4 text-slate-500" />
                </div>
                <p className="mt-1.5 text-xs font-semibold text-slate-900">
                  {language === 'hi' ? 'स्तर 4 (वरिष्ठ पुलिस अधीक्षक / SSP)' : 'Level 4 (SSP)'}
                </p>
              </div>

              <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                <p className="text-xs font-bold text-slate-800">
                  Unlimited (No Time Limit / कोई समय-सीमा नहीं)
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'SSP डेस्क पर लंबित फ़ाइलें कभी भी अतिदेय या स्वतः एस्केलेट नहीं होतीं।'
                    : 'Files at SSP Desk are never marked overdue or auto-escalated.'}
                </p>
              </div>
            </div>
          </div>

          {/* Breach Action Toggle */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <p className="text-xs font-semibold text-slate-900">
              {language === 'hi'
                ? 'समय-सीमा (SLA) पूर्ण होने पर कार्रवाई'
                : 'Action When L1 / L2 / L3 SLA Exceeded'}
            </p>
            <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSlaBreachAction('ALERT_ONLY')}
                className={`rounded-xl border p-3 text-left transition-all ${
                  slaBreachAction === 'ALERT_ONLY'
                    ? 'border-[#0F2744] bg-white ring-2 ring-[#0F2744]/15'
                    : 'border-slate-200 bg-white/70 hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">
                  {language === 'hi'
                    ? 'केवल अलर्ट और हाइलाइट दिखाएं (Alert Only)'
                    : 'Alert & Highlight Overdue Only'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'फ़ाइल उसी अधिकारी के पास रहेगी और लाल ओवरड्यू बैज के साथ दिखेगी।'
                    : 'Keep file on current officer desk and highlight with red Overdue SLA badge.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSlaBreachAction('AUTO_ESCALATE')}
                className={`rounded-xl border p-3 text-left transition-all ${
                  slaBreachAction === 'AUTO_ESCALATE'
                    ? 'border-[#0F2744] bg-white ring-2 ring-[#0F2744]/15'
                    : 'border-slate-200 bg-white/70 hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">
                  {language === 'hi'
                    ? 'अगले स्तर पर स्वतः एस्केलेट करें (L1→L2, L2→L3, L3→L4)'
                    : 'Auto-Escalate to Next Level (L1→L2, L2→L3, L3→L4 if required)'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'केवल सक्रिय भविष्य/आज की तिथियों वाले आवेदन अगले स्तर पर बढ़ेंगे; SSP स्तर असीमित रहेगा।'
                    : 'Automatically advances pending active-date files to the next seat; never escalates L4 SSP.'}
                </p>
              </button>
            </div>

            <p className="mt-2.5 text-[11px] text-slate-500">
              {language === 'hi'
                ? 'नोट: मध्यरात्रि स्वतः निरस्तीकरण (Midnight Auto-Expiry) नियम पूर्ववत प्रभावी रहेगा — प्रस्थान तिथि निकलने पर किसी भी स्तर (L1–L4) का लंबित आवेदन स्वतः निरस्त (EXPIRED) हो जाएगा।'
                : 'Note: Midnight Auto-Expiry strictly takes priority — if a leave start date passes without approval/departure at any level (L1–L4), the application expires automatically at midnight.'}
            </p>
          </div>
        </div>
      </section>

      {/* Collapsible Festival / VVIP Blackout Periods Section */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <button
            type="button"
            onClick={() => setIsBlackoutsOpen((prev) => !prev)}
            className="flex flex-1 items-center gap-3 text-left transition-opacity hover:opacity-80"
          >
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'त्योहार / VVIP अवकाश प्रतिबंध अवधि (Blackout Periods)'
                  : 'Festival / VVIP Blackout & High-Alert Periods'}
              </h2>
              <p className="text-xs text-slate-500">
                {language === 'hi'
                  ? 'मेले, पर्व या विशेष ड्यूटी के दौरान गैर-मेडिकल अवकाश प्रतिबंधित या सचेत करें'
                  : 'Restrict non-medical leaves or show high-alert duty notices for district/unit dates'}
              </p>
            </div>
            {isBlackoutsOpen ? (
              <ChevronUp className="ml-1 h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="ml-1 h-4 w-4 text-slate-500" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsBlackoutModalOpen(true)}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 shadow-2xs transition-colors hover:bg-amber-100 sm:h-9 sm:min-h-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>
              {language === 'hi' ? 'प्रतिबंध अवधि जोड़ें' : 'Add Blackout Period'}
            </span>
          </button>
        </div>

        {isBlackoutsOpen && (
          <div className="border-t border-slate-200">
            {blackouts.length === 0 ? (
              <p className="px-5 py-6 text-center text-xs text-slate-500">
                {language === 'hi'
                  ? 'अभी कोई सक्रिय त्योहार / VVIP अवकाश प्रतिबंध निर्धारित नहीं है।'
                  : 'No festival or VVIP blackout periods configured.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {blackouts.map((bp) => {
                  const targetUnit = bp.unit_id
                    ? units.find((u) => u.id === bp.unit_id)
                    : null;
                  return (
                    <div
                      key={bp.id}
                      className="flex flex-col gap-2 px-5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {language === 'hi' ? bp.title_hi : bp.title_en}
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                              bp.enforcement_mode === 'BLOCK_NON_MEDICAL'
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : 'border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                          >
                            {bp.enforcement_mode === 'BLOCK_NON_MEDICAL'
                              ? 'BLOCK NON-MEDICAL'
                              : 'WARNING ONLY'}
                          </span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                            {targetUnit
                              ? language === 'hi'
                                ? targetUnit.name_hi
                                : targetUnit.name_en
                              : language === 'hi'
                                ? 'संपूर्ण जनपद (All Units)'
                                : 'District-Wide (All Units)'}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          {formatDisplayDate(bp.start_date, language)} –{' '}
                          {formatDisplayDate(bp.end_date, language)}
                          {bp.reason ? ` · ${bp.reason}` : ''}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleBlackout(bp)}
                          className={`inline-flex h-8 items-center justify-center whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-semibold ${
                            bp.is_active
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-100 text-slate-500'
                          }`}
                        >
                          {bp.is_active ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const ok = window.confirm(
                              language === 'hi'
                                ? `क्या आप ब्लैकआउट अवधि "${bp.title_hi || bp.title_en}" को हटाना चाहते हैं?`
                                : `Delete blackout period "${bp.title_en}"?`
                            );
                            if (ok) void handleDeleteBlackout(bp.id);
                          }}
                          aria-label={
                            language === 'hi'
                              ? 'ब्लैकआउट अवधि हटाएं'
                              : 'Delete blackout period'
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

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
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0"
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
              <>
                <div className="divide-y divide-slate-100 md:hidden">
                  {ranks.map((rank) => (
                    <div
                      key={rank.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {rank.name_en}{' '}
                          <span className="font-normal text-slate-500">
                            ({rank.name_hi})
                          </span>
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                            {rank.code}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {rank.is_gazetted ? 'Gazetted' : 'Non-Gazetted'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={togglingRankId === rank.id}
                        onClick={() => handleToggleRankActive(rank)}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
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
                    </div>
                  ))}
                </div>

                <div className="hidden overflow-x-auto md:block">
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
              </>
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

              {/* Mobile Leave Rules Cards (< 768px) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {LEAVE_TYPES.map((leaveType) => {
                  const key = ruleKey(rank.id, leaveType);
                  const existing = ruleByKey.get(key);
                  const draft = drafts[key];
                  return (
                    <div
                      key={leaveType}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">{leaveType}</p>
                        {existing && draft ? (
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            Max {draft.max_days_per_application}d · Quota{' '}
                            {draft.annual_quota_days ?? '∞'} · L1:{draft.level_1_max_days}d · L2:
                            {draft.level_2_max_days}d · L3:{draft.level_3_max_days}d ·{' '}
                            {draft.is_active ? 'Active' : 'Off'}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Not configured
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => openRuleModal(rank.id, leaveType)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                      >
                        <Edit2 className="h-3 w-3" />
                        <span>{existing ? 'Edit' : 'Add'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="hidden overflow-x-auto md:block">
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
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openRuleModal(rank.id, leaveType)}
                                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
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
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                disabled={!dirty || isRowSaving || clViolation}
                                onClick={() => handleInlineSave(rank, leaveType)}
                                className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors ${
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
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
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

      {/* Extensible Master Catalog: Station Duty Posts & External Duty Types */}
      <DutyCatalogManager />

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

      {/* Add Blackout Period Modal */}
      <Modal
        open={isBlackoutModalOpen}
        onClose={() => !isSavingBlackout && setIsBlackoutModalOpen(false)}
        title={
          language === 'hi'
            ? 'त्योहार / VVIP अवकाश प्रतिबंध जोड़ें'
            : 'Add Blackout / High-Alert Period'
        }
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveBlackout} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Title (English) <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={bpTitleEn}
                onChange={(e) => setBpTitleEn(e.target.value)}
                placeholder="e.g. Deepotsav Mela Duty"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Title (Hindi)
              </label>
              <input
                type="text"
                value={bpTitleHi}
                onChange={(e) => setBpTitleHi(e.target.value)}
                placeholder="उदा. दीपोत्सव मेला ड्यूटी"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Start Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                required
                value={bpStartDate}
                onChange={(e) => setBpStartDate(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                End Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                required
                min={bpStartDate}
                value={bpEndDate}
                onChange={(e) => setBpEndDate(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Scope (District / Unit)
              </label>
              <select
                value={bpUnitId}
                onChange={(e) => setBpUnitId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="">District-Wide (All Units)</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name_en} ({u.unit_type})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                Enforcement Mode
              </label>
              <select
                value={bpMode}
                onChange={(e) =>
                  setBpMode(e.target.value as BlackoutEnforcementMode)
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                <option value="BLOCK_NON_MEDICAL">
                  Block Non-Medical Leaves (Medical Only)
                </option>
                <option value="WARN">Warning Advisory Only</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              Order Reference / Remarks
            </label>
            <input
              type="text"
              value={bpReason}
              onChange={(e) => setBpReason(e.target.value)}
              placeholder="e.g. SSP Order No. 142/2026"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSavingBlackout}
              onClick={() => setIsBlackoutModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingBlackout}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isSavingBlackout && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Save Period</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
