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
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';

interface HeaderAlertItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  href: string;
}

async function loadRoleAlerts(
  userId: string,
  role: string,
  unitId: string | null,
  seatId: string | null,
  lang: 'en' | 'hi'
): Promise<HeaderAlertItem[]> {
  const supabase = createClient();
  const alerts: HeaderAlertItem[] = [];

  if (role === 'SUPER_ADMIN') {
    const cutoff24Iso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [overstayRes, overdueRes, transferRes, discrepancyRes, resetRes] =
      await Promise.all([
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'OVERSTAY'),
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'PENDING')
          .lt('stage_received_at', cutoff24Iso),
        supabase
          .from('unit_transfer_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'PENDING'),
        supabase
          .from('force_discrepancy_reports')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'OPEN'),
        supabase
          .from('password_reset_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'OPEN'),
      ]);

    const overstayCount = overstayRes.count ?? 0;
    const overdueCount = overdueRes.count ?? 0;
    const pendingTransfers = transferRes.count ?? 0;
    const openReports = discrepancyRes.count ?? 0;
    const openPwdTickets = resetRes.count ?? 0;

    if (overstayCount > 0) {
      alerts.push({
        id: 'admin-overstay',
        severity: 'critical',
        title:
          lang === 'hi'
            ? `${overstayCount} ओवरस्टे कार्मिक अलर्ट`
            : `${overstayCount} Overstay Personnel Alert`,
        detail:
          lang === 'hi'
            ? 'निर्धारित समय-सीमा से अधिक विलंबित कार्मिक'
            : 'Personnel past return deadline requiring action',
        href: '/admin/master-leaves',
      });
    }
    if (overdueCount > 0) {
      alerts.push({
        id: 'admin-overdue',
        severity: 'warning',
        title:
          lang === 'hi'
            ? `${overdueCount} फ़ाइलें >24 घंटे से लंबित`
            : `${overdueCount} File(s) Pending > 24h`,
        detail:
          lang === 'hi'
            ? 'मास्टर कंट्रोल रूम से रिमाइंडर भेजें'
            : 'Review & send officer reminder in Control Room',
        href: '/admin/master-leaves',
      });
    }
    if (pendingTransfers > 0 || openReports > 0 || openPwdTickets > 0) {
      alerts.push({
        id: 'admin-transfer-force',
        severity: 'info',
        title:
          lang === 'hi'
            ? `${pendingTransfers} स्थानान्तरण · ${openReports} फोर्स · ${openPwdTickets} पासवर्ड अनुरोध`
            : `${pendingTransfers} Transfer · ${openReports} Force · ${openPwdTickets} Password Ticket(s)`,
        detail:
          lang === 'hi'
            ? 'ट्रांसफर रवानगी, बल विसंगति व पासवर्ड रीसेट अनुरोध देखें'
            : 'Pending Munshi transfers, SHO reports & password reset tickets',
        href: '/admin/transfer-requests',
      });
    }
    return alerts;
  }

  if (role === 'AUTHORITY') {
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

    const seatIds = Array.from(
      new Set((heldSeats ?? []).map((s: { id: string }) => s.id))
    );
    if (seatIds.length === 0) return alerts;

    const { data: pendingApps } = await supabase
      .from('leave_applications')
      .select('id, stage_received_at')
      .eq('status', 'PENDING')
      .in('current_seat_id', seatIds);

    const rows = pendingApps ?? [];
    if (rows.length > 0) {
      const nowMs = Date.now();
      const over24 = rows.filter(
        (r) => nowMs - new Date(r.stage_received_at).getTime() > 24 * 3600000
      ).length;
      const over12 = rows.filter((r) => {
        const hrs = (nowMs - new Date(r.stage_received_at).getTime()) / 3600000;
        return hrs > 12 && hrs <= 24;
      }).length;

      alerts.push({
        id: 'auth-pending',
        severity: over24 > 0 ? 'critical' : over12 > 0 ? 'warning' : 'info',
        title:
          lang === 'hi'
            ? `${rows.length} लंबित अवकाश आवेदन`
            : `${rows.length} Pending Leave Approval(s)`,
        detail:
          over24 > 0
            ? `${over24} critical (>24h) awaiting your action`
            : over12 > 0
              ? `${over12} approaching 24h SLA`
              : 'Waiting at your authority seat(s)',
        href: '/authority/pending',
      });
    }

    const weekAgoIso = new Date(Date.now() - 7 * 86400000).toISOString();
    const { count: reminderCount } = await supabase
      .from('approval_logs')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'REMINDER_SENT')
      .in('actor_seat_id', seatIds)
      .gte('created_at', weekAgoIso);

    if ((reminderCount ?? 0) > 0) {
      alerts.push({
        id: 'auth-reminders',
        severity: 'warning',
        title:
          lang === 'hi'
            ? `${reminderCount} अनुवर्ती रिमाइंडर`
            : `${reminderCount} Follow-Up Reminder(s)`,
        detail:
          lang === 'hi'
            ? 'सुपर एडमिन द्वारा भेजे गए रिमाइंडर'
            : 'Reminders logged on pending applications',
        href: '/authority/pending',
      });
    }

    return alerts;
  }

  if (role === 'MUNSHI' && unitId) {
    const [approvedRes, overstayRes] = await Promise.all([
      supabase
        .from('leave_applications')
        .select('id', { count: 'exact', head: true })
        .eq('unit_id', unitId)
        .eq('status', 'APPROVED'),
      supabase
        .from('leave_applications')
        .select('id', { count: 'exact', head: true })
        .eq('unit_id', unitId)
        .eq('status', 'OVERSTAY'),
    ]);

    const readyDep = approvedRes.count ?? 0;
    const overstay = overstayRes.count ?? 0;

    if (overstay > 0) {
      alerts.push({
        id: 'munshi-overstay',
        severity: 'critical',
        title:
          lang === 'hi'
            ? `${overstay} ओवरस्टे कार्मिक`
            : `${overstay} Overstay Alert(s)`,
        detail:
          lang === 'hi'
            ? 'आमद समय-सीमा पार हो चुकी है'
            : 'Unit personnel past return deadline',
        href: '/munshi/gd-desk',
      });
    }
    if (readyDep > 0) {
      alerts.push({
        id: 'munshi-dep',
        severity: 'info',
        title:
          lang === 'hi'
            ? `${readyDep} रवानगी हेतु स्वीकृत`
            : `${readyDep} Ready for GD Departure`,
        detail:
          lang === 'hi'
            ? 'जीडी रवानगी दर्ज करने हेतु लंबित'
            : 'Approved leaves awaiting GD Departure entry',
        href: '/munshi/gd-desk',
      });
    }
    return alerts;
  }

  if (role === 'APPLICANT') {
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
        title: `${row.leave_type} (${row.start_date}) — ${row.status}`,
        detail:
          lang === 'hi'
            ? 'अवकाश इतिहास में विवरण देखें'
            : 'View details in My Leave History',
        href: '/applicant/history',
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

  const refreshAlerts = useCallback(async () => {
    if (!profile || !profile.is_active) return;
    setIsRefreshing(true);
    try {
      const next = await loadRoleAlerts(
        profile.id,
        profile.role,
        profile.unit_id,
        profile.seat_id,
        language
      );
      setAlerts(next);
    } catch {
      // Fail silently for non-blocking header notifications
    } finally {
      setIsRefreshing(false);
    }
  }, [profile, language]);

  useEffect(() => {
    if (!profile || !profile.is_active) return;
    let cancelled = false;
    loadRoleAlerts(
      profile.id,
      profile.role,
      profile.unit_id,
      profile.seat_id,
      language
    )
      .then((next) => {
        if (!cancelled) setAlerts(next);
      })
      .catch(() => {
        // Ignore silent fetch errors
      });
    return () => {
      cancelled = true;
    };
  }, [profile, language]);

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
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  if (!profile || !profile.is_active) return null;

  const hasCritical = alerts.some((a) => a.severity === 'critical');

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next) void refreshAlerts();
        }}
        aria-label="Notifications"
        className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
      >
        <Bell className="h-4 w-4" />
        {alerts.length > 0 && (
          <span
            className={`absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ${
              hasCritical ? 'bg-red-600' : 'bg-amber-600'
            }`}
          >
            {alerts.length}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
            <span className="text-xs font-semibold text-slate-800">
              {language === 'hi' ? 'सूचनाएँ (Alerts)' : 'Notifications'}
            </span>
            <button
              type="button"
              onClick={() => void refreshAlerts()}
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
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {item.detail}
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
