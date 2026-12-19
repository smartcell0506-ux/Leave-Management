'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bell,
  Clock,
  Info,
  RefreshCw,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMunshiCoveredUnits } from '@/lib/munshi/covered-units';
import {
  DEFAULT_SLA_CONFIG,
  evaluatePendingSla,
  parseSlaSettingsRows,
  SLA_SETTING_KEYS,
  type SlaConfig,
} from '@/lib/sla';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';

interface HeaderAlertItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  count?: number;
  titleEn: string;
  titleHi: string;
  detailEn: string;
  detailHi: string;
  href: string;
}

async function loadRoleAlerts(
  userId: string,
  role: string,
  unitId: string | null,
  seatId: string | null,
  cachedHeldSeatIds: string[] = []
): Promise<HeaderAlertItem[]> {
  const supabase = createClient();
  const alerts: HeaderAlertItem[] = [];

  if (role === 'SUPER_ADMIN') {
    const [overstayRes, pendingRes, settingsRes, badgeRes] = await Promise.all([
      supabase
        .from('leave_applications')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'OVERSTAY'),
      supabase
        .from('leave_applications')
        .select('id, current_stage, current_level_assigned_at, stage_received_at')
        .eq('status', 'PENDING')
        .in('current_stage', [1, 2, 3])
        .range(0, 999),
      supabase
        .from('system_settings')
        .select('key, value')
        .in('key', Object.values(SLA_SETTING_KEYS)),
      supabase.rpc('get_admin_pending_badge_counts'),
    ]);

    const sla: SlaConfig = settingsRes.data
      ? parseSlaSettingsRows(settingsRes.data)
      : DEFAULT_SLA_CONFIG;
    const nowMs = Date.now();
    const overstayCount = overstayRes.count ?? 0;
    const overdueCount = (pendingRes.data ?? []).filter(
      (r) =>
        evaluatePendingSla({
          currentStage: r.current_stage,
          assignedAtIso: r.current_level_assigned_at || r.stage_received_at,
          nowMs,
          sla,
          language: 'en',
        }).isOverdue
    ).length;
    const badgeRow = (
      Array.isArray(badgeRes.data) ? badgeRes.data[0] : badgeRes.data
    ) as
      | {
          pending_transfers?: number;
          open_discrepancies?: number;
          open_password_resets?: number;
        }
      | undefined;

    const pendingTransfers = Number(badgeRow?.pending_transfers ?? 0);
    const openReports = Number(badgeRow?.open_discrepancies ?? 0);
    const openPwdTickets = Number(badgeRow?.open_password_resets ?? 0);

    if (overstayCount > 0) {
      alerts.push({
        id: 'admin-overstay',
        severity: 'critical',
        count: overstayCount,
        titleEn: `${overstayCount} Overstay Personnel Alert`,
        titleHi: `${overstayCount} ओवरस्टे कार्मिक अलर्ट`,
        detailEn: 'Personnel past return deadline requiring action',
        detailHi: 'निर्धारित समय-सीमा से अधिक विलंबित कार्मिक',
        href: '/admin/master-leaves?status=OVERSTAY',
      });
    }
    if (overdueCount > 0) {
      alerts.push({
        id: 'admin-overdue',
        severity: 'warning',
        count: overdueCount,
        titleEn: `${overdueCount} Overdue SLA File(s) (L1–L3)`,
        titleHi: `${overdueCount} SLA समय-सीमा से अधिक लंबित फ़ाइलें`,
        detailEn: 'Review & send officer reminder in Control Room',
        detailHi: 'मास्टर कंट्रोल रूम से रिमाइंडर भेजें',
        href: '/admin/master-leaves?slice=PENDING_24H',
      });
    }
    if (pendingTransfers > 0) {
      alerts.push({
        id: 'admin-transfers',
        severity: 'info',
        count: pendingTransfers,
        titleEn: `${pendingTransfers} Transfer Ravanagi Request(s)`,
        titleHi: `${pendingTransfers} स्थानान्तरण रवानगी अनुरोध`,
        detailEn: 'Submitted by Unit Munshi awaiting approval',
        detailHi: 'मुंशी द्वारा भेजे गए स्थानान्तरण अनुरोध देखें',
        href: '/admin/transfer-requests?tab=transfers',
      });
    }
    if (openReports > 0) {
      alerts.push({
        id: 'admin-discrepancies',
        severity: 'warning',
        count: openReports,
        titleEn: `${openReports} Unit Force Discrepancy Report(s)`,
        titleHi: `${openReports} बल विसंगति रिपोर्ट (SHO)`,
        detailEn: 'Reported by SHO / Unit Incharge',
        detailHi: 'थानाध्यक्ष / प्रभारी की बल विसंगति रिपोर्ट देखें',
        href: '/admin/transfer-requests?tab=discrepancies',
      });
    }
    if (openPwdTickets > 0) {
      alerts.push({
        id: 'admin-password-resets',
        severity: 'warning',
        count: openPwdTickets,
        titleEn: `${openPwdTickets} Open Password Reset Ticket(s)`,
        titleHi: `${openPwdTickets} लंबित पासवर्ड रीसेट अनुरोध`,
        detailEn: 'Personnel requesting 1-click password reset',
        detailHi: 'सीधे पासवर्ड रीसेट करने हेतु क्लिक करें',
        href: '/admin/transfer-requests?tab=password_resets',
      });
    }
    return alerts;
  }

  if (role === 'AUTHORITY') {
    let seatIds = cachedHeldSeatIds;
    if (seatIds.length === 0) {
      const { data: heldSeats } = await supabase
        .from('seats')
        .select('id')
        .or(
          [
            seatId ? `id.eq.${seatId}` : null,
            `user_id.eq.${userId}`,
            `acting_user_id.eq.${userId}`,
          ]
            .filter(Boolean)
            .join(',')
        );

      seatIds = Array.from(
        new Set((heldSeats ?? []).map((s: { id: string }) => s.id))
      );
    }
    if (seatIds.length === 0) return alerts;

    const [{ data: pendingApps }, { data: settingsRows }] = await Promise.all([
      supabase
        .from('leave_applications')
        .select('id, current_stage, current_level_assigned_at, stage_received_at')
        .eq('status', 'PENDING')
        .in('current_seat_id', seatIds)
        .neq('applicant_id', userId),
      supabase
        .from('system_settings')
        .select('key, value')
        .in('key', Object.values(SLA_SETTING_KEYS)),
    ]);

    const sla: SlaConfig = settingsRows
      ? parseSlaSettingsRows(settingsRows)
      : DEFAULT_SLA_CONFIG;
    const rows = pendingApps ?? [];
    let overdueCount = 0;
    let warningCount = 0;
    if (rows.length > 0) {
      const nowMs = Date.now();
      for (const r of rows) {
        const res = evaluatePendingSla({
          currentStage: r.current_stage,
          assignedAtIso: r.current_level_assigned_at || r.stage_received_at,
          nowMs,
          sla,
          language: 'en',
        });
        if (res.isOverdue) overdueCount += 1;
        else if (res.isWarning) warningCount += 1;
      }

      alerts.push({
        id: 'auth-pending',
        severity: overdueCount > 0 ? 'critical' : warningCount > 0 ? 'warning' : 'info',
        count: rows.length,
        titleEn: `${rows.length} Pending Leave Approval(s)`,
        titleHi: `${rows.length} लंबित अवकाश आवेदन`,
        detailEn:
          overdueCount > 0
            ? `${overdueCount} overdue SLA awaiting your action`
            : warningCount > 0
              ? `${warningCount} approaching SLA limit`
              : 'Waiting at your authority seat(s)',
        detailHi:
          overdueCount > 0
            ? `${overdueCount} आवेदन SLA समय-सीमा से अधिक लंबित`
            : warningCount > 0
              ? `${warningCount} आवेदन SLA सीमा के निकट`
              : 'आपकी सीट पर निर्णय हेतु प्रतीक्षारत',
        href:
          overdueCount > 0 || warningCount > 0
            ? '/authority/pending?sla=OVER_12H'
            : '/authority/pending',
      });
    }

    const pendingAppIds = new Set(rows.map((r) => r.id));
    const weekAgoIso = new Date(Date.now() - 7 * 86400000).toISOString();
    const { data: reminderLogs } = pendingAppIds.size > 0
      ? await supabase
          .from('approval_logs')
          .select('application_id')
          .eq('action', 'REMINDER_SENT')
          .in('actor_seat_id', seatIds)
          .gte('created_at', weekAgoIso)
      : { data: [] };

    const activeReminderCount = (reminderLogs ?? []).filter((r) =>
      pendingAppIds.has(r.application_id)
    ).length;

    if (activeReminderCount > 0) {
      alerts.push({
        id: 'auth-reminders',
        severity: 'warning',
        count: 0,
        titleEn: `${activeReminderCount} Follow-Up Reminder(s)`,
        titleHi: `${activeReminderCount} अनुवर्ती रिमाइंडर`,
        detailEn: 'Reminders logged on active pending applications',
        detailHi: 'सुपर एडमिन द्वारा भेजे गए रिमाइंडर',
        href:
          overdueCount > 0 || warningCount > 0
            ? '/authority/pending?sla=OVER_12H'
            : '/authority/pending',
      });
    }
  }

  if (role === 'MUNSHI') {
    const { coveredUnitIds } = await resolveMunshiCoveredUnits(userId, unitId);
    if (coveredUnitIds.length === 0) return alerts;

    const [approvedDirectRes, approvedRoutedRes, overstayDirectRes, overstayRoutedRes] =
      await Promise.all([
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .in('unit_id', coveredUnitIds)
          .is('routing_unit_id', null)
          .eq('status', 'APPROVED'),
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .in('routing_unit_id', coveredUnitIds)
          .eq('status', 'APPROVED'),
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .in('unit_id', coveredUnitIds)
          .is('routing_unit_id', null)
          .eq('status', 'OVERSTAY'),
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .in('routing_unit_id', coveredUnitIds)
          .eq('status', 'OVERSTAY'),
      ]);

    const readyDep = (approvedDirectRes.count ?? 0) + (approvedRoutedRes.count ?? 0);
    const overstay = (overstayDirectRes.count ?? 0) + (overstayRoutedRes.count ?? 0);

    if (overstay > 0) {
      alerts.push({
        id: 'munshi-overstay',
        severity: 'critical',
        count: overstay,
        titleEn: `${overstay} Overstay Alert(s)`,
        titleHi: `${overstay} ओवरस्टे कार्मिक`,
        detailEn: 'Unit personnel past return deadline',
        detailHi: 'आमद समय-सीमा पार हो चुकी है',
        href: '/munshi/gd-desk?tab=overstay',
      });
    }
    if (readyDep > 0) {
      alerts.push({
        id: 'munshi-dep',
        severity: 'info',
        count: readyDep,
        titleEn: `${readyDep} Ready for GD Departure`,
        titleHi: `${readyDep} रवानगी हेतु स्वीकृत`,
        detailEn: 'Approved leaves awaiting GD Departure entry',
        detailHi: 'जीडी रवानगी दर्ज करने हेतु लंबित',
        href: '/munshi/gd-desk',
      });
    }
  }

  if (role !== 'SUPER_ADMIN') {
    const weekAgoIso = new Date(Date.now() - 7 * 86400000).toISOString();
    const { data: recentApps } = await supabase
      .from('leave_applications')
      .select('id, leave_type, status, start_date')
      .eq('applicant_id', userId)
      .in('status', ['APPROVED', 'REJECTED', 'OVERSTAY', 'CANCELLED'])
      .gte('updated_at', weekAgoIso)
      .order('updated_at', { ascending: false })
      .limit(3);

    for (const row of recentApps ?? []) {
      alerts.push({
        id: `app-${row.id}`,
        severity:
          row.status === 'OVERSTAY' || row.status === 'REJECTED'
            ? 'warning'
            : 'info',
        titleEn: `${row.leave_type} (${row.start_date}) — ${row.status}`,
        titleHi: `${row.leave_type} (${row.start_date}) — ${row.status}`,
        detailEn: 'View details in My Leave History',
        detailHi: 'अवकाश इतिहास में विवरण देखें',
        href: `/applicant/history?app=${row.id}`,
      });
    }
  }

  return alerts;
}

