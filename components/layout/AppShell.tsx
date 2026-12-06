'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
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
  ShieldAlert,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import {
  getNavItemsForProfile,
  isRouteAllowedForProfile,
  ROLE_DEFAULT_ROUTES,
} from '@/lib/navigation';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { HeaderNotifications } from '@/components/layout/HeaderNotifications';
import { HqNoticeBanner } from '@/components/layout/HqNoticeBanner';
import { NavIcon } from '@/components/layout/NavIcon';
import { Modal } from '@/components/ui/Modal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    userId,
    profile,
    email,
    isLoading,
    profileResolved,
    isSigningOut,
    signOut,
  } = useAuth();
  const { language, toggleLanguage, t } = useLanguage();

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [pendingTransferForceCount, setPendingTransferForceCount] = useState(0);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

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
      const { data, error } = await supabase.rpc('get_admin_pending_badge_counts');
      if (cancelled || error || !data) return;

      const row = (Array.isArray(data) ? data[0] : data) as
        | {
            pending_transfers?: number;
            open_discrepancies?: number;
            open_password_resets?: number;
          }
        | undefined;

      const total =
        Number(row?.pending_transfers ?? 0) +
        Number(row?.open_discrepancies ?? 0) +
        Number(row?.open_password_resets ?? 0);
      setPendingTransferForceCount(total);
    }

    fetchAdminPendingCounts().catch(() => undefined);

    const handleRefresh = () => {
      fetchAdminPendingCounts().catch(() => undefined);
    };
    window.addEventListener('ayodhya:refresh-admin-badges', handleRefresh);

    return () => {
      cancelled = true;
      window.removeEventListener('ayodhya:refresh-admin-badges', handleRefresh);
    };
  }, [profile?.id, profile?.role, profile?.is_active]);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPromptEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function handleInstallPwa() {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPromptEvent(null);
    }
  }

  const navItems = profile
    ? getNavItemsForProfile(
        profile.role,
        profile.seat?.authority_level,
        profile.seat?.seat_code
      )
    : [];

  const heldSeats =
    profile?.held_seats && profile.held_seats.length > 0
      ? profile.held_seats
      : profile?.seat
        ? [profile.seat]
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
  const showMissingProfileError =
    Boolean(userId) &&
    !isLoading &&
    profileResolved &&
    !isSigningOut &&
    !hasValidProfile;
  const hasRouteAccess =
    hasValidProfile && profile
      ? isRouteAllowedForProfile(
          pathname,
          profile.role,
          profile.seat?.authority_level,
          profile.seat?.seat_code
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
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-6 shadow-xs">
          <Loader2 className="h-7 w-7 animate-spin text-[#0F2744]" />
          <p className="text-sm font-semibold text-slate-800">
            {language === 'hi' ? 'पोर्टल लोड हो रहा है...' : 'Loading portal...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Drawer Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-200 bg-white transition-all duration-200 lg:static ${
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
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const label = t.nav[item.labelKey];
            const prevSection = idx > 0 ? navItems[idx - 1]?.section : undefined;
            const showAuthorityGrouping = profile?.role === 'AUTHORITY';
            const showSectionHeader =
              showAuthorityGrouping &&
              !isCollapsed &&
              item.section !== prevSection &&
              (item.section === 'authority' || item.section === 'personal');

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
                  href={item.href}
                  prefetch={false}
                  onClick={() => setIsMobileMenuOpen(false)}
                  title={isCollapsed ? label : undefined}
                  className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                    isCollapsed ? 'lg:justify-center lg:px-2' : ''
                  } ${
                    isActive
                      ? 'bg-[#0F2744] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <NavIcon
                    name={item.icon}
                    className={`h-4 w-4 shrink-0 ${
                      isActive
                        ? 'text-amber-300'
                        : 'text-slate-500 group-hover:text-slate-800'
                    }`}
                  />
                  {!isCollapsed && (
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                  )}
                  {item.id === 'admin-transfer-requests' &&
                    pendingTransferForceCount > 0 &&
                    (isCollapsed ? (
                      <span
                        className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-500"
                        aria-hidden="true"
                      />
                    ) : (
                      <span
                        className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          isActive
                            ? 'bg-amber-400 text-[#0F2744]'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {pendingTransferForceCount}
                      </span>
                    ))}
                </Link>
              </React.Fragment>
            );
          })}
        </nav>

        {/* Sidebar Collapse Footer */}
        <div className="border-t border-slate-200 p-3">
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
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label={t.header.openMenu}
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden sm:block">
              <p className="text-xs font-medium text-slate-500">
                {t.portalName} &middot; {t.portalSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            {/* User Name + Seat/Rank Badge */}
            <div className="flex items-center gap-2.5">
              <div className="hidden text-right sm:block">
                <p className="text-sm font-semibold leading-tight text-slate-900">
                  {profile?.full_name || email || 'Officer'}
                </p>
                {profile?.pno_number && (
                  <p className="text-[11px] font-medium text-slate-500">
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
                  className="inline-flex items-center rounded-lg border border-[#0F2744]/15 bg-[#0F2744]/5 px-2.5 py-1 text-xs font-semibold text-[#0F2744]"
                >
                  {seatOrRankBadge}
                </span>
              )}
            </div>

            <div className="h-5 w-px bg-slate-200" aria-hidden="true" />

            {/* In-App Notifications Bell */}
            <HeaderNotifications />

            {installPromptEvent && (
              <button
                type="button"
                onClick={handleInstallPwa}
                title={
                  language === 'hi' ? 'मोबाइल ऐप इंस्टॉल करें' : 'Install App'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden md:inline">
                  {language === 'hi' ? 'ऐप इंस्टॉल' : 'Install App'}
                </span>
              </button>
            )}

            {/* Language Toggle */}
            <button
              type="button"
              onClick={toggleLanguage}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
            >
              <Languages className="h-3.5 w-3.5 text-slate-500" />
              <span>{t.header.languageToggle}</span>
            </button>

            {/* Change Password Button */}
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
              >
                <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                <span className="hidden md:inline">
                  {language === 'hi' ? 'पासवर्ड बदलें' : 'Password'}
                </span>
              </button>
            )}

            {/* Logout Button */}
            <button
              type="button"
              onClick={signOut}
              disabled={isSigningOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSigningOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {isSigningOut ? t.header.loggingOut : t.header.logout}
              </span>
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          {showMissingProfileError ? (
            <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h1 className="mt-4 text-lg font-semibold text-slate-900">
                {t.placeholders.profileMissingTitle}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                {t.placeholders.profileMissingDesc}
              </p>
              <button
                type="button"
                onClick={signOut}
                disabled={isSigningOut}
                className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C]"
              >
                <LogOut className="h-4 w-4" />
                <span>{t.header.logout}</span>
              </button>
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
            <>
              <HqNoticeBanner />
              {children}
            </>
          )}
        </main>

        {/* Minimal Footer */}
        <footer className="border-t border-slate-200 bg-white px-6 py-3 text-center">
          <p className="text-xs text-slate-500">{t.footerText}</p>
        </footer>
      </div>

      {/* Self-Service Change Password Modal */}
      <Modal
        open={isPasswordModalOpen}
        onClose={() => !isUpdatingPassword && setIsPasswordModalOpen(false)}
        title={language === 'hi' ? 'अपना पासवर्ड बदलें' : 'Change Your Password'}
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
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 pr-10 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowNewPassword((prev) => !prev)}
                className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-slate-600"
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
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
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
