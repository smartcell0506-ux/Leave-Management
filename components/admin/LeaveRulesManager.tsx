'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit2,
  Infinity as InfinityIcon,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Scale,
  Shield,
  Trash2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { recordAdminAuditLog } from '@/lib/admin/audit-log-client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { DutyCatalogManager } from '@/components/admin/DutyCatalogManager';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { formatDisplayDate, getTodayIstYmd } from '@/lib/leave-schedule';
import { getUnitTypeLabel } from '@/lib/unit-types';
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

const LEAVE_TYPES: LeaveType[] = ['CL', 'EL'];

const LEAVE_TYPE_LABELS: Record<LeaveType, { en: string; hi: string }> = {
  CL: { en: 'Casual Leave (CL)', hi: 'आकस्मिक अवकाश (CL)' },
  EL: { en: 'Earned Leave (EL)', hi: 'उपार्जित अवकाश (EL)' },
  CCL: { en: 'Child Care Leave (CCL)', hi: 'बाल देखभाल अवकाश (CCL)' },
  MEDICAL: { en: 'Medical Leave', hi: 'चिकित्सा अवकाश' },
};

type RulesSectionTab = 'RULES' | 'SLA' | 'BLACKOUT' | 'RANKS' | 'CATALOG' | 'ALL';

