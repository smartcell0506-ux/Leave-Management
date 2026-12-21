'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Edit2,
  Loader2,
  LogIn,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { getDutyToneLight } from '@/lib/duty-badges';
import {
  DUTY_POST_SCOPE_OPTIONS,
  getDefaultDutyPostScopeForUnit,
  getWorkProfileSectionTitle,
  isDutyPostAllowedForUnit,
} from '@/lib/unit-types';
import {
  addDaysToYmd,
  downloadCsv,
  formatDisplayDate,
  formatTimestampIst,
  getTodayIstYmd,
} from '@/lib/leave-schedule';
import type {
  DutyBadgeTone,
  DutyPost,
  DutyPostScope,
  ExternalDutyDeployment,
  ExternalDutyType,
  Profile,
  Rank,
} from '@/types/database';

interface UnitOption {
  id: string;
  name_en: string;
  name_hi: string;
  unit_type?: string;
}

type StaffRow = Pick<
  Profile,
  | 'id'
  | 'pno_number'
  | 'full_name'
  | 'rank_id'
  | 'unit_id'
  | 'role'
  | 'mobile'
  | 'cug_number'
  | 'duty_post_code'
  | 'duty_post_note'
  | 'duty_post_updated_at'
>;

type RankRow = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;

interface ActiveLeaveRow {
  id: string;
  applicant_id: string;
  status: string;
  leave_type: string;
  start_date: string;
  end_date: string;
}

interface UnitDutiesPayload {
  units: UnitOption[];
  selectedUnitId: string;
  dutyPosts: DutyPost[];
  externalDutyTypes: ExternalDutyType[];
  staff: StaffRow[];
  ranks: RankRow[];
  activeDeployments: ExternalDutyDeployment[];
  recentDeployments: ExternalDutyDeployment[];
  activeLeavesByApplicant: Record<string, ActiveLeaveRow>;
}

interface UnitDutiesWorkspaceProps {
  language: 'en' | 'hi';
  preferredUnitId?: string;
  hidePostsTab?: boolean;
  hideUnitSelector?: boolean;
  onUnitChange?: (unitId: string) => void;
  onDataChanged?: () => void;
}

const TONE_OPTIONS: Array<{ value: DutyBadgeTone; label: string }> = [
  { value: 'amber', label: 'Amber (RJB)' },
  { value: 'orange', label: 'Orange (Yellow Zone)' },
  { value: 'rose', label: 'Red / Rose' },
  { value: 'violet', label: 'Violet (VVIP)' },
  { value: 'sky', label: 'Blue / Sky (Court)' },
  { value: 'indigo', label: 'Indigo' },
  { value: 'emerald', label: 'Green (Emerald)' },
  { value: 'slate', label: 'Grey (Slate)' },
];

