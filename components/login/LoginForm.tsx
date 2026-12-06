'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff, Languages, Loader2, Lock, Phone } from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';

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

  // Alphanumeric Office Seat Code (e.g. smartcell, dcrb, igrs, procell, peshi)
  const code = clean.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (code) {
    return `${code}@office.ayodhyapolice.in`;
  }

  return null;
}

export function LoginForm() {
  const router = useRouter();
  const { t, toggleLanguage } = useLanguage();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const supabaseConfigured = isSupabaseConfigured();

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

        const { data: lookupRows, error: rpcError } = await supabase.rpc(
          'get_login_by_identifier',
          { p_identifier: trimmedIdentifier }
        );

        if (!rpcError && Array.isArray(lookupRows) && lookupRows.length > 0) {
          const match = lookupRows[0] as {
            auth_email?: string | null;
            auth_phone?: string | null;
          };
          authEmail = match.auth_email ?? null;
          authPhone = match.auth_phone ?? null;
        } else if (rpcError) {
          const { data: legacyEmail } = await supabase.rpc('get_login_email_by_pno', {
            p_pno: trimmedIdentifier,
          });
          if (typeof legacyEmail === 'string' && legacyEmail) {
            authEmail = legacyEmail;
          }
        }

        const deterministicEmail = resolveDeterministicAuthEmail(trimmedIdentifier);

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

          if (signInError && authPhone) {
            const { error: phoneError } = await supabase.auth.signInWithPassword({
              phone: authPhone.startsWith('+') ? authPhone : `+${authPhone}`,
              password,
            });
            if (phoneError) {
              setErrorMessage(t.login.invalidCredentials);
              setIsSubmitting(false);
              return;
            }
          } else if (signInError) {
            setErrorMessage(t.login.invalidCredentials);
            setIsSubmitting(false);
            return;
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

      router.replace('/');
      router.refresh();
    } catch {
      setErrorMessage(t.login.unexpectedError);
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-8 sm:px-6">
      {/* Top Language Switcher */}
      <div className="mx-auto flex w-full max-w-md justify-end">
        <button
          type="button"
          onClick={toggleLanguage}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F2744]/20"
        >
          <Languages className="h-3.5 w-3.5 text-slate-500" />
          <span>{t.header.languageToggle}</span>
        </button>
      </div>

      {/* Centered Login Card */}
      <main className="mx-auto my-auto w-full max-w-md py-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm sm:p-9">
          <div className="flex flex-col items-center text-center">
            <EmblemPlaceholder size="lg" label={t.login.emblemAlt} />
            <h1 className="mt-5 text-lg font-semibold tracking-tight text-slate-900 sm:text-xl">
              {t.login.heading}
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">{t.login.subheading}</p>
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

          <form onSubmit={handleSubmit} className="mt-7 space-y-5" noValidate>
            <div>
              <label
                htmlFor="identifier"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
              >
                {t.login.identifierLabel}
              </label>
              <div className="relative mt-2">
                <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="identifier"
                  name="identifier"
                  type="text"
                  inputMode="tel"
                  autoComplete="tel"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={t.login.identifierPlaceholder}
                  disabled={isSubmitting}
                  className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15 disabled:cursor-not-allowed disabled:bg-slate-50"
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
              <div className="relative mt-2">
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
                  className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0F2744] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15 disabled:cursor-not-allowed disabled:bg-slate-50"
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
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] focus:outline-none focus:ring-2 focus:ring-[#0F2744]/40 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{isSubmitting ? t.login.submittingButton : t.login.submitButton}</span>
            </button>
          </form>
        </div>
      </main>

      {/* Subtle Footer */}
      <footer className="mx-auto w-full max-w-md text-center">
        <p className="text-xs text-slate-500">{t.footerText}</p>
      </footer>
    </div>
  );
}
