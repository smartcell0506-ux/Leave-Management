'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Languages,
  Loader2,
  Lock,
  Phone,
} from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { Modal } from '@/components/ui/Modal';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';
import type { UserRole } from '@/types/database';

function resolveDeterministicAuthEmail(identifier: string): string | null {
  const clean = identifier.trim();
  if (!clean) return null;

  const digitsOnly = clean.replace(/\D/g, '');
  const isNumericOnly = /^\+?[\d\s-]+$/.test(clean);

  // 10-digit CUG number (or +91XXXXXXXXXX)
  if (isNumericOnly && digitsOnly.length === 10) {
    return `${digitsOnly}@cug.ayodhyapolice.in`;
  }
  if (isNumericOnly && digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    return `${digitsOnly.slice(-10)}@cug.ayodhyapolice.in`;
  }

  // 9-digit PNO number
  if (isNumericOnly && digitsOnly.length === 9) {
    return `${digitsOnly}@pno.ayodhyapolice.in`;
  }

  // Alphanumeric Seat / Office Code (e.g. CO_CITY, ASP_CITY, smartcell)
  const code = clean.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (code) {
    return `${code}@office.ayodhyapolice.in`;
  }

  return null;
}

function resolveSeatDomainFallbackEmail(identifier: string): string | null {
  const clean = identifier.trim();
  if (!clean) return null;
  const code = clean.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!code || /^\d+$/.test(code)) return null;
  return `${code}@seat.ayodhyapolice.in`;
}

