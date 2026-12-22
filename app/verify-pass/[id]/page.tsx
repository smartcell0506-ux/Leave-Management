import React from 'react';
import { createClient } from '@supabase/supabase-js';
import { AlertTriangle, CheckCircle2, Clock, ShieldCheck, XCircle } from 'lucide-react';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import {
  addDaysToYmd,
  formatDisplayDate,
  formatShortDate,
  formatTimestampIst,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type { PublicLeavePass } from '@/types/database';

export const dynamic = 'force-dynamic';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadPublicPass(id: string): Promise<{
  configured: boolean;
  pass: PublicLeavePass | null;
}> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return { configured: false, pass: null };
  }

  if (!UUID_REGEX.test(id)) return { configured: true, pass: null };

  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data, error } = await anonClient.rpc('get_public_leave_pass_v2', {
    p_app_id: id,
  });

  if (error || !data) return { configured: true, pass: null };
  const row = Array.isArray(data) ? data[0] : data;
  return { configured: true, pass: (row ?? null) as PublicLeavePass | null };
}

export default async function VerifyPassPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { configured, pass } = await loadPublicPass(id);

  const banner = !configured
    ? {
        bg: 'border-amber-300 bg-amber-50 text-amber-900',
        title: 'VERIFICATION UNAVAILABLE',
        subtitle: 'Server configuration missing.',
        Icon: AlertTriangle,
      }
    : !pass
    ? {
        bg: 'border-red-300 bg-red-50 text-red-900',
        title: 'INVALID OR UNAPPROVED LEAVE PASS',
        subtitle: 'यह अवकाश प्रमाण-पत्र अमान्य है या अभी स्वीकृत नहीं हुआ है।',
        Icon: XCircle,
      }
    : pass.status === 'OVERSTAY'
      ? {
          bg: 'border-rose-300 bg-rose-50 text-rose-900',
          title: 'OVERSTAY ALERT',
          subtitle: 'आमद की निर्धारित समय-सीमा समाप्त हो चुकी है।',
          Icon: AlertTriangle,
        }
      : pass.status === 'CANCELLED'
        ? {
            bg: 'border-red-400 bg-red-50 text-red-900',
            title: 'LEAVE CANCELLED — DO NOT HONOR',
            subtitle: 'यह अवकाश स्वीकृति के बाद निरस्त कर दिया गया है।',
            Icon: XCircle,
          }
      : pass.status === 'EXPIRED'
        ? {
            bg: 'border-orange-300 bg-orange-50 text-orange-900',
            title: 'LEAVE EXPIRED — NOT VALID',
            subtitle: 'निर्धारित अवधि तक रवानगी न होने के कारण यह अवकाश स्वतः समाप्त हो चुका है।',
            Icon: AlertTriangle,
          }
      : pass.status === 'RETURNED'
        ? {
            bg: 'border-slate-300 bg-slate-100 text-slate-900',
            title: 'RETURNED — LEAVE COMPLETED',
            subtitle: 'कार्मिक द्वारा आमद दर्ज करा दी गई है।',
            Icon: Clock,
          }
        : {
            bg: 'border-emerald-300 bg-emerald-50 text-emerald-900',
            title: 'VALID LEAVE PASS',
            subtitle:
              pass.status === 'DEPARTED'
                ? 'कार्मिक अवकाश पर रवाना'
                : 'स्वीकृत अवकाश',
            Icon: CheckCircle2,
          };

  const BannerIcon = banner.Icon;
  const depDayYmd = pass ? addDaysToYmd(pass.start_date, -1) : '';
  const retDayYmd = pass ? addDaysToYmd(pass.end_date, 1) : '';

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-8 sm:px-6">
      <main className="mx-auto w-full max-w-xl space-y-5">
        {/* Top Portal Identity */}
        <div className="flex items-center justify-center gap-3 text-center">
          <EmblemPlaceholder size="md" label="Smart Police — Ayodhya Police Emblem" />
          <div className="text-left">
            <p className="text-base font-bold text-[#0F2744]">
              Smart Police — Leave Verification
            </p>
            <p className="text-xs text-slate-500">
              Ayodhya Police · अवकाश सत्यापन
            </p>
          </div>
        </div>

        {/* Verification Status Banner */}
        <div className={`rounded-2xl border p-5 shadow-xs ${banner.bg}`}>
          <div className="flex items-start gap-3">
            <BannerIcon className="mt-0.5 h-6 w-6 shrink-0" />
            <div>
              <h1 className="text-base font-bold tracking-wide sm:text-lg">
                {banner.title}
              </h1>
              <p className="mt-0.5 text-xs font-medium opacity-90">
                {banner.subtitle}
              </p>
            </div>
          </div>
        </div>

        {/* Public Details Card (No sensitive remarks or mobile numbers) */}
        {pass && (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F2744]">
                <ShieldCheck className="h-4 w-4" />
                <span>Pass Ref: #{pass.application_id.slice(0, 8).toUpperCase()}</span>
              </div>
              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-bold text-slate-800">
                {pass.status}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 p-5 text-sm sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Personnel Name
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {pass.applicant_name}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  PNO Number
                </p>
                <p className="mt-0.5 font-mono font-semibold text-slate-900">
                  {pass.pno_number || 'Gazetted (No PNO)'}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Rank
                </p>
                <p className="mt-0.5 font-medium text-slate-800">
                  {pass.rank_en ?? '—'}
                  {pass.rank_hi ? ` (${pass.rank_hi})` : ''}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Unit / Thana
                </p>
                <p className="mt-0.5 font-medium text-slate-800">
                  {pass.unit_en} ({pass.unit_hi})
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Leave &amp; Days
                </p>
                <p className="mt-0.5 font-semibold text-[#0F2744]">
                  {LEAVE_TYPE_NAMES[pass.leave_type].en} · {pass.approved_days} day(s)
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Approved Dates
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {formatDisplayDate(pass.start_date, 'en')} –{' '}
                  {formatDisplayDate(pass.end_date, 'en')}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {pass.is_ministerial
                    ? 'Leave Starts (Non-GD)'
                    : 'Departure Eligible'}
                </p>
                <p className="mt-0.5 text-xs font-semibold text-emerald-700">
                  {pass.is_ministerial
                    ? `${formatShortDate(pass.start_date, 'en')}, Morning (No GD)`
                    : pass.departure_eligible_at
                      ? `After ${formatTimestampIst(pass.departure_eligible_at, 'en')}`
                      : `After ${formatShortDate(depDayYmd, 'en')}, 12:00 PM IST`}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {pass.is_ministerial ? 'Auto Duty Return' : 'Return Deadline'}
                </p>
                <p className="mt-0.5 text-xs font-semibold text-amber-700">
                  {pass.is_ministerial
                    ? `${formatShortDate(retDayYmd, 'en')}, Morning (Auto — No GD)`
                    : `Before ${formatShortDate(retDayYmd, 'en')}, 12:00 PM IST`}
                </p>
              </div>

              {pass.is_ministerial ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Leave Cadre Mode
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-semibold text-indigo-800">
                    N/A — Non-GD Ministerial Cadre (Auto)
                  </p>
                </div>
              ) : (
                pass.gd_departure_no && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      GD Departure No.
                    </p>
                    <p className="mt-0.5 font-mono text-xs font-semibold text-slate-800">
                      {pass.gd_departure_no}
                    </p>
                  </div>
                )
              )}

              <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Approved By
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">
                  {pass.approved_by_seat_title ||
                    (pass.approving_seat_hi
                      ? `${pass.approving_seat_en ?? '—'} / ${pass.approving_seat_hi}`
                      : pass.approving_seat_en ?? '—')}{' '}
                  ({pass.approving_officer_name || '—'})
                  {pass.approved_at
                    ? ` — दिनांक ${formatTimestampIst(pass.approved_at, 'hi')}`
                    : ''}
                </p>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="mx-auto mt-8 w-full max-w-xl text-center">
        <p className="text-xs text-slate-500">
          © Smart Police · Ayodhya Police | Design &amp; Developed by Smart Cell Ayodhya
        </p>
      </footer>
    </div>
  );
}