function formatIstLocalInput(isoOrNow?: string | null): string {
  const dt = isoOrNow ? new Date(isoOrNow) : new Date();
  if (Number.isNaN(dt.getTime())) return formatIstLocalInput(undefined);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}`;
}

function istLocalToIso(localStr: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localStr)) return undefined;
  return `${localStr}:00+05:30`;
}

async function fetchUnitDutiesPayload(unitId?: string): Promise<UnitDutiesPayload> {
  const qs = unitId ? `?unitId=${encodeURIComponent(unitId)}` : '';
  const res = await fetch(`/api/unit-duties${qs}`, { cache: 'no-store' });
  const json = (await res.json()) as UnitDutiesPayload & { error?: string };
  if (!res.ok) {
    throw new Error(json.error || 'Failed to load unit duties');
  }
  return json;
}

export function UnitDutiesWorkspace({
  language,
  preferredUnitId,
  hidePostsTab = false,
  hideUnitSelector = false,
  onUnitChange,
  onDataChanged,
}: UnitDutiesWorkspaceProps) {
  const toast = useToast();
  const [data, setData] = useState<UnitDutiesPayload | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState(preferredUnitId ?? '');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [subTab, setSubTab] = useState<'OUT_DUTY' | 'DUTY_POSTS' | 'HISTORY'>('OUT_DUTY');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [postFilter, setPostFilter] = useState('ALL');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<
    'ALL' | 'RETURNED' | 'CANCELLED'
  >('ALL');
  const [outRankFilter, setOutRankFilter] = useState('ALL');
  const [outPostFilter, setOutPostFilter] = useState('ALL');

  // Bulk return/cancel selection for active out-duty
  const [selectedDeploymentIds, setSelectedDeploymentIds] = useState<string[]>([]);
  // Bulk duty-post assignment selection
  const [selectedStaffForPost, setSelectedStaffForPost] = useState<string[]>([]);
  const [bulkPostCode, setBulkPostCode] = useState('');
  const [bulkPostNote, setBulkPostNote] = useState('');
  const [isSavingPost, setIsSavingPost] = useState(false);
  const [savingSinglePostId, setSavingSinglePostId] = useState<string | null>(null);
  const [editingNotePerson, setEditingNotePerson] = useState<StaffRow | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [postDisplayLimit, setPostDisplayLimit] = useState<number>(100);

  // Mark Out-Duty modal state
  const [isOutModalOpen, setIsOutModalOpen] = useState(false);
  const [reopenOutModalAfterCatalog, setReopenOutModalAfterCatalog] = useState(false);
  const [outSearch, setOutSearch] = useState('');
  const [outPersonnelIds, setOutPersonnelIds] = useState<string[]>([]);
  const [outDutyTypeCode, setOutDutyTypeCode] = useState('RJB_DUTY');
  const [outGdNo, setOutGdNo] = useState('');
  const [outLocation, setOutLocation] = useState('');
  const [outStartedLocal, setOutStartedLocal] = useState(() => formatIstLocalInput());
  const [outExpectedDate, setOutExpectedDate] = useState('');
  const [isSavingOut, setIsSavingOut] = useState(false);

  // Edit Active Out-Duty modal state
  const [editingDep, setEditingDep] = useState<ExternalDutyDeployment | null>(null);
  const [editDutyTypeCode, setEditDutyTypeCode] = useState('RJB_DUTY');
  const [editGdNo, setEditGdNo] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editStartedLocal, setEditStartedLocal] = useState('');
  const [editExpectedDate, setEditExpectedDate] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Return Out-Duty modal state
  const [returnTargetIds, setReturnTargetIds] = useState<string[]>([]);
  const [returnGdNo, setReturnGdNo] = useState('');
  const [returnTimeLocal, setReturnTimeLocal] = useState(() => formatIstLocalInput());
  const [returnRemarks, setReturnRemarks] = useState('');
  const [isSavingReturn, setIsSavingReturn] = useState(false);

  // Cancel Mistaken Out-Duty modal state
  const [cancelTargetIds, setCancelTargetIds] = useState<string[]>([]);
  const [cancelReason, setCancelReason] = useState('');
  const [isSavingCancel, setIsSavingCancel] = useState(false);

  // Add Custom Catalog Item modal (Duty Post or Out-Duty Type)
  const [catalogModalKind, setCatalogModalKind] = useState<
    'DUTY_POST' | 'EXTERNAL_DUTY_TYPE' | null
  >(null);
  const [catNameEn, setCatNameEn] = useState('');
  const [catNameHi, setCatNameHi] = useState('');
  const [catShortLabel, setCatShortLabel] = useState('');
  const [catIsDesk, setCatIsDesk] = useState(true);
  const [catUnitScope, setCatUnitScope] = useState<DutyPostScope>('ALL');
  const [catTone, setCatTone] = useState<DutyBadgeTone>('indigo');
  const [catDedicatedTvCol, setCatDedicatedTvCol] = useState(false);
  const [isSavingCatalog, setIsSavingCatalog] = useState(false);

  const loadWorkspace = useCallback(
    async (unitOverride?: string, silent = false) => {
      if (!silent) {
        setIsLoading((prev) => (data ? prev : true));
      } else {
        setIsRefreshing(true);
      }

      try {
        const targetId = unitOverride ?? selectedUnitId;
        const json = await fetchUnitDutiesPayload(targetId || undefined);
        setData(json);
        if (json.selectedUnitId) {
          setSelectedUnitId(json.selectedUnitId);
        }
        if (silent) {
          const validDepIds = new Set(json.activeDeployments.map((d) => d.id));
          const validStaffIds = new Set(json.staff.map((s) => s.id));
          setSelectedDeploymentIds((prev) => prev.filter((id) => validDepIds.has(id)));
          setSelectedStaffForPost((prev) => prev.filter((id) => validStaffIds.has(id)));
        } else {
          setSelectedDeploymentIds([]);
          setSelectedStaffForPost([]);
        }
      } catch (err) {
        toast.error(
          'Failed to load duties',
          err instanceof Error ? err.message : 'Please try again.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedUnitId, toast]
  );

  useEffect(() => {
    let cancelled = false;
    fetchUnitDutiesPayload(preferredUnitId || undefined)
      .then((json) => {
        if (cancelled) return;
        setData(json);
        if (json.selectedUnitId) {
          setSelectedUnitId(json.selectedUnitId);
        }
        setSelectedDeploymentIds([]);
        setSelectedStaffForPost([]);
      })
      .catch((err) => {
        if (cancelled) return;
        toast.error(
          'Failed to load duties',
          err instanceof Error ? err.message : 'Please try again.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [preferredUnitId, toast]);

  // Realtime sync on deployments, leaves, profile duty posts & catalog changes
  useEffect(() => {
    if (!selectedUnitId) return;
    const supabase = createClient();
    let debounceTimer: number | null = null;
    const refreshSilent = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void loadWorkspace(selectedUnitId, true);
      }, 700);
    };

    const ch = supabase
      .channel(`unit-duties-ws-${selectedUnitId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'external_duty_deployments',
          filter: `unit_id=eq.${selectedUnitId}`,
        },
        refreshSilent
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'leave_applications',
          filter: `unit_id=eq.${selectedUnitId}`,
        },
        refreshSilent
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `unit_id=eq.${selectedUnitId}`,
        },
        refreshSilent
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'duty_posts' },
        refreshSilent
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'external_duty_types' },
        refreshSilent
      )
      .subscribe();

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      void supabase.removeChannel(ch);
    };
  }, [selectedUnitId, loadWorkspace]);

  const selectedUnit = useMemo(
    () => (data?.units ?? []).find((u) => u.id === selectedUnitId) ?? null,
    [data?.units, selectedUnitId]
  );
  const selectedUnitType = selectedUnit?.unit_type ?? null;

  const scopedDutyPosts = useMemo(
    () =>
      (data?.dutyPosts ?? []).filter((p) =>
        isDutyPostAllowedForUnit(p, selectedUnitType)
      ),
    [data?.dutyPosts, selectedUnitType]
  );

  const ranksById = useMemo(() => {
    const map: Record<string, RankRow> = {};
    for (const r of data?.ranks ?? []) map[r.id] = r;
    return map;
  }, [data]);

  const postsByCode = useMemo(() => {
    const map: Record<string, DutyPost> = {};
    for (const p of data?.dutyPosts ?? []) map[p.code] = p;
    return map;
  }, [data]);

  const typesByCode = useMemo(() => {
    const map: Record<string, ExternalDutyType> = {};
    for (const t of data?.externalDutyTypes ?? []) map[t.code] = t;
    return map;
  }, [data]);

  const staffById = useMemo(() => {
    const map: Record<string, StaffRow> = {};
    for (const s of data?.staff ?? []) map[s.id] = s;
    return map;
  }, [data]);

  const activeDeployByPersonId = useMemo(() => {
    const map: Record<string, ExternalDutyDeployment> = {};
    for (const d of data?.activeDeployments ?? []) {
      map[d.personnel_id] = d;
    }
    return map;
  }, [data]);

  const metrics = useMemo(() => {
    const staff = data?.staff ?? [];
    const totalPosted = staff.length;
    let onLeaveCount = 0;
    let overstayCount = 0;

    for (const s of staff) {
      const lv = data?.activeLeavesByApplicant[s.id];
      if (lv?.status === 'DEPARTED') onLeaveCount += 1;
      else if (lv?.status === 'OVERSTAY') overstayCount += 1;
    }

    const totalOutLeave = onLeaveCount + overstayCount;
    const outDeployments = data?.activeDeployments ?? [];
    const totalExternalOut = outDeployments.length;

    const rjbCount = outDeployments.filter((d) => d.duty_type_code === 'RJB_DUTY').length;
    const yellowCount = outDeployments.filter(
      (d) => d.duty_type_code === 'YELLOW_ZONE'
    ).length;
    const otherExternalCount = totalExternalOut - rjbCount - yellowCount;

    const actualPresent = Math.max(0, totalPosted - totalOutLeave - totalExternalOut);
    const presentPct =
      totalPosted > 0 ? Math.round((actualPresent / totalPosted) * 100) : 0;

    const deskPostCounts: Record<string, number> = {};
    let totalStationDeskPresent = 0;
    for (const s of staff) {
      const lv = data?.activeLeavesByApplicant[s.id];
      const isLeaveOut = lv?.status === 'DEPARTED' || lv?.status === 'OVERSTAY';
      const isExtOut = Boolean(activeDeployByPersonId[s.id]);
      if (isLeaveOut || isExtOut) continue;

      if (s.duty_post_code) {
        deskPostCounts[s.duty_post_code] = (deskPostCounts[s.duty_post_code] ?? 0) + 1;
        if (postsByCode[s.duty_post_code]?.is_station_desk) {
          totalStationDeskPresent += 1;
        }
      }
    }

    return {
      totalPosted,
      totalOutLeave,
      totalExternalOut,
      rjbCount,
      yellowCount,
      otherExternalCount,
      actualPresent,
      presentPct,
      deskPostCounts,
      totalStationDeskPresent,
      fieldPresent: Math.max(0, actualPresent - totalStationDeskPresent),
    };
  }, [data, activeDeployByPersonId, postsByCode]);

  const filteredActiveDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.activeDeployments ?? []).filter((d) => {
      if (typeFilter !== 'ALL' && d.duty_type_code !== typeFilter) return false;
      if (!q) return true;
      const person = staffById[d.personnel_id];
      const hay = `${person?.full_name ?? ''} ${person?.pno_number ?? ''} ${
        d.ravanagi_gd_no
      } ${d.duty_location ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [data, typeFilter, searchQuery, staffById]);

  const filteredStaffForPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.staff ?? []).filter((s) => {
      if (postFilter === 'UNASSIGNED' && s.duty_post_code) return false;
      if (
        postFilter !== 'ALL' &&
        postFilter !== 'UNASSIGNED' &&
        s.duty_post_code !== postFilter
      ) {
        return false;
      }
      if (!q) return true;
      const rank = s.rank_id ? ranksById[s.rank_id] : undefined;
      const hay = `${s.full_name} ${s.pno_number ?? ''} ${rank?.code ?? ''} ${
        rank?.name_en ?? ''
      } ${s.duty_post_note ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [data, postFilter, searchQuery, ranksById]);

  const displayedStaffForPosts = useMemo(
    () => filteredStaffForPosts.slice(0, postDisplayLimit),
    [filteredStaffForPosts, postDisplayLimit]
  );

  const filteredRecentDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.recentDeployments ?? []).filter((d) => {
      if (typeFilter !== 'ALL' && d.duty_type_code !== typeFilter) return false;
      if (historyStatusFilter !== 'ALL' && d.status !== historyStatusFilter) return false;
      if (!q) return true;
      const person = staffById[d.personnel_id];
      const hay = `${person?.full_name ?? ''} ${person?.pno_number ?? ''} ${
        d.ravanagi_gd_no
      } ${d.return_gd_no ?? ''} ${d.duty_location ?? ''} ${
        d.return_remarks ?? ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [data, searchQuery, staffById, typeFilter, historyStatusFilter]);

  const eligibleStaffForOutDuty = useMemo(() => {
    const q = outSearch.trim().toLowerCase();
    return (data?.staff ?? []).filter((s) => {
      const lv = data?.activeLeavesByApplicant[s.id];
      const isLeaveOut = lv?.status === 'DEPARTED' || lv?.status === 'OVERSTAY';
      const isExtOut = Boolean(activeDeployByPersonId[s.id]);
      if (isLeaveOut || isExtOut) return false;
      if (outRankFilter !== 'ALL') {
        const rank = s.rank_id ? ranksById[s.rank_id] : undefined;
        if ((rank?.code ?? '') !== outRankFilter) return false;
      }
      if (outPostFilter === 'UNASSIGNED' && s.duty_post_code) return false;
      if (
        outPostFilter !== 'ALL' &&
        outPostFilter !== 'UNASSIGNED' &&
        s.duty_post_code !== outPostFilter
      ) {
        return false;
      }
      if (!q) return true;
      const rank = s.rank_id ? ranksById[s.rank_id] : undefined;
      const hay = `${s.full_name} ${s.pno_number ?? ''} ${rank?.code ?? ''} ${
        rank?.name_en ?? ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [data, outSearch, outRankFilter, outPostFilter, activeDeployByPersonId, ranksById]);

  const todayIstYmd = getTodayIstYmd();

  async function handleAssignDutyPost(
    personnelIds: string[],
    dutyPostCode: string | null,
    note?: string,
    singleId?: string
  ) {
    if (!selectedUnitId || personnelIds.length === 0) return;
    if (singleId) setSavingSinglePostId(singleId);
    else setIsSavingPost(true);

    try {
      const res = await fetch('/api/unit-duties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ASSIGN_DUTY_POST',
          unitId: selectedUnitId,
          personnelIds,
          dutyPostCode,
          dutyPostNote: note ?? '',
        }),
      });
      const json = (await res.json()) as { error?: string; updatedCount?: number };
      if (!res.ok) throw new Error(json.error || 'Unable to update duty post');

      toast.success(
        language === 'hi' ? 'कार्य-पद अपडेट हो गया' : 'Duty post updated',
        `${json.updatedCount ?? personnelIds.length} ${
          language === 'hi' ? 'कार्मिक अपडेट' : 'staff updated'
        }`
      );
      if (!singleId) {
        setSelectedStaffForPost([]);
        setBulkPostCode('');
        setBulkPostNote('');
      }
      setEditingNotePerson(null);
      await loadWorkspace(selectedUnitId, true);
      onDataChanged?.();
    } catch (err) {
      toast.error(
        'Update failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSavingSinglePostId(null);
      setIsSavingPost(false);
    }
  }

  async function handleSubmitOutDuty(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUnitId) return;
    if (outPersonnelIds.length === 0) {
      toast.error(
        language === 'hi' ? 'कार्मिक चुनें' : 'Select personnel',
        language === 'hi'
          ? 'कृपया कम से कम 1 कर्मी चुनें।'
          : 'Please select at least 1 personnel.'
      );
      return;
    }
    if (!outGdNo.trim()) {
      toast.error(
        language === 'hi' ? 'GD संख्या आवश्यक' : 'GD Number required',
        language === 'hi'
          ? 'कृपया रवानगी GD संख्या दर्ज करें।'
          : 'Please enter the Ravanagi GD number.'
      );
      return;
    }

    setIsSavingOut(true);
    try {
      const res = await fetch('/api/unit-duties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'MARK_EXTERNAL_DUTY',
          unitId: selectedUnitId,
          personnelIds: outPersonnelIds,
          dutyTypeCode: outDutyTypeCode,
          ravanagiGdNo: outGdNo.trim(),
          dutyLocation: outLocation.trim() || null,
          startedAt: istLocalToIso(outStartedLocal),
          expectedReturnDate: outExpectedDate || null,
        }),
      });
      const json = (await res.json()) as { error?: string; insertedCount?: number };
      if (!res.ok) throw new Error(json.error || 'Failed to record out-duty');

      toast.success(
        language === 'hi' ? 'बाहरी ड्यूटी रवानगी दर्ज' : 'Out-Duty Recorded',
        `${json.insertedCount ?? outPersonnelIds.length} ${
          language === 'hi' ? 'कार्मिक रवाना' : 'deployed'
        } (GD: ${outGdNo.trim()})`
      );
      setIsOutModalOpen(false);
      setOutPersonnelIds([]);
      setOutGdNo('');
      setOutLocation('');
      setOutExpectedDate('');
      setOutSearch('');
      await loadWorkspace(selectedUnitId, true);
      onDataChanged?.();
    } catch (err) {
      toast.error(
        'Failed to mark out-duty',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingOut(false);
    }
  }

  async function handleSaveEditOutDuty(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUnitId || !editingDep) return;
    if (!editGdNo.trim()) {
      toast.error(
        language === 'hi' ? 'रवानगी GD आवश्यक' : 'Ravanagi GD required'
      );
      return;
    }

    setIsSavingEdit(true);
    try {
      const res = await fetch('/api/unit-duties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'EDIT_EXTERNAL_DUTY',
          unitId: selectedUnitId,
          deploymentId: editingDep.id,
          dutyTypeCode: editDutyTypeCode,
          ravanagiGdNo: editGdNo.trim(),
          dutyLocation: editLocation.trim() || null,
          startedAt: istLocalToIso(editStartedLocal),
          expectedReturnDate: editExpectedDate || null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to update out-duty');

      toast.success(
        language === 'hi' ? 'ड्यूटी विवरण सुधारा गया' : 'Out-Duty Updated'
      );
      setEditingDep(null);
      await loadWorkspace(selectedUnitId, true);
      onDataChanged?.();
    } catch (err) {
      toast.error(
        'Update failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleConfirmReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUnitId || returnTargetIds.length === 0) return;
    if (!returnGdNo.trim()) {
      toast.error(
        language === 'hi' ? 'वापसी GD आवश्यक' : 'Return GD required',
        language === 'hi'
          ? 'कृपया वापसी GD संख्या दर्ज करें।'
          : 'Please enter the Return GD number.'
      );
      return;
    }

    setIsSavingReturn(true);
    try {
      const res = await fetch('/api/unit-duties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RETURN_EXTERNAL_DUTY',
          unitId: selectedUnitId,
          deploymentIds: returnTargetIds,
          returnGdNo: returnGdNo.trim(),
          returnedAt: istLocalToIso(returnTimeLocal),
          returnRemarks: returnRemarks.trim() || null,
        }),
      });
      const json = (await res.json()) as { error?: string; returnedCount?: number };
      if (!res.ok) throw new Error(json.error || 'Failed to record return');

      toast.success(
        language === 'hi' ? 'ड्यूटी वापसी दर्ज हुई' : 'Return Recorded',
        `${json.returnedCount ?? returnTargetIds.length} ${
          language === 'hi' ? 'कार्मिक वापस थाने पर उपलब्ध' : 'returned to unit'
        }`
      );
      setReturnTargetIds([]);
      setReturnGdNo('');
      setReturnRemarks('');
      setSelectedDeploymentIds([]);
      await loadWorkspace(selectedUnitId, true);
      onDataChanged?.();
    } catch (err) {
      toast.error(
        'Failed to record return',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingReturn(false);
    }
  }

  async function handleConfirmCancelOutDuty(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUnitId || cancelTargetIds.length === 0) return;

    setIsSavingCancel(true);
    try {
      const res = await fetch('/api/unit-duties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CANCEL_EXTERNAL_DUTY',
          unitId: selectedUnitId,
          deploymentIds: cancelTargetIds,
          cancelReason:
            cancelReason.trim() ||
            (language === 'hi'
              ? 'त्रुटिवश दर्ज रवानगी रद्द'
              : 'Cancelled mistaken out-duty entry'),
        }),
      });
      const json = (await res.json()) as { error?: string; cancelledCount?: number };
      if (!res.ok) throw new Error(json.error || 'Failed to cancel deployment');

      toast.success(
        language === 'hi' ? 'बाहरी ड्यूटी प्रविष्टि रद्द की गई' : 'Out-Duty Cancelled',
        `${json.cancelledCount ?? cancelTargetIds.length}`
      );
      setCancelTargetIds([]);
      setCancelReason('');
      setSelectedDeploymentIds([]);
      await loadWorkspace(selectedUnitId, true);
      onDataChanged?.();
    } catch (err) {
      toast.error(
        'Cancellation failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingCancel(false);
    }
  }

  async function handleAddCustomCatalog(e: React.FormEvent) {
    e.preventDefault();
    if (!catalogModalKind || !catNameEn.trim()) return;

    setIsSavingCatalog(true);
    try {
      const res = await fetch('/api/duty-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: catalogModalKind,
          name_en: catNameEn.trim(),
          name_hi: catNameHi.trim() || catNameEn.trim(),
          short_label: catShortLabel.trim() || catNameEn.trim().slice(0, 10),
          is_station_desk: catIsDesk,
          unit_scope: catUnitScope,
          badge_tone: catTone,
          show_dedicated_tv_col: catDedicatedTvCol,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        item?: { code: string; name_en: string };
      };
      if (!res.ok) throw new Error(json.error || 'Unable to add category');

      toast.success(
        language === 'hi' ? 'नया विकल्प जुड़ गया' : 'Category added',
        json.item?.name_en || catNameEn.trim()
      );
      if (catalogModalKind === 'EXTERNAL_DUTY_TYPE' && json.item?.code) {
        setOutDutyTypeCode(json.item.code);
      } else if (catalogModalKind === 'DUTY_POST' && json.item?.code) {
        setBulkPostCode(json.item.code);
      }
      setCatalogModalKind(null);
      setCatNameEn('');
      setCatNameHi('');
      setCatShortLabel('');
      if (reopenOutModalAfterCatalog) {
        setReopenOutModalAfterCatalog(false);
        setIsOutModalOpen(true);
      }
      await loadWorkspace(selectedUnitId, true);
      onDataChanged?.();
    } catch (err) {
      toast.error(
        'Failed to add item',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSavingCatalog(false);
    }
  }

  if (isLoading && !data) {
    return <TableSkeleton rows={6} />;
  }

  const units = data?.units ?? [];

  return (
    <div className="space-y-4">
      {/* Unit selector & Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          {!hideUnitSelector && units.length > 1 && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {language === 'hi' ? 'इकाई / थाना चुनें' : 'Select Unit'}
              </label>
              <select
                value={selectedUnitId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedUnitId(nextId);
                  onUnitChange?.(nextId);
                  void loadWorkspace(nextId, false);
                }}
                className="mt-1 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0F2744] outline-none focus:border-[#0F2744] sm:h-9 sm:min-h-0"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {language === 'hi' ? `${u.name_hi} (${u.name_en})` : u.name_en}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <p className="text-sm font-bold text-[#0F2744]">
              {language === 'hi'
                ? 'बाहरी ड्यूटी व वर्क प्रोफ़ाइल'
                : 'Out-Duty & Work Profile'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => void loadWorkspace(selectedUnitId, true)}
            disabled={isRefreshing}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 sm:h-9 sm:min-h-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCatNameEn('');
              setCatNameHi('');
              setCatShortLabel('');
              setCatTone('rose');
              setCatDedicatedTvCol(false);
              setReopenOutModalAfterCatalog(false);
              setCatalogModalKind('EXTERNAL_DUTY_TYPE');
            }}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 sm:h-9 sm:min-h-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{language === 'hi' ? 'नया ड्यूटी प्रकार' : 'New Duty Type'}</span>
          </button>

          {!hidePostsTab && (
            <button
              type="button"
              onClick={() => {
                setCatNameEn('');
                setCatNameHi('');
                setCatShortLabel('');
                setCatIsDesk(true);
                setCatUnitScope(getDefaultDutyPostScopeForUnit(selectedUnitType));
                setReopenOutModalAfterCatalog(false);
                setCatalogModalKind('DUTY_POST');
              }}
              className="col-span-2 inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 sm:col-span-1 sm:h-9 sm:min-h-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {language === 'hi' ? 'नया वर्क प्रोफ़ाइल' : 'New Work Profile'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setOutPersonnelIds([]);
              setOutGdNo('');
              setOutLocation('');
              setOutStartedLocal(formatIstLocalInput());
              setOutExpectedDate('');
              setIsOutModalOpen(true);
            }}
            className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-3.5 text-xs font-semibold text-white shadow-xs hover:bg-[#173a63] sm:col-span-1 sm:h-9 sm:min-h-0"
          >
            <MapPin className="h-3.5 w-3.5 text-amber-300" />
            <span>
              {language === 'hi'
                ? 'बाहरी ड्यूटी रवानगी'
                : 'Mark Out-Duty'}
            </span>
          </button>
        </div>
      </div>

      {/* Live Strength Breakdown Bar */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {language === 'hi' ? 'कुल तैनात बल' : 'Total Posted'}
          </p>
          <p className="mt-1 text-2xl font-bold text-[#0F2744]">{metrics.totalPosted}</p>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-700">
            {language === 'hi' ? 'अवकाश पर' : 'On Leave'}
          </p>
          <p className="mt-1 text-2xl font-bold text-rose-800">{metrics.totalOutLeave}</p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
            RJB Duty
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-900">{metrics.rjbCount}</p>
        </div>

        <div className="rounded-xl border border-orange-200 bg-orange-50/80 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-800">
            Yellow Zone
          </p>
          <p className="mt-1 text-2xl font-bold text-orange-900">{metrics.yellowCount}</p>
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-800">
            {language === 'hi' ? 'अन्य बाहरी ड्यूटी' : 'Other Out-Duty'}
          </p>
          <p className="mt-1 text-2xl font-bold text-indigo-900">
            {metrics.otherExternalCount}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
            {language === 'hi' ? 'वास्तविक उपलब्ध बल' : 'Actual Present'}
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <p className="text-2xl font-bold text-emerald-900">
              {metrics.actualPresent}
            </p>
            <span className="text-xs font-bold text-emerald-700">
              ({metrics.presentPct}%)
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-emerald-800">
            {language === 'hi'
              ? `थाना डेस्क: ${metrics.totalStationDeskPresent} | फील्ड: ${metrics.fieldPresent}`
              : `Desk: ${metrics.totalStationDeskPresent} | Field: ${metrics.fieldPresent}`}
          </p>
        </div>
      </div>

      {/* Unit Work Profile / Section Chips */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
        <span className="text-xs font-bold text-slate-600">
          {getWorkProfileSectionTitle(selectedUnitType, language)}:
        </span>
        {(data?.dutyPosts ?? [])
          .filter(
            (p) =>
              (isDutyPostAllowedForUnit(p, selectedUnitType) && p.is_station_desk) ||
              (metrics.deskPostCounts[p.code] ?? 0) > 0
          )
          .map((post) => {
            const cnt = metrics.deskPostCounts[post.code] ?? 0;
            return (
              <span
                key={post.code}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  cnt > 0
                    ? 'border-indigo-200 bg-white text-[#0F2744]'
                    : 'border-slate-200 bg-slate-100 text-slate-400'
                }`}
              >
                <span>{language === 'hi' ? post.name_hi : post.short_label}:</span>
                <span className="font-bold">{cnt}</span>
              </span>
            );
          })}
      </div>

      {/* Sub-navigation + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setSubTab('OUT_DUTY')}
            className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
              subTab === 'OUT_DUTY'
                ? 'bg-[#0F2744] text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {language === 'hi'
              ? `सक्रिय बाहरी ड्यूटी (${data?.activeDeployments.length ?? 0})`
              : `Active Out-Duty (${data?.activeDeployments.length ?? 0})`}
          </button>

          {!hidePostsTab && (
            <button
              type="button"
              onClick={() => setSubTab('DUTY_POSTS')}
              className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
                subTab === 'DUTY_POSTS'
                  ? 'bg-[#0F2744] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span>
                {selectedUnitType === 'POLICE_LINE'
                  ? language === 'hi'
                    ? 'पुलिस लाइन अनुभाग (वर्क प्रोफ़ाइल)'
                    : 'Police Line Offices (Work Profile)'
                  : language === 'hi'
                    ? 'वर्क प्रोफ़ाइल / कार्य-पद'
                    : 'Work Profile / Posts'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSubTab('HISTORY')}
            className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors sm:h-8 sm:min-h-0 ${
              subTab === 'HISTORY'
                ? 'bg-[#0F2744] text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {language === 'hi'
              ? `वापसी / रद्द इतिहास (${data?.recentDeployments.length ?? 0})`
              : `Out-Duty Log (${data?.recentDeployments.length ?? 0})`}
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                language === 'hi' ? 'नाम / PNO / GD खोजें...' : 'Search name / PNO / GD...'
              }
              className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-white pr-8 pl-8 text-xs outline-none focus:border-[#0F2744] sm:h-9 sm:min-h-0"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {(subTab === 'OUT_DUTY' || subTab === 'HISTORY') && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-[#0F2744] sm:h-9 sm:min-h-0 sm:w-auto"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी बाहरी ड्यूटी' : 'All Out-Duty Types'}
              </option>
              {(data?.externalDutyTypes ?? []).map((t) => (
                <option key={t.code} value={t.code}>
                  {language === 'hi' ? t.name_hi : t.name_en}
                </option>
              ))}
            </select>
          )}

          {subTab === 'HISTORY' && (
            <>
              <select
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(
                    e.target.value as 'ALL' | 'RETURNED' | 'CANCELLED'
                  )
                }
                className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-[#0F2744] sm:h-9 sm:min-h-0 sm:w-auto"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}
                </option>
                <option value="RETURNED">RETURNED</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
              <button
                type="button"
                disabled={filteredRecentDeployments.length === 0}
                onClick={() => {
                  const headers = [
                    'Personnel',
                    'PNO',
                    'Duty Type',
                    'Location',
                    'Status',
                    'Ravanagi GD',
                    'Departed At',
                    'Return GD',
                    'Returned At',
                    'Remarks',
                  ];
                  const rows = filteredRecentDeployments.map((d) => {
                    const person = staffById[d.personnel_id];
                    const dutyType = typesByCode[d.duty_type_code];
                    return [
                      person?.full_name ?? d.personnel_id,
                      person?.pno_number ?? '—',
                      dutyType ? dutyType.name_en : d.duty_type_code,
                      d.duty_location ?? '—',
                      d.status,
                      d.ravanagi_gd_no,
                      formatTimestampIst(d.started_at, 'en'),
                      d.return_gd_no ?? '—',
                      d.returned_at ? formatTimestampIst(d.returned_at, 'en') : '—',
                      d.return_remarks ?? '—',
                    ];
                  });
                  downloadCsv(`out-duty-log-${todayIstYmd}.csv`, headers, rows);
                }}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
            </>
          )}

          {subTab === 'DUTY_POSTS' && !hidePostsTab && (
            <select
              value={postFilter}
              onChange={(e) => {
                setPostFilter(e.target.value);
                setPostDisplayLimit(100);
              }}
              className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-[#0F2744] sm:h-9 sm:min-h-0 sm:w-auto"
            >
              <option value="ALL">
                {language === 'hi' ? 'सभी वर्क प्रोफ़ाइल' : 'All Work Profiles'}
              </option>
              <option value="UNASSIGNED">
                {language === 'hi' ? 'अचिह्नित' : 'Unassigned'}
              </option>
              {scopedDutyPosts.map((p) => (
                <option key={p.code} value={p.code}>
                  {language === 'hi' ? p.name_hi : p.name_en}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* TAB 1: Active External Duties (RJB / Yellow Zone / etc.) */}
      {subTab === 'OUT_DUTY' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white shadow-xs">
          {selectedDeploymentIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-emerald-50/70 px-4 py-2.5">
              <span className="text-xs font-semibold text-emerald-900">
                {selectedDeploymentIds.length}{' '}
                {language === 'hi' ? 'चयनित कर्मी' : 'selected on out-duty'}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCancelTargetIds(selectedDeploymentIds);
                    setCancelReason('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {language === 'hi'
                    ? `रद्द करें (${selectedDeploymentIds.length})`
                    : `Cancel (${selectedDeploymentIds.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReturnTargetIds(selectedDeploymentIds);
                    setReturnGdNo('');
                    setReturnTimeLocal(formatIstLocalInput());
                    setReturnRemarks('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  {language === 'hi'
                    ? `एक साथ वापसी दर्ज करें (${selectedDeploymentIds.length})`
                    : `Bulk Mark Return (${selectedDeploymentIds.length})`}
                </button>
              </div>
            </div>
          )}

          {filteredActiveDeployments.length === 0 ? (
            <div className="p-10 text-center">
              <MapPin className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-700">
                {language === 'hi'
                  ? 'कोई सक्रिय बाहरी ड्यूटी नहीं।'
                  : 'No active out-duty deployments.'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (< 768px) */}
              <div className="divide-y divide-slate-100 md:hidden">
                <div className="flex items-center justify-between bg-slate-50/70 px-3.5 py-2 text-xs">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={
                        filteredActiveDeployments.length > 0 &&
                        filteredActiveDeployments.every((d) =>
                          selectedDeploymentIds.includes(d.id)
                        )
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedDeploymentIds(
                            filteredActiveDeployments.map((d) => d.id)
                          );
                        } else {
                          setSelectedDeploymentIds([]);
                        }
                      }}
                    />
                    <span>
                      {language === 'hi'
                        ? `सभी चुनें (${filteredActiveDeployments.length})`
                        : `Select All (${filteredActiveDeployments.length})`}
                    </span>
                  </label>
                </div>
                {filteredActiveDeployments.map((dep) => {
                  const person = staffById[dep.personnel_id];
                  const rank = person?.rank_id ? ranksById[person.rank_id] : undefined;
                  const dutyType = typesByCode[dep.duty_type_code];
                  const checked = selectedDeploymentIds.includes(dep.id);
                  const isReturnOverdue = Boolean(
                    dep.expected_return_date && dep.expected_return_date < todayIstYmd
                  );

                  return (
                    <div key={dep.id} className="space-y-2 p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedDeploymentIds((prev) =>
                                e.target.checked
                                  ? [...prev, dep.id]
                                  : prev.filter((id) => id !== dep.id)
                              );
                            }}
                          />
                          <div>
                            <p className="font-bold text-[#0F2744]">
                              {person?.full_name ?? dep.personnel_id}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {rank ? `${rank.name_hi} (${rank.code})` : ''} · PNO:{' '}
                              {person?.pno_number || '—'}
                            </p>
                            {(person?.mobile || person?.cug_number) && (
                              <a
                                href={`tel:${(person.mobile || person.cug_number || '').replace(/[^\d+]/g, '')}`}
                                className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] hover:underline"
                              >
                                <Phone className="h-3 w-3" />
                                <span>{person.mobile || person.cug_number}</span>
                              </a>
                            )}
                          </div>
                        </label>
                        <div className="flex flex-col items-end gap-1">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${getDutyToneLight(
                              dutyType?.badge_tone
                            )}`}
                          >
                            {dutyType
                              ? language === 'hi'
                                ? dutyType.name_hi
                                : dutyType.name_en
                              : dep.duty_type_code}
                          </span>
                          {isReturnOverdue && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              <span>{language === 'hi' ? 'वापसी विलंबित' : 'Return Overdue'}</span>
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        GD: <span className="font-semibold">{dep.ravanagi_gd_no}</span> ·{' '}
                        {formatTimestampIst(dep.started_at, language)}
                        {dep.duty_location ? ` · ${dep.duty_location}` : ''}
                      </p>
                      <div className="grid grid-cols-3 gap-1.5 border-t border-slate-100 pt-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDep(dep);
                            setEditDutyTypeCode(dep.duty_type_code);
                            setEditGdNo(dep.ravanagi_gd_no);
                            setEditLocation(dep.duty_location ?? '');
                            setEditStartedLocal(formatIstLocalInput(dep.started_at));
                            setEditExpectedDate(dep.expected_return_date ?? '');
                          }}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700"
                        >
                          <Edit2 className="h-3 w-3" />
                          <span>{language === 'hi' ? 'सुधारें' : 'Edit'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCancelTargetIds([dep.id]);
                            setCancelReason('');
                          }}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-rose-200 bg-rose-50 px-2 text-xs font-semibold text-rose-700"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{language === 'hi' ? 'रद्द' : 'Cancel'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReturnTargetIds([dep.id]);
                            setReturnGdNo('');
                            setReturnTimeLocal(formatIstLocalInput());
                            setReturnRemarks('');
                          }}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-emerald-300 bg-emerald-50 px-2 text-xs font-semibold text-emerald-800"
                        >
                          <LogIn className="h-3 w-3" />
                          <span>{language === 'hi' ? 'वापसी' : 'Return'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="w-9 px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={
                            filteredActiveDeployments.length > 0 &&
                            filteredActiveDeployments.every((d) =>
                              selectedDeploymentIds.includes(d.id)
                            )
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedDeploymentIds(
                                filteredActiveDeployments.map((d) => d.id)
                              );
                            } else {
                              setSelectedDeploymentIds([]);
                            }
                          }}
                        />
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'कार्मिक / रैंक / PNO' : 'Personnel / Rank'}
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'ड्यूटी प्रकार' : 'Duty Type'}
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'ड्यूटी स्थान / टिप्पणी' : 'Location / Point'}
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'रवानगी GD व समय' : 'Ravanagi GD & Time'}
                      </th>
                      <th className="px-3 py-2.5 text-right">
                        {language === 'hi' ? 'कार्रवाई' : 'Action'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredActiveDeployments.map((dep) => {
                      const person = staffById[dep.personnel_id];
                      const rank = person?.rank_id ? ranksById[person.rank_id] : undefined;
                      const dutyType = typesByCode[dep.duty_type_code];
                      const checked = selectedDeploymentIds.includes(dep.id);
                      const isReturnOverdue = Boolean(
                        dep.expected_return_date && dep.expected_return_date < todayIstYmd
                      );

                      return (
                        <tr key={dep.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedDeploymentIds((prev) =>
                                  e.target.checked
                                    ? [...prev, dep.id]
                                    : prev.filter((id) => id !== dep.id)
                                );
                              }}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-[#0F2744]">
                              {person?.full_name ?? dep.personnel_id}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {rank ? `${rank.name_hi} (${rank.code})` : ''} · PNO:{' '}
                              {person?.pno_number || '—'}
                            </p>
                            {(person?.mobile || person?.cug_number) && (
                              <a
                                href={`tel:${(person.mobile || person.cug_number || '').replace(/[^\d+]/g, '')}`}
                                className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] hover:underline"
                              >
                                <Phone className="h-3 w-3" />
                                <span>{person.mobile || person.cug_number}</span>
                              </a>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                                dutyType?.badge_tone
                              )}`}
                            >
                              {dutyType
                                ? language === 'hi'
                                  ? dutyType.name_hi
                                  : dutyType.name_en
                                : dep.duty_type_code}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            {dep.duty_location || '—'}
                            {dep.expected_return_date && (
                              <p
                                className={`text-[11px] ${
                                  isReturnOverdue
                                    ? 'font-bold text-rose-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {language === 'hi' ? 'संभावित वापसी:' : 'Est. Return:'}{' '}
                                {formatDisplayDate(dep.expected_return_date, language)}
                                {isReturnOverdue
                                  ? language === 'hi'
                                    ? ' (विलंबित)'
                                    : ' (Overdue)'
                                  : ''}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-slate-800">
                              GD: {dep.ravanagi_gd_no}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {formatTimestampIst(dep.started_at, language)}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDep(dep);
                                  setEditDutyTypeCode(dep.duty_type_code);
                                  setEditGdNo(dep.ravanagi_gd_no);
                                  setEditLocation(dep.duty_location ?? '');
                                  setEditStartedLocal(formatIstLocalInput(dep.started_at));
                                  setEditExpectedDate(dep.expected_return_date ?? '');
                                }}
                                title={language === 'hi' ? 'सुधारें' : 'Edit'}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCancelTargetIds([dep.id]);
                                  setCancelReason('');
                                }}
                                title={language === 'hi' ? 'गलत प्रविष्टि रद्द करें' : 'Cancel entry'}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReturnTargetIds([dep.id]);
                                  setReturnGdNo('');
                                  setReturnTimeLocal(formatIstLocalInput());
                                  setReturnRemarks('');
                                }}
                                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <LogIn className="h-3.5 w-3.5" />
                                <span>{language === 'hi' ? 'वापसी' : 'Return'}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredStaffForPosts.length > displayedStaffForPosts.length && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs">
                  <span className="text-slate-600">
                    {language === 'hi'
                      ? `${displayedStaffForPosts.length} / ${filteredStaffForPosts.length} कार्मिक दिखाए जा रहे हैं`
                      : `Showing ${displayedStaffForPosts.length} of ${filteredStaffForPosts.length} personnel`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPostDisplayLimit((prev) => prev + 100)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-[#0F2744] hover:bg-slate-100"
                  >
                    {language === 'hi' ? 'और 100 दिखाएँ' : 'Show +100 More'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: Station Duty Posts (SSI, CCTNS, GD Office, Malkhana, etc.) */}
      {subTab === 'DUTY_POSTS' && !hidePostsTab && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white shadow-xs">
          {selectedStaffForPost.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-indigo-50/70 px-4 py-2.5">
              <span className="text-xs font-semibold text-[#0F2744]">
                {selectedStaffForPost.length}{' '}
                {language === 'hi' ? 'चयनित कर्मी' : 'staff selected'}
              </span>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <select
                  value={bulkPostCode}
                  onChange={(e) => setBulkPostCode(e.target.value)}
                  className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 sm:h-8 sm:min-h-0"
                >
                  <option value="">
                    {language === 'hi' ? '— वर्क प्रोफ़ाइल चुनें —' : '— Select Work Profile —'}
                  </option>
                  {scopedDutyPosts.map((p) => (
                    <option key={p.code} value={p.code}>
                      {language === 'hi' ? p.name_hi : p.name_en}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={bulkPostNote}
                  onChange={(e) => setBulkPostNote(e.target.value)}
                  placeholder={language === 'hi' ? 'विवरण / चौकी नाम' : 'Note / post name'}
                  className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs sm:h-8 sm:min-h-0 sm:w-44"
                />
                <button
                  type="button"
                  disabled={!bulkPostCode || isSavingPost}
                  onClick={() =>
                    void handleAssignDutyPost(
                      selectedStaffForPost,
                      bulkPostCode || null,
                      bulkPostNote
                    )
                  }
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#0F2744] px-3 text-xs font-semibold text-white disabled:opacity-50 sm:h-8 sm:min-h-0"
                >
                  {isSavingPost && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {language === 'hi' ? 'पद लागू करें' : 'Assign Post'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const eligibleIds = selectedStaffForPost.filter((pid) => {
                      const lv = data?.activeLeavesByApplicant[pid];
                      const isLeaveOut =
                        lv?.status === 'DEPARTED' || lv?.status === 'OVERSTAY';
                      const isExtOut = Boolean(activeDeployByPersonId[pid]);
                      return !isLeaveOut && !isExtOut;
                    });
                    if (eligibleIds.length === 0) {
                      toast.error(
                        language === 'hi' ? 'कोई उपलब्ध कर्मी नहीं' : 'No eligible staff',
                        language === 'hi'
                          ? 'चयनित कर्मी पहले से अवकाश या बाहरी ड्यूटी पर हैं।'
                          : 'Selected personnel are already on leave or out-duty.'
                      );
                      return;
                    }
                    setOutPersonnelIds(eligibleIds);
                    setOutSearch('');
                    setOutRankFilter('ALL');
                    setOutPostFilter('ALL');
                    setOutGdNo('');
                    setOutLocation('');
                    setOutStartedLocal(formatIstLocalInput());
                    setOutExpectedDate('');
                    setIsOutModalOpen(true);
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 sm:h-8 sm:min-h-0"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>{language === 'hi' ? 'बाहरी ड्यूटी भेजें' : 'Send to Out-Duty'}</span>
                </button>
              </div>
            </div>
          )}

          {filteredStaffForPosts.length === 0 ? (
            <div className="p-10 text-center">
              <Users className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-700">
                {language === 'hi'
                  ? 'खोज या फ़िल्टर से मेल खाने वाला कोई कर्मी नहीं मिला।'
                  : 'No personnel match the current search or post filter.'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (< 768px) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {displayedStaffForPosts.map((person) => {
                  const rank = person.rank_id ? ranksById[person.rank_id] : undefined;
                  const lv = data?.activeLeavesByApplicant[person.id];
                  const ext = activeDeployByPersonId[person.id];
                  const extType = ext ? typesByCode[ext.duty_type_code] : undefined;
                  const checked = selectedStaffForPost.includes(person.id);
                  const isBusy = savingSinglePostId === person.id;

                  return (
                    <div key={person.id} className="space-y-2 p-3.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedStaffForPost((prev) =>
                                e.target.checked
                                  ? [...prev, person.id]
                                  : prev.filter((id) => id !== person.id)
                              );
                            }}
                          />
                          <div>
                            <p className="font-bold text-[#0F2744]">{person.full_name}</p>
                            <p className="text-[11px] text-slate-500">
                              {rank ? `${rank.name_hi} (${rank.code})` : ''} · PNO:{' '}
                              {person.pno_number || '—'}
                            </p>
                          </div>
                        </label>

                        {lv?.status === 'OVERSTAY' ? (
                          <span className="rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                            {language === 'hi' ? 'ओवरस्टे' : 'OVERSTAY'}
                          </span>
                        ) : lv?.status === 'DEPARTED' ? (
                          <span className="rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                            {language === 'hi' ? 'अवकाश पर' : `ON ${lv.leave_type}`}
                          </span>
                        ) : ext ? (
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${getDutyToneLight(
                              extType?.badge_tone
                            )}`}
                          >
                            {extType
                              ? language === 'hi'
                                ? extType.name_hi
                                : extType.name_en
                              : ext.duty_type_code}
                          </span>
                        ) : (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            {language === 'hi' ? 'उपस्थित' : 'Present'}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={person.duty_post_code ?? ''}
                          disabled={isBusy}
                          onChange={(e) => {
                            const nextCode = e.target.value || null;
                            void handleAssignDutyPost(
                              [person.id],
                              nextCode,
                              person.duty_post_note ?? '',
                              person.id
                            );
                          }}
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F2744]"
                        >
                          <option value="">
                            {language === 'hi' ? '— सामान्य / अचिह्नित —' : '— Unassigned —'}
                          </option>
                          {(data?.dutyPosts ?? [])
                            .filter((p) =>
                              isDutyPostAllowedForUnit(
                                p,
                                selectedUnitType,
                                person.duty_post_code
                              )
                            )
                            .map((p) => (
                              <option key={p.code} value={p.code}>
                                {language === 'hi' ? p.name_hi : p.name_en}
                              </option>
                            ))}
                        </select>
                        {person.duty_post_code && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNotePerson(person);
                              setNoteInput(person.duty_post_note ?? '');
                            }}
                            className="inline-flex h-8 items-center whitespace-nowrap rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-600"
                          >
                            {person.duty_post_note
                              ? person.duty_post_note
                              : language === 'hi'
                                ? '+ टिप्पणी'
                                : '+ Note'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="w-9 px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={
                            filteredStaffForPosts.length > 0 &&
                            filteredStaffForPosts.every((s) =>
                              selectedStaffForPost.includes(s.id)
                            )
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedStaffForPost(filteredStaffForPosts.map((s) => s.id));
                            } else {
                              setSelectedStaffForPost([]);
                            }
                          }}
                        />
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'कार्मिक / रैंक / PNO' : 'Personnel / Rank'}
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'वर्तमान स्थिति' : 'Current Availability'}
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'वर्क प्रोफ़ाइल / पद' : 'Work Profile'}
                      </th>
                      <th className="px-3 py-2.5">
                        {language === 'hi' ? 'विवरण / चौकी' : 'Post Note / Beat'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayedStaffForPosts.map((person) => {
                      const rank = person.rank_id ? ranksById[person.rank_id] : undefined;
                      const lv = data?.activeLeavesByApplicant[person.id];
                      const ext = activeDeployByPersonId[person.id];
                      const extType = ext ? typesByCode[ext.duty_type_code] : undefined;
                      const checked = selectedStaffForPost.includes(person.id);
                      const isBusy = savingSinglePostId === person.id;

                      return (
                        <tr key={person.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedStaffForPost((prev) =>
                                  e.target.checked
                                    ? [...prev, person.id]
                                    : prev.filter((id) => id !== person.id)
                                );
                              }}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-[#0F2744]">{person.full_name}</p>
                            <p className="text-[11px] text-slate-500">
                              {rank ? `${rank.name_hi} (${rank.code})` : ''} · PNO:{' '}
                              {person.pno_number || '—'}
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            {lv?.status === 'OVERSTAY' ? (
                              <span className="inline-flex rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-800">
                                {language === 'hi' ? 'ओवरस्टे' : 'OVERSTAY'}
                              </span>
                            ) : lv?.status === 'DEPARTED' ? (
                              <span className="inline-flex rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-800">
                                {language === 'hi' ? 'अवकाश पर' : `ON ${lv.leave_type}`}
                              </span>
                            ) : ext ? (
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                                  extType?.badge_tone
                                )}`}
                              >
                                {extType
                                  ? language === 'hi'
                                    ? extType.name_hi
                                    : extType.name_en
                                  : ext.duty_type_code}
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                {language === 'hi' ? 'थाने पर उपस्थित' : 'Present at Unit'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <select
                                value={person.duty_post_code ?? ''}
                                disabled={isBusy}
                                onChange={(e) => {
                                  const nextCode = e.target.value || null;
                                  void handleAssignDutyPost(
                                    [person.id],
                                    nextCode,
                                    person.duty_post_note ?? '',
                                    person.id
                                  );
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F2744] outline-none focus:border-[#0F2744] disabled:opacity-60"
                              >
                                <option value="">
                                  {language === 'hi' ? '— सामान्य / अचिह्नित —' : '— Unassigned —'}
                                </option>
                                {(data?.dutyPosts ?? [])
                                  .filter((p) =>
                                    isDutyPostAllowedForUnit(
                                      p,
                                      selectedUnitType,
                                      person.duty_post_code
                                    )
                                  )
                                  .map((p) => (
                                    <option key={p.code} value={p.code}>
                                      {language === 'hi' ? p.name_hi : p.name_en}
                                    </option>
                                  ))}
                              </select>
                              {isBusy && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F2744]" />
                              )}
                              {person.duty_post_code === 'SSI' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                  <UserCheck className="h-3 w-3" />
                                  {language === 'hi' ? 'SHO अवकाश पर कार्यवाहक' : 'Acting on SHO Leave'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            {person.duty_post_code ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNotePerson(person);
                                  setNoteInput(person.duty_post_note ?? '');
                                }}
                                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] text-slate-700 hover:bg-slate-100"
                              >
                                <Edit2 className="h-2.5 w-2.5" />
                                <span>
                                  {person.duty_post_note ||
                                    (language === 'hi' ? 'टिप्पणी जोड़ें' : 'Add note')}
                                </span>
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredStaffForPosts.length > displayedStaffForPosts.length && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs">
                  <span className="text-slate-600">
                    {language === 'hi'
                      ? `${displayedStaffForPosts.length} / ${filteredStaffForPosts.length} कार्मिक दिखाए जा रहे हैं`
                      : `Showing ${displayedStaffForPosts.length} of ${filteredStaffForPosts.length} personnel`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPostDisplayLimit((prev) => prev + 100)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-[#0F2744] hover:bg-slate-100"
                  >
                    {language === 'hi' ? 'और 100 दिखाएँ' : 'Show +100 More'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: Returned / Cancelled Out-Duty History */}
      {subTab === 'HISTORY' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          {filteredRecentDeployments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {language === 'hi'
                ? 'अभी कोई ड्यूटी वापसी/रद्द इतिहास नहीं है।'
                : 'No returned or cancelled out-duty history yet.'}
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100 md:hidden">
                {filteredRecentDeployments.map((dep) => {
                  const person = staffById[dep.personnel_id];
                  const dutyType = typesByCode[dep.duty_type_code];
                  return (
                    <div key={dep.id} className="space-y-1 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-[#0F2744]">
                          {person?.full_name ?? dep.personnel_id}{' '}
                          <span className="font-normal text-slate-500">
                            ({person?.pno_number || '—'})
                          </span>
                        </p>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            dep.status === 'CANCELLED'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {dep.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {dutyType
                          ? language === 'hi'
                            ? dutyType.name_hi
                            : dutyType.name_en
                          : dep.duty_type_code}{' '}
                        · Dep GD: {dep.ravanagi_gd_no}
                      </p>
                      <p className="text-[11px] text-emerald-700">
                        Ret GD: {dep.return_gd_no || '—'} ·{' '}
                        {dep.returned_at
                          ? formatTimestampIst(dep.returned_at, language)
                          : '—'}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">{language === 'hi' ? 'कार्मिक' : 'Personnel'}</th>
                      <th className="px-3 py-2.5">{language === 'hi' ? 'ड्यूटी' : 'Duty'}</th>
                      <th className="px-3 py-2.5">{language === 'hi' ? 'स्थिति' : 'Status'}</th>
                      <th className="px-3 py-2.5">{language === 'hi' ? 'रवानगी GD' : 'Ravanagi GD'}</th>
                      <th className="px-3 py-2.5">{language === 'hi' ? 'वापसी GD' : 'Return GD'}</th>
                      <th className="px-3 py-2.5">{language === 'hi' ? 'विवरण' : 'Remarks'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecentDeployments.map((dep) => {
                      const person = staffById[dep.personnel_id];
                      const dutyType = typesByCode[dep.duty_type_code];
                      return (
                        <tr key={dep.id}>
                          <td className="px-3 py-2.5 font-semibold text-[#0F2744]">
                            {person?.full_name ?? dep.personnel_id}{' '}
                            <span className="font-normal text-slate-500">
                              ({person?.pno_number || '—'})
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getDutyToneLight(
                                dutyType?.badge_tone
                              )}`}
                            >
                              {dutyType
                                ? language === 'hi'
                                  ? dutyType.name_hi
                                  : dutyType.name_en
                                : dep.duty_type_code}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                dep.status === 'CANCELLED'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {dep.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {dep.ravanagi_gd_no} · {formatTimestampIst(dep.started_at, language)}
                          </td>
                          <td className="px-3 py-2.5 text-emerald-700">
                            {dep.return_gd_no || '—'} ·{' '}
                            {dep.returned_at
                              ? formatTimestampIst(dep.returned_at, language)
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-500">
                            {dep.return_remarks || dep.duty_location || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredStaffForPosts.length > displayedStaffForPosts.length && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs">
                  <span className="text-slate-600">
                    {language === 'hi'
                      ? `${displayedStaffForPosts.length} / ${filteredStaffForPosts.length} कार्मिक दिखाए जा रहे हैं`
                      : `Showing ${displayedStaffForPosts.length} of ${filteredStaffForPosts.length} personnel`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPostDisplayLimit((prev) => prev + 100)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-[#0F2744] hover:bg-slate-100"
                  >
                    {language === 'hi' ? 'और 100 दिखाएँ' : 'Show +100 More'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* MODAL: Mark Out-Duty Deployment (Multi-Select Staff) */}
      <Modal
        open={isOutModalOpen}
        onClose={() => {
          if (!isSavingOut) setIsOutModalOpen(false);
        }}
        title={
          language === 'hi' ? 'बाहरी ड्यूटी रवानगी' : 'Mark Out-Duty'
        }
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSubmitOutDuty} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'ड्यूटी का प्रकार *' : 'Duty Type *'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setIsOutModalOpen(false);
                    setReopenOutModalAfterCatalog(true);
                    setCatNameEn('');
                    setCatNameHi('');
                    setCatShortLabel('');
                    setCatTone('rose');
                    setCatDedicatedTvCol(false);
                    setCatalogModalKind('EXTERNAL_DUTY_TYPE');
                  }}
                  className="text-[11px] font-bold text-[#0F2744] underline"
                >
                  + {language === 'hi' ? 'नया प्रकार जोड़ें' : 'Add Custom Type'}
                </button>
              </div>
              <select
                value={outDutyTypeCode}
                onChange={(e) => setOutDutyTypeCode(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-[#0F2744]"
              >
                {(data?.externalDutyTypes ?? []).map((t) => (
                  <option key={t.code} value={t.code}>
                    {language === 'hi' ? `${t.name_hi} (${t.name_en})` : t.name_en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'रवानगी GD संख्या *' : 'Ravanagi GD Number *'}
              </label>
              <input
                type="text"
                value={outGdNo}
                onChange={(e) => setOutGdNo(e.target.value)}
                required
                placeholder={language === 'hi' ? 'उदा. GD-42' : 'e.g. GD-42'}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'रवानगी दिनांक व समय (IST)' : 'Departure Date & Time (IST)'}
              </label>
              <input
                type="datetime-local"
                value={outStartedLocal}
                onChange={(e) => setOutStartedLocal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'संभावित वापसी तिथि (वैकल्पिक)' : 'Expected Return Date'}
              </label>
              <input
                type="date"
                min={todayIstYmd}
                value={outExpectedDate}
                onChange={(e) => setOutExpectedDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {[
                  { label: language === 'hi' ? 'आज' : 'Today', days: 0 },
                  { label: language === 'hi' ? 'कल' : 'Tomorrow', days: 1 },
                  { label: '+3d', days: 3 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setOutExpectedDate(addDaysToYmd(todayIstYmd, preset.days))}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {preset.label}
                  </button>
                ))}
                {outExpectedDate && (
                  <button
                    type="button"
                    onClick={() => setOutExpectedDate('')}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-500 hover:bg-slate-50"
                  >
                    {language === 'hi' ? 'साफ़' : 'Clear'}
                  </button>
                )}
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'ड्यूटी पॉइंट / लोकेशन' : 'Duty Point / Location'}
              </label>
              <input
                type="text"
                value={outLocation}
                onChange={(e) => setOutLocation(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'जैसे RJB गेट-3 या बैरियर-2'
                    : 'e.g. RJB Sector 2 / Barrier 4'
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
              />
            </div>
          </div>

          {/* Multi-select staff checklist */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi'
                    ? `कार्मिक चुनें (${outPersonnelIds.length} चयनित)`
                    : `Select Personnel (${outPersonnelIds.length} selected)`}
                </label>
                {eligibleStaffForOutDuty.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const visibleIds = eligibleStaffForOutDuty.map((p) => p.id);
                      const allChecked = visibleIds.every((id) =>
                        outPersonnelIds.includes(id)
                      );
                      if (allChecked) {
                        setOutPersonnelIds((prev) =>
                          prev.filter((id) => !visibleIds.includes(id))
                        );
                      } else {
                        setOutPersonnelIds((prev) =>
                          Array.from(new Set([...prev, ...visibleIds]))
                        );
                      }
                    }}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F2744] hover:bg-slate-100"
                  >
                    {eligibleStaffForOutDuty.every((p) => outPersonnelIds.includes(p.id))
                      ? language === 'hi'
                        ? 'सभी हटाएँ'
                        : 'Clear Visible'
                      : language === 'hi'
                        ? 'सभी चुनें'
                        : `Select All (${eligibleStaffForOutDuty.length})`}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Filter by rank"
                  value={outRankFilter}
                  onChange={(e) => setOutRankFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:border-[#0F2744]"
                >
                  <option value="ALL">{language === 'hi' ? 'सभी रैंक' : 'All Ranks'}</option>
                  {['INSP', 'SI', 'HC', 'CONST'].map((rc) => (
                    <option key={rc} value={rc}>
                      {rc}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by post"
                  value={outPostFilter}
                  onChange={(e) => setOutPostFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:border-[#0F2744]"
                >
                  <option value="ALL">{language === 'hi' ? 'सभी पद' : 'All Posts'}</option>
                  <option value="UNASSIGNED">Unassigned</option>
                  {(data?.dutyPosts ?? []).map((dp) => (
                    <option key={dp.code} value={dp.code}>
                      {dp.short_label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={outSearch}
                  onChange={(e) => setOutSearch(e.target.value)}
                  placeholder={language === 'hi' ? 'नाम / PNO खोजें...' : 'Filter staff...'}
                  className="w-40 rounded-lg border border-slate-200 px-2.5 py-1 text-xs outline-none focus:border-[#0F2744]"
                />
              </div>
            </div>

            {outPersonnelIds.some(
              (pid) => data?.activeLeavesByApplicant[pid]?.status === 'APPROVED'
            ) && (
              <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                <span>
                  {language === 'hi'
                    ? 'चयनित कर्मी का आगामी अवकाश स्वीकृत है।'
                    : 'Selected staff has upcoming approved leave.'}
                </span>
              </div>
            )}

            <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/40">
              {eligibleStaffForOutDuty.length === 0 ? (
                <p className="p-4 text-center text-xs text-slate-500">
                  {language === 'hi'
                    ? 'कोई उपलब्ध कर्मी नहीं मिला।'
                    : 'No eligible available staff found.'}
                </p>
              ) : (
                eligibleStaffForOutDuty.map((person) => {
                  const rank = person.rank_id ? ranksById[person.rank_id] : undefined;
                  const post = person.duty_post_code
                    ? postsByCode[person.duty_post_code]
                    : undefined;
                  const approvedLeave =
                    data?.activeLeavesByApplicant[person.id]?.status === 'APPROVED'
                      ? data.activeLeavesByApplicant[person.id]
                      : null;
                  const checked = outPersonnelIds.includes(person.id);

                  return (
                    <label
                      key={person.id}
                      className={`flex cursor-pointer items-center justify-between px-3 py-2 text-xs hover:bg-slate-100/70 ${
                        checked ? 'bg-amber-50/80' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setOutPersonnelIds((prev) =>
                              e.target.checked
                                ? [...prev, person.id]
                                : prev.filter((id) => id !== person.id)
                            );
                          }}
                        />
                        <div>
                          <span className="font-semibold text-[#0F2744]">
                            {person.full_name}
                          </span>
                          <span className="ml-1.5 text-slate-500">
                            ({rank?.code ?? ''} · {person.pno_number || '—'})
                          </span>
                          {approvedLeave && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              {approvedLeave.leave_type} {formatDisplayDate(approvedLeave.start_date, language)}
                            </span>
                          )}
                        </div>
                      </div>
                      {post && (
                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                          {post.short_label}
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIsOutModalOpen(false)}
              disabled={isSavingOut}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingOut || outPersonnelIds.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {isSavingOut && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {language === 'hi'
                ? `रवानगी दर्ज करें (${outPersonnelIds.length})`
                : `Confirm Out-Duty (${outPersonnelIds.length})`}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Edit Active Out-Duty */}
      <Modal
        open={editingDep !== null}
        onClose={() => {
          if (!isSavingEdit) setEditingDep(null);
        }}
        title={language === 'hi' ? 'बाहरी ड्यूटी विवरण सुधारें' : 'Edit Out-Duty Entry'}
      >
        <form onSubmit={handleSaveEditOutDuty} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'ड्यूटी प्रकार *' : 'Duty Type *'}
            </label>
            <select
              value={editDutyTypeCode}
              onChange={(e) => setEditDutyTypeCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {(data?.externalDutyTypes ?? []).map((t) => (
                <option key={t.code} value={t.code}>
                  {language === 'hi' ? `${t.name_hi} (${t.name_en})` : t.name_en}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'रवानगी GD संख्या *' : 'Ravanagi GD *'}
              </label>
              <input
                type="text"
                required
                value={editGdNo}
                onChange={(e) => setEditGdNo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'रवानगी दिनांक व समय' : 'Departure Time'}
              </label>
              <input
                type="datetime-local"
                value={editStartedLocal}
                onChange={(e) => setEditStartedLocal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'ड्यूटी पॉइंट' : 'Location'}
              </label>
              <input
                type="text"
                value={editLocation}
                onChange={(e) => setEditLocation(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'संभावित वापसी तिथि' : 'Expected Return'}
              </label>
              <input
                type="date"
                value={editExpectedDate}
                onChange={(e) => setEditExpectedDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingDep(null)}
              disabled={isSavingEdit}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingEdit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white"
            >
              {isSavingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {language === 'hi' ? 'सुधार सेव करें' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Return from Out-Duty */}
      <Modal
        open={returnTargetIds.length > 0}
        onClose={() => {
          if (!isSavingReturn) setReturnTargetIds([]);
        }}
        title={
          language === 'hi'
            ? `बाहरी ड्यूटी वापसी (${returnTargetIds.length})`
            : `Mark Out-Duty Return (${returnTargetIds.length})`
        }
      >
        <form onSubmit={handleConfirmReturn} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'वापसी GD संख्या *' : 'Return GD Number *'}
            </label>
            <input
              type="text"
              value={returnGdNo}
              onChange={(e) => setReturnGdNo(e.target.value)}
              required
              placeholder={language === 'hi' ? 'उदा. GD-19' : 'e.g. GD-19'}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'वापसी दिनांक व समय (IST)' : 'Return Date & Time (IST)'}
            </label>
            <input
              type="datetime-local"
              value={returnTimeLocal}
              onChange={(e) => setReturnTimeLocal(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'टिप्पणी' : 'Remarks'}
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[
                'Returned timely after duty',
                'Duty handover completed',
                'Recalled back to Thana',
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setReturnRemarks(chip)}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                >
                  {chip}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={returnRemarks}
              onChange={(e) => setReturnRemarks(e.target.value)}
              placeholder={language === 'hi' ? 'जैसे ड्यूटी पूर्ण कर आमद' : 'Returned after duty'}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReturnTargetIds([])}
              disabled={isSavingReturn}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingReturn}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {isSavingReturn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <CheckCircle2 className="h-3.5 w-3.5" />
              {language === 'hi' ? 'वापसी सेव करें' : 'Confirm Return'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Cancel Mistaken Out-Duty Entry */}
      <Modal
        open={cancelTargetIds.length > 0}
        onClose={() => {
          if (!isSavingCancel) setCancelTargetIds([]);
        }}
        title={
          language === 'hi'
            ? `बाहरी ड्यूटी प्रविष्टि रद्द करें (${cancelTargetIds.length})`
            : `Cancel Out-Duty Entry (${cancelTargetIds.length})`
        }
      >
        <form onSubmit={handleConfirmCancelOutDuty} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'रद्द करने का कारण (वैकल्पिक)' : 'Cancellation Reason'}
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[
                'Entered wrong personnel',
                'Duty order cancelled',
                'Duplicate entry',
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setCancelReason(chip)}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                >
                  {chip}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'उदा. गलत नाम/ड्यूटी का चयन'
                  : 'e.g. Entered wrong personnel by mistake'
              }
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCancelTargetIds([])}
              disabled={isSavingCancel}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              {language === 'hi' ? 'पीछे जाएं' : 'Back'}
            </button>
            <button
              type="submit"
              disabled={isSavingCancel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-white"
            >
              {isSavingCancel && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <Trash2 className="h-3.5 w-3.5" />
              {language === 'hi' ? 'प्रविष्टि रद्द करें' : 'Cancel Entry'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Edit Station Post Note */}
      <Modal
        open={editingNotePerson !== null}
        onClose={() => {
          if (!savingSinglePostId) setEditingNotePerson(null);
        }}
        title={
          editingNotePerson
            ? `${editingNotePerson.full_name} — ${
                language === 'hi' ? 'कार्य-पद विवरण' : 'Post Note / Beat'
              }`
            : ''
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingNotePerson) return;
            void handleAssignDutyPost(
              [editingNotePerson.id],
              editingNotePerson.duty_post_code ?? null,
              noteInput.trim(),
              editingNotePerson.id
            );
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'चौकी / बीट / डेस्क टिप्पणी' : 'Beat / Chowki / Desk Note'}
            </label>
            <input
              type="text"
              maxLength={120}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'उदा. चौकी नाका / शाम शिफ्ट GD / बीट-2'
                  : 'e.g. Chowki Naka / Beat-2 / Morning Shift'
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={Boolean(savingSinglePostId)}
              onClick={() => setEditingNotePerson(null)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={Boolean(savingSinglePostId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {savingSinglePostId === editingNotePerson?.id && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              <span>{language === 'hi' ? 'सेव करें' : 'Save Note'}</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Add New Custom Duty Post or Out-Duty Type */}
      <Modal
        open={catalogModalKind !== null}
        onClose={() => {
          if (!isSavingCatalog) {
            setCatalogModalKind(null);
            if (reopenOutModalAfterCatalog) {
              setReopenOutModalAfterCatalog(false);
              setIsOutModalOpen(true);
            }
          }
        }}
        title={
          catalogModalKind === 'EXTERNAL_DUTY_TYPE'
            ? language === 'hi'
              ? 'नया बाहरी ड्यूटी प्रकार जोड़ें'
              : 'Add New Out-Duty Type'
            : language === 'hi'
              ? 'नया वर्क प्रोफ़ाइल / कार्य-पद जोड़ें'
              : 'Add New Work Profile / Post'
        }
      >
        <form onSubmit={handleAddCustomCatalog} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'अंग्रेज़ी नाम *' : 'English Name *'}
            </label>
            <input
              type="text"
              required
              value={catNameEn}
              onChange={(e) => setCatNameEn(e.target.value)}
              placeholder={
                catalogModalKind === 'EXTERNAL_DUTY_TYPE'
                  ? 'e.g. Red Zone Duty / VIP Route'
                  : 'e.g. Cyber Cell / Mahila Help Desk'
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'हिन्दी नाम' : 'Hindi Name'}
            </label>
            <input
              type="text"
              value={catNameHi}
              onChange={(e) => setCatNameHi(e.target.value)}
              placeholder={
                catalogModalKind === 'EXTERNAL_DUTY_TYPE'
                  ? 'जैसे रेड ज़ोन ड्यूटी'
                  : 'जैसे महिला हेल्प डेस्क'
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'TV/बैज छोटा नाम' : 'Short Badge Label'}
              </label>
              <input
                type="text"
                maxLength={14}
                value={catShortLabel}
                onChange={(e) => setCatShortLabel(e.target.value)}
                placeholder="e.g. RedZone / Mahila"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
              />
            </div>

            {catalogModalKind === 'EXTERNAL_DUTY_TYPE' ? (
              <div>
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'बैज रंग' : 'Badge Color'}
                </label>
                <select
                  value={catTone}
                  onChange={(e) => setCatTone(e.target.value as DutyBadgeTone)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#0F2744]"
                >
                  {TONE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div>
                  <label className="text-xs font-semibold text-slate-700">
                    {language === 'hi' ? 'लागू इकाई प्रकार' : 'Unit Scope'}
                  </label>
                  <select
                    value={catUnitScope}
                    onChange={(e) => setCatUnitScope(e.target.value as DutyPostScope)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs outline-none focus:border-[#0F2744]"
                  >
                    {DUTY_POST_SCOPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {language === 'hi' ? opt.hi : opt.en}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={catIsDesk}
                    onChange={(e) => setCatIsDesk(e.target.checked)}
                  />
                  {language === 'hi'
                    ? 'कार्यालय / अनुभाग डेस्क पद है'
                    : 'Count as Desk / Section Post'}
                </label>
              </div>
            )}
          </div>

          {catalogModalKind === 'EXTERNAL_DUTY_TYPE' && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={catDedicatedTvCol}
                onChange={(e) => setCatDedicatedTvCol(e.target.checked)}
              />
              {language === 'hi'
                ? 'बल बोर्ड पर अलग कॉलम में दिखाएँ'
                : 'Highlight as dedicated column on Force Board'}
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setCatalogModalKind(null);
                if (reopenOutModalAfterCatalog) {
                  setReopenOutModalAfterCatalog(false);
                  setIsOutModalOpen(true);
                }
              }}
              disabled={isSavingCatalog}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSavingCatalog}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {isSavingCatalog && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {language === 'hi' ? 'जोड़ें व सेव करें' : 'Add & Save'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