export function LoginForm() {
  const { language, t, toggleLanguage } = useLanguage();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Forgot Password / Help modal state
  const [isForgotOpen, setIsForgotOpen] = useState(false);
  const [resetPno, setResetPno] = useState('');
  const [resetMobile, setResetMobile] = useState('');
  const [resetRemarks, setResetRemarks] = useState('');
  const [isSubmittingReset, setIsSubmittingReset] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const supabaseConfigured = isSupabaseConfigured();

  async function handleForgotSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setResetFeedback(null);
    setIsSubmittingReset(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pno_number: resetPno,
          mobile: resetMobile,
          remarks: resetRemarks,
        }),
      });
      const json = (await res.json()) as { error?: string; success?: boolean };
      if (!res.ok) {
        setResetFeedback({
          type: 'error',
          text:
            json.error ||
            (language === 'hi'
              ? 'पासवर्ड रीसेट अनुरोध सबमिट नहीं हो सका।'
              : 'Unable to submit reset request.'),
        });
        return;
      }

      setResetFeedback({
        type: 'success',
        text:
          language === 'hi'
            ? 'पासवर्ड रीसेट अनुरोध स्मार्ट सेल को भेज दिया गया है।'
            : 'Password reset request sent to Smart Cell Ayodhya. Please contact Smart Cell for your new password.',
      });
      setResetPno('');
      setResetMobile('');
      setResetRemarks('');
    } catch {
      setResetFeedback({
        type: 'error',
        text:
          language === 'hi'
            ? 'नेटवर्क त्रुटि। कृपया पुनः प्रयास करें।'
            : 'Network error. Please try again.',
      });
    } finally {
      setIsSubmittingReset(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier || !password) {
      setErrorMessage(t.login.emptyFieldsError);
      return;
    }

    if (!supabaseConfigured) {
      setErrorMessage(t.login.supabaseMissingDesc);
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createClient();

      // Primary path: single server-side login route (avoids exposing authEmail/authPhone)
      try {
        const loginRes = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: trimmedIdentifier,
            password,
          }),
        });

        const loginJson = (await loginRes.json().catch(() => ({}))) as {
          redirectTo?: string;
          code?: string;
          error?: string;
        };

        if (loginRes.ok) {
          window.location.replace(loginJson.redirectTo || '/');
          return;
        }

        if (loginRes.status === 429) {
          setErrorMessage(
            loginJson.error ||
              'Too many sign-in attempts. Please wait a minute and retry.'
          );
          setIsSubmitting(false);
          return;
        }

        if (loginRes.status === 403) {
          setErrorMessage(
            language === 'hi'
              ? 'आपका खाता निष्क्रिय है। कृपया एडमिन से संपर्क करें।'
              : 'Your account is deactivated. Please contact Smart Cell Ayodhya.'
          );
          setIsSubmitting(false);
          return;
        }

        if (loginJson.code !== 'SERVICE_ROLE_MISSING') {
          setErrorMessage(t.login.invalidCredentials);
          setIsSubmitting(false);
          return;
        }
      } catch {
        // Fall through to client Supabase auth fallback when /api/auth/login is unreachable
      }

      if (trimmedIdentifier.includes('@')) {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: trimmedIdentifier,
          password,
        });

        if (signInError) {
          setErrorMessage(t.login.invalidCredentials);
          setIsSubmitting(false);
          return;
        }
      } else {
        let authEmail: string | null = null;
        let authPhone: string | null = null;
        let lookupServiceHealthy = false;

        if (!authEmail && !authPhone) {
          const { data: lookupRows, error: rpcError } = await supabase.rpc(
            'get_login_by_identifier',
            { p_identifier: trimmedIdentifier }
          );

          if (!rpcError) {
            lookupServiceHealthy = true;
          }
          if (!rpcError && Array.isArray(lookupRows) && lookupRows.length > 0) {
            const match = lookupRows[0] as {
              auth_email?: string | null;
              auth_phone?: string | null;
            };
            authEmail = match.auth_email ?? null;
            authPhone = match.auth_phone ?? null;
          } else if (rpcError) {
            const { data: legacyEmail, error: legacyErr } = await supabase.rpc(
              'get_login_email_by_pno',
              { p_pno: trimmedIdentifier }
            );
            if (!legacyErr) {
              lookupServiceHealthy = true;
            }
            if (typeof legacyEmail === 'string' && legacyEmail) {
              authEmail = legacyEmail;
            }
          }
        }

        const deterministicEmail = !lookupServiceHealthy
          ? resolveDeterministicAuthEmail(trimmedIdentifier)
          : null;

        if (authEmail) {
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: authEmail,
            password,
          });

          if (signInError) {
            setErrorMessage(t.login.invalidCredentials);
            setIsSubmitting(false);
            return;
          }
        } else if (deterministicEmail) {
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: deterministicEmail,
            password,
          });

          if (signInError) {
            const seatFallbackEmail = resolveSeatDomainFallbackEmail(trimmedIdentifier);
            let signedInWithFallback = false;

            if (seatFallbackEmail && seatFallbackEmail !== deterministicEmail) {
              const { error: seatSignInErr } =
                await supabase.auth.signInWithPassword({
                  email: seatFallbackEmail,
                  password,
                });
              if (!seatSignInErr) {
                signedInWithFallback = true;
              }
            }

            if (!signedInWithFallback && authPhone) {
              const { error: phoneError } = await supabase.auth.signInWithPassword({
                phone: authPhone.startsWith('+') ? authPhone : `+${authPhone}`,
                password,
              });
              if (!phoneError) {
                signedInWithFallback = true;
              }
            }

            if (!signedInWithFallback) {
              setErrorMessage(t.login.invalidCredentials);
              setIsSubmitting(false);
              return;
            }
          }
        } else if (authPhone) {
          const { error: signInError } = await supabase.auth.signInWithPassword({
            phone: authPhone.startsWith('+') ? authPhone : `+${authPhone}`,
            password,
          });

          if (signInError) {
            setErrorMessage(t.login.invalidCredentials);
            setIsSubmitting(false);
            return;
          }
        } else {
          setErrorMessage(t.login.invalidCredentials);
          setIsSubmitting(false);
          return;
        }
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();

      let targetRoute = '/';
      if (user) {
        const { data: profileRow } = await supabase
          .from('profiles')
          .select('role, is_active')
          .eq('id', user.id)
          .maybeSingle();

        const typed = profileRow as { role?: UserRole; is_active?: boolean } | null;
        if (typed && !typed.is_active) {
          await supabase.auth.signOut();
          setErrorMessage(
            language === 'hi'
              ? 'आपका खाता निष्क्रिय है। कृपया एडमिन से संपर्क करें।'
              : 'Your account is deactivated. Please contact Smart Cell Ayodhya.'
          );
          setIsSubmitting(false);
          return;
        }
        if (typed?.is_active && typed.role && ROLE_DEFAULT_ROUTES[typed.role]) {
          targetRoute = ROLE_DEFAULT_ROUTES[typed.role];
        }
      }

      window.location.replace(targetRoute);
    } catch {
      setErrorMessage(t.login.unexpectedError);
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-8 sm:px-6">
      {/* Centered Login Card */}
      <main className="sp-page-enter w-full max-w-md">
        <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-8 shadow-sm">
          {/* Sleek 3px Top Accent Strip */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0F1E3D] via-[#1E3A8A] to-[#D97706]"
          />

          {/* Compact Language Toggle Inside Card */}
          <button
            type="button"
            onClick={toggleLanguage}
            className="absolute top-4 right-4 inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50/80 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
          >
            <Languages className="h-3 w-3 text-slate-500" />
            <span>{t.header.languageToggle}</span>
          </button>

          {/* Official Emblem & Clean 2-Line Title Hierarchy */}
          <div className="flex flex-col items-center pt-1 text-center">
            <EmblemPlaceholder size="login" label={t.login.emblemAlt} />
            <h1 className="mt-4 text-xl font-bold tracking-tight text-slate-900">
              {t.portalName}
            </h1>
            <p className="mt-0.5 text-sm font-medium text-slate-600">
              {t.portalSubtitle}
            </p>
            <p className="mt-1 text-xs text-slate-400">{t.login.subheading}</p>
          </div>

          {!supabaseConfigured && (
            <div
              role="alert"
              className="mt-6 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-left"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="text-xs leading-relaxed text-amber-900">
                <p className="font-semibold">{t.login.supabaseMissingTitle}</p>
                <p className="mt-0.5 text-amber-800">{t.login.supabaseMissingDesc}</p>
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-left"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <p className="text-xs font-medium leading-relaxed text-red-800">
                {errorMessage}
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label
                htmlFor="identifier"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
              >
                {t.login.identifierLabel}
              </label>
              <div className="relative mt-1.5">
                <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="identifier"
                  name="identifier"
                  type="text"
                  inputMode="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={t.login.identifierPlaceholder}
                  disabled={isSubmitting}
                  className="block h-11 w-full rounded-lg border border-slate-300 bg-white pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:cursor-not-allowed disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
              >
                {t.login.passwordLabel}
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.login.passwordPlaceholder}
                  disabled={isSubmitting}
                  className="block h-11 w-full rounded-lg border border-slate-300 bg-white pr-10 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:cursor-not-allowed disabled:bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  tabIndex={-1}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F1E3D] px-4 text-sm font-medium text-white shadow-xs transition hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{isSubmitting ? t.login.submittingButton : t.login.submitButton}</span>
            </button>

            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => {
                  setResetFeedback(null);
                  setIsForgotOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-[#0F1E3D]"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>
                  {language === 'hi'
                    ? 'पासवर्ड भूल गए? / स्मार्ट सेल सहायता'
                    : 'Forgot Password? / Request Smart Cell Reset'}
                </span>
              </button>
            </div>
          </form>
        </div>
      </main>

      {/* Subtle Footer */}
      <footer className="mt-6 w-full max-w-md text-center">
        <p className="text-xs text-slate-500">{t.footerText}</p>
      </footer>

      {/* Forgot Password Modal */}
      <Modal
        open={isForgotOpen}
        onClose={() => !isSubmittingReset && setIsForgotOpen(false)}
        title={
          language === 'hi'
            ? 'पासवर्ड रीसेट सहायता'
            : 'Forgot Password / Login Help'
        }
        subtitle={
          language === 'hi'
            ? 'अपना पीएनओ और पंजीकृत मोबाइल नंबर सत्यापित कर स्मार्ट सेल को अनुरोध भेजें'
            : 'Verify your PNO & registered mobile to submit a reset ticket to Smart Cell'
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleForgotSubmit} className="space-y-4">
          {resetFeedback && (
            <div
              role="alert"
              className={`flex items-start gap-2 rounded-xl border p-3 text-xs font-medium ${
                resetFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {resetFeedback.type === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{resetFeedback.text}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'पीएनओ / कोड' : 'PNO Number / Office Code'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              disabled={isSubmittingReset}
              value={resetPno}
              onChange={(e) => setResetPno(e.target.value)}
              placeholder="e.g. 182045678"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F1E3D] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'पंजीकृत मोबाइल / CUG' : 'Registered Mobile / CUG'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <input
              type="tel"
              required
              disabled={isSubmittingReset}
              value={resetMobile}
              onChange={(e) => setResetMobile(e.target.value)}
              placeholder="10-digit mobile number"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0F1E3D] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi' ? 'थाना / टिप्पणी (वैकल्पिक)' : 'Unit / Remarks (Optional)'}
            </label>
            <input
              type="text"
              disabled={isSubmittingReset}
              value={resetRemarks}
              onChange={(e) => setResetRemarks(e.target.value)}
              placeholder={
                language === 'hi' ? 'उदा. थाना कोतवाली नगर' : 'e.g. Thana Kotwali Nagar'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F1E3D] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSubmittingReset}
              onClick={() => setIsForgotOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'बंद करें' : 'Close'}
            </button>
            <button
              type="submit"
              disabled={isSubmittingReset}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F1E3D] px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {isSubmittingReset && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {language === 'hi' ? 'अनुरोध भेजें' : 'Submit Reset Request'}
              </span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
