'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { Shield } from 'lucide-react';

interface EmblemPlaceholderProps {
  size?: 'sm' | 'md' | 'login' | 'lg';
  label?: string;
}

const SIZE_MAP = {
  sm: { box: 'h-9 w-9 rounded-lg p-0.5', icon: 'h-5 w-5', px: 36 },
  md: { box: 'h-12 w-12 rounded-xl p-0.5', icon: 'h-6 w-6', px: 48 },
  login: { box: 'h-14 w-14 rounded-xl p-1', icon: 'h-7 w-7', px: 56 },
  lg: { box: 'h-20 w-20 rounded-2xl p-1', icon: 'h-8 w-8', px: 80 },
} as const;

export function EmblemPlaceholder({
  size = 'md',
  label = 'Uttar Pradesh Police — Ayodhya Police Emblem',
}: EmblemPlaceholderProps) {
  const [hasError, setHasError] = useState(false);
  const { box, icon, px } = SIZE_MAP[size];

  if (hasError) {
    return (
      <div
        role="img"
        aria-label={label}
        className={`relative inline-flex shrink-0 items-center justify-center border border-amber-500/30 bg-[#0F1E3D] text-amber-400 shadow-sm ${box}`}
      >
        <Shield className={icon} strokeWidth={1.75} />
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-amber-500/35 bg-white shadow-sm ${box}`}
    >
      <Image
        src="/up-police-logo.jpg"
        alt={label}
        width={px}
        height={px}
        unoptimized
        priority={size === 'lg' || size === 'login'}
        onError={() => setHasError(true)}
        className="h-full w-full object-contain"
      />
    </div>
  );
}
