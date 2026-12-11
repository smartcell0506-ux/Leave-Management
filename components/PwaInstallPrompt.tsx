'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { Download, Share, X } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __ayodhyaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

const DISMISS_STORAGE_KEY = 'ayodhya_pwa_banner_dismissed_at';
const DISMISS_TTL_MS = 3 * 24 * 60 * 60 * 1000;

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

function isIosSafariBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isSafari =
    /safari/i.test(ua) && !/crios|fxios|edgios|opios|chrome/i.test(ua);
  return isIos && isSafari;
}

function wasDismissedRecently(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

export function PwaInstallPrompt() {
  const { language } = useLanguage();
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showAndroidBanner, setShowAndroidBanner] = useState(false);
  const [showIosTip, setShowIosTip] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isLocalhost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';

    if ('serviceWorker' in navigator) {
      if (isLocalhost) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => regs.forEach((r) => void r.unregister()))
          .catch(() => undefined);
        if ('caches' in window) {
          caches
            .keys()
            .then((keys) => keys.forEach((k) => void caches.delete(k)))
            .catch(() => undefined);
        }
      } else {
        navigator.serviceWorker
          .register('/sw.js', { updateViaCache: 'none' })
          .catch(() => undefined);
      }
    }

    if (isRunningStandalone()) {
      return;
    }

    const dismissed = wasDismissedRecently();

    if (window.__ayodhyaInstallPrompt) {
      const existing = window.__ayodhyaInstallPrompt;
      queueMicrotask(() => {
        setDeferredPrompt(existing);
        if (!dismissed) setShowAndroidBanner(true);
      });
    } else if (isIosSafariBrowser() && !dismissed) {
      queueMicrotask(() => setShowIosTip(true));
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__ayodhyaInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
      if (!wasDismissedRecently()) {
        setShowAndroidBanner(true);
      }
      window.dispatchEvent(new CustomEvent('ayodhya:pwa-availability-changed'));
    };

    const handleInstalled = () => {
      window.__ayodhyaInstallPrompt = null;
      setDeferredPrompt(null);
      setShowAndroidBanner(false);
      setShowIosTip(false);
      window.dispatchEvent(new CustomEvent('ayodhya:pwa-availability-changed'));
    };

    const handleManualOpen = async () => {
      if (isRunningStandalone()) return;
      const promptEvent = window.__ayodhyaInstallPrompt;
      if (promptEvent) {
        setIsInstalling(true);
        try {
          await promptEvent.prompt();
          await promptEvent.userChoice;
          setShowAndroidBanner(false);
        } catch {
          // Ignore spent or cancelled prompt errors
        } finally {
          window.__ayodhyaInstallPrompt = null;
          setDeferredPrompt(null);
          setIsInstalling(false);
          window.dispatchEvent(new CustomEvent('ayodhya:pwa-availability-changed'));
        }
      } else if (isIosSafariBrowser()) {
        setShowIosTip(true);
      } else {
        setShowAndroidBanner(true);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    window.addEventListener('ayodhya:trigger-pwa-install', handleManualOpen);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
      window.removeEventListener('ayodhya:trigger-pwa-install', handleManualOpen);
    };
  }, []);

  function dismissBanner() {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
    setShowAndroidBanner(false);
    setShowIosTip(false);
  }

  async function handleInstallClick() {
    const promptEvent = deferredPrompt || window.__ayodhyaInstallPrompt;
    if (!promptEvent) {
      dismissBanner();
      return;
    }
    setIsInstalling(true);
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
      setShowAndroidBanner(false);
    } catch {
      // Ignore spent or cancelled prompt errors
    } finally {
      window.__ayodhyaInstallPrompt = null;
      setDeferredPrompt(null);
      setIsInstalling(false);
      window.dispatchEvent(new CustomEvent('ayodhya:pwa-availability-changed'));
    }
  }

  if (!showAndroidBanner && !showIosTip) {
    return null;
  }

  return (
    <div className="no-print fixed right-3 bottom-20 left-3 z-40 sm:top-20 sm:right-5 sm:bottom-auto sm:left-auto sm:w-[370px]">
      {showIosTip ? (
        <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-white p-3.5 shadow-xl ring-1 ring-slate-900/5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
            <Share className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-900">
              {language === 'hi'
                ? 'होम स्क्रीन पर जोड़ें (iOS)'
                : 'Add to Home Screen (iOS)'}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
              {language === 'hi'
                ? "ऐप इंस्टॉल करने के लिए नीचे Share (↑) बटन दबाएं और 'Add to Home Screen' चुनें।"
                : "Tap the Share (↑) button below in Safari and choose 'Add to Home Screen' to install."}
            </p>
          </div>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Close iOS install tip"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl ring-1 ring-slate-900/5">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-amber-500/35 bg-white p-0.5 shadow-2xs">
              <Image
                src="/ayodhya-police-logo.png"
                alt="Ayodhya Police"
                width={44}
                height={44}
                unoptimized
                className="h-full w-full object-contain"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900">
                {language === 'hi'
                  ? 'Ayodhya Police App इंस्टॉल करें'
                  : 'Install Ayodhya Police App'}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                {deferredPrompt
                  ? language === 'hi'
                    ? 'तेज़ एक्सेस और मोबाइल ऐप अनुभव के लिए होम स्क्रीन पर जोड़ें'
                    : 'Add to your home screen for fast access and an app-like experience.'
                  : language === 'hi'
                    ? 'इंस्टॉल करने के लिए ब्राउज़र मेन्यू (⋮) में "Install App" / "Add to Home Screen" चुनें।'
                    : 'Open your browser menu (⋮) and choose "Install App" or "Add to Home Screen".'}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Dismiss install banner"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            {deferredPrompt && (
              <button
                type="button"
                disabled={isInstalling}
                onClick={handleInstallClick}
                className="inline-flex min-h-[42px] w-full flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#0F1E3D] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#16365C] disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>{language === 'hi' ? 'अभी इंस्टॉल करें' : 'Install Now'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={dismissBanner}
              className="inline-flex min-h-[42px] w-full items-center justify-center whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:w-auto"
            >
              {language === 'hi' ? 'बाद में' : 'Later'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
