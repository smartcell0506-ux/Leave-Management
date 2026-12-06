'use client';

import React from 'react';
import { useLanguage } from '@/components/providers/LanguageProvider';
import type { Translations } from '@/lib/i18n/translations';
import type { NavIconKey } from '@/lib/navigation';
import { NavIcon } from '@/components/layout/NavIcon';

interface PlaceholderPageProps {
  titleKey: keyof Translations['nav'];
  icon: NavIconKey;
}

export function PlaceholderPage({ titleKey, icon }: PlaceholderPageProps) {
  const { t } = useLanguage();
  const title = t.nav[titleKey];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <NavIcon name={icon} className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            {title}
          </h1>
        </div>
        <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600">
          {t.placeholders.step1Badge}
        </span>
      </div>

      <div className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
          <NavIcon name={icon} className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-slate-900">
          {t.placeholders.emptyStateTitle}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500">
          {t.placeholders.emptyStateDesc}
        </p>
      </div>
    </div>
  );
}
