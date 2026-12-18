'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { fetchAllRange } from '@/lib/supabase/pagination';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  PersonnelLeaveProfileDrawer,
  type DrawerPersonnelProfile,
} from '@/components/admin/PersonnelLeaveProfileDrawer';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { formatDisplayDate, formatTimestampIst } from '@/lib/leave-schedule';
import type {
  DiscrepancyIssueType,
  DiscrepancyReportStatus,
  ForceDiscrepancyReport,
  PasswordResetRequest,
  PasswordResetTicketStatus,
  Profile,
  Rank,
  TransferRequestStatus,
  Unit,
  UnitTransferRequest,
} from '@/types/database';

type ActiveTab = 'TRANSFERS' | 'DISCREPANCIES' | 'PASSWORD_RESETS';

type PersonSnippet = Pick<
  Profile,
  | 'id'
  | 'pno_number'
  | 'full_name'
  | 'rank_id'
  | 'unit_id'
  | 'seat_id'
  | 'mobile'
  | 'cug_number'
>;
type RankSnippet = Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code'>;
type UnitSnippet = Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'>;

const ISSUE_TYPE_LABELS: Record<
  DiscrepancyIssueType,
  { en: string; hi: string; badgeClass: string }
> = {
  MISSING_STAFF: {
    en: 'Missing Staff',
    hi: 'अनुपस्थित कार्मिक',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  EXTRA_STAFF: {
    en: 'Extra / Transferred Out',
    hi: 'अतिरिक्त / स्थानान्तरित',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-800',
  },
  WRONG_RANK: {
    en: 'Wrong Rank / Profile',
    hi: 'गलत रैंक / प्रोफ़ाइल',
    badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  },
  OTHER: {
    en: 'Other Discrepancy',
    hi: 'अन्य विसंगति',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
  },
};

function dispatchAdminBadgeRefresh() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ayodhya:refresh-admin-badges'));
  }
}

function buildDiscrepancyUserHref(rep: ForceDiscrepancyReport): string {
  const params = new URLSearchParams();
  const raw = (rep.pno_or_name ?? '').trim();
  const pnoMatch = raw.match(/\b\d{6,12}\b/);

  if (pnoMatch) {
    params.set('search', pnoMatch[0]);
  } else if (rep.issue_type === 'MISSING_STAFF' && raw) {
    params.set('search', raw);
  }

  if (rep.issue_type !== 'MISSING_STAFF' && rep.unit_id) {
    params.set('unit', rep.unit_id);
  } else if (!pnoMatch && rep.unit_id) {
    params.set('unit', rep.unit_id);
  }

  const qs = params.toString();
  return qs ? `/admin/users?${qs}` : '/admin/users';
}

function buildTicketUserHref(ticket: PasswordResetRequest): string {
  const q = (ticket.pno_number ?? '').trim();
  return q ? `/admin/users?search=${encodeURIComponent(q)}` : '/admin/users';
}

function getSupabaseErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const e = err as { message?: unknown; code?: unknown };
    const msg = typeof e.message === 'string' ? e.message : '';
    const code = typeof e.code === 'string' ? ` (${e.code})` : '';
    return `${msg}${code}`.trim() || 'Unexpected database error.';
  }
  return 'Unexpected error.';
}