export function HeaderNotifications() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [alerts, setAlerts] = useState<HeaderAlertItem[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const profileId = profile?.id ?? null;
  const profileActive = Boolean(profile?.is_active);
  const profileRole = profile?.role ?? null;
  const profileUnitId = profile?.unit_id ?? null;
  const profileSeatId = profile?.seat_id ?? null;
  const heldSeatKey = (profile?.held_seats ?? []).map((s) => s.id).join(',');

  const refreshAlerts = useCallback(async () => {
    if (!profileId || !profileActive || !profileRole) return;
    setIsRefreshing(true);
    try {
      const cachedIds = heldSeatKey ? heldSeatKey.split(',') : [];
      const next = await loadRoleAlerts(
        profileId,
        profileRole,
        profileUnitId,
        profileSeatId,
        cachedIds
      );
      setAlerts(next);
    } catch {
      // Fail silently for non-blocking header notifications
    } finally {
      setIsRefreshing(false);
    }
  }, [profileId, profileActive, profileRole, profileUnitId, profileSeatId, heldSeatKey]);

  useEffect(() => {
    if (!profileId || !profileActive || !profileRole) return;
    let cancelled = false;
    const cachedIds = heldSeatKey ? heldSeatKey.split(',') : [];
    // Defer notification queries slightly so primary page content gets priority on mount
    const timer = window.setTimeout(() => {
      loadRoleAlerts(
        profileId,
        profileRole,
        profileUnitId,
        profileSeatId,
        cachedIds
      )
        .then((next) => {
          if (!cancelled) setAlerts(next);
        })
        .catch(() => {
          // Ignore silent fetch errors
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [profileId, profileActive, profileRole, profileUnitId, profileSeatId, heldSeatKey]);

  useEffect(() => {
    const onRefresh = () => {
      void refreshAlerts();
    };
    window.addEventListener('ayodhya:refresh-authority-badges', onRefresh);
    window.addEventListener('ayodhya:refresh-admin-badges', onRefresh);
    return () => {
      window.removeEventListener('ayodhya:refresh-authority-badges', onRefresh);
      window.removeEventListener('ayodhya:refresh-admin-badges', onRefresh);
    };
  }, [refreshAlerts]);

  useEffect(() => {
    if (!isOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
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

  if (!profile || !profile.is_active) return null;

  const hasCritical = alerts.some((a) => a.severity === 'critical');
  const totalAlertCount = alerts.reduce(
    (sum, item) => sum + (item.count !== undefined ? item.count : 1),
    0
  );
  const bellBadgeLabel = totalAlertCount > 99 ? '99+' : totalAlertCount;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next) {
            void refreshAlerts();
            window.dispatchEvent(new CustomEvent('ayodhya:sync-sidebar-badges'));
          }
        }}
        aria-label="Notifications"
        className="relative inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 md:h-9 md:min-h-0 md:min-w-[36px] md:rounded-lg"
      >
        <Bell className="h-4 w-4" />
        {totalAlertCount > 0 && (
          <span
            className={`absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ${
              hasCritical ? 'bg-red-600' : 'bg-amber-600'
            }`}
          >
            {bellBadgeLabel}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="sp-toast-in fixed inset-x-3 top-14 z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-80">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
            <span className="text-xs font-semibold text-slate-800">
              {language === 'hi' ? 'सूचनाएँ (Alerts)' : 'Notifications'}
            </span>
            <button
              type="button"
              onClick={() => {
                void refreshAlerts();
                window.dispatchEvent(new CustomEvent('ayodhya:sync-sidebar-badges'));
              }}
              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              aria-label="Refresh notifications"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
            </button>
          </div>

          {alerts.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-500">
              {language === 'hi'
                ? 'कोई नई सूचना नहीं है।'
                : 'No pending notifications.'}
            </p>
          ) : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
              {alerts.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    prefetch={false}
                    onClick={() => setIsOpen(false)}
                    className="flex items-start gap-2.5 px-4 py-3 transition-colors hover:bg-slate-50"
                  >
                    {item.severity === 'critical' ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    ) : item.severity === 'warning' ? (
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    ) : (
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0F2744]" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">
                        {language === 'hi' ? item.titleHi : item.titleEn}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {language === 'hi' ? item.detailHi : item.detailEn}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
