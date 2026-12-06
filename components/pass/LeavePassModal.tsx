'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, MessageCircle, Printer, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/providers/ToastProvider';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import {
  addDaysToYmd,
  buildWhatsAppPassShareUrl,
  formatDisplayDate,
  formatShortDate,
  formatTimestampIst,
  LEAVE_TYPE_NAMES,
} from '@/lib/leave-schedule';
import type { PublicLeavePass } from '@/types/database';

interface LeavePassModalProps {
  applicationId: string | null;
  onClose: () => void;
}

async function fetchPublicPassData(applicationId: string): Promise<PublicLeavePass | null> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('get_public_leave_pass', {
    p_app_id: applicationId,
  });
  if (error) throw error;
  return Array.isArray(data)
    ? ((data[0] ?? null) as PublicLeavePass | null)
    : ((data ?? null) as PublicLeavePass | null);
}

export function LeavePassModal({ applicationId, onClose }: LeavePassModalProps) {
  if (!applicationId) return null;
  return <LeavePassModalBody applicationId={applicationId} onClose={onClose} />;
}

function LeavePassModalBody({
  applicationId,
  onClose,
}: {
  applicationId: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const [passResult, setPassResult] = useState<{
    id: string;
    pass: PublicLeavePass | null;
  } | null>(null);

  const originUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    (typeof window !== 'undefined'
      ? window.location.origin
      : 'https://leave.ayodhyapolice.in');

  const isLoading = passResult?.id !== applicationId;
  const pass = passResult?.id === applicationId ? passResult.pass : null;

  useEffect(() => {
    let cancelled = false;

    fetchPublicPassData(applicationId)
      .then((row) => {
        if (!cancelled) {
          setPassResult({ id: applicationId, pass: row });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.error(
            'Unable to load Leave Pass',
            err instanceof Error ? err.message : 'Please try again.'
          );
          onCloseRef.current();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [applicationId, toast]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCloseRef.current();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const verifyUrl = pass
    ? `${originUrl || 'https://leave.ayodhyapolice.in'}/verify-pass/${pass.application_id}`
    : '';

  const depDayYmd = pass ? addDaysToYmd(pass.start_date, -1) : '';
  const retDayYmd = pass ? addDaysToYmd(pass.end_date, 1) : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[1px] sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Official Leave Pass"
      onClick={onClose}
    >
      <div
        className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar (hidden when printing) */}
        <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Official Leave Pass (अवकाश प्रमाण-पत्र)
            </h2>
            <p className="text-xs text-slate-500">
              A4 Print-Ready Pass with Live QR Verification
            </p>
          </div>

          <div className="flex items-center gap-2">
            {pass && (
              <a
                href={buildWhatsAppPassShareUrl({
                  mobile: pass.contact_mobile,
                  applicantName: pass.applicant_name,
                  pnoNumber: pass.pno_number,
                  leaveType: pass.leave_type,
                  startDate: pass.start_date,
                  endDate: pass.end_date,
                  approvedDays: pass.approved_days,
                  approvedByTitle:
                    pass.approved_by_seat_title || pass.approving_seat_en,
                  verifyUrl,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <MessageCircle className="h-4 w-4" />
                <span className="hidden sm:inline">Share on WhatsApp</span>
              </a>
            )}
            <button
              type="button"
              disabled={!pass || isLoading}
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#16365C] disabled:opacity-50"
            >
              <Printer className="h-4 w-4" />
              <span>Print / Save as PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              aria-label="Close Leave Pass"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet */}
        <div className="p-4 sm:p-6">
          {isLoading ? (
            <div className="flex min-h-[360px] flex-col items-center justify-center rounded-xl bg-white p-8 text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F2744]" />
              <p className="mt-2 text-xs">Loading Official Leave Pass...</p>
            </div>
          ) : !pass ? (
            <div className="rounded-xl bg-white p-8 text-center text-sm text-slate-600">
              Leave Pass is only available for approved applications.
            </div>
          ) : (
            <div className="print-leave-pass-root mx-auto rounded-xl border-2 border-[#0F2744] bg-white p-6 text-slate-900 shadow-sm sm:p-8">
              {/* Official Header */}
              <div className="flex flex-col items-center border-b-2 border-[#0F2744] pb-5 text-center sm:flex-row sm:justify-between sm:text-left print:flex-row print:items-center print:justify-between print:text-left">
                <div className="flex flex-col items-center gap-3 sm:flex-row print:flex-row">
                  <EmblemPlaceholder size="lg" label="Ayodhya Police Emblem" />
                  <div>
                    <p className="text-base font-bold tracking-tight text-[#0F2744] sm:text-lg">
                      उत्तर प्रदेश पुलिस — अयोध्या पुलिस
                    </p>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                      अवकाश स्वीकृति पत्र / Official Leave Pass
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                      Ref ID: #{pass.application_id.slice(0, 8).toUpperCase()}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-col items-center sm:mt-0 sm:items-end print:mt-0 print:items-end">
                  <span
                    className={`inline-flex rounded-md border px-3 py-1 text-xs font-bold uppercase tracking-wide ${
                      pass.status === 'OVERSTAY'
                        ? 'border-red-400 bg-red-50 text-red-800'
                        : pass.status === 'RETURNED'
                          ? 'border-slate-300 bg-slate-100 text-slate-800'
                          : 'border-emerald-400 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {pass.status}
                  </span>
                  {pass.approved_at && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Approved: {formatTimestampIst(pass.approved_at, 'en')}
                    </p>
                  )}
                </div>
              </div>

              {/* Details Grid */}
              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 print:mt-5 print:grid-cols-2">
                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    कार्मिक का नाम / Personnel Name
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                    {pass.applicant_name}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    पीएनओ संख्या / PNO Number
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                    {pass.pno_number || 'Gazetted (No PNO)'}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    पद / Rank
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {pass.rank_hi ? `${pass.rank_hi} / ` : ''}
                    {pass.rank_en ?? '—'}
                    {pass.rank_code ? ` (${pass.rank_code})` : ''}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    इकाई / थाना (Unit / Thana)
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {pass.unit_hi} / {pass.unit_en}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    अवकाश प्रकार एवं स्वीकृत दिन / Leave &amp; Days
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#0F2744]">
                    {LEAVE_TYPE_NAMES[pass.leave_type].en} — {pass.approved_days}{' '}
                    Day(s) / दिन
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    अवकाश अवधि / Leave Period
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                    {formatDisplayDate(pass.start_date, 'en')} to{' '}
                    {formatDisplayDate(pass.end_date, 'en')}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    रवानगी पात्रता / Departure Eligible
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-emerald-800">
                    {formatShortDate(depDayYmd, 'hi')}, 12:00 PM के बाद (After{' '}
                    {formatShortDate(depDayYmd, 'en')}, 12:00 PM)
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    आमद की अंतिम समय-सीमा / Return Deadline
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-amber-800">
                    {formatShortDate(retDayYmd, 'hi')}, 12:00 PM से पहले (Before{' '}
                    {formatShortDate(retDayYmd, 'en')}, 12:00 PM)
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    जीडी रवानगी / आमद संख्या (GD Entry No.)
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-semibold text-slate-900">
                    Dep: {pass.gd_departure_no || 'Pending'}
                    {pass.gd_return_no ? ` · Ret: ${pass.gd_return_no}` : ''}
                  </p>
                </div>

                {(pass.leave_address || pass.contact_mobile) && (
                  <div className="grid gap-3 rounded-lg border border-slate-300 px-3.5 py-2.5 sm:col-span-2 sm:grid-cols-2 print:col-span-2 print:grid-cols-2">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        अवकाश पता / Leave Address
                      </p>
                      <p className="mt-0.5 text-xs font-medium text-slate-900">
                        {pass.leave_address || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        संपर्क मोबाइल / Contact Mobile
                      </p>
                      <p className="mt-0.5 font-mono text-xs font-medium text-slate-900">
                        {pass.contact_mobile || '—'}
                      </p>
                    </div>
                  </div>
                )}

                <div className="rounded-lg border border-slate-300 px-3.5 py-2.5 sm:col-span-2 print:col-span-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    स्वीकृतकर्ता अधिकारी / Approved By
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-slate-900">
                    स्वीकृतकर्ता अधिकारी (Approved By):{' '}
                    {pass.approved_by_seat_title ||
                      (pass.approving_seat_hi
                        ? `${pass.approving_seat_en ?? ''} / ${pass.approving_seat_hi}`
                        : pass.approving_seat_en || '—')}{' '}
                    ({pass.approving_officer_name || '—'})
                    {pass.approved_at
                      ? ` — दिनांक ${formatTimestampIst(pass.approved_at, 'hi')}`
                      : ''}
                  </p>
                </div>
              </div>

              {/* QR Code + Signatory Block */}
              <div className="mt-7 flex flex-col items-center justify-between gap-6 border-t border-slate-300 pt-6 sm:flex-row sm:items-end print:mt-6 print:flex-row print:items-end print:justify-between">
                <div className="flex items-center gap-4">
                  <div className="rounded-lg border border-slate-300 bg-white p-2">
                    <QRCodeSVG
                      value={verifyUrl}
                      size={96}
                      level="M"
                      bgColor="#FFFFFF"
                      fgColor="#0F2744"
                    />
                  </div>
                  <div className="max-w-[230px] text-[11px] leading-relaxed text-slate-600">
                    <p className="font-bold text-slate-900">
                      Scan QR to Verify Authenticity
                    </p>
                    <p>ऑनलाइन सत्यापन हेतु QR कोड स्कैन करें।</p>
                    <p className="mt-1 break-all font-mono text-[9px] text-slate-400">
                      {verifyUrl}
                    </p>
                  </div>
                </div>

                <div className="text-center sm:text-right print:text-right">
                  <div className="inline-block min-w-[200px] border-t border-slate-400 pt-2">
                    <p className="text-xs font-bold text-slate-900">
                      {pass.approving_officer_name || 'Approving Authority'}
                    </p>
                    <p className="text-[11px] font-semibold text-[#0F2744]">
                      {pass.approving_seat_en || 'Authorized Signatory'}
                    </p>
                    {pass.approving_seat_hi && (
                      <p className="text-[11px] text-slate-600">
                        {pass.approving_seat_hi}
                      </p>
                    )}
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      Ayodhya Police (Digitally Sanctioned)
                    </p>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="mt-6 border-t border-slate-200 pt-3 text-center">
                <p className="text-[11px] font-medium text-slate-500">
                  © Ayodhya Police | Design &amp; Developed by Smart Cell Ayodhya
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
