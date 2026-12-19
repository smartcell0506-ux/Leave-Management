'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { APP_NAME_UNIVERSAL, APP_SUBTITLE_EN } from '@/lib/branding';

/**
 * Branded launch overlay shown once per browser tab / PWA launch.
 * Uses CSS keyframe animation (no network blocking) and skips immediately
 * when `html[data-splash="skip"]` is set pre-hydration on repeat visits.
 */
export function LaunchSplash() {
  const [unmounted, setUnmounted] = useState(false);

  useEffect(() => {
    if (document.documentElement.dataset.splash === 'skip') {
      const id = window.setTimeout(() => setUnmounted(true), 0);
      return () => window.clearTimeout(id);
    }

    const fallbackTimer = window.setTimeout(() => {
      document.documentElement.dataset.splash = 'skip';
      setUnmounted(true);
    }, 1050);

    return () => window.clearTimeout(fallbackTimer);
  }, []);

  if (unmounted) return null;

  return (
    <div
      id="smart-police-splash"
      aria-hidden="true"
      onAnimationEnd={(e) => {
        if (e.animationName === 'smartSplashFadeOut') {
          document.documentElement.dataset.splash = 'skip';
          setUnmounted(true);
        }
      }}
      className="no-print fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#0F2744] px-6 text-white select-none"
    >
      <div className="sp-splash-card flex flex-col items-center text-center">
        <div className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-3xl border border-amber-400/35 bg-[#0F2744] p-1 shadow-2xl ring-4 ring-white/10">
          <Image
            src="/icon-maskable-512.png"
            alt={APP_NAME_UNIVERSAL}
            width={96}
            height={96}
            priority
            unoptimized
            className="h-full w-full rounded-2xl object-contain"
          />
        </div>
        <h2 className="mt-5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          {APP_NAME_UNIVERSAL}
        </h2>
        <p className="mt-1 text-xs font-medium tracking-wide text-slate-300">
          {APP_SUBTITLE_EN}
        </p>
        <div className="mt-6 h-1 w-36 overflow-hidden rounded-full bg-white/15">
          <div className="sp-splash-bar h-full w-1/2 rounded-full bg-gradient-to-r from-amber-400 via-amber-200 to-amber-400" />
        </div>
      </div>
    </div>
  );
}
