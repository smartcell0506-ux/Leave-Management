import React from 'react';
import { Shield } from 'lucide-react';

interface EmblemPlaceholderProps {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
}

export function EmblemPlaceholder({ size = 'md', label = 'Ayodhya Police Emblem' }: EmblemPlaceholderProps) {
  const dimensions =
    size === 'sm'
      ? 'h-9 w-9 rounded-lg'
      : size === 'lg'
        ? 'h-16 w-16 rounded-2xl'
        : 'h-11 w-11 rounded-xl';

  const iconSize = size === 'sm' ? 'h-5 w-5' : size === 'lg' ? 'h-8 w-8' : 'h-6 w-6';

  return (
    <div
      role="img"
      aria-label={label}
      className={`relative inline-flex shrink-0 items-center justify-center border border-amber-500/30 bg-[#0F2744] text-amber-400 shadow-sm ${dimensions}`}
    >
      <Shield className={iconSize} strokeWidth={1.75} />
      <span className="sr-only">{label}</span>
    </div>
  );
}