function getReadableError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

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
  units: Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type' | 'is_active'>[];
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
      .select('id, name_en, name_hi, unit_type, is_active')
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
  if (settingsRes.error) throw settingsRes.error;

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
    (settingsRes.data ?? []) as Array<{ key: string; value: string }>
  );

  return {
    ranks: loadedRanks,
    rules: loadedRules,
    draftMap,
    blackouts: (blackoutRes.data ?? []) as BlackoutPeriod[],
    units: (unitsRes.data ?? []) as Pick<
      Unit,
      'id' | 'name_en' | 'name_hi' | 'unit_type' | 'is_active'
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
    Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type' | 'is_active'>[]
  >([]);
  const [sectionTab, setSectionTab] = useState<RulesSectionTab>('RULES');
  const [rankFilterId, setRankFilterId] = useState<string>('ALL');
  const [isBlackoutsOpen, setIsBlackoutsOpen] = useState(true);
  const [isBlackoutModalOpen, setIsBlackoutModalOpen] = useState(false);
  const [editingBlackoutId, setEditingBlackoutId] = useState<string | null>(null);
  const [deleteBlackoutTarget, setDeleteBlackoutTarget] = useState<BlackoutPeriod | null>(null);
  const [togglingBlackoutId, setTogglingBlackoutId] = useState<string | null>(null);
  const [deletingBlackoutId, setDeletingBlackoutId] = useState<string | null>(null);
  const [bpTitleEn, setBpTitleEn] = useState('');
  const [bpTitleHi, setBpTitleHi] = useState('');
  const [bpUnitId, setBpUnitId] = useState('');
  const [bpStartDate, setBpStartDate] = useState(() => getTodayIstYmd());
  const [bpEndDate, setBpEndDate] = useState(() => getTodayIstYmd());
  const [bpMode, setBpMode] = useState<BlackoutEnforcementMode>('BLOCK_NON_MEDICAL');
  const [bpReason, setBpReason] = useState('');
  const [isSavingBlackout, setIsSavingBlackout] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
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

  // Add / Edit Rank Modal
  const [isRankModalOpen, setIsRankModalOpen] = useState(false);
  const [editingRankId, setEditingRankId] = useState<string | null>(null);
  const [rankNameEn, setRankNameEn] = useState('');
  const [rankNameHi, setRankNameHi] = useState('');
  const [rankCode, setRankCode] = useState('');
  const [rankIsGazetted, setRankIsGazetted] = useState(false);
  const [rankIsMinisterial, setRankIsMinisterial] = useState(false);
  const [rankIsActive, setRankIsActive] = useState(true);
  const [isRankSaving, setIsRankSaving] = useState(false);

  const loadData = useCallback(
    async (manual = false) => {
      if (manual) setIsRefreshing(true);
      try {
        const data = await fetchRulesAndRanks();
        setLoadError(null);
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
        if (manual) {
          toast.success(
            language === 'hi' ? 'अवकाश नियम अपडेट हुए' : 'Leave rules refreshed'
          );
        }
      } catch (err) {
        const msg = getReadableError(err, 'Please try again.');
        setLoadError(msg);
        toast.error('Failed to load leave rules', msg);
      } finally {
        setIsLoading(false);
        if (manual) setIsRefreshing(false);
      }
    },
    [language, toast]
  );

  useEffect(() => {
    let cancelled = false;
    fetchRulesAndRanks()
      .then((data) => {
        if (!cancelled) {
          setLoadError(null);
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
          const msg = getReadableError(err, 'Please try again.');
          setLoadError(msg);
          toast.error('Failed to load leave rules', msg);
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
  const visibleMatrixRanks = useMemo(
    () =>
      rankFilterId === 'ALL'
        ? activeRanks
        : activeRanks.filter((r) => r.id === rankFilterId),
    [activeRanks, rankFilterId]
  );
  const activeUnitsForSelect = useMemo(
    () => units.filter((u) => u.is_active),
    [units]
  );
  const todayIstYmd = getTodayIstYmd();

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
    if (
      draft.annual_quota_days !== null &&
      draft.max_days_per_application > draft.annual_quota_days
    ) {
      return 'Max days per application cannot exceed Annual Quota.';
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
    if (levels.some((v) => v > draft.max_days_per_application)) {
      return 'Any level approval limit (L1–L4) cannot exceed Max Days Per App.';
    }
    if (leaveType === 'CL' && levels.some((v) => v > 14)) {
      return 'Casual Leave (CL) approval limits (L1–L4) cannot exceed 14 days.';
    }
    const positiveLevels = levels.filter((v) => v > 0);
    for (let i = 1; i < positiveLevels.length; i += 1) {
      if (positiveLevels[i] < positiveLevels[i - 1]) {
        return 'Non-zero approval limits must not decrease from L1 toward L4.';
      }
    }
    return null;
  }

  const slaInvalid =
    !Number.isInteger(slaL1Hours) ||
    slaL1Hours < 1 ||
    slaL1Hours > 720 ||
    !Number.isInteger(slaL2Hours) ||
    slaL2Hours < 1 ||
    slaL2Hours > 720 ||
    !Number.isInteger(slaL3Hours) ||
    slaL3Hours < 1 ||
    slaL3Hours > 720;

  async function handleSaveSlaSettings() {
    if (slaInvalid) {
      toast.error(
        language === 'hi' ? 'अमान्य समय सीमा' : 'Invalid SLA Hours',
        language === 'hi'
          ? 'स्तर 1, 2 और 3 के लिए 1 से 720 घंटे (पूर्णांक) के बीच दर्ज करें।'
          : 'Enter whole hours between 1h and 720h for Level 1, Level 2, and Level 3.'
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

      void recordAdminAuditLog({
        actionType: 'SLA_SETTINGS_UPDATED',
        entityType: 'LEAVE_RULE',
        targetLabel: 'SLA Rules',
        details: `L1=${cleanL1}h, L2=${cleanL2}h, L3=${cleanL3}h, Action=${slaBreachAction}`,
      });

      toast.success(
        language === 'hi' ? 'SLA नियम सुरक्षित किए गए' : 'SLA Rules Saved',
        language === 'hi'
          ? `L1: ${cleanL1}घं · L2: ${cleanL2}घं · L3: ${cleanL3}घं · L4 SSP: असीमित`
          : `L1: ${cleanL1}h · L2: ${cleanL2}h · L3: ${cleanL3}h · L4 SSP: Unlimited`
      );
    } catch (err) {
      toast.error(
        language === 'hi' ? 'SLA नियम सुरक्षित करने में त्रुटि' : 'Failed to save SLA rules',
        getReadableError(err, 'Please try again.')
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
      const { data: savedRow, error } = await supabase
        .from('leave_rules')
        .upsert(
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
        )
        .select('*')
        .single();
      if (error) throw error;

      if (savedRow) {
        const typedRow = savedRow as LeaveRule;
        setRules((prev) => {
          const exists = prev.some(
            (r) => r.rank_id === rank.id && r.leave_type === leaveType
          );
          return exists
            ? prev.map((r) =>
                r.rank_id === rank.id && r.leave_type === leaveType ? typedRow : r
              )
            : [...prev, typedRow];
        });
      }

      toast.success(
        language === 'hi' ? 'नियम सहेजा गया' : 'Rule saved',
        `${language === 'hi' ? rank.name_hi : rank.name_en} — ${leaveType}`
      );
    } catch (err) {
      toast.error(
        'Failed to save rule',
        getReadableError(err, 'Please check constraints and try again.')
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
      const targetRank = ranks.find((r) => r.id === targetRankId);
      const isUrdu =
        targetRank?.code.toUpperCase() === 'URDU_ANU' ||
        targetRank?.name_en.toLowerCase().replace(/\s+/g, '') === 'urduanuvadak';
      setModalMaxDays(targetType === 'CL' ? 14 : 30);
      setModalAnnualQuota(
        targetType === 'CL' ? (isUrdu ? '14' : '30') : targetRank?.is_gazetted ? '' : '30'
      );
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
    } else {
      const targetRank = ranks.find((r) => r.id === nextRankId);
      const isUrdu =
        targetRank?.code.toUpperCase() === 'URDU_ANU' ||
        targetRank?.name_en.toLowerCase().replace(/\s+/g, '') === 'urduanuvadak';
      setModalMaxDays(nextType === 'CL' ? 14 : 30);
      setModalAnnualQuota(
        nextType === 'CL' ? (isUrdu ? '14' : '30') : targetRank?.is_gazetted ? '' : '30'
      );
      setModalL1(nextType === 'CL' ? 3 : 0);
      setModalL2(nextType === 'CL' ? 7 : 0);
      setModalL3(nextType === 'CL' ? 14 : 15);
      setModalL4(nextType === 'CL' ? 14 : 30);
      setModalIsActive(true);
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
      const { data: savedRow, error } = await supabase
        .from('leave_rules')
        .upsert(
          {
            rank_id: modalRankId,
            leave_type: modalLeaveType,
            ...payload,
          },
          { onConflict: 'rank_id,leave_type' }
        )
        .select('*')
        .single();
      if (error) throw error;

      if (savedRow) {
        const typedRow = savedRow as LeaveRule;
        const k = ruleKey(modalRankId, modalLeaveType);
        setRules((prev) => {
          const exists = prev.some(
            (r) => r.rank_id === modalRankId && r.leave_type === modalLeaveType
          );
          return exists
            ? prev.map((r) =>
                r.rank_id === modalRankId && r.leave_type === modalLeaveType
                  ? typedRow
                  : r
              )
            : [...prev, typedRow];
        });
        setDrafts((prev) => ({
          ...prev,
          [k]: payload,
        }));
      }

      toast.success('Leave rule saved', `${modalLeaveType} rule updated successfully.`);
      setIsModalOpen(false);
    } catch (err) {
      toast.error(
        'Failed to save rule',
        getReadableError(err, 'Please try again.')
      );
    } finally {
      setIsModalSaving(false);
    }
  }

  function openAddRankModal() {
    setEditingRankId(null);
    setRankNameEn('');
    setRankNameHi('');
    setRankCode('');
    setRankIsGazetted(false);
    setRankIsMinisterial(false);
    setRankIsActive(true);
    setIsRankModalOpen(true);
  }

  function openEditRankModal(rank: Rank) {
    setEditingRankId(rank.id);
    setRankNameEn(rank.name_en);
    setRankNameHi(rank.name_hi);
    setRankCode(rank.code);
    setRankIsGazetted(rank.is_gazetted);
    setRankIsMinisterial(Boolean(rank.is_ministerial));
    setRankIsActive(rank.is_active);
    setIsRankModalOpen(true);
  }

  async function handleSaveRankSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedEn = rankNameEn.trim();
    const trimmedHi = rankNameHi.trim();
    const normalizedCode = rankCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');

    if (!trimmedEn || !trimmedHi || !normalizedCode) {
      toast.error(
        'Validation error',
        'English Name, Hindi Name, and valid Code are required.'
      );
      return;
    }

    setIsRankSaving(true);
    try {
      const supabase = createClient();
      if (editingRankId) {
        const { data: updated, error } = await supabase
          .from('ranks')
          .update({
            name_en: trimmedEn,
            name_hi: trimmedHi,
            code: normalizedCode,
            is_gazetted: rankIsGazetted,
            is_ministerial: rankIsMinisterial,
            is_active: rankIsActive,
          })
          .eq('id', editingRankId)
          .select('*')
          .single();
        if (error) throw error;
        if (updated) {
          const typed = updated as Rank;
          setRanks((prev) => prev.map((r) => (r.id === editingRankId ? typed : r)));
        }
        toast.success(
          language === 'hi' ? 'रैंक अपडेट हो गई' : 'Rank updated',
          `${trimmedEn} (${normalizedCode})`
        );
      } else {
        const { data: inserted, error } = await supabase
          .from('ranks')
          .insert({
            name_en: trimmedEn,
            name_hi: trimmedHi,
            code: normalizedCode,
            is_gazetted: rankIsGazetted,
            is_ministerial: rankIsMinisterial,
            is_active: rankIsActive,
          })
          .select('*')
          .single();
        if (error) throw error;
        if (inserted) {
          const newRank = inserted as Rank;
          setRanks((prev) => [...prev, newRank]);
          const isUrduNewRank =
            newRank.code.toUpperCase() === 'URDU_ANU' ||
            newRank.name_en.toLowerCase().replace(/\s+/g, '') === 'urduanuvadak';
          const defaultSeedRows = [
            {
              rank_id: newRank.id,
              leave_type: 'CL' as LeaveType,
              max_days_per_application: 14,
              level_1_max_days: 3,
              level_2_max_days: 7,
              level_3_max_days: 14,
              level_4_max_days: 14,
              annual_quota_days: isUrduNewRank ? 14 : 30,
              is_active: true,
            },
            {
              rank_id: newRank.id,
              leave_type: 'EL' as LeaveType,
              max_days_per_application: 30,
              level_1_max_days: newRank.is_gazetted ? 3 : 0,
              level_2_max_days: newRank.is_gazetted ? 7 : 15,
              level_3_max_days: 15,
              level_4_max_days: 30,
              annual_quota_days: newRank.is_gazetted ? null : 30,
              is_active: true,
            },
          ];
          const { data: seededRules } = await supabase
            .from('leave_rules')
            .upsert(defaultSeedRows, { onConflict: 'rank_id,leave_type' })
            .select('*');
          if (seededRules && seededRules.length > 0) {
            const typedSeeded = seededRules as LeaveRule[];
            setRules((prev) => [...prev, ...typedSeeded]);
            setDrafts((prev) => {
              const next = { ...prev };
              typedSeeded.forEach((sr) => {
                next[ruleKey(sr.rank_id, sr.leave_type)] = {
                  max_days_per_application: sr.max_days_per_application,
                  annual_quota_days: sr.annual_quota_days ?? null,
                  level_1_max_days: sr.level_1_max_days,
                  level_2_max_days: sr.level_2_max_days,
                  level_3_max_days: sr.level_3_max_days,
                  level_4_max_days: sr.level_4_max_days,
                  is_active: sr.is_active,
                };
              });
              return next;
            });
          }
        }
        toast.success(
          language === 'hi' ? 'नई रैंक जोड़ी गई' : 'Rank created',
          `${trimmedEn} (${normalizedCode}) added.`
        );
      }
      setIsRankModalOpen(false);
      setIsRanksOpen(true);
    } catch (err) {
      const msg = getReadableError(err, 'Please try again.');
      toast.error(
        editingRankId ? 'Failed to update rank' : 'Failed to add rank',
        msg.toLowerCase().includes('duplicate') || msg.includes('23505')
          ? `Rank code "${normalizedCode}" already exists.`
          : msg
      );
    } finally {
      setIsRankSaving(false);
    }
  }

  function openBlackoutModal(existing?: BlackoutPeriod) {
    if (existing) {
      setEditingBlackoutId(existing.id);
      setBpTitleEn(existing.title_en);
      setBpTitleHi(existing.title_hi);
      setBpUnitId(existing.unit_id ?? '');
      setBpStartDate(existing.start_date);
      setBpEndDate(existing.end_date);
      setBpMode(existing.enforcement_mode);
      setBpReason(existing.reason ?? '');
    } else {
      const today = getTodayIstYmd();
      setEditingBlackoutId(null);
      setBpTitleEn('');
      setBpTitleHi('');
      setBpUnitId('');
      setBpStartDate(today);
      setBpEndDate(today);
      setBpMode('BLOCK_NON_MEDICAL');
      setBpReason('');
    }
    setIsBlackoutModalOpen(true);
  }

  async function handleSaveBlackout(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bpTitleEn.trim()) {
      toast.error(
        language === 'hi' ? 'शीर्षक आवश्यक है' : 'Title required',
        language === 'hi'
          ? 'कृपया अंग्रेज़ी शीर्षक दर्ज करें।'
          : 'Please enter the period title in English.'
      );
      return;
    }
    if (!bpStartDate || !bpEndDate || bpEndDate < bpStartDate) {
      toast.error('Invalid date range', 'End date must be on or after start date.');
      return;
    }

    setIsSavingBlackout(true);
    try {
      const supabase = createClient();
      const payload = {
        title_en: bpTitleEn.trim(),
        title_hi: bpTitleHi.trim() || bpTitleEn.trim(),
        unit_id: bpUnitId || null,
        start_date: bpStartDate,
        end_date: bpEndDate,
        enforcement_mode: bpMode,
        reason: bpReason.trim() || null,
      };
      if (editingBlackoutId) {
        const { error } = await supabase
          .from('blackout_periods')
          .update(payload)
          .eq('id', editingBlackoutId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('blackout_periods').insert({
          ...payload,
          created_by: profile?.id ?? null,
        });
        if (error) throw error;
      }

      toast.success(
        editingBlackoutId
          ? language === 'hi'
            ? 'अवकाश प्रतिबंध अवधि अपडेट हुई'
            : 'Blackout / Alert Period Updated'
          : language === 'hi'
            ? 'अवकाश प्रतिबंध अवधि जोड़ी गई'
            : 'Blackout / Alert Period Created'
      );
      setIsBlackoutModalOpen(false);
      setEditingBlackoutId(null);
      await loadData();
    } catch (err) {
      toast.error(
        'Failed to save blackout period',
        getReadableError(err, 'Please try again.')
      );
    } finally {
      setIsSavingBlackout(false);
    }
  }

  async function handleToggleBlackout(bp: BlackoutPeriod) {
    if (togglingBlackoutId) return;
    setTogglingBlackoutId(bp.id);
    try {
      const supabase = createClient();
      const nextActive = !bp.is_active;
      const { error } = await supabase
        .from('blackout_periods')
        .update({ is_active: nextActive })
        .eq('id', bp.id);
      if (error) throw error;
      setBlackouts((prev) =>
        prev.map((item) =>
          item.id === bp.id ? { ...item, is_active: nextActive } : item
        )
      );
      toast.success(
        nextActive
          ? language === 'hi'
            ? 'प्रतिबंध सक्रिय किया गया'
            : 'Blackout period activated'
          : language === 'hi'
            ? 'प्रतिबंध रोका गया'
            : 'Blackout period paused'
      );
    } catch (err) {
      toast.error(
        'Update failed',
        getReadableError(err, 'Unable to update blackout period.')
      );
    } finally {
      setTogglingBlackoutId(null);
    }
  }

  async function handleDeleteBlackout(bpId: string) {
    setDeletingBlackoutId(bpId);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('blackout_periods')
        .delete()
        .eq('id', bpId);
      if (error) throw error;
      setBlackouts((prev) => prev.filter((item) => item.id !== bpId));
      setDeleteBlackoutTarget(null);
      toast.success(language === 'hi' ? 'अवधि हटाई गई' : 'Blackout period removed');
    } catch (err) {
      toast.error(
        'Delete failed',
        getReadableError(err, 'Unable to delete blackout period.')
      );
    } finally {
      setDeletingBlackoutId(null);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'अवकाश नियम, कोटा एवं नीतियाँ'
                : 'Leave Rules, Quotas & Policies'}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isRefreshing || isLoading}
            onClick={() => void loadData(true)}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रिफ़्रेश' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => openRuleModal(rankFilterId !== 'ALL' ? rankFilterId : undefined)}
            disabled={activeRanks.length === 0}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-50 sm:h-9 sm:min-h-0"
          >
            <Plus className="h-4 w-4" />
            <span>{language === 'hi' ? 'नियम जोड़ें / बदलें' : 'Add / Edit Rule'}</span>
          </button>
        </div>
      </div>

      {/* Focused Policy Section Switcher */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200 bg-white p-2 shadow-2xs">
        {(
          [
            {
              key: 'RULES',
              en: `Leave Rules & Quotas (${activeRanks.length})`,
              hi: `अवकाश नियम व कोटा (${activeRanks.length})`,
            },
            {
              key: 'SLA',
              en: `SLA Timers (L1: ${savedSla.l1Hours}h)`,
              hi: `SLA समय-सीमा (L1: ${savedSla.l1Hours}घं)`,
            },
            {
              key: 'BLACKOUT',
              en: `Blackout Periods (${blackouts.length})`,
              hi: `ब्लैकआउट अवधि (${blackouts.length})`,
            },
            {
              key: 'RANKS',
              en: `Police Ranks (${activeRanks.length}/${ranks.length})`,
              hi: `पुलिस रैंक (${activeRanks.length}/${ranks.length})`,
            },
            {
              key: 'CATALOG',
              en: 'Duty Catalog',
              hi: 'ड्यूटी कैटलॉग',
            },
            {
              key: 'ALL',
              en: 'Show All',
              hi: 'सभी देखें',
            },
          ] as const
        ).map((tab) => {
          const active = sectionTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setSectionTab(tab.key)}
              className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-xl px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#0F2744] text-white shadow-2xs'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {language === 'hi' ? tab.hi : tab.en}
            </button>
          );
        })}
      </div>

      {loadError && ranks.length === 0 && (
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'अवकाश नियम लोड नहीं हो सके'
              : 'Could Not Load Leave Rules'}
          </p>
          <p className="mt-1 text-xs text-slate-500">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={isRefreshing}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
          </button>
        </div>
      )}

      {/* 1. Primary Section FIRST: Leave Rules Matrix by Active Rank */}
      {(sectionTab === 'RULES' || sectionTab === 'ALL') && (
        <div className="space-y-4">
          {isLoading ? (
            <TableSkeleton rows={6} columns={9} />
          ) : activeRanks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
              <p className="text-sm font-semibold text-slate-900">
                {language === 'hi' ? 'कोई सक्रिय रैंक नहीं है' : 'No active ranks'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {language === 'hi'
                  ? 'पहले कोई रैंक सक्रिय करें।'
                  : 'Activate a rank in Police Ranks first.'}
              </p>
            </div>
          ) : (
            <>
              {/* Quick Rank Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => setRankFilterId('ALL')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    rankFilterId === 'ALL'
                      ? 'bg-[#0F2744] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {language === 'hi'
                    ? `सभी सक्रिय रैंक (${activeRanks.length})`
                    : `All Ranks (${activeRanks.length})`}
                </button>
                {activeRanks.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRankFilterId(r.id)}
                    className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                      rankFilterId === r.id
                        ? 'bg-[#0F2744] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {r.code}
                  </button>
                ))}
              </div>

              <div className="space-y-4">
                {visibleMatrixRanks.map((rank) => (
                  <section
                    key={rank.id}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="shrink-0 rounded-md bg-[#0F2744] px-2 py-0.5 font-mono text-xs font-semibold text-white">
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
                        const dirty = isRuleDirty(key);
                        return (
                          <div
                            key={leaveType}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900">
                                {LEAVE_TYPE_LABELS[leaveType][language]}
                              </p>
                              {existing ? (
                                <p className="mt-0.5 text-[11px] text-slate-600">
                                  Max {(draft ?? existing).max_days_per_application}d · Quota{' '}
                                  {(draft ?? existing).annual_quota_days ?? '∞'} · L1:
                                  {(draft ?? existing).level_1_max_days}d · L2:
                                  {(draft ?? existing).level_2_max_days}d · L3:
                                  {(draft ?? existing).level_3_max_days}d · L4:
                                  {(draft ?? existing).level_4_max_days}d ·{' '}
                                  {(draft ?? existing).is_active
                                    ? language === 'hi'
                                      ? 'सक्रिय'
                                      : 'Active'
                                    : language === 'hi'
                                      ? 'निष्क्रिय'
                                      : 'Off'}
                                  {dirty ? (language === 'hi' ? ' (असहेजा)' : ' (Unsaved)') : ''}
                                </p>
                              ) : (
                                <p className="mt-0.5 text-[11px] text-slate-400">
                                  {language === 'hi' ? 'कॉन्फ़िगर नहीं' : 'Not configured'}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => openRuleModal(rank.id, leaveType)}
                              className="inline-flex min-h-[38px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              <span>
                                {existing
                                  ? language === 'hi'
                                    ? 'संपादित'
                                    : 'Edit'
                                  : language === 'hi'
                                    ? 'जोड़ें'
                                    : 'Add'}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full divide-y divide-slate-100 text-left text-xs">
                        <thead className="bg-white text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-3.5 py-2.5">
                              {language === 'hi' ? 'अवकाश प्रकार' : 'Leave Type'}
                            </th>
                            <th className="px-2 py-2.5">
                              {language === 'hi' ? 'अधिकतम/आवेदन' : 'Max / App'}
                            </th>
                            <th className="px-2 py-2.5">
                              {language === 'hi' ? 'वार्षिक कोटा' : 'Quota'}
                            </th>
                            <th className="px-2 py-2.5">L1 (SHO)</th>
                            <th className="px-2 py-2.5">L2 (CO)</th>
                            <th className="px-2 py-2.5">L3 (ASP)</th>
                            <th className="px-2 py-2.5">L4 (SSP)</th>
                            <th className="px-2 py-2.5 text-center">
                              {language === 'hi' ? 'सक्रिय' : 'Active'}
                            </th>
                            <th className="sticky right-0 z-10 bg-white px-3 py-2.5 text-right">
                              {language === 'hi' ? 'कार्रवाई' : 'Action'}
                            </th>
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
                                  <td className="px-3.5 py-2.5 font-semibold text-slate-800">
                                    {LEAVE_TYPE_LABELS[leaveType][language]}
                                  </td>
                                  <td
                                    colSpan={7}
                                    className="px-2 py-2.5 italic text-slate-400"
                                  >
                                    {language === 'hi'
                                      ? `${rank.name_hi} के लिए नियम सेट नहीं है`
                                      : `Not configured for ${rank.name_en}`}
                                  </td>
                                  <td className="sticky right-0 z-10 bg-white px-3 py-2.5 text-right whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => openRuleModal(rank.id, leaveType)}
                                      className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                      <Plus className="h-3 w-3" />
                                      <span>{language === 'hi' ? 'सेट करें' : 'Configure'}</span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            }

                            const dirty = isRuleDirty(key);
                            const isRowSaving = savingRuleKey === key;
                            const ruleErr = validateRuleValues(leaveType, draft);
                            const clViolation =
                              leaveType === 'CL' && draft.max_days_per_application > 14;

                            return (
                              <tr
                                key={leaveType}
                                className={
                                  ruleErr
                                    ? 'bg-rose-50/40'
                                    : dirty
                                      ? 'bg-amber-50/40'
                                      : 'hover:bg-slate-50/50'
                                }
                              >
                                <td className="px-3.5 py-2.5 font-semibold text-slate-900">
                                  {LEAVE_TYPE_LABELS[leaveType][language]}
                                  {ruleErr && (
                                    <p className="mt-0.5 text-[10px] font-medium text-rose-600">
                                      {ruleErr}
                                    </p>
                                  )}
                                </td>
                                <td className="px-2 py-2">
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
                                    className={`w-16 rounded-lg border px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none ${
                                      clViolation || draft.max_days_per_application < 1
                                        ? 'border-red-400 bg-red-50 text-red-700'
                                        : 'border-slate-200 bg-white focus:border-[#0F2744]'
                                    }`}
                                  />
                                </td>
                                <td className="px-2 py-2">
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
                                    className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F2744] focus:outline-none"
                                  />
                                </td>
                                <td className="px-2 py-2">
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
                                    className="w-14 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                                  />
                                </td>
                                <td className="px-2 py-2">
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
                                    className="w-14 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                                  />
                                </td>
                                <td className="px-2 py-2">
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
                                    className="w-14 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                                  />
                                </td>
                                <td className="px-2 py-2">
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
                                    className="w-14 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-800 focus:border-[#0F2744] focus:outline-none"
                                  />
                                </td>
                                <td className="px-2 py-2 text-center">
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
                                <td
                                  className={`sticky right-0 z-10 px-3 py-2 text-right whitespace-nowrap ${
                                    dirty ? 'bg-amber-50' : 'bg-white'
                                  }`}
                                >
                                  <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                                    <button
                                      type="button"
                                      disabled={!dirty || isRowSaving || Boolean(ruleErr)}
                                      onClick={() => handleInlineSave(rank, leaveType)}
                                      className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                                        dirty && !ruleErr
                                          ? 'bg-[#0F2744] text-white hover:bg-[#16365C]'
                                          : 'border border-slate-200 bg-white text-slate-400 disabled:opacity-50'
                                      }`}
                                    >
                                      {isRowSaving ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Save className="h-3 w-3" />
                                      )}
                                      <span>{language === 'hi' ? 'सेव' : 'Save'}</span>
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
            </>
          )}
        </div>
      )}

      {/* 2. Approval Time Limit (SLA) Rules Card — Strictly L1, L2, L3 ONLY; L4 SSP Unlimited */}
      {(sectionTab === 'SLA' || sectionTab === 'ALL') && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#0F2744]/15 bg-[#0F2744]/5 text-[#0F2744]">
                <Clock className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'निस्तारण समय-सीमा (SLA) नियम'
                  : 'Approval Time Limit (SLA) Rules'}
              </h2>
            </div>

            <button
              type="button"
              onClick={handleSaveSlaSettings}
              disabled={isLoading || isSavingSla || !isSlaDirty || slaInvalid}
              className={`inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-xs font-semibold shadow-2xs transition-colors sm:h-9 sm:min-h-0 ${
                isSlaDirty && !slaInvalid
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

          {isLoading ? (
            <div className="p-5">
              <TableSkeleton rows={2} columns={4} />
            </div>
          ) : (
            <div className="space-y-4 p-5">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
                      <div className="flex flex-wrap items-center gap-2">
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
                          {language === 'hi' ? 'घंटे (1–720)' : 'hours (1–720)'}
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
                              className={`inline-flex min-h-[34px] min-w-[40px] items-center justify-center rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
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
                      {language === 'hi' ? 'कोई समय-सीमा नहीं' : 'No Time Limit'}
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
                        ? 'केवल अलर्ट व हाइलाइट दिखाएं'
                        : 'Alert & Highlight Overdue Only'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {language === 'hi'
                        ? 'फ़ाइल वर्तमान डेस्क पर रहेगी और लाल ओवरड्यू बैज दिखेगा।'
                        : 'Keep on current desk with red overdue badge.'}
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
                        ? 'अगले स्तर पर स्वतः एस्केलेट करें (L1→L4)'
                        : 'Auto-Escalate to Next Level (L1→L4)'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {language === 'hi'
                        ? 'सक्रिय/आगामी तिथियों वाले लंबित आवेदन अगले स्तर पर भेजें।'
                        : 'Forwards active-date pending files to the next seat.'}
                    </p>
                  </button>
                </div>

                <p className="mt-2.5 text-[11px] text-slate-500">
                  {language === 'hi'
                    ? 'नोट: प्रस्थान तिथि बीतने पर लंबित आवेदन (L1–L4) मध्यरात्रि में स्वतः निरस्त (EXPIRED) हो जाएंगे।'
                    : 'Note: Pending applications expire at midnight if the start date passes without departure (L1–L4).'}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3. Collapsible Festival / VVIP Blackout Periods Section */}
      {(sectionTab === 'BLACKOUT' || sectionTab === 'ALL') && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <button
              type="button"
              onClick={() => setIsBlackoutsOpen((prev) => !prev)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left transition-opacity hover:opacity-80"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900">
                  {language === 'hi'
                    ? 'त्योहार / VVIP अवकाश प्रतिबंध अवधि'
                    : 'Festival / VVIP Blackout Periods'}
                </h2>
                <p className="text-xs text-slate-500">
                  {language === 'hi'
                    ? 'चुनी तिथियों पर अवकाश आवेदन रोकें या चेतावनी दिखाएँ'
                    : 'Block leave applications or show alerts for selected dates'}
                </p>
              </div>
              {isBlackoutsOpen ? (
                <ChevronUp className="ml-1 h-4 w-4 shrink-0 text-slate-500" />
              ) : (
                <ChevronDown className="ml-1 h-4 w-4 shrink-0 text-slate-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openBlackoutModal()}
              className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 shadow-2xs transition-colors hover:bg-amber-100 sm:h-9 sm:min-h-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {language === 'hi' ? 'प्रतिबंध अवधि जोड़ें' : 'Add Blackout Period'}
              </span>
            </button>
          </div>

          {isBlackoutsOpen && (
            <div className="border-t border-slate-200">
              {isLoading ? (
                <div className="p-4">
                  <TableSkeleton rows={3} columns={4} />
                </div>
              ) : blackouts.length === 0 ? (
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
                    const isExpired = bp.end_date < todayIstYmd;
                    return (
                      <div
                        key={bp.id}
                        className="flex flex-col gap-2 px-5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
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
                                ? language === 'hi'
                                  ? 'अवकाश आवेदन बंद'
                                  : 'BLOCK LEAVES'
                                : language === 'hi'
                                  ? 'केवल चेतावनी'
                                  : 'WARNING ONLY'}
                            </span>
                            {isExpired && (
                              <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                {language === 'hi' ? 'अवधि समाप्त' : 'Expired'}
                              </span>
                            )}
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                              {bp.unit_id
                                ? targetUnit
                                  ? language === 'hi'
                                    ? targetUnit.name_hi
                                    : targetUnit.name_en
                                  : language === 'hi'
                                    ? 'निष्क्रिय इकाई'
                                    : 'Inactive Unit'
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
                            disabled={togglingBlackoutId === bp.id}
                            onClick={() => void handleToggleBlackout(bp)}
                            className={`inline-flex min-h-[36px] items-center justify-center whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-semibold sm:h-8 sm:min-h-0 ${
                              bp.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-slate-100 text-slate-500'
                            }`}
                          >
                            {togglingBlackoutId === bp.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : bp.is_active ? (
                              language === 'hi'
                                ? 'सक्रिय'
                                : 'Active'
                            ) : language === 'hi' ? (
                              'रोका गया'
                            ) : (
                              'Paused'
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openBlackoutModal(bp)}
                            className="inline-flex min-h-[36px] w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 sm:h-8 sm:w-8 sm:min-h-0"
                            aria-label="Edit blackout period"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingBlackoutId === bp.id}
                            onClick={() => setDeleteBlackoutTarget(bp)}
                            aria-label={
                              language === 'hi'
                                ? 'ब्लैकआउट अवधि हटाएं'
                                : 'Delete blackout period'
                            }
                            className="inline-flex min-h-[36px] w-9 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50 sm:h-8 sm:w-8 sm:min-h-0"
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
      )}

      {/* 4. Collapsible Ranks Section */}
      {(sectionTab === 'RANKS' || sectionTab === 'ALL') && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <button
              type="button"
              onClick={() => setIsRanksOpen((prev) => !prev)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left transition-opacity hover:opacity-80"
            >
              <Shield className="h-4 w-4 shrink-0 text-[#0F2744]" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900">
                  {language === 'hi' ? 'पुलिस रैंक निर्देशिका' : 'Police Ranks Directory'}
                </h2>
              </div>
              {isRanksOpen ? (
                <ChevronUp className="ml-1 h-4 w-4 shrink-0 text-slate-500" />
              ) : (
                <ChevronDown className="ml-1 h-4 w-4 shrink-0 text-slate-500" />
              )}
            </button>

            <button
              type="button"
              onClick={openAddRankModal}
              className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0"
            >
              <Plus className="h-3.5 w-3.5 text-[#0F2744]" />
              <span>{language === 'hi' ? 'नई रैंक जोड़ें' : 'Add Rank'}</span>
            </button>
          </div>

          {isRanksOpen && (
            <div className="border-t border-slate-200">
              {isLoading ? (
                <div className="p-4">
                  <TableSkeleton rows={4} columns={5} />
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-100 md:hidden">
                    {ranks.map((rank) => (
                      <div
                        key={rank.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-semibold text-slate-900">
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
                              {rank.is_gazetted
                                ? language === 'hi'
                                  ? 'राजपत्रित'
                                  : 'Gazetted'
                                : language === 'hi'
                                  ? 'अराजपत्रित'
                                  : 'Non-Gazetted'}
                            </span>
                            {rank.is_ministerial && (
                              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                                {language === 'hi'
                                  ? 'मिनिस्ट्रियल (गैर-जीडी)'
                                  : 'Ministerial (Non-GD)'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditRankModal(rank)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600"
                            aria-label="Edit rank"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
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
                            {togglingRankId === rank.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  rank.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                                }`}
                              />
                            )}
                            <span>
                              {rank.is_active
                                ? language === 'hi'
                                  ? 'सक्रिय'
                                  : 'Active'
                                : language === 'hi'
                                  ? 'निष्क्रिय'
                                  : 'Inactive'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full divide-y divide-slate-100 text-left text-sm">
                      <thead className="bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-4 py-3">
                            {language === 'hi' ? 'रैंक (EN / HI)' : 'Rank (EN / HI)'}
                          </th>
                          <th className="px-4 py-3">
                            {language === 'hi' ? 'कोड' : 'Code'}
                          </th>
                          <th className="px-4 py-3">
                            {language === 'hi' ? 'श्रेणी' : 'Category'}
                          </th>
                          <th className="px-4 py-3">
                            {language === 'hi' ? 'स्थिति' : 'Status'}
                          </th>
                          <th className="px-4 py-3 text-right">
                            {language === 'hi' ? 'कार्रवाई' : 'Actions'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {ranks.map((rank) => (
                          <tr key={rank.id} className="hover:bg-slate-50/60">
                            <td className="px-4 py-3">
                              <span className="font-medium text-slate-900">
                                {rank.name_en}
                              </span>{' '}
                              <span className="text-xs text-slate-500">
                                ({rank.name_hi})
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                                {rank.code}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  {rank.is_gazetted
                                    ? language === 'hi'
                                      ? 'राजपत्रित'
                                      : 'Gazetted'
                                    : language === 'hi'
                                      ? 'अराजपत्रित'
                                      : 'Non-Gazetted'}
                                </span>
                                {rank.is_ministerial && (
                                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                                    {language === 'hi'
                                      ? 'मिनिस्ट्रियल (गैर-जीडी)'
                                      : 'Ministerial (Non-GD)'}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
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
                                {togglingRankId === rank.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      rank.is_active ? 'bg-emerald-500' : 'bg-slate-400'
                                    }`}
                                  />
                                )}
                                <span>
                                  {rank.is_active
                                    ? language === 'hi'
                                      ? 'सक्रिय'
                                      : 'Active'
                                    : language === 'hi'
                                      ? 'निष्क्रिय'
                                      : 'Inactive'}
                                </span>
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openEditRankModal(rank)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                                <span>{language === 'hi' ? 'संपादित' : 'Edit'}</span>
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
      )}

      {/* 5. Extensible Master Catalog */}
      {(sectionTab === 'CATALOG' || sectionTab === 'ALL') && <DutyCatalogManager />}

      {/* Add / Edit Rule Modal */}
      <Modal
        open={isModalOpen}
        onClose={() => !isModalSaving && setIsModalOpen(false)}
        title="Add / Edit Leave Rule"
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
                    {LEAVE_TYPE_LABELS[lt][language]}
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

      {/* Add / Edit Rank Modal */}
      <Modal
        open={isRankModalOpen}
        onClose={() => !isRankSaving && setIsRankModalOpen(false)}
        title={
          editingRankId
            ? language === 'hi'
              ? 'पुलिस रैंक संपादित करें'
              : 'Edit Police Rank'
            : language === 'hi'
              ? 'नई पुलिस रैंक जोड़ें'
              : 'Add Police Rank'
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveRankSubmit} className="space-y-4">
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

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900">
              <span>Is Gazetted</span>
              <input
                type="checkbox"
                checked={rankIsGazetted}
                onChange={(e) => setRankIsGazetted(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 text-sm font-medium text-indigo-950">
              <span>Ministerial (Non-GD)</span>
              <input
                type="checkbox"
                checked={rankIsMinisterial}
                onChange={(e) => setRankIsMinisterial(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-700"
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

      {/* Add / Edit Blackout Period Modal */}
      <Modal
        open={isBlackoutModalOpen}
        onClose={() => !isSavingBlackout && setIsBlackoutModalOpen(false)}
        title={
          editingBlackoutId
            ? language === 'hi'
              ? 'अवकाश प्रतिबंध अवधि संपादित करें'
              : 'Edit Blackout / High-Alert Period'
            : language === 'hi'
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
                onChange={(e) => {
                  const val = e.target.value;
                  setBpStartDate(val);
                  if (val && (!bpEndDate || bpEndDate < val)) {
                    setBpEndDate(val);
                  }
                }}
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
                {activeUnitsForSelect.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name_en} ({getUnitTypeLabel(u.unit_type, language)})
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
                  Block Leave Applications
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
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingBlackout}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-70"
            >
              {isSavingBlackout && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'सहेजें' : 'Save Period'}</span>
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteBlackoutTarget)}
        onClose={() => !deletingBlackoutId && setDeleteBlackoutTarget(null)}
        title={
          language === 'hi'
            ? 'प्रतिबंध अवधि हटाने की पुष्टि'
            : 'Confirm Remove Blackout Period'
        }
        maxWidthClass="max-w-md"
      >
        {deleteBlackoutTarget && (
          <div className="space-y-4 text-xs text-slate-700">
            <p>
              {language === 'hi'
                ? `क्या आप वाकई "${deleteBlackoutTarget.title_hi || deleteBlackoutTarget.title_en}" को हटाना चाहते हैं?`
                : `Are you sure you want to remove "${deleteBlackoutTarget.title_en}"?`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(deletingBlackoutId)}
                onClick={() => setDeleteBlackoutTarget(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={Boolean(deletingBlackoutId)}
                onClick={() => void handleDeleteBlackout(deleteBlackoutTarget.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
              >
                {deletingBlackoutId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{language === 'hi' ? 'हटाएँ' : 'Remove'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
