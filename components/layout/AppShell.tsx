'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Languages,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  ShieldAlert,
  User as UserIcon,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import {
  getNavItemsForProfile,
  isRouteAllowedForProfile,
  ROLE_DEFAULT_ROUTES,
  type NavIconKey,
} from '@/lib/navigation';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { HeaderNotifications } from '@/components/layout/HeaderNotifications';
import { HqNoticeBanner } from '@/components/layout/HqNoticeBanner';
import { NavIcon } from '@/components/layout/NavIcon';
import { Modal } from '@/components/ui/Modal';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';
import type { AuthorityLevel, UserRole } from '@/types/database';

interface MobileBottomTab {
  id: string;
  href: string;
  label: string;
  icon: NavIconKey;
  badge?: number;
  isActive: (pathname: string, tabParam: string | null) => boolean;
}

function MobileBottomNav({
  role,
  authorityLevel,
  hasLevel1Charge,
  hasLevel4Charge,
  language,
  authorityPendingCount,
  pendingTransferForceCount,
  adminOverstayCount,
  smartTransferHref,
}: {
  role: UserRole;
  authorityLevel?: AuthorityLevel | null;
  hasLevel1Charge?: boolean;
  hasLevel4Charge?: boolean;
  language: 'en' | 'hi';
  authorityPendingCount: number;
  pendingTransferForceCount: number;
  adminOverstayCount: number;
  smartTransferHref: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const currentRouteKey = `${pathname}${tabParam ? `?tab=${tabParam}` : ''}`;
  const [pendingNav, setPendingNav] = useState<{
    href: string;
    fromKey: string;
  } | null>(null);

  useEffect(() => {
    if (!pendingNav) return;
    const timer = window.setTimeout(() => {
      setPendingNav(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [pendingNav]);

  const pendingHref =
    pendingNav &&
    pendingNav.fromKey === currentRouteKey &&
    pendingNav.href !== currentRouteKey
      ? pendingNav.href
      : null;

  const tabs: MobileBottomTab[] = useMemo(() => {
    if (role === 'APPLICANT') {
      return [
        {
          id: 'mb-dashboard',
          href: '/applicant/dashboard',
          label: language === 'hi' ? 'डैशबोर्ड' : 'Dashboard',
          icon: 'layout-dashboard',
          isActive: (p) => p === '/applicant/dashboard',
        },
        {
          id: 'mb-apply',
          href: '/applicant/apply',
          label: language === 'hi' ? 'आवेदन' : 'Apply',
          icon: 'file-plus-2',
          isActive: (p) => p.startsWith('/applicant/apply'),
        },
        {
          id: 'mb-history',
          href: '/applicant/history',
          label: language === 'hi' ? 'इतिहास' : 'History',
          icon: 'clock',
          isActive: (p) => p.startsWith('/applicant/history'),
        },
        {
          id: 'mb-profile',
          href: '/applicant/profile',
          label: language === 'hi' ? 'प्रोफ़ाइल' : 'Profile',
          icon: 'user-check',
          isActive: (p) => p.startsWith('/applicant/profile'),
        },
      ];
    }

    if (role === 'AUTHORITY') {
      if (authorityLevel === 4 || hasLevel4Charge) {
        return [
          {
            id: 'mb-ssp-dash',
            href: '/admin/dashboard',
            label: language === 'hi' ? 'डैशबोर्ड' : 'Dashboard',
            icon: 'layout-dashboard',
            isActive: (p) => p.startsWith('/admin/dashboard'),
          },
          {
            id: 'mb-ssp-tv',
            href: '/admin/tv-board',
            label: language === 'hi' ? 'लाइव टी.वी.' : 'Live TV',
            icon: 'tv',
            isActive: (p) => p.startsWith('/admin/tv-board'),
          },
          {
            id: 'mb-ssp-force',
            href: '/admin/force-strength',
            label: language === 'hi' ? 'बल बोर्ड' : 'Force',
            icon: 'users-round',
            isActive: (p) => p.startsWith('/admin/force-strength'),
          },
          {
            id: 'mb-pending',
            href: '/authority/pending',
            label: language === 'hi' ? 'लंबित' : 'Pending',
            icon: 'clipboard-check',
            badge: authorityPendingCount,
            isActive: (p) => p.startsWith('/authority/pending'),
          },
          {
            id: 'mb-my-leave',
            href: '/applicant/dashboard',
            label: language === 'hi' ? 'मेरा अवकाश' : 'My Leave',
            icon: 'user-check',
            isActive: (p) => p.startsWith('/applicant'),
          },
        ];
      }

      const canViewUnitForce =
        authorityLevel === 1 || Boolean(hasLevel1Charge);
      return [
        {
          id: 'mb-pending',
          href: '/authority/pending',
          label: language === 'hi' ? 'लंबित' : 'Pending',
          icon: 'clipboard-check',
          badge: authorityPendingCount,
          isActive: (p) => p.startsWith('/authority/pending'),
        },
        {
          id: 'mb-auth-history',
          href: '/authority/history',
          label: language === 'hi' ? 'इतिहास' : 'History',
          icon: 'history',
          isActive: (p) => p.startsWith('/authority/history'),
        },
        canViewUnitForce
          ? {
              id: 'mb-unit-force',
              href: '/authority/unit-force',
              label: language === 'hi' ? 'बल स्थिति' : 'Unit Force',
              icon: 'users-round',
              isActive: (p) => p.startsWith('/authority/unit-force'),
            }
          : {
              id: 'mb-unit-status',
              href: '/authority/unit-status',
              label: language === 'hi' ? 'इकाई अवकाश' : 'Unit Status',
              icon: 'activity',
              isActive: (p) => p.startsWith('/authority/unit-status'),
            },
        {
          id: 'mb-my-leave',
          href: '/applicant/dashboard',
          label: language === 'hi' ? 'मेरा अवकाश' : 'My Leave',
          icon: 'layout-dashboard',
          isActive: (p) => p.startsWith('/applicant'),
        },
      ];
    }

    if (role === 'MUNSHI') {
      return [
        {
          id: 'mb-gd-desk',
          href: '/munshi/gd-desk',
          label: language === 'hi' ? 'जीडी डेस्क' : 'GD Desk',
          icon: 'book-open-check',
          isActive: (p, t) =>
            p.startsWith('/munshi/gd-desk') && t !== 'transfers' && t !== 'duties',
        },
        {
          id: 'mb-out-duties',
          href: '/munshi/gd-desk?tab=duties',
          label: language === 'hi' ? 'RJB/ड्यूटी' : 'Out-Duty',
          icon: 'activity',
          isActive: (p, t) => p.startsWith('/munshi/gd-desk') && t === 'duties',
        },
        {
          id: 'mb-active-leaves',
          href: '/munshi/active-leaves',
          label: language === 'hi' ? 'अवकाश पर' : 'On Leave',
          icon: 'calendar-check',
          isActive: (p) => p.startsWith('/munshi/active-leaves'),
        },
        {
          id: 'mb-transfers',
          href: '/munshi/gd-desk?tab=transfers',
          label: language === 'hi' ? 'स्थानान्तरण' : 'Transfers',
          icon: 'arrow-left-right',
          isActive: (p, t) => p.startsWith('/munshi/gd-desk') && t === 'transfers',
        },
        {
          id: 'mb-my-leave',
          href: '/applicant/dashboard',
          label: language === 'hi' ? 'मेरा अवकाश' : 'My Leave',
          icon: 'layout-dashboard',
          isActive: (p) => p.startsWith('/applicant'),
        },
      ];
    }

    return [
      {
        id: 'mb-admin-dashboard',
        href: '/admin/dashboard',
        label: language === 'hi' ? 'डैशबोर्ड' : 'Dashboard',
        icon: 'layout-dashboard',
        isActive: (p) => p.startsWith('/admin/dashboard'),
      },
      {
        id: 'mb-admin-force',
        href: '/admin/force-strength',
        label: language === 'hi' ? 'बल बोर्ड' : 'Force',
        icon: 'users-round',
        isActive: (p) => p.startsWith('/admin/force-strength'),
      },
      {
        id: 'mb-admin-tv',
        href: '/admin/tv-board',
        label: language === 'hi' ? 'टी.वी. बोर्ड' : 'Live TV',
        icon: 'tv',
        isActive: (p) => p.startsWith('/admin/tv-board'),
      },
      {
        id: 'mb-admin-tracker',
        href: adminOverstayCount > 0 ? '/admin/master-leaves?status=OVERSTAY' : '/admin/master-leaves',
        label: language === 'hi' ? 'ट्रैकर' : 'Tracker',
        icon: 'list-checks',
        badge: adminOverstayCount,
        isActive: (p) => p.startsWith('/admin/master-leaves'),
      },
      {
        id: 'mb-admin-transfers',
        href: smartTransferHref,
        label: language === 'hi' ? 'अनुरोध' : 'Requests',
        icon: 'arrow-left-right',
        badge: pendingTransferForceCount,
        isActive: (p) => p.startsWith('/admin/transfer-requests'),
      },
    ];
  }, [
    role,
    authorityLevel,
    hasLevel1Charge,
    hasLevel4Charge,
    language,
    authorityPendingCount,
    pendingTransferForceCount,
    adminOverstayCount,
    smartTransferHref,
  ]);

  return (
    <>
      {pendingHref && (
        <div
          aria-hidden="true"
          className="no-print fixed inset-x-0 top-0 z-[80] h-0.5 overflow-hidden bg-slate-200/70 md:hidden"
        >
          <div className="sp-progress-bar h-full w-1/2 rounded-full bg-gradient-to-r from-[#0F2744] via-amber-500 to-[#0F2744]" />
        </div>
      )}

      <nav
        aria-label="Mobile Bottom Navigation"
        className="no-print pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        <div
          className={`grid ${
            tabs.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
          } gap-1 px-1.5 py-1`}
        >
          {tabs.map((tab) => {
            const routeActive = tab.isActive(pathname, tabParam);
            const isNavigatingHere = pendingHref === tab.href;
            const active = pendingHref ? isNavigatingHere : routeActive;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                onClick={() => {
                  if (tab.href !== currentRouteKey) {
                    setPendingNav({ href: tab.href, fromKey: currentRouteKey });
                  }
                }}
                className={`relative flex min-h-[54px] touch-manipulation select-none flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-center transition-colors active:scale-95 ${
                  active
                    ? 'bg-[#0F2744]/8 text-[#0F2744]'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <div className="relative">
                  <NavIcon
                    name={tab.icon}
                    className={`h-5 w-5 ${active ? 'text-[#0F2744]' : 'text-slate-500'} ${
                      isNavigatingHere ? 'animate-pulse' : ''
                    }`}
                  />
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 py-0.2 text-[9px] font-bold text-[#0F2744]">
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </div>
                <span className="max-w-full truncate text-[11px] font-semibold leading-none">
                  {tab.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    userId,
    profile,
    profileError,
    email,
    isLoading,
    profileResolved,
    isSigningOut,
    signOut,
    refreshProfile,
  } = useAuth();
  const { language, toggleLanguage, t } = useLanguage();

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [pendingSidebarNav, setPendingSidebarNav] = useState<{
    href: string;
    fromPath: string;
  } | null>(null);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [pendingTransferForceCount, setPendingTransferForceCount] = useState(0);
  const [smartTransferHref, setSmartTransferHref] = useState('/admin/transfer-requests');
  const [adminOverstayCount, setAdminOverstayCount] = useState(0);
  const [authorityPendingCount, setAuthorityPendingCount] = useState(0);
  const [canInstallPwa, setCanInstallPwa] = useState(false);
  const [hasNativePrompt, setHasNativePrompt] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!pendingSidebarNav) return;
    const timer = window.setTimeout(() => {
      setPendingSidebarNav(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [pendingSidebarNav]);

  const pendingSidebarHref =
    pendingSidebarNav &&
    pendingSidebarNav.fromPath === pathname &&
    pendingSidebarNav.href.split('?')[0] !== pathname
      ? pendingSidebarNav.href
      : null;

  async function handleChangeOwnPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPasswordFeedback(null);

    if (newPassword.length < 8) {
      setPasswordFeedback({
        type: 'error',
        text:
          language === 'hi'
            ? 'नया पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'
            : 'New password must be at least 8 characters.',
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordFeedback({
        type: 'error',
        text:
          language === 'hi'
            ? 'दोनों पासवर्ड मेल नहीं खा रहे हैं।'
            : 'Passwords do not match.',
      });
      return;
    }

    setIsUpdatingPassword(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
        data: { force_password_change: false },
      });
      if (error) throw error;

      setNewPassword('');
      setConfirmPassword('');
      setPasswordFeedback({
        type: 'success',
        text:
          language === 'hi'
            ? 'पासवर्ड सफलतापूर्वक बदल दिया गया।'
            : 'Password updated successfully.',
      });
    } catch (err) {
      setPasswordFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to update password. Please try again.',
      });
    } finally {
      setIsUpdatingPassword(false);
    }
  }

  useEffect(() => {
    if (!profile?.is_active || profile.role !== 'SUPER_ADMIN') return;
    let cancelled = false;

    async function fetchAdminPendingCounts() {
      const supabase = createClient();
      const [badgeRes, overstayRes] = await Promise.all([
        supabase.rpc('get_admin_pending_badge_counts'),
        supabase
          .from('leave_applications')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'OVERSTAY'),
      ]);
      if (cancelled) return;

      if (!overstayRes.error) {
        setAdminOverstayCount(overstayRes.count ?? 0);
      }

      if (badgeRes.error || !badgeRes.data) return;

      const row = (Array.isArray(badgeRes.data) ? badgeRes.data[0] : badgeRes.data) as
        | {
            pending_transfers?: number;
            open_discrepancies?: number;
            open_password_resets?: number;
          }
        | undefined;

      const pendingTransfers = Number(row?.pending_transfers ?? 0);
      const openReports = Number(row?.open_discrepancies ?? 0);
      const openPwdTickets = Number(row?.open_password_resets ?? 0);
      const total = pendingTransfers + openReports + openPwdTickets;
      setPendingTransferForceCount(total);

      if (pendingTransfers > 0) {
        setSmartTransferHref('/admin/transfer-requests?tab=transfers');
      } else if (openReports > 0) {
        setSmartTransferHref('/admin/transfer-requests?tab=discrepancies');
      } else if (openPwdTickets > 0) {
        setSmartTransferHref('/admin/transfer-requests?tab=password_resets');
      } else {
        setSmartTransferHref('/admin/transfer-requests');
      }
    }

    fetchAdminPendingCounts().catch(() => undefined);

    const handleRefresh = () => {
      fetchAdminPendingCounts().catch(() => undefined);
    };
    window.addEventListener('ayodhya:refresh-admin-badges', handleRefresh);
    window.addEventListener('ayodhya:sync-sidebar-badges', handleRefresh);

    return () => {
      cancelled = true;
      window.removeEventListener('ayodhya:refresh-admin-badges', handleRefresh);
      window.removeEventListener('ayodhya:sync-sidebar-badges', handleRefresh);
    };
  }, [profile?.id, profile?.role, profile?.is_active]);

  useEffect(() => {
    const authorityProfileId = profile?.id;
    const authorityRole = profile?.role;
    const authoritySeatId = profile?.seat_id;
    const authorityActive = profile?.is_active;
    const cachedHeldSeatIds = (profile?.held_seats ?? []).map((s) => s.id);

    if (!authorityActive || authorityRole !== 'AUTHORITY' || !authorityProfileId) return;
    let cancelled = false;

    async function fetchAuthorityPendingBadge() {
      const supabase = createClient();
      let seatIds = cachedHeldSeatIds;

      if (seatIds.length === 0) {
        const seatOr = authoritySeatId
          ? `id.eq.${authoritySeatId},user_id.eq.${authorityProfileId},acting_user_id.eq.${authorityProfileId}`
          : `user_id.eq.${authorityProfileId},acting_user_id.eq.${authorityProfileId}`;
        const { data: heldSeatsData, error: seatsError } = await supabase
          .from('seats')
          .select('id')
          .or(seatOr);
        if (cancelled || seatsError) return;
        seatIds = (heldSeatsData ?? []).map((s: { id: string }) => s.id);
      }

      if (seatIds.length === 0) {
        setAuthorityPendingCount(0);
        return;
      }

      const { count, error: countError } = await supabase
        .from('leave_applications')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'PENDING')
        .in('current_seat_id', seatIds)
        .neq('applicant_id', authorityProfileId);

      if (!cancelled && !countError) {
        setAuthorityPendingCount(count ?? 0);
      }
    }

    fetchAuthorityPendingBadge().catch(() => undefined);

    const handleRefresh = () => {
      fetchAuthorityPendingBadge().catch(() => undefined);
    };
    window.addEventListener('ayodhya:refresh-authority-badges', handleRefresh);
    window.addEventListener('ayodhya:sync-sidebar-badges', handleRefresh);

    return () => {
      cancelled = true;
      window.removeEventListener('ayodhya:refresh-authority-badges', handleRefresh);
      window.removeEventListener('ayodhya:sync-sidebar-badges', handleRefresh);
    };
  }, [profile?.id, profile?.role, profile?.seat_id, profile?.is_active, profile?.held_seats]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    function syncPwaAvailability() {
      const nav = window.navigator as Navigator & { standalone?: boolean };
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        nav.standalone === true;
      if (standalone) {
        setCanInstallPwa(false);
        setHasNativePrompt(false);
        return;
      }

      const win = window as Window & { __ayodhyaInstallPrompt?: unknown };
      const hasPrompt = Boolean(win.__ayodhyaInstallPrompt);
      const ua = window.navigator.userAgent;
      const isIosSafari =
        /iphone|ipad|ipod/i.test(ua) &&
        /safari/i.test(ua) &&
        !/crios|fxios|edgios|opios|chrome/i.test(ua);

      setHasNativePrompt(hasPrompt);
      setCanInstallPwa(hasPrompt || isIosSafari);
    }

    queueMicrotask(syncPwaAvailability);
    window.addEventListener('ayodhya:pwa-availability-changed', syncPwaAvailability);
    window.addEventListener('beforeinstallprompt', syncPwaAvailability);
    window.addEventListener('appinstalled', syncPwaAvailability);

    return () => {
      window.removeEventListener('ayodhya:pwa-availability-changed', syncPwaAvailability);
      window.removeEventListener('beforeinstallprompt', syncPwaAvailability);
      window.removeEventListener('appinstalled', syncPwaAvailability);
    };
  }, []);

  useEffect(() => {
    if (!isUserMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(e.target as Node)
      ) {
        setIsUserMenuOpen(false);
      }
    }
    const unregisterEscape = registerEscapeHandler(() => setIsUserMenuOpen(false));
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      unregisterEscape();
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [isUserMenuOpen]);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    return registerEscapeHandler(() => setIsMobileMenuOpen(false));
  }, [isMobileMenuOpen]);

  function handleInstallPwa() {
    setIsMobileMenuOpen(false);
    setIsUserMenuOpen(false);
    window.dispatchEvent(new CustomEvent('ayodhya:trigger-pwa-install'));
  }

  const heldSeats =
    profile?.held_seats && profile.held_seats.length > 0
      ? profile.held_seats
      : profile?.seat
        ? [profile.seat]
        : [];
  const navItems = profile
    ? getNavItemsForProfile(
        profile.role,
        profile.seat?.authority_level,
        profile.seat?.seat_code,
        heldSeats
      )
    : [];
  const primaryHeldSeat = heldSeats[0] ?? profile?.seat ?? null;
  const extraChargeCount = Math.max(0, heldSeats.length - 1);
  const allHeldSeatTitles = heldSeats.map((s) =>
    language === 'hi' ? s.title_hi : s.title_en
  );

  const seatOrRankBadge = profile
    ? primaryHeldSeat
      ? `${language === 'hi' ? primaryHeldSeat.title_hi : primaryHeldSeat.title_en}${
          extraChargeCount > 0
            ? ` +${extraChargeCount} ${
                language === 'hi'
                  ? 'प्रभार'
                  : extraChargeCount === 1
                    ? 'Charge'
                    : 'Charges'
              }`
            : ''
        }`
      : profile.rank
        ? language === 'hi'
          ? profile.rank.name_hi
          : profile.rank.name_en
        : t.roles[profile.role]
    : '';

  const secondaryUnitLabel = profile?.unit
    ? language === 'hi'
      ? profile.unit.name_hi
      : profile.unit.name_en
    : null;

  const hasValidProfile = Boolean(profile && profile.is_active);
  const showInactiveAccount =
    Boolean(profile && !profile.is_active) &&
    !isLoading &&
    profileResolved &&
    !isSigningOut;
  const showSessionRetryCard =
    Boolean(userId) &&
    !profile &&
    (profileError || profileResolved) &&
    !isLoading &&
    !isSigningOut;
  const hasRouteAccess =
    hasValidProfile && profile
      ? isRouteAllowedForProfile(
          pathname,
          profile.role,
          profile.seat?.authority_level,
          profile.seat?.seat_code,
          heldSeats
        )
      : true;

  if (isSigningOut) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-6 shadow-xs">
          <Loader2 className="h-7 w-7 animate-spin text-[#0F2744]" />
          <p className="text-sm font-semibold text-slate-800">
            {language === 'hi' ? 'लॉग आउट हो रहा है...' : 'Signing out...'}
          </p>
        </div>
      </div>
    );
  }

  if (isLoading || !profileResolved) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4">
        <div className="sp-modal-panel flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-6 text-center shadow-sm">
          <EmblemPlaceholder size="md" label={t.login.emblemAlt} />
          <div>
            <p className="text-sm font-bold text-[#0F2744]">{t.portalName}</p>
            <p className="mt-0.5 flex items-center justify-center gap-2 text-xs font-medium text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F2744]" />
              <span>{language === 'hi' ? 'पोर्टल लोड हो रहा है...' : 'Loading workspace...'}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            {language === 'hi' ? 'लॉग आउट' : 'Sign Out'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[100dvh] w-full max-w-full overflow-x-clip bg-slate-50 text-slate-900">
      {pendingSidebarHref && (
        <div
          aria-hidden="true"
          className="no-print fixed inset-x-0 top-0 z-[80] h-0.5 overflow-hidden bg-slate-200/70"
        >
          <div className="sp-progress-bar h-full w-1/2 rounded-full bg-gradient-to-r from-[#0F2744] via-amber-500 to-[#0F2744]" />
        </div>
      )}
      {/* Mobile Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="sp-modal-backdrop fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-200 bg-white transition-[width,transform] duration-200 ease-out lg:sticky lg:top-0 lg:h-screen ${
          isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${isCollapsed ? 'lg:w-[72px]' : 'w-64'}`}
      >
        {/* Brand Header */}
        <div
          className={`flex h-16 items-center border-b border-slate-200 px-4 ${
            isCollapsed ? 'lg:justify-center lg:px-2' : 'justify-between'
          }`}
        >
          <Link
            href={profile ? ROLE_DEFAULT_ROUTES[profile.role] : '/'}
            onClick={() => setIsMobileMenuOpen(false)}
            className="flex items-center gap-3 overflow-hidden"
          >
            <EmblemPlaceholder size="sm" label={t.login.emblemAlt} />
            {!isCollapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold tracking-tight text-slate-900">
                  {t.portalName}
                </p>
                <p className="truncate text-[11px] font-medium text-slate-500">
                  {t.portalSubtitle}
                </p>
              </div>
            )}
          </Link>

          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(false)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Role Navigation Links */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary">
          {navItems.map((item, idx) => {
            const targetHref =
              item.id === 'admin-transfer-requests'
                ? smartTransferHref
                : item.id === 'admin-master-leaves' && adminOverstayCount > 0
                  ? '/admin/master-leaves?status=OVERSTAY'
                  : item.href;
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const isNavigatingHere = pendingSidebarHref === targetHref;
            const active = pendingSidebarHref ? isNavigatingHere : isActive;
            const label = t.nav[item.labelKey];
            const prevSection = idx > 0 ? navItems[idx - 1]?.section : undefined;
            const showAuthorityGrouping = profile?.role === 'AUTHORITY';
            const showSectionHeader =
              showAuthorityGrouping &&
              !isCollapsed &&
              item.section !== prevSection &&
              (item.section === 'authority' || item.section === 'personal');
            const sidebarBadge =
              item.id === 'admin-transfer-requests'
                ? pendingTransferForceCount
                : item.id === 'admin-master-leaves'
                  ? adminOverstayCount
                  : item.id === 'authority-pending'
                    ? authorityPendingCount
                    : 0;
            const isOverstayBadge = item.id === 'admin-master-leaves';

            return (
              <React.Fragment key={item.id}>
                {showSectionHeader && (
                  <p
                    className={`px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 ${
                      idx > 0 ? 'mt-4 pt-3 border-t border-slate-100' : 'mb-1'
                    }`}
                  >
                    {item.section === 'authority'
                      ? t.nav.authorityDeskSection
                      : t.nav.personalLeaveSection}
                  </p>
                )}
                <Link
                  href={targetHref}
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    if (targetHref !== pathname && targetHref.split('?')[0] !== pathname) {
                      setPendingSidebarNav({ href: targetHref, fromPath: pathname });
                    }
                  }}
                      title={isCollapsed ? label : undefined}
                      className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                        isCollapsed ? 'lg:justify-center lg:px-2' : ''
                      } ${
                        active
                          ? 'bg-[#0F2744] text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {isNavigatingHere ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-300" />
                      ) : (
                        <NavIcon
                          name={item.icon}
                          className={`h-4 w-4 shrink-0 ${
                            active
                              ? 'text-amber-300'
                              : 'text-slate-500 group-hover:text-slate-800'
                          }`}
                        />
                      )}
                      {!isCollapsed && (
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                      )}
                      {sidebarBadge > 0 &&
                        (isCollapsed ? (
                          <span
                            className={`absolute top-1.5 right-1.5 h-2 w-2 rounded-full ${
                              isOverstayBadge ? 'bg-rose-500' : 'bg-amber-500'
                            }`}
                            aria-hidden="true"
                          />
                        ) : (
                          <span
                            className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              active
                                ? isOverstayBadge
                                  ? 'bg-rose-400 text-[#0F2744]'
                                  : 'bg-amber-400 text-[#0F2744]'
                                : isOverstayBadge
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {sidebarBadge}
                          </span>
                        ))}
                </Link>
              </React.Fragment>
            );
          })}
        </nav>

        {/* Sidebar Collapse Footer */}
        <div className="border-t border-slate-200 p-3">
          {canInstallPwa && !isCollapsed && (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="mb-2 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 lg:hidden"
            >
              <Download className="h-4 w-4" />
              <span>
                {language === 'hi' ? 'मोबाइल ऐप इंस्टॉल करें' : 'Install App'}
              </span>
            </button>
          )}

          {!isCollapsed && profile && (
            <div className="mb-2 rounded-xl bg-slate-50 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t.roles[profile.role]}
              </p>
              {secondaryUnitLabel && (
                <p className="mt-0.5 truncate text-xs font-medium text-slate-600">
                  {secondaryUnitLabel}
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsCollapsed((prev) => !prev)}
            className="hidden w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 lg:flex"
            aria-label={isCollapsed ? t.header.expandSidebar : t.header.collapseSidebar}
          >
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <>
                <ChevronLeft className="h-4 w-4" />
                <span>{t.header.collapseSidebar}</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 max-w-full flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-[45] flex h-16 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label={t.header.openMenu}
            >
              <Menu className="h-5 w-5" />
            </button>

            <Link
              href={profile ? ROLE_DEFAULT_ROUTES[profile.role] : '/'}
              className="flex min-w-0 items-center gap-2 lg:hidden"
            >
              <EmblemPlaceholder size="sm" label={t.login.emblemAlt} />
              <span className="truncate text-sm font-bold tracking-tight text-[#0F2744]">
                {t.portalName}
              </span>
            </Link>

            {isCollapsed && (
              <div className="hidden lg:block">
                <p className="truncate text-xs font-medium text-slate-500">
                  {t.portalName} &middot; {t.portalSubtitle}
                </p>
              </div>
            )}
          </div>

          <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Desktop Profile Info + Actions */}
            <div className="hidden items-center gap-2 md:flex">
              <div className="max-w-[150px] text-right lg:max-w-[190px]">
                <p className="truncate text-sm font-semibold leading-tight text-slate-900">
                  {profile?.full_name || email || 'Officer'}
                </p>
                {profile?.pno_number && (
                  <p className="truncate text-[11px] font-medium text-slate-500">
                    PNO: {profile.pno_number}
                  </p>
                )}
              </div>

              {seatOrRankBadge && (
                <span
                  title={
                    allHeldSeatTitles.length > 1
                      ? allHeldSeatTitles.join(' · ')
                      : undefined
                  }
                  className="inline-flex max-w-[170px] items-center truncate rounded-lg border border-[#0F2744]/15 bg-[#0F2744]/5 px-2.5 py-1 text-xs font-semibold text-[#0F2744]"
                >
                  <span className="truncate">{seatOrRankBadge}</span>
                </span>
              )}

              <div className="h-5 w-px bg-slate-200" aria-hidden="true" />
            </div>

            {/* In-App Notifications Bell */}
            <HeaderNotifications />

            {/* Desktop Install App Button */}
            {hasNativePrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                title={
                  language === 'hi' ? 'मोबाइल ऐप इंस्टॉल करें' : 'Install App'
                }
                className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 md:inline-flex"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">
                  {language === 'hi' ? 'ऐप इंस्टॉल' : 'Install App'}
                </span>
              </button>
            )}

            {/* Compact Bilingual Toggle */}
            <button
              type="button"
              onClick={toggleLanguage}
              className="inline-flex min-h-[40px] items-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 md:h-9 md:min-h-0 md:rounded-lg"
            >
              <Languages className="h-3.5 w-3.5 text-slate-500" />
              <span className="md:hidden">
                {language === 'en' ? 'हिं' : 'EN'}
              </span>
              <span className="hidden md:inline">{t.header.languageToggle}</span>
            </button>

            {/* Desktop Change Password + Logout */}
            {hasValidProfile && (
              <button
                type="button"
                onClick={() => {
                  setNewPassword('');
                  setConfirmPassword('');
                  setShowNewPassword(false);
                  setPasswordFeedback(null);
                  setIsPasswordModalOpen(true);
                }}
                title={language === 'hi' ? 'पासवर्ड बदलें' : 'Change Password'}
                className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 md:inline-flex"
              >
                <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                <span className="hidden xl:inline">
                  {language === 'hi' ? 'पासवर्ड बदलें' : 'Password'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={signOut}
              disabled={isSigningOut}
              className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-60 md:inline-flex"
            >
              {isSigningOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span className="hidden lg:inline">
                {isSigningOut ? t.header.loggingOut : t.header.logout}
              </span>
            </button>

            {/* Mobile User Avatar / Dropdown Menu */}
            <div ref={userMenuRef} className="relative md:hidden">
              <button
                type="button"
                onClick={() => setIsUserMenuOpen((prev) => !prev)}
                aria-expanded={isUserMenuOpen}
                aria-label="User account menu"
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F2744] text-[11px] font-bold text-white">
                  <UserIcon className="h-3.5 w-3.5" />
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
              </button>

              {isUserMenuOpen && (
                <div className="sp-toast-in absolute right-0 z-50 mt-2 w-64 origin-top-right rounded-2xl border border-slate-200 bg-white p-3 shadow-xl ring-1 ring-slate-900/5">
                  <div className="border-b border-slate-100 pb-2.5">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {profile?.full_name || email || 'Officer'}
                    </p>
                    {profile?.pno_number && (
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                        PNO: {profile.pno_number}
                      </p>
                    )}
                    {seatOrRankBadge && (
                      <span className="mt-1.5 inline-flex max-w-full truncate rounded-md border border-[#0F2744]/15 bg-[#0F2744]/5 px-2 py-0.5 text-[11px] font-semibold text-[#0F2744]">
                        {allHeldSeatTitles.length > 1
                          ? allHeldSeatTitles.join(' · ')
                          : seatOrRankBadge}
                      </span>
                    )}
                  </div>

                  <div className="mt-2 space-y-1">
                    {canInstallPwa && (
                      <button
                        type="button"
                        onClick={handleInstallPwa}
                        className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-sky-800 hover:bg-sky-50"
                      >
                        <Download className="h-4 w-4 text-sky-600" />
                        <span>
                          {language === 'hi'
                            ? 'ऐप इंस्टॉल करें'
                            : 'Install App'}
                        </span>
                      </button>
                    )}

                    {hasValidProfile && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setNewPassword('');
                          setConfirmPassword('');
                          setShowNewPassword(false);
                          setPasswordFeedback(null);
                          setIsPasswordModalOpen(true);
                        }}
                        className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <KeyRound className="h-4 w-4 text-slate-500" />
                        <span>
                          {language === 'hi' ? 'पासवर्ड बदलें' : 'Change Password'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        void signOut();
                      }}
                      disabled={isSigningOut}
                      className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>
                        {isSigningOut ? t.header.loggingOut : t.header.logout}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="min-w-0 max-w-full flex-1 overflow-x-clip p-3.5 pb-32 sm:p-6 md:pb-8 lg:p-8">
          {showInactiveAccount ? (
            <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h1 className="mt-4 text-lg font-semibold text-slate-900">
                {language === 'hi' ? 'खाता निष्क्रिय है' : 'Account Deactivated'}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                {language === 'hi'
                  ? 'सक्रिय करने हेतु स्मार्ट सेल (सुपर एडमिन) से संपर्क करें।'
                  : 'Contact Smart Cell (Super Admin), Ayodhya to reactivate.'}
              </p>
              <button
                type="button"
                onClick={signOut}
                disabled={isSigningOut}
                className="mt-6 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C]"
              >
                <LogOut className="h-4 w-4" />
                <span>{t.header.logout}</span>
              </button>
            </div>
          ) : showSessionRetryCard ? (
            <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-[#0F2744]">
                <RefreshCw className="h-6 w-6" />
              </div>
              <h1 className="mt-4 text-lg font-semibold text-slate-900">
                {profileError
                  ? language === 'hi'
                    ? 'सत्र रीफ़्रेश करें'
                    : 'Unable to Sync Session'
                  : t.placeholders.profileMissingTitle}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                {profileError
                  ? language === 'hi'
                    ? 'सत्र लोड नहीं हो सका। पुनः प्रयास करें।'
                    : 'Could not load session. Retry or sign in again.'
                  : t.placeholders.profileMissingDesc}
              </p>
              <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={() => void refreshProfile()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C]"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>{language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}</span>
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  disabled={isSigningOut}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-4 w-4" />
                  <span>{t.header.logout}</span>
                </button>
              </div>
            </div>
          ) : !hasRouteAccess && profile ? (
            <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h1 className="mt-4 text-lg font-semibold text-slate-900">
                {t.placeholders.accessDeniedTitle}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                {t.placeholders.accessDeniedDesc}
              </p>
              <Link
                href={ROLE_DEFAULT_ROUTES[profile.role]}
                className="mt-6 inline-flex items-center justify-center rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C]"
              >
                {t.placeholders.returnHome}
              </Link>
            </div>
          ) : (
            <div key={pathname} className="sp-page-enter">
              <HqNoticeBanner />
              {children}
            </div>
          )}
        </main>

        {/* Minimal Footer */}
        <footer className="no-print mb-16 border-t border-slate-200 bg-white px-4 py-3 text-center md:mb-0 md:px-6">
          <p className="text-[11px] text-slate-500 sm:text-xs">{t.footerText}</p>
        </footer>
      </div>

      {hasValidProfile && profile && (
        <Suspense fallback={null}>
          <MobileBottomNav
            role={profile.role}
            authorityLevel={profile.seat?.authority_level}
            hasLevel1Charge={heldSeats.some((s) => s.authority_level === 1)}
            hasLevel4Charge={heldSeats.some((s) => s.authority_level === 4)}
            language={language}
            authorityPendingCount={authorityPendingCount}
            pendingTransferForceCount={pendingTransferForceCount}
            adminOverstayCount={adminOverstayCount}
            smartTransferHref={smartTransferHref}
          />
        </Suspense>
      )}

      {/* Self-Service Change Password Modal */}
      <Modal
        open={isPasswordModalOpen}
        onClose={() => !isUpdatingPassword && setIsPasswordModalOpen(false)}
        title={language === 'hi' ? 'पासवर्ड बदलें' : 'Change Password'}
        subtitle={
          profile
            ? profile.pno_number
              ? `${profile.full_name} (PNO: ${profile.pno_number})`
              : profile.full_name
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleChangeOwnPassword} className="space-y-4">
          {passwordFeedback && (
            <div
              role="alert"
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                passwordFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {passwordFeedback.text}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'नया पासवर्ड (न्यूनतम 8 अक्षर)' : 'New Password (min. 8 chars)'}
            </label>
            <div className="relative mt-1.5">
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={8}
                disabled={isUpdatingPassword}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 pr-10 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
              />
              <button
                type="button"
                tabIndex={-1}
                disabled={isUpdatingPassword}
                onClick={() => setShowNewPassword((prev) => !prev)}
                className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-slate-600 disabled:opacity-50"
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
              >
                {showNewPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'पासवर्ड की पुष्टि करें' : 'Confirm New Password'}
            </label>
            <input
              type={showNewPassword ? 'text' : 'password'}
              required
              minLength={8}
              disabled={isUpdatingPassword}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isUpdatingPassword}
              onClick={() => setIsPasswordModalOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'बंद करें' : 'Close'}
            </button>
            <button
              type="submit"
              disabled={isUpdatingPassword}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isUpdatingPassword && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{language === 'hi' ? 'पासवर्ड अपडेट करें' : 'Update Password'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