async function fetchTransferAndDiscrepancyData(): Promise<{
  transfers: UnitTransferRequest[];
  reports: ForceDiscrepancyReport[];
  passwordTickets: PasswordResetRequest[];
  profilesById: Record<string, PersonSnippet>;
  ranksById: Record<string, RankSnippet>;
  unitsById: Record<string, UnitSnippet>;
}> {
  const supabase = createClient();

  const [transfers, reports, passwordTickets, ranksRes, unitsRes] =
    await Promise.all([
      fetchAllRange<UnitTransferRequest>((from, to) =>
        supabase
          .from('unit_transfer_requests')
          .select('*')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAllRange<ForceDiscrepancyReport>((from, to) =>
        supabase
          .from('force_discrepancy_reports')
          .select('*')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAllRange<PasswordResetRequest>((from, to) =>
        supabase
          .from('password_reset_requests')
          .select('*')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      supabase.from('ranks').select('id, name_en, name_hi, code'),
      supabase.from('units').select('id, name_en, name_hi, unit_type').range(0, 999),
    ]);

  if (ranksRes.error) throw ranksRes.error;
  if (unitsRes.error) throw unitsRes.error;

  const ranksById: Record<string, RankSnippet> = {};
  ((ranksRes.data ?? []) as RankSnippet[]).forEach((r) => {
    ranksById[r.id] = r;
  });

  const unitsById: Record<string, UnitSnippet> = {};
  ((unitsRes.data ?? []) as UnitSnippet[]).forEach((u) => {
    unitsById[u.id] = u;
  });

  const profileIds = Array.from(
    new Set(
      [
        ...transfers.flatMap((t) => [t.personnel_id, t.requested_by, t.reviewed_by]),
        ...reports.flatMap((r) => [r.reported_by, r.resolved_by]),
        ...passwordTickets.flatMap((p) => [p.profile_id, p.resolved_by]),
      ].filter((id): id is string => Boolean(id))
    )
  );

  const profilesById: Record<string, PersonSnippet> = {};
  if (profileIds.length > 0) {
    for (let i = 0; i < profileIds.length; i += 150) {
      const { data: profilesData, error: profilesError } = await supabase
        .from('profiles')
        .select('id, pno_number, full_name, rank_id, unit_id, seat_id, mobile, cug_number')
        .in('id', profileIds.slice(i, i + 150));

      if (profilesError) throw profilesError;
      ((profilesData ?? []) as PersonSnippet[]).forEach((p) => {
        profilesById[p.id] = p;
      });
    }
  }

  return {
    transfers,
    reports,
    passwordTickets,
    profilesById,
    ranksById,
    unitsById,
  };
}

export interface TransferForceRequestsViewProps {
  initialTab?: string;
  initialSearch?: string;
}

function parseRequestsTab(val?: string): ActiveTab {
  const upper = (val ?? '').trim().toUpperCase();
  if (upper === 'DISCREPANCIES') return 'DISCREPANCIES';
  if (upper === 'PASSWORD_RESETS') return 'PASSWORD_RESETS';
  return 'TRANSFERS';
}

export function TransferForceRequestsView({
  initialTab,
  initialSearch,
}: TransferForceRequestsViewProps = {}) {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();
  const pathname = usePathname();
  const router = useRouter();

  const [transfers, setTransfers] = useState<UnitTransferRequest[]>([]);
  const [reports, setReports] = useState<ForceDiscrepancyReport[]>([]);
  const [passwordTickets, setPasswordTickets] = useState<PasswordResetRequest[]>([]);
  const [profilesById, setProfilesById] = useState<Record<string, PersonSnippet>>({});
  const [ranksById, setRanksById] = useState<Record<string, RankSnippet>>({});
  const [unitsById, setUnitsById] = useState<Record<string, UnitSnippet>>({});

  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    parseRequestsTab(initialTab)
  );
  const [searchQuery, setSearchQuery] = useState(initialSearch ?? '');
  const [profileDrawerTarget, setProfileDrawerTarget] =
    useState<DrawerPersonnelProfile | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      if (initialTab !== undefined) setActiveTab(parseRequestsTab(initialTab));
      if (initialSearch !== undefined) setSearchQuery(initialSearch);
    });
  }, [initialTab, initialSearch]);

  const selectTab = useCallback(
    (tab: ActiveTab) => {
      setActiveTab(tab);
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      params.set(
        'tab',
        tab === 'DISCREPANCIES'
          ? 'discrepancies'
          : tab === 'PASSWORD_RESETS'
            ? 'password_resets'
            : 'transfers'
      );
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router]
  );
  const [transferStatusFilter, setTransferStatusFilter] = useState<
    'ALL' | TransferRequestStatus
  >('PENDING');
  const [reportStatusFilter, setReportStatusFilter] = useState<
    'ALL' | DiscrepancyReportStatus
  >('OPEN');
  const [ticketStatusFilter, setTicketStatusFilter] = useState<
    'ALL' | PasswordResetTicketStatus
  >('OPEN');

  const [processingTransferId, setProcessingTransferId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<UnitTransferRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);

  const [resolvingReportId, setResolvingReportId] = useState<string | null>(null);
  const [updatingTicketId, setUpdatingTicketId] = useState<string | null>(null);
  const [resetModalTicket, setResetModalTicket] =
    useState<PasswordResetRequest | null>(null);
  const [newTicketPassword, setNewTicketPassword] = useState('');
  const [showTicketPassword, setShowTicketPassword] = useState(false);
  const [isResettingTicketPwd, setIsResettingTicketPwd] = useState(false);
  const lastLoadErrorRef = useRef<{ key: string; at: number } | null>(null);
  const actionLockRef = useRef(false);
  const languageRef = useRef(language);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  const reportLoadErrorOnce = useCallback(
    (err: unknown) => {
      const detail = getSupabaseErrorMessage(err);
      console.error('[TransferForceRequestsView] Supabase load error:', err);
      const now = Date.now();
      const prev = lastLoadErrorRef.current;
      if (prev && prev.key === detail && now - prev.at < 3000) {
        return;
      }
      lastLoadErrorRef.current = { key: detail, at: now };
      toast.error(
        languageRef.current === 'hi'
          ? 'अनुरोध लोड करने में त्रुटि'
          : 'Failed to load transfer & force requests',
        detail
      );
    },
    [toast]
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchTransferAndDiscrepancyData();
      lastLoadErrorRef.current = null;
      setTransfers(res.transfers);
      setReports(res.reports);
      setPasswordTickets(res.passwordTickets);
      setProfilesById(res.profilesById);
      setRanksById(res.ranksById);
      setUnitsById(res.unitsById);
    } catch (err) {
      reportLoadErrorOnce(err);
    } finally {
      setIsLoading(false);
    }
  }, [reportLoadErrorOnce]);

  useEffect(() => {
    if (!profile || profile.role !== 'SUPER_ADMIN') return;
    let cancelled = false;

    fetchTransferAndDiscrepancyData()
      .then((res) => {
        if (cancelled) return;
        lastLoadErrorRef.current = null;
        setTransfers(res.transfers);
        setReports(res.reports);
        setPasswordTickets(res.passwordTickets);
        setProfilesById(res.profilesById);
        setRanksById(res.ranksById);
        setUnitsById(res.unitsById);
      })
      .catch((err) => {
        if (!cancelled) {
          reportLoadErrorOnce(err);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [profile, reportLoadErrorOnce]);

  const counts = useMemo(
    () => ({
      pendingTransfers: transfers.filter((t) => t.status === 'PENDING').length,
      approvedTransfers: transfers.filter((t) => t.status === 'APPROVED').length,
      openReports: reports.filter((r) => r.status === 'OPEN').length,
      resolvedReports: reports.filter((r) => r.status === 'RESOLVED').length,
      openPwdTickets: passwordTickets.filter((t) => t.status === 'OPEN').length,
      resolvedPwdTickets: passwordTickets.filter((t) => t.status === 'RESOLVED')
        .length,
    }),
    [transfers, reports, passwordTickets]
  );

  const filteredPasswordTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return passwordTickets.filter((t) => {
      if (ticketStatusFilter !== 'ALL' && t.status !== ticketStatusFilter) {
        return false;
      }
      if (!q) return true;
      const person = t.profile_id ? profilesById[t.profile_id] : undefined;
      const unit = person?.unit_id ? unitsById[person.unit_id] : undefined;
      const rank = person?.rank_id ? ranksById[person.rank_id] : undefined;
      const resolver = t.resolved_by ? profilesById[t.resolved_by] : undefined;
      return (
        t.pno_number.toLowerCase().includes(q) ||
        t.mobile.toLowerCase().includes(q) ||
        (person?.full_name ?? '').toLowerCase().includes(q) ||
        (unit?.name_en ?? '').toLowerCase().includes(q) ||
        (unit?.name_hi ?? '').toLowerCase().includes(q) ||
        (rank?.code ?? '').toLowerCase().includes(q) ||
        (rank?.name_en ?? '').toLowerCase().includes(q) ||
        (rank?.name_hi ?? '').toLowerCase().includes(q) ||
        (resolver?.full_name ?? '').toLowerCase().includes(q) ||
        (t.remarks ?? '').toLowerCase().includes(q)
      );
    });
  }, [
    passwordTickets,
    ticketStatusFilter,
    searchQuery,
    profilesById,
    unitsById,
    ranksById,
  ]);

  async function handleUpdatePasswordTicket(
    ticket: PasswordResetRequest,
    nextStatus: 'RESOLVED' | 'REJECTED'
  ) {
    if (!profile || actionLockRef.current) return;
    actionLockRef.current = true;
    setUpdatingTicketId(ticket.id);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('password_reset_requests')
        .update({
          status: nextStatus,
          resolved_by: profile.id,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', ticket.id)
        .eq('status', 'OPEN');
      if (error) throw error;

      toast.success(
        nextStatus === 'RESOLVED'
          ? language === 'hi'
            ? 'पासवर्ड टिकट पूर्ण चिह्नित'
            : 'Password Ticket Marked Resolved'
          : language === 'hi'
            ? 'टिकट अस्वीकृत'
            : 'Password Ticket Rejected'
      );
      await loadData();
      dispatchAdminBadgeRefresh();
    } catch (err) {
      toast.error(
        'Update Failed',
        getSupabaseErrorMessage(err)
      );
    } finally {
      actionLockRef.current = false;
      setUpdatingTicketId(null);
    }
  }

  function openTicketResetModal(ticket: PasswordResetRequest) {
    setResetModalTicket(ticket);
    setNewTicketPassword('');
    setShowTicketPassword(false);
  }

  async function handleResetTicketPassword(
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    if (!profile || !resetModalTicket || actionLockRef.current) return;

    if (!resetModalTicket.profile_id) {
      toast.error(
        language === 'hi' ? 'प्रोफ़ाइल लिंक नहीं मिली' : 'Profile Not Linked',
        language === 'hi'
          ? 'कृपया "यूज़र खोलें" बटन से मैन्युअल रीसेट करें।'
          : 'Please use Open User Mgmt to reset manually.'
      );
      return;
    }

    if (newTicketPassword.length < 6) {
      toast.error(
        language === 'hi' ? 'पासवर्ड छोटा है' : 'Password Too Short',
        language === 'hi'
          ? 'नया पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।'
          : 'New password must be at least 6 characters.'
      );
      return;
    }

    actionLockRef.current = true;
    setIsResettingTicketPwd(true);
    try {
      const res = await fetch('/api/admin/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: resetModalTicket.profile_id,
          new_password: newTicketPassword,
        }),
      });
      const result = (await res.json()) as {
        error?: string;
        resolvedTicketsCount?: number;
      };
      if (!res.ok) {
        throw new Error(result.error || 'Unable to reset password.');
      }

      const supabase = createClient();
      const wasAlreadyResolved = resetModalTicket.status === 'RESOLVED';
      const serverResolvedCount = result.resolvedTicketsCount ?? 0;
      let ticketUpdateErr: { message: string } | null = null;

      if (wasAlreadyResolved || serverResolvedCount === 0) {
        const { error: fallbackErr } = await supabase
          .from('password_reset_requests')
          .update({
            status: 'RESOLVED',
            resolved_by: profile.id,
            resolved_at: new Date().toISOString(),
          })
          .eq('id', resetModalTicket.id)
          .in('status', ['OPEN', 'RESOLVED']);
        if (fallbackErr) {
          ticketUpdateErr = fallbackErr;
        }
      }

      const person = profilesById[resetModalTicket.profile_id];
      const label = `${person?.full_name ?? 'Personnel'} (${resetModalTicket.pno_number})`;

      if (ticketUpdateErr && !wasAlreadyResolved && serverResolvedCount === 0) {
        toast.success(
          language === 'hi' ? 'पासवर्ड रीसेट हो गया' : 'Password Reset',
          language === 'hi'
            ? `${label} का पासवर्ड बदला गया, पर टिकट स्टेटस अपडेट नहीं हुआ — कृपया Mark Resolved दबाएँ।`
            : `Password updated for ${label}, but ticket status update failed — please click Mark Resolved.`
        );
      } else if (wasAlreadyResolved) {
        toast.success(
          language === 'hi' ? 'पासवर्ड पुनः अपडेट हो गया' : 'Password Updated Again',
          label
        );
      } else {
        const extraResolvedSuffix =
          serverResolvedCount > 1
            ? language === 'hi'
              ? ` · ${serverResolvedCount} टिकट पूर्ण`
              : ` · ${serverResolvedCount} tickets resolved`
            : '';
        toast.success(
          language === 'hi'
            ? 'पासवर्ड अपडेट व टिकट पूर्ण'
            : 'Password Updated & Ticket Resolved',
          `${label}${extraResolvedSuffix}`
        );
      }

      setResetModalTicket(null);
      setNewTicketPassword('');
      await loadData();
      dispatchAdminBadgeRefresh();
    } catch (err) {
      toast.error(
        language === 'hi' ? 'पासवर्ड रीसेट विफल' : 'Password Reset Failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      actionLockRef.current = false;
      setIsResettingTicketPwd(false);
    }
  }

  const filteredTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transfers.filter((t) => {
      if (transferStatusFilter !== 'ALL' && t.status !== transferStatusFilter) {
        return false;
      }
      if (!q) return true;
      const person = profilesById[t.personnel_id];
      const fromUnit = unitsById[t.from_unit_id];
      const toUnit = unitsById[t.to_unit_id];
      return (
        (person?.full_name ?? '').toLowerCase().includes(q) ||
        (person?.pno_number ?? '').toLowerCase().includes(q) ||
        (fromUnit?.name_en ?? '').toLowerCase().includes(q) ||
        (fromUnit?.name_hi ?? '').toLowerCase().includes(q) ||
        (toUnit?.name_en ?? '').toLowerCase().includes(q) ||
        (toUnit?.name_hi ?? '').toLowerCase().includes(q) ||
        t.transfer_order_no.toLowerCase().includes(q) ||
        t.ravanagi_gd_no.toLowerCase().includes(q)
      );
    });
  }, [transfers, transferStatusFilter, searchQuery, profilesById, unitsById]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (reportStatusFilter !== 'ALL' && r.status !== reportStatusFilter) {
        return false;
      }
      if (!q) return true;
      const unit = unitsById[r.unit_id];
      const reporter = profilesById[r.reported_by];
      return (
        r.pno_or_name.toLowerCase().includes(q) ||
        r.details.toLowerCase().includes(q) ||
        (unit?.name_en ?? '').toLowerCase().includes(q) ||
        (unit?.name_hi ?? '').toLowerCase().includes(q) ||
        (reporter?.full_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [reports, reportStatusFilter, searchQuery, unitsById, profilesById]);

  async function handleApproveTransfer(req: UnitTransferRequest) {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setProcessingTransferId(req.id);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc('process_unit_transfer_request', {
        p_request_id: req.id,
        p_action: 'APPROVE',
      });

      if (error) throw error;

      const person = profilesById[req.personnel_id];
      const toUnit = unitsById[req.to_unit_id];

      toast.success(
        language === 'hi'
          ? 'स्थानान्तरण स्वीकृत एवं प्रोफ़ाइल अद्यतन'
          : 'Transfer Approved & Profile Updated',
        `${person?.full_name ?? 'Personnel'} (${person?.pno_number ?? ''}) → ${
          toUnit ? (language === 'hi' ? toUnit.name_hi : toUnit.name_en) : 'New Unit'
        }`
      );
      await loadData();
      dispatchAdminBadgeRefresh();
    } catch (err) {
      console.error('[TransferForceRequestsView] Approve transfer error:', err);
      toast.error(
        language === 'hi' ? 'स्वीकृति विफल' : 'Approval Failed',
        getSupabaseErrorMessage(err)
      );
    } finally {
      actionLockRef.current = false;
      setProcessingTransferId(null);
    }
  }

  async function handleConfirmReject(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!rejectTarget || actionLockRef.current) return;
    if (!rejectionReason.trim()) {
      toast.error(
        language === 'hi' ? 'कारण आवश्यक है' : 'Reason Required',
        language === 'hi'
          ? 'कृपया अस्वीकृति का संक्षिप्त कारण दर्ज करें।'
          : 'Please enter a brief rejection reason.'
      );
      return;
    }

    actionLockRef.current = true;
    setIsRejecting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc('process_unit_transfer_request', {
        p_request_id: rejectTarget.id,
        p_action: 'REJECT',
        p_rejection_reason: rejectionReason.trim(),
      });

      if (error) throw error;

      toast.success(
        language === 'hi' ? 'स्थानान्तरण अनुरोध अस्वीकृत' : 'Transfer Request Rejected'
      );
      setRejectTarget(null);
      setRejectionReason('');
      await loadData();
      dispatchAdminBadgeRefresh();
    } catch (err) {
      console.error('[TransferForceRequestsView] Reject transfer error:', err);
      toast.error(
        language === 'hi' ? 'अस्वीकृति विफल' : 'Rejection Failed',
        getSupabaseErrorMessage(err)
      );
    } finally {
      actionLockRef.current = false;
      setIsRejecting(false);
    }
  }

  async function handleResolveReport(rep: ForceDiscrepancyReport) {
    if (!profile || actionLockRef.current) return;
    actionLockRef.current = true;
    setResolvingReportId(rep.id);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('force_discrepancy_reports')
        .update({
          status: 'RESOLVED',
          resolved_by: profile.id,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', rep.id)
        .eq('status', 'OPEN');

      if (error) throw error;

      toast.success(
        language === 'hi'
          ? 'विसंगति रिपोर्ट समाधान चिह्नित'
          : 'Discrepancy Report Marked Resolved',
        rep.pno_or_name
      );
      await loadData();
      dispatchAdminBadgeRefresh();
    } catch (err) {
      console.error('[TransferForceRequestsView] Resolve report error:', err);
      toast.error(
        language === 'hi' ? 'अद्यतन विफल' : 'Update Failed',
        getSupabaseErrorMessage(err)
      );
    } finally {
      actionLockRef.current = false;
      setResolvingReportId(null);
    }
  }

  if (!profile) return null;

  if (profile.role !== 'SUPER_ADMIN') {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-amber-200 bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
        <p className="mt-3 text-sm font-semibold text-slate-900">
          {language === 'hi' ? 'प्रवेश प्रतिबंधित' : 'Super Admin Access Only'}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <ArrowLeftRight className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'स्थानान्तरण एवं फोर्स अनुरोध'
                : 'Transfer & Force Requests'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'मुंशी स्थानान्तरण रवानगी, SHO बल विसंगति रिपोर्टें व पासवर्ड रीसेट टिकट'
                : 'Review Munshi Transfer Ravanagi requests, SHO force discrepancy reports, and password reset tickets'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={isLoading}
          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:h-9 sm:min-h-0 sm:w-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>{language === 'hi' ? 'रीफ़्रेश' : 'Refresh'}</span>
        </button>
      </div>

      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <button
          type="button"
          onClick={() => {
            selectTab('TRANSFERS');
            setTransferStatusFilter('PENDING');
          }}
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            activeTab === 'TRANSFERS' && transferStatusFilter === 'PENDING'
              ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
              {language === 'hi' ? 'लंबित स्थानान्तरण' : 'Pending Transfers'}
            </span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-700">
            {counts.pendingTransfers}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'मुंशी जीडी रवानगी से' : 'Submitted by Unit Munshi'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            selectTab('TRANSFERS');
            setTransferStatusFilter('APPROVED');
          }}
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            activeTab === 'TRANSFERS' && transferStatusFilter === 'APPROVED'
              ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              {language === 'hi' ? 'स्वीकृत स्थानान्तरण' : 'Approved Transfers'}
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">
            {counts.approvedTransfers}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'यूनिट प्रोफ़ाइल अद्यतन' : 'Unit profiles updated'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            selectTab('DISCREPANCIES');
            setReportStatusFilter('OPEN');
          }}
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            activeTab === 'DISCREPANCIES' && reportStatusFilter === 'OPEN'
              ? 'border-rose-500 bg-rose-50/70 ring-2 ring-rose-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-700">
              {language === 'hi' ? 'लंबित बल विसंगतियाँ' : 'Open Force Reports'}
            </span>
            <AlertTriangle className="h-4 w-4 text-rose-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">{counts.openReports}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'थानाध्यक्ष / प्रभारी से' : 'From SHO / Branch Incharge'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            selectTab('DISCREPANCIES');
            setReportStatusFilter('RESOLVED');
          }}
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            activeTab === 'DISCREPANCIES' && reportStatusFilter === 'RESOLVED'
              ? 'border-[#0F2744] bg-slate-50 ring-2 ring-[#0F2744]/15'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {language === 'hi' ? 'समाधान पूर्ण रिपोर्ट' : 'Resolved Reports'}
            </span>
            <Users className="h-4 w-4 text-[#0F2744]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {counts.resolvedReports}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'स्मार्ट सेल द्वारा पूर्ण' : 'Closed by Smart Cell'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            selectTab('PASSWORD_RESETS');
            setTicketStatusFilter('OPEN');
          }}
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            activeTab === 'PASSWORD_RESETS' && ticketStatusFilter === 'OPEN'
              ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700">
              {language === 'hi' ? 'लंबित पासवर्ड टिकट' : 'Open Pwd Tickets'}
            </span>
            <KeyRound className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-700">
            {counts.openPwdTickets}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'लॉगिन पासवर्ड अनुरोध' : 'Forgot-password queue'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            selectTab('PASSWORD_RESETS');
            setTicketStatusFilter('RESOLVED');
          }}
          className={`rounded-2xl border p-4 text-left shadow-2xs transition-all ${
            activeTab === 'PASSWORD_RESETS' && ticketStatusFilter === 'RESOLVED'
              ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              {language === 'hi' ? 'पूर्ण पासवर्ड टिकट' : 'Resolved Pwds'}
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">
            {counts.resolvedPwdTickets}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {language === 'hi' ? 'पासवर्ड रीसेट पूर्ण' : 'Reset & closed tickets'}
          </p>
        </button>
      </div>

      {/* Tabs + Search + Filter Bar */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid grid-cols-3 gap-1.5 sm:inline-flex sm:flex-wrap sm:gap-2">
            <button
              type="button"
              onClick={() => selectTab('TRANSFERS')}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 sm:px-3.5 ${
                activeTab === 'TRANSFERS'
                  ? 'bg-[#0F2744] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span className="sm:hidden">
                {language === 'hi' ? 'स्थानान्तरण' : 'Transfers'}
              </span>
              <span className="hidden sm:inline">
                {language === 'hi'
                  ? 'स्थानान्तरण रवानगी (मुंशी)'
                  : 'Transfer Ravanagi (Munshi)'}
              </span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold sm:px-2 sm:text-[11px] ${
                  activeTab === 'TRANSFERS'
                    ? 'bg-white/20 text-white'
                    : counts.pendingTransfers > 0
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-white text-slate-600'
                }`}
              >
                {counts.pendingTransfers}
              </span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('DISCREPANCIES')}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 sm:px-3.5 ${
                activeTab === 'DISCREPANCIES'
                  ? 'bg-[#0F2744] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span className="sm:hidden">
                {language === 'hi' ? 'बल रिपोर्ट' : 'Force'}
              </span>
              <span className="hidden sm:inline">
                {language === 'hi'
                  ? 'बल विसंगति रिपोर्ट (SHO)'
                  : 'Force Discrepancy (SHO)'}
              </span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold sm:px-2 sm:text-[11px] ${
                  activeTab === 'DISCREPANCIES'
                    ? 'bg-white/20 text-white'
                    : counts.openReports > 0
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-white text-slate-600'
                }`}
              >
                {counts.openReports}
              </span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('PASSWORD_RESETS')}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold transition-colors sm:h-9 sm:min-h-0 sm:px-3.5 ${
                activeTab === 'PASSWORD_RESETS'
                  ? 'bg-[#0F2744] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span className="sm:hidden">
                {language === 'hi' ? 'पासवर्ड' : 'Resets'}
              </span>
              <span className="hidden sm:inline">
                {language === 'hi'
                  ? 'पासवर्ड रीसेट अनुरोध'
                  : 'Password Reset Tickets'}
              </span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold sm:px-2 sm:text-[11px] ${
                  activeTab === 'PASSWORD_RESETS'
                    ? 'bg-white/20 text-white'
                    : counts.openPwdTickets > 0
                      ? 'bg-indigo-100 text-indigo-800'
                      : 'bg-white text-slate-600'
                }`}
              >
                {counts.openPwdTickets}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeTab === 'PASSWORD_RESETS'
                    ? language === 'hi'
                      ? 'पीएनओ, नाम, मोबाइल, थाना या टिप्पणी...'
                      : 'Search PNO, Name, Mobile, Unit...'
                    : activeTab === 'DISCREPANCIES'
                      ? language === 'hi'
                        ? 'पीएनओ, नाम, थाना या विवरण खोजें...'
                        : 'Search PNO, Name, Unit, Details...'
                      : language === 'hi'
                        ? 'पीएनओ, नाम, यूनिट या आदेश खोजें...'
                        : 'Search PNO, Name, Unit, Order...'
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {activeTab === 'TRANSFERS' ? (
              <select
                aria-label="Filter transfer status"
                value={transferStatusFilter}
                onChange={(e) =>
                  setTransferStatusFilter(e.target.value as 'ALL' | TransferRequestStatus)
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-auto"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}
                </option>
                <option value="PENDING">
                  {language === 'hi' ? 'लंबित (PENDING)' : 'Pending'}
                </option>
                <option value="APPROVED">
                  {language === 'hi' ? 'स्वीकृत (APPROVED)' : 'Approved'}
                </option>
                <option value="REJECTED">
                  {language === 'hi' ? 'अस्वीकृत (REJECTED)' : 'Rejected'}
                </option>
              </select>
            ) : activeTab === 'DISCREPANCIES' ? (
              <select
                aria-label="Filter discrepancy status"
                value={reportStatusFilter}
                onChange={(e) =>
                  setReportStatusFilter(e.target.value as 'ALL' | DiscrepancyReportStatus)
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-auto"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}
                </option>
                <option value="OPEN">
                  {language === 'hi' ? 'लंबित (OPEN)' : 'Open'}
                </option>
                <option value="RESOLVED">
                  {language === 'hi' ? 'समाधान पूर्ण (RESOLVED)' : 'Resolved'}
                </option>
              </select>
            ) : (
              <select
                aria-label="Filter password ticket status"
                value={ticketStatusFilter}
                onChange={(e) =>
                  setTicketStatusFilter(
                    e.target.value as 'ALL' | PasswordResetTicketStatus
                  )
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 focus:border-[#0F2744] focus:bg-white focus:outline-none sm:h-9 sm:min-h-0 sm:w-auto"
              >
                <option value="ALL">
                  {language === 'hi' ? 'सभी स्थितियाँ' : 'All Statuses'}
                </option>
                <option value="OPEN">
                  {language === 'hi' ? 'लंबित (OPEN)' : 'Open'}
                </option>
                <option value="RESOLVED">
                  {language === 'hi' ? 'पूर्ण (RESOLVED)' : 'Resolved'}
                </option>
                <option value="REJECTED">
                  {language === 'hi' ? 'अस्वीकृत (REJECTED)' : 'Rejected'}
                </option>
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={6} />
      ) : activeTab === 'TRANSFERS' ? (
        filteredTransfers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
            <ArrowLeftRight className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {language === 'hi'
                ? 'कोई स्थानान्तरण रवानगी अनुरोध नहीं मिला'
                : 'No Transfer Ravanagi Requests Found'}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {filteredTransfers.map((req) => {
                const person = profilesById[req.personnel_id];
                const rank = person?.rank_id ? ranksById[person.rank_id] : null;
                const fromUnit = unitsById[req.from_unit_id];
                const toUnit = unitsById[req.to_unit_id];
                const requester = profilesById[req.requested_by];
                const isBusy = processingTransferId === req.id;

                return (
                  <div
                    key={req.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        {person ? (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileDrawerTarget({
                                id: person.id,
                                full_name: person.full_name,
                                pno_number: person.pno_number,
                                mobile: person.mobile,
                                cug_number: person.cug_number,
                                rank,
                                unit: fromUnit ?? null,
                              })
                            }
                            className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            {person.full_name}
                          </button>
                        ) : (
                          <p className="text-sm font-semibold text-slate-900">—</p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                            {person?.pno_number ?? '—'}
                          </span>
                          {rank && (
                            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                              {rank.code}
                            </span>
                          )}
                        </div>
                      </div>
                      {req.status === 'PENDING' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          <Clock className="h-3 w-3" />
                          <span>PENDING</span>
                        </span>
                      ) : req.status === 'APPROVED' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>APPROVED</span>
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                          <XCircle className="h-3 w-3" />
                          <span>REJECTED</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-50 px-3 py-2 font-medium text-slate-800">
                      <span>
                        {fromUnit
                          ? language === 'hi'
                            ? fromUnit.name_hi
                            : fromUnit.name_en
                          : '—'}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#0F2744]" />
                      <span className="font-semibold text-[#0F2744]">
                        {toUnit
                          ? language === 'hi'
                            ? toUnit.name_hi
                            : toUnit.name_en
                          : '—'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-slate-400">
                          {language === 'hi' ? 'स्थानान्तरण आदेश:' : 'Order No:'}
                        </span>
                        <p className="font-mono font-semibold text-slate-800">
                          {req.transfer_order_no}
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-400">
                          {language === 'hi' ? 'रवानगी जीडी:' : 'Ravanagi GD:'}
                        </span>
                        <p className="font-mono font-semibold text-slate-800">
                          {req.ravanagi_gd_no} · {formatDisplayDate(req.ravanagi_date, language)}
                        </p>
                      </div>
                    </div>

                    {req.remarks && (
                      <p className="text-[11px] text-slate-500">{req.remarks}</p>
                    )}

                    <div className="text-[11px] text-slate-500">
                      {language === 'hi' ? 'अनुरोधकर्ता: ' : 'Requested By: '}
                      <span className="font-medium text-slate-700">
                        {requester?.full_name ?? '—'}
                      </span>{' '}
                      {requester?.pno_number ? `(${requester.pno_number})` : ''} ·{' '}
                      {formatTimestampIst(req.created_at, language)}
                    </div>

                    {req.status === 'APPROVED' && (
                      <div>
                        {req.joined_at ? (
                          <p className="inline-flex rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-800">
                            Joined: {req.joining_gd_no}
                          </p>
                        ) : (
                          <p className="text-[10px] font-medium text-amber-700">
                            {language === 'hi'
                              ? 'गंतव्य आमद प्रतीक्षारत'
                              : 'Awaiting Dest. Joining'}
                          </p>
                        )}
                      </div>
                    )}

                    {req.status === 'REJECTED' && req.rejection_reason && (
                      <p className="text-[11px] text-red-600">{req.rejection_reason}</p>
                    )}

                    {req.status === 'PENDING' && (
                      <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleApproveTransfer(req)}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {language === 'hi' ? 'स्वीकृत करें' : 'Approve & Transfer'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectTarget(req);
                            setRejectionReason('');
                          }}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-60"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>{language === 'hi' ? 'अस्वीकार' : 'Reject'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'कार्मिक' : 'Personnel'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'वर्तमान → गंतव्य इकाई' : 'From Unit → To Unit'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'स्थानान्तरण आदेश सं.' : 'Transfer Order No.'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'रवानगी जीडी एवं दिनांक' : 'Ravanagi GD & Date'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'अनुरोधकर्ता' : 'Requested By'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'स्थिति' : 'Status'}
                    </th>
                    <th className="px-4 py-3.5 text-right">
                      {language === 'hi' ? 'कार्यवाही' : 'Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTransfers.map((req) => {
                    const person = profilesById[req.personnel_id];
                    const rank = person?.rank_id ? ranksById[person.rank_id] : null;
                    const fromUnit = unitsById[req.from_unit_id];
                    const toUnit = unitsById[req.to_unit_id];
                    const requester = profilesById[req.requested_by];
                    const isBusy = processingTransferId === req.id;

                    return (
                      <tr key={req.id} className="align-top hover:bg-slate-50/70">
                        <td className="px-4 py-3.5">
                          {person ? (
                            <button
                              type="button"
                              onClick={() =>
                                setProfileDrawerTarget({
                                  id: person.id,
                                  full_name: person.full_name,
                                  pno_number: person.pno_number,
                                  mobile: person.mobile,
                                  cug_number: person.cug_number,
                                  rank,
                                  unit: fromUnit ?? null,
                                })
                              }
                              className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                            >
                              {person.full_name}
                            </button>
                          ) : (
                            <p className="text-sm font-semibold text-slate-900">—</p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                              {person?.pno_number ?? '—'}
                            </span>
                            {rank && (
                              <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                                {rank.code}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                            <span>
                              {fromUnit
                                ? language === 'hi'
                                  ? fromUnit.name_hi
                                  : fromUnit.name_en
                                : '—'}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#0F2744]" />
                            <span className="font-semibold text-[#0F2744]">
                              {toUnit
                                ? language === 'hi'
                                  ? toUnit.name_hi
                                  : toUnit.name_en
                                : '—'}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono font-semibold text-slate-800">
                          {req.transfer_order_no}
                        </td>

                        <td className="px-4 py-3.5">
                          <p className="font-mono font-semibold text-slate-800">
                            {req.ravanagi_gd_no}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {formatDisplayDate(req.ravanagi_date, language)}
                          </p>
                          {req.remarks && (
                            <p className="mt-1 max-w-xs text-[11px] text-slate-500">
                              {req.remarks}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-slate-600">
                          <p className="font-medium text-slate-800">
                            {requester?.full_name ?? '—'}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400">
                            {requester?.pno_number ?? ''}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            {formatTimestampIst(req.created_at, language)}
                          </p>
                        </td>

                        <td className="px-4 py-3.5">
                          {req.status === 'PENDING' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              <Clock className="h-3 w-3" />
                              <span>PENDING</span>
                            </span>
                          ) : req.status === 'APPROVED' ? (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                <span>APPROVED</span>
                              </span>
                              {req.reviewed_at && (
                                <p className="mt-0.5 text-[10px] text-slate-400">
                                  {formatTimestampIst(req.reviewed_at, language)}
                                </p>
                              )}
                              {req.joined_at ? (
                                <p className="mt-1 inline-flex rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-800">
                                  Joined: {req.joining_gd_no}
                                </p>
                              ) : (
                                <p className="mt-1 text-[10px] font-medium text-amber-700">
                                  {language === 'hi'
                                    ? 'गंतव्य आमद प्रतीक्षारत'
                                    : 'Awaiting Dest. Joining'}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                                <XCircle className="h-3 w-3" />
                                <span>REJECTED</span>
                              </span>
                              {req.rejection_reason && (
                                <p className="mt-1 max-w-xs text-[11px] text-red-600">
                                  {req.rejection_reason}
                                </p>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          {req.status === 'PENDING' ? (
                            <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleApproveTransfer(req)}
                                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {language === 'hi'
                                    ? 'स्वीकृत व स्थानान्तरित करें'
                                    : 'Approve & Transfer'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setRejectTarget(req);
                                  setRejectionReason('');
                                }}
                                className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-60"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>{language === 'hi' ? 'अस्वीकार' : 'Reject'}</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          </>
        )
      ) : activeTab === 'PASSWORD_RESETS' ? (
        filteredPasswordTickets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
            <KeyRound className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {language === 'hi'
                ? 'कोई पासवर्ड रीसेट अनुरोध नहीं मिला'
                : 'No Password Reset Tickets Found'}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {filteredPasswordTickets.map((ticket) => {
                const person = ticket.profile_id
                  ? profilesById[ticket.profile_id]
                  : undefined;
                const rank = person?.rank_id ? ranksById[person.rank_id] : undefined;
                const unit = person?.unit_id ? unitsById[person.unit_id] : undefined;
                const resolver = ticket.resolved_by
                  ? profilesById[ticket.resolved_by]
                  : undefined;
                const isBusy = updatingTicketId === ticket.id;
                return (
                  <div
                    key={ticket.id}
                    className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        {person ? (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileDrawerTarget({
                                id: person.id,
                                full_name: person.full_name,
                                pno_number: person.pno_number,
                                mobile: person.mobile,
                                cug_number: person.cug_number,
                                rank: rank ?? null,
                                unit: unit ?? null,
                              })
                            }
                            className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            {person.full_name}
                          </button>
                        ) : (
                          <p className="text-sm font-semibold text-slate-900">
                            Active Personnel
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                            PNO: {ticket.pno_number}
                          </span>
                          {rank && (
                            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                              {rank.code}
                            </span>
                          )}
                          {unit && (
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                              {language === 'hi' ? unit.name_hi : unit.name_en}
                            </span>
                          )}
                        </div>
                        <a
                          href={`tel:${ticket.mobile}`}
                          className="mt-1.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          <Phone className="h-3 w-3 text-slate-400" />
                          <span>{ticket.mobile}</span>
                        </a>
                      </div>
                      <span
                        className={`inline-flex shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                          ticket.status === 'OPEN'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : ticket.status === 'RESOLVED'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        {ticket.status}
                      </span>
                    </div>

                    <p className="text-slate-700">{ticket.remarks || '—'}</p>
                    <p className="text-[10px] text-slate-400">
                      {language === 'hi' ? 'अनुरोध:' : 'Requested:'}{' '}
                      {formatTimestampIst(ticket.created_at, language)}
                    </p>

                    {ticket.status !== 'OPEN' &&
                      (ticket.resolved_at || resolver || ticket.resolved_by) && (
                        <div className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                          {ticket.resolved_at && (
                            <p>
                              <span className="font-semibold text-slate-700">
                                {language === 'hi' ? 'समाधान:' : 'Resolved:'}
                              </span>{' '}
                              {formatTimestampIst(ticket.resolved_at, language)}
                            </p>
                          )}
                          {(resolver || ticket.resolved_by) && (
                            <p>
                              <span className="font-semibold text-slate-700">
                                {language === 'hi' ? 'द्वारा:' : 'By:'}
                              </span>{' '}
                              {resolver
                                ? `${resolver.full_name} (${resolver.pno_number})`
                                : 'Smart Cell Admin'}
                            </p>
                          )}
                        </div>
                      )}

                    <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5">
                      {ticket.profile_id && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openTicketResetModal(ticket)}
                          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-semibold disabled:opacity-60 ${
                            ticket.status === 'OPEN'
                              ? 'col-span-2 bg-[#0F2744] text-white hover:bg-[#16365C]'
                              : 'border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                          }`}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          <span>
                            {ticket.status === 'OPEN'
                              ? language === 'hi'
                                ? 'सीधे पासवर्ड रीसेट करें'
                                : 'Reset Password Here'
                              : language === 'hi'
                                ? 'पुनः रीसेट करें'
                                : 'Reset Again'}
                          </span>
                        </button>
                      )}
                      <Link
                        href={buildTicketUserHref(ticket)}
                        className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 ${
                          ticket.status !== 'OPEN' && !ticket.profile_id ? 'col-span-2' : ''
                        }`}
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#0F2744]" />
                        <span>
                          {language === 'hi' ? 'यूज़र खोलें' : 'Open User Mgmt'}
                        </span>
                      </Link>
                      {ticket.status === 'OPEN' && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUpdatePasswordTicket(ticket, 'RESOLVED')}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>{language === 'hi' ? 'पूर्ण' : 'Mark Resolved'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleUpdatePasswordTicket(ticket, 'REJECTED')}
                            className="col-span-2 inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>{language === 'hi' ? 'अस्वीकार' : 'Reject'}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'पीएनओ, नाम व यूनिट' : 'PNO, Personnel & Unit'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'मोबाइल' : 'Verified Mobile'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'टिप्पणी / समय' : 'Remarks & Time'}
                      </th>
                      <th className="px-4 py-3.5">
                        {language === 'hi' ? 'स्थिति व समाधान' : 'Status & Resolution'}
                      </th>
                      <th className="px-4 py-3.5 text-right">
                        {language === 'hi' ? 'कार्यवाही' : 'Actions'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                  {filteredPasswordTickets.map((ticket) => {
                    const person = ticket.profile_id
                      ? profilesById[ticket.profile_id]
                      : undefined;
                    const rank = person?.rank_id ? ranksById[person.rank_id] : undefined;
                    const unit = person?.unit_id ? unitsById[person.unit_id] : undefined;
                    const resolver = ticket.resolved_by
                      ? profilesById[ticket.resolved_by]
                      : undefined;
                    const isBusy = updatingTicketId === ticket.id;
                    return (
                      <tr key={ticket.id} className="align-top hover:bg-slate-50/70">
                        <td className="px-4 py-3.5">
                          {person ? (
                            <button
                              type="button"
                              onClick={() =>
                                setProfileDrawerTarget({
                                  id: person.id,
                                  full_name: person.full_name,
                                  pno_number: person.pno_number,
                                  mobile: person.mobile,
                                  cug_number: person.cug_number,
                                  rank: rank ?? null,
                                  unit: unit ?? null,
                                })
                              }
                              className="text-left text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                            >
                              {person.full_name}
                            </button>
                          ) : (
                            <p className="text-sm font-semibold text-slate-900">
                              Active Personnel
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                              PNO: {ticket.pno_number}
                            </span>
                            {rank && (
                              <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                                {rank.code}
                              </span>
                            )}
                            {unit && (
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                                {language === 'hi' ? unit.name_hi : unit.name_en}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <a
                            href={`tel:${ticket.mobile}`}
                            className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            <Phone className="h-3 w-3 text-slate-400" />
                            <span>{ticket.mobile}</span>
                          </a>
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="text-slate-700">{ticket.remarks || '—'}</p>
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            {language === 'hi' ? 'अनुरोध:' : 'Requested:'}{' '}
                            {formatTimestampIst(ticket.created_at, language)}
                          </p>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              ticket.status === 'OPEN'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : ticket.status === 'RESOLVED'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-red-200 bg-red-50 text-red-700'
                            }`}
                          >
                            {ticket.status}
                          </span>
                          {ticket.status !== 'OPEN' &&
                            (ticket.resolved_at || resolver || ticket.resolved_by) && (
                              <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500">
                                {ticket.resolved_at && (
                                  <p>{formatTimestampIst(ticket.resolved_at, language)}</p>
                                )}
                                {(resolver || ticket.resolved_by) && (
                                  <p className="text-slate-600">
                                    {language === 'hi' ? 'द्वारा:' : 'By:'}{' '}
                                    {resolver
                                      ? `${resolver.full_name} (${resolver.pno_number})`
                                      : 'Smart Cell Admin'}
                                  </p>
                                )}
                              </div>
                            )}
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                            {ticket.profile_id && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openTicketResetModal(ticket)}
                                className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold disabled:opacity-60 ${
                                  ticket.status === 'OPEN'
                                    ? 'bg-[#0F2744] text-white hover:bg-[#16365C]'
                                    : 'border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                                }`}
                              >
                                <KeyRound className="h-3.5 w-3.5" />
                                <span>
                                  {ticket.status === 'OPEN'
                                    ? language === 'hi'
                                      ? 'पासवर्ड रीसेट'
                                      : 'Reset Password'
                                    : language === 'hi'
                                      ? 'पुनः रीसेट'
                                      : 'Reset Again'}
                                </span>
                              </button>
                            )}
                            <Link
                              href={buildTicketUserHref(ticket)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5 text-[#0F2744]" />
                              <span>
                                {language === 'hi' ? 'यूज़र खोलें' : 'Open User Mgmt'}
                              </span>
                            </Link>
                            {ticket.status === 'OPEN' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleUpdatePasswordTicket(ticket, 'RESOLVED')
                                  }
                                  className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {language === 'hi' ? 'पूर्ण' : 'Mark Resolved'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleUpdatePasswordTicket(ticket, 'REJECTED')
                                  }
                                  className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  <span>
                                    {language === 'hi' ? 'अस्वीकार' : 'Reject'}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          </>
        )
      ) : filteredReports.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'कोई बल विसंगति रिपोर्ट नहीं मिली'
              : 'No Force Discrepancy Reports Found'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredReports.map((rep) => {
              const unit = unitsById[rep.unit_id];
              const reporter = profilesById[rep.reported_by];
              const issueMeta = ISSUE_TYPE_LABELS[rep.issue_type];
              const isResolving = resolvingReportId === rep.id;

              return (
                <div
                  key={rep.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {unit ? (
                        <Link
                          href={`/admin/force-strength?search=${encodeURIComponent(unit.name_en)}`}
                          className="text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                        >
                          {language === 'hi' ? unit.name_hi : unit.name_en}
                        </Link>
                      ) : (
                        <p className="text-sm font-semibold text-slate-900">—</p>
                      )}
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {reporter?.full_name ?? '—'}{' '}
                        {reporter?.pno_number ? `(${reporter.pno_number})` : ''}
                      </p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {formatTimestampIst(rep.created_at, language)}
                      </p>
                    </div>
                    {rep.status === 'OPEN' ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
                        <Clock className="h-3 w-3" />
                        <span>OPEN</span>
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>RESOLVED</span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${issueMeta.badgeClass}`}
                    >
                      {language === 'hi' ? issueMeta.hi : issueMeta.en}
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {rep.pno_or_name}
                    </span>
                  </div>

                  <p className="text-slate-600">{rep.details}</p>

                  {rep.status !== 'OPEN' && rep.resolved_at && (
                    <p className="text-[10px] text-slate-400">
                      Resolved: {formatTimestampIst(rep.resolved_at, language)}
                    </p>
                  )}

                  <div
                    className={`grid gap-2 border-t border-slate-100 pt-2.5 ${
                      rep.status === 'OPEN' ? 'grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    <Link
                      href={buildDiscrepancyUserHref(rep)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#0F2744]" />
                      <span>
                        {language === 'hi' ? 'यूज़र प्रबंधन' : 'Open User Mgmt'}
                      </span>
                    </Link>

                    {rep.status === 'OPEN' && (
                      <button
                        type="button"
                        disabled={isResolving}
                        onClick={() => handleResolveReport(rep)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#16365C] disabled:opacity-60"
                      >
                        {isResolving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {language === 'hi' ? 'समाधान करें' : 'Mark Resolved'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs md:block">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'इकाई एवं रिपोर्टकर्ता' : 'Unit & Reported By'}
                    </th>
                    <th className="px-4 py-3.5">
                      {language === 'hi' ? 'विसंगति प्रकार' : 'Issue Type'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'पीएनओ / नाम एवं विवरण' : 'PNO / Name & Details'}
                  </th>
                  <th className="px-4 py-3.5">
                    {language === 'hi' ? 'स्थिति' : 'Status'}
                  </th>
                  <th className="px-4 py-3.5 text-right">
                    {language === 'hi' ? 'कार्यवाही' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReports.map((rep) => {
                  const unit = unitsById[rep.unit_id];
                  const reporter = profilesById[rep.reported_by];
                  const issueMeta = ISSUE_TYPE_LABELS[rep.issue_type];
                  const isResolving = resolvingReportId === rep.id;

                  return (
                    <tr key={rep.id} className="align-top hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        {unit ? (
                          <Link
                            href={`/admin/force-strength?search=${encodeURIComponent(unit.name_en)}`}
                            className="text-sm font-semibold text-[#0F2744] underline-offset-2 hover:underline"
                          >
                            {language === 'hi' ? unit.name_hi : unit.name_en}
                          </Link>
                        ) : (
                          <p className="text-sm font-semibold text-slate-900">—</p>
                        )}
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          {reporter?.full_name ?? '—'}{' '}
                          {reporter?.pno_number ? `(${reporter.pno_number})` : ''}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          {formatTimestampIst(rep.created_at, language)}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${issueMeta.badgeClass}`}
                        >
                          {language === 'hi' ? issueMeta.hi : issueMeta.en}
                        </span>
                      </td>

                      <td className="max-w-md px-4 py-3.5">
                        <p className="font-mono font-semibold text-slate-900">
                          {rep.pno_or_name}
                        </p>
                        <p className="mt-1 text-slate-600">{rep.details}</p>
                      </td>

                      <td className="px-4 py-3.5">
                        {rep.status === 'OPEN' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
                            <Clock className="h-3 w-3" />
                            <span>OPEN</span>
                          </span>
                        ) : (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>RESOLVED</span>
                            </span>
                            {rep.resolved_at && (
                              <p className="mt-0.5 text-[10px] text-slate-400">
                                {formatTimestampIst(rep.resolved_at, language)}
                              </p>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          <Link
                            href={buildDiscrepancyUserHref(rep)}
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-[#0F2744]" />
                            <span>
                              {language === 'hi' ? 'यूज़र प्रबंधन' : 'Open User Mgmt'}
                            </span>
                          </Link>

                          {rep.status === 'OPEN' && (
                            <button
                              type="button"
                              disabled={isResolving}
                              onClick={() => handleResolveReport(rep)}
                              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg bg-[#0F2744] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#16365C] disabled:opacity-60"
                            >
                              {isResolving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {language === 'hi'
                                  ? 'समाधान चिह्नित करें'
                                  : 'Mark Resolved'}
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {/* Reject Transfer Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => !isRejecting && setRejectTarget(null)}
        title={
          language === 'hi'
            ? 'स्थानान्तरण रवानगी अस्वीकार करें'
            : 'Reject Transfer Ravanagi Request'
        }
        subtitle={
          rejectTarget
            ? `${profilesById[rejectTarget.personnel_id]?.full_name ?? ''} (${
                profilesById[rejectTarget.personnel_id]?.pno_number ?? ''
              })`
            : undefined
        }
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'अस्वीकृति का कारण' : 'Rejection Reason'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'उदा. स्थानान्तरण आदेश संख्या सत्यापित नहीं हो सकी / गलत गंतव्य थाना...'
                  : 'e.g. Transfer order number mismatch or wrong destination unit...'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isRejecting}
              onClick={() => setRejectTarget(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isRejecting}
              className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {isRejecting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi' ? 'अस्वीकृति पुष्टि करें' : 'Confirm Rejection'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Direct Password Reset Modal */}
      <Modal
        open={Boolean(resetModalTicket)}
        onClose={() => !isResettingTicketPwd && setResetModalTicket(null)}
        title={
          resetModalTicket?.status === 'RESOLVED'
            ? language === 'hi'
              ? 'पासवर्ड पुनः रीसेट करें'
              : 'Reset Password Again'
            : language === 'hi'
              ? 'पासवर्ड रीसेट करें'
              : 'Reset Personnel Password'
        }
        subtitle={
          resetModalTicket
            ? `${
                resetModalTicket.profile_id
                  ? profilesById[resetModalTicket.profile_id]?.full_name ??
                    'Active Personnel'
                  : 'Active Personnel'
              } · PNO: ${resetModalTicket.pno_number} · Mob: ${resetModalTicket.mobile}`
            : undefined
        }
      >
        <form onSubmit={handleResetTicketPassword} className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            {resetModalTicket?.status === 'RESOLVED'
              ? language === 'hi'
                ? 'यह टिकट पहले से RESOLVED है। नया पासवर्ड सेव करने पर कार्मिक का लॉगिन पासवर्ड तुरंत पुनः अपडेट हो जाएगा।'
                : 'This ticket is already RESOLVED. Saving will immediately update the login password for this personnel.'
              : language === 'hi'
                ? 'नया पासवर्ड सेव करने पर लॉगिन पासवर्ड तुरंत अपडेट होगा और यह टिकट अपने-आप RESOLVED चिह्नित हो जाएगा।'
                : 'Saving will immediately update the login password and automatically mark this ticket as RESOLVED.'}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'नया अस्थायी पासवर्ड' : 'New Temporary Password'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <div className="relative mt-1.5">
              <input
                type={showTicketPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoFocus
                value={newTicketPassword}
                onChange={(e) => setNewTicketPassword(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'कम से कम 6 अक्षर दर्ज करें'
                    : 'Min. 6 characters'
                }
                className="w-full rounded-xl border border-slate-300 py-2 pr-10 pl-3.5 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowTicketPassword((prev) => !prev)}
                aria-label={
                  showTicketPassword ? 'Hide password' : 'Show password'
                }
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
              >
                {showTicketPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isResettingTicketPwd}
              onClick={() => setResetModalTicket(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isResettingTicketPwd}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isResettingTicketPwd && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              <span>
                {resetModalTicket?.status === 'RESOLVED'
                  ? language === 'hi'
                    ? 'पासवर्ड पुनः अपडेट करें'
                    : 'Update Password Again'
                  : language === 'hi'
                    ? 'पासवर्ड बदलें व टिकट पूर्ण करें'
                    : 'Update Password & Resolve'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      {profileDrawerTarget && (
        <PersonnelLeaveProfileDrawer
          profile={profileDrawerTarget}
          showAdminUserMgmtLink
          onClose={() => setProfileDrawerTarget(null)}
        />
      )}
    </div>
  );
}
