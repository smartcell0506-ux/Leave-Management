'use client';

import React, { useEffect, useRef, useState } from 'react';
import { getTodayIstYmd } from '@/lib/leave-schedule';
import type { Language } from '@/lib/i18n/translations';

interface LiveIstClockProps {
  language: Language;
  isTvFullscreen?: boolean;
  onDateRollover?: () => void;
}

function formatIstClock(nowMs: number, language: Language): {
  time: string;
  date: string;
} {
  const dt = new Date(nowMs);
  const time = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(dt);
  const date = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dt);
  return { time, date };
}

export function LiveIstClock({
  language,
  isTvFullscreen = false,
  onDateRollover,
}: LiveIstClockProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastYmdRef = useRef<string>(getTodayIstYmd());
  const rolloverRef = useRef(onDateRollover);

  useEffect(() => {
    rolloverRef.current = onDateRollover;
  }, [onDateRollover]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      const currentYmd = getTodayIstYmd();
      if (currentYmd !== lastYmdRef.current) {
        lastYmdRef.current = currentYmd;
        rolloverRef.current?.();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clock = formatIstClock(nowMs, language);

  return (
    <>
      {clock.date} ·{' '}
      {isTvFullscreen ? (
        <span className="font-mono font-bold text-amber-400">{clock.time}</span>
      ) : (
        <span className="font-mono font-semibold text-[#0F2744]">
          {clock.time} IST
        </span>
      )}
    </>
  );
}
