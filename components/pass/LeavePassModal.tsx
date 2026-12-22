'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2, MessageCircle, Printer, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/providers/ToastProvider';
import { EmblemPlaceholder } from '@/components/EmblemPlaceholder';
import { registerEscapeHandler } from '@/lib/ui/escape-stack';
import {
  addDaysToYmd,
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

const COLOR_STYLE_KEBAB_PROPS = [
  'color',
  'background-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-block-start-color',
  'border-block-end-color',
  'border-inline-start-color',
  'border-inline-end-color',
  'outline-color',
  'text-decoration-color',
  '-webkit-text-stroke-color',
  '-webkit-text-fill-color',
  'accent-color',
  'caret-color',
  'column-rule-color',
  'fill',
  'stroke',
] as const;

const SHADOW_OR_IMAGE_PROPS = [
  'box-shadow',
  'text-shadow',
  'background-image',
] as const;

const UNSUPPORTED_COLOR_PATTERN =
  /oklch|oklab|\blab\(|\blch\(|color-mix|\bcolor\(/i;

const TAILWIND_SRGB_FALLBACK_CSS = `
  :root, *, *::before, *::after {
    --color-white: #ffffff !important;
    --color-black: #000000 !important;
    --color-slate-50: #f8fafc !important;
    --color-slate-100: #f1f5f9 !important;
    --color-slate-200: #e2e8f0 !important;
    --color-slate-300: #cbd5e1 !important;
    --color-slate-400: #94a3b8 !important;
    --color-slate-500: #64748b !important;
    --color-slate-600: #475569 !important;
    --color-slate-700: #334155 !important;
    --color-slate-800: #1e293b !important;
    --color-slate-900: #0f172a !important;
    --color-emerald-50: #ecfdf5 !important;
    --color-emerald-100: #d1fae5 !important;
    --color-emerald-200: #a7f3d0 !important;
    --color-emerald-400: #34d399 !important;
    --color-emerald-500: #10b981 !important;
    --color-emerald-600: #059669 !important;
    --color-emerald-700: #047857 !important;
    --color-emerald-800: #065f46 !important;
    --color-amber-50: #fffbeb !important;
    --color-amber-200: #fde68a !important;
    --color-amber-300: #fcd34d !important;
    --color-amber-400: #fbbf24 !important;
    --color-amber-500: #f59e0b !important;
    --color-amber-700: #b45309 !important;
    --color-amber-800: #92400e !important;
    --color-red-50: #fef2f2 !important;
    --color-red-200: #fecaca !important;
    --color-red-300: #fca5a5 !important;
    --color-red-400: #f87171 !important;
    --color-red-700: #b91c1c !important;
    --color-red-800: #991b1b !important;
    --color-sky-50: #f0f9ff !important;
    --color-sky-500: #0ea5e9 !important;
    --color-indigo-50: #eef2ff !important;
    --color-indigo-700: #4338ca !important;
    --color-blue-600: #2563eb !important;
    --color-rose-50: #fff1f2 !important;
    --color-rose-700: #be123c !important;
    --tw-shadow-color: rgba(15, 23, 42, 0.08) !important;
    --tw-ring-color: rgba(15, 23, 42, 0.1) !important;
  }
`;

function resolveColorToRgba(
  probeCtx: CanvasRenderingContext2D,
  rawColor: string
): string | null {
  const trimmed = rawColor.trim();
  if (
    !trimmed ||
    trimmed === 'transparent' ||
    trimmed === 'none' ||
    trimmed === 'currentcolor' ||
    trimmed === 'inherit' ||
    /^rgba?\(\s*\d+/i.test(trimmed) ||
    /^#[0-9a-f]{3,8}$/i.test(trimmed)
  ) {
    return null;
  }

  probeCtx.fillStyle = '#010203';
  const sentinel = probeCtx.fillStyle;
  probeCtx.fillStyle = trimmed;
  if (probeCtx.fillStyle === sentinel) {
    return null;
  }
  probeCtx.clearRect(0, 0, 1, 1);
  probeCtx.fillRect(0, 0, 1, 1);
  const pixel = probeCtx.getImageData(0, 0, 1, 1).data;
  const alpha = Math.round((pixel[3] / 255) * 1000) / 1000;
  return `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${alpha})`;
}

async function capturePassCanvas(passElement: HTMLElement): Promise<HTMLCanvasElement> {
  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

  return html2canvas(passElement, {
    scale: 2,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    windowWidth: 960,
    onclone: (clonedDoc, clonedElement) => {
      if (clonedDoc.head) {
        const srgbStyle = clonedDoc.createElement('style');
        srgbStyle.textContent = TAILWIND_SRGB_FALLBACK_CSS;
        clonedDoc.head.appendChild(srgbStyle);
      }

      const win = clonedDoc.defaultView;

      // Ensure crisp fixed capture width on small mobile viewports
      clonedElement.style.setProperty('width', '760px', 'important');
      clonedElement.style.setProperty('max-width', '760px', 'important');
      clonedElement.style.setProperty('box-sizing', 'border-box', 'important');
      clonedElement.style.setProperty('background-color', '#ffffff', 'important');
      clonedElement.style.setProperty('box-shadow', 'none', 'important');

      if (!probeCtx || !win) return;

      const allElements = Array.from(clonedDoc.querySelectorAll('*'));
      for (const el of allElements) {
        const styleTarget = (el as HTMLElement).style;
        if (!styleTarget || typeof styleTarget.setProperty !== 'function') {
          continue;
        }

        const computed = win.getComputedStyle(el);

        for (const prop of COLOR_STYLE_KEBAB_PROPS) {
          const val = computed.getPropertyValue(prop);
          if (val && UNSUPPORTED_COLOR_PATTERN.test(val)) {
            const safeRgba = resolveColorToRgba(probeCtx, val);
            styleTarget.setProperty(prop, safeRgba ?? 'transparent', 'important');
          }
        }

        for (const prop of SHADOW_OR_IMAGE_PROPS) {
          const val = computed.getPropertyValue(prop);
          if (val && val !== 'none' && UNSUPPORTED_COLOR_PATTERN.test(val)) {
            styleTarget.setProperty(prop, 'none', 'important');
          }
        }
      }
    },
  });
}

async function fetchPublicPassData(applicationId: string): Promise<PublicLeavePass | null> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('get_public_leave_pass_v2', {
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
  const passRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const [passResult, setPassResult] = useState<{
    id: string;
    pass: PublicLeavePass | null;
  } | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isSharingImage, setIsSharingImage] = useState(false);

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
    if (!applicationId) return;
    return registerEscapeHandler(() => onCloseRef.current());
  }, [applicationId]);

  const verifyUrl = pass
    ? `${originUrl || 'https://leave.ayodhyapolice.in'}/verify-pass/${pass.application_id}`
    : '';

  const pnoFileSlug = pass
    ? (pass.pno_number || pass.application_id.slice(0, 8)).replace(
        /[^a-zA-Z0-9_-]/g,
        ''
      )
    : 'pass';

  const depDayYmd = pass ? addDaysToYmd(pass.start_date, -1) : '';
  const retDayYmd = pass ? addDaysToYmd(pass.end_date, 1) : '';
  const isInvalidPass =
    pass?.status === 'CANCELLED' || pass?.status === 'EXPIRED';

  const cleanApprovedByTitle = pass
    ? (
        pass.approved_by_seat_title ||
        (pass.approving_seat_hi
          ? `${pass.approving_seat_en ?? ''} / ${pass.approving_seat_hi}`
          : pass.approving_seat_en || '—')
      )
        .replace(/^(स्वीकृतकर्ता अधिकारी\s*(\(Approved By\))?:\s*)/i, '')
        .trim()
    : '—';

  async function handleDownloadPdf() {
    if (!pass || !passRef.current || isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    try {
      const canvas = await capturePassCanvas(passRef.current);
      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF('p', 'mm', 'a4');

      const maxWidthMm = 190;
      const maxHeightMm = 277;
      let renderWidth = maxWidthMm;
      let renderHeight = (canvas.height * renderWidth) / canvas.width;

      if (renderHeight > maxHeightMm) {
        renderHeight = maxHeightMm;
        renderWidth = (canvas.width * renderHeight) / canvas.height;
      }

      const offsetX = (210 - renderWidth) / 2;
      const offsetY = 10;

      pdf.addImage(imgData, 'PNG', offsetX, offsetY, renderWidth, renderHeight);
      pdf.save(`Ayodhya-Police-Leave-Pass-${pnoFileSlug}.pdf`);

      toast.success(
        'PDF Downloaded',
        `Ayodhya-Police-Leave-Pass-${pnoFileSlug}.pdf saved.`
      );
    } catch (err) {
      toast.error(
        'Failed to generate PDF',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  }

  async function handleShareWhatsAppImage() {
    if (!pass || !passRef.current || isSharingImage) return;
    setIsSharingImage(true);
    try {
      const canvas = await capturePassCanvas(passRef.current);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (!blob) {
        throw new Error('Could not create Leave Pass image.');
      }

      const fileName = `Leave-Pass-${pnoFileSlug}.png`;
      const imageFile = new File([blob], fileName, { type: 'image/png' });

      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [imageFile] })
      ) {
        try {
          await navigator.share({ files: [imageFile] });
          return;
        } catch (shareErr) {
          if (
            shareErr instanceof Error &&
            shareErr.name === 'AbortError'
          ) {
            return;
          }
          // Fall through to PNG file download when transient user-gesture expires (NotAllowedError)
        }
      }

      // Desktop fallback: download pure PNG image so user can attach directly in WhatsApp
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

      toast.success(
        'Image saved — attach in WhatsApp to share.'
      );
    } catch (err) {
      toast.error(
        'Failed to share Leave Pass image',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSharingImage(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 p-2 backdrop-blur-[1px] sm:p-6 print:static print:bg-transparent print:p-0 print:backdrop-blur-none"
      role="dialog"
      aria-modal="true"
      aria-label="Official Leave Pass"
      onClick={onClose}
    >
      <div
        className="max-h-[94dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100 shadow-2xl print:max-h-none print:overflow-visible print:border-0 print:bg-white print:shadow-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar (hidden when printing) */}
        <div className="no-print sticky top-0 z-10 flex flex-col gap-2.5 border-b border-slate-200 bg-white px-4 py-3 sm:px-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start justify-between gap-3 md:min-w-0">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-900">
                Official Leave Pass
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 md:hidden"
              aria-label="Close Leave Pass"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 md:flex md:items-center md:gap-2">
            {pass && !isInvalidPass && (
              <button
                type="button"
                disabled={isSharingImage || isLoading}
                onClick={handleShareWhatsAppImage}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 whitespace-nowrap transition-colors hover:bg-emerald-100 disabled:opacity-50 md:h-9 md:min-h-0 md:px-3"
              >
                {isSharingImage ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MessageCircle className="h-4 w-4 shrink-0" />
                )}
                <span className="hidden md:inline">
                  Share on WhatsApp
                </span>
                <span className="md:hidden">WhatsApp</span>
              </button>
            )}

            <button
              type="button"
              disabled={!pass || isLoading || isGeneratingPdf || isInvalidPass}
              onClick={handleDownloadPdf}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-emerald-700 disabled:opacity-50 md:h-9 md:min-h-0 md:px-3 ${
                pass && !isInvalidPass ? '' : 'col-span-2 md:col-span-1'
              }`}
            >
              {isGeneratingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4 shrink-0" />
              )}
              <span className="hidden md:inline">
                {isGeneratingPdf ? 'Generating...' : 'Download PDF'}
              </span>
              <span className="md:hidden">
                {isGeneratingPdf ? 'PDF...' : 'Save PDF'}
              </span>
            </button>

            <button
              type="button"
              disabled={!pass || isLoading || isInvalidPass}
              onClick={() => window.print()}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F2744] px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#16365C] disabled:opacity-50 md:h-9 md:min-h-0 md:px-3"
            >
              <Printer className="h-4 w-4 shrink-0" />
              <span className="hidden md:inline">Print</span>
              <span className="md:hidden">Print</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="hidden h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 md:inline-flex"
              aria-label="Close Leave Pass"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet Wrapper */}
        <div className="p-3 sm:p-6 print:p-0">
          {isLoading ? (
            <div className="flex min-h-[360px] flex-col items-center justify-center rounded-xl bg-white p-8 text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F2744]" />
              <p className="mt-2 text-xs">Loading pass...</p>
            </div>
          ) : !pass ? (
            <div className="rounded-xl bg-white p-8 text-center text-sm text-slate-600">
              Leave Pass is only available for approved applications.
            </div>
          ) : (
            <div
              id="official-leave-pass"
              ref={passRef}
              className="print-leave-pass-root mx-auto rounded-xl border-2 border-[#0F2744] bg-white p-5 text-slate-900 shadow-sm sm:p-6 print:p-3"
            >
              {isInvalidPass && (
                <div className="mb-3 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-center text-xs font-bold text-red-800">
                  {pass.status === 'CANCELLED'
                    ? 'CANCELLED / INVALID LEAVE PASS — यह अवकाश पास निरस्त हो चुका है'
                    : 'EXPIRED / INVALID LEAVE PASS — यह अवकाश अवधि समाप्त / निरस्त हो चुकी है'}
                </div>
              )}
              {/* Official Header */}
              <div className="flex flex-col items-center border-b-2 border-[#0F2744] pb-4 text-center sm:flex-row sm:justify-between sm:text-left print:flex-row print:items-center print:justify-between print:text-left">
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
                      pass.status === 'OVERSTAY' || pass.status === 'CANCELLED'
                        ? 'border-red-400 bg-red-50 text-red-800'
                        : pass.status === 'EXPIRED'
                          ? 'border-amber-400 bg-amber-50 text-amber-800'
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
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 print:grid-cols-2">
                <div className="rounded-lg border border-slate-300 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    कार्मिक का नाम / Personnel Name
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                    {pass.applicant_name}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    पीएनओ संख्या / PNO Number
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                    {pass.pno_number || 'Gazetted (No PNO)'}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    पद / Rank
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {pass.rank_hi ? `${pass.rank_hi} / ` : ''}
                    {pass.rank_en ?? '—'}
                    {pass.rank_code ? ` (${pass.rank_code})` : ''}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    इकाई / थाना / Unit
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {pass.unit_hi} / {pass.unit_en}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    अवकाश व दिन / Leave &amp; Days
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#0F2744]">
                    {LEAVE_TYPE_NAMES[pass.leave_type].en} — {pass.approved_days}{' '}
                    Day(s) / दिन
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    अवकाश अवधि / Leave Period
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                    {formatDisplayDate(pass.start_date, 'en')} to{' '}
                    {formatDisplayDate(pass.end_date, 'en')}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {pass.is_ministerial
                      ? 'अवकाश प्रारंभ / Leave Starts (Non-GD)'
                      : 'रवानगी पात्रता / Departure Eligible'}
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-emerald-800">
                    {pass.is_ministerial
                      ? `${formatShortDate(pass.start_date, 'hi')}, सुबह से (${formatShortDate(pass.start_date, 'en')}, Morning)`
                      : pass.departure_eligible_at
                        ? formatTimestampIst(pass.departure_eligible_at, 'en')
                        : `${formatShortDate(depDayYmd, 'hi')}, 12:00 PM के बाद (After ${formatShortDate(depDayYmd, 'en')}, 12:00 PM)`}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {pass.is_ministerial
                      ? 'ड्यूटी पर स्वतः आमद / Auto Duty Return'
                      : 'आमद की अंतिम समय-सीमा / Return Deadline'}
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-amber-800">
                    {pass.is_ministerial
                      ? `${formatShortDate(retDayYmd, 'hi')}, सुबह स्वतः वापसी (${formatShortDate(retDayYmd, 'en')}, Morning Auto)`
                      : `${formatShortDate(retDayYmd, 'hi')}, 12:00 PM से पहले (Before ${formatShortDate(retDayYmd, 'en')}, 12:00 PM)`}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 px-3.5 py-2 sm:col-span-2 print:col-span-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {pass.is_ministerial
                      ? 'अवकाश संवर्ग / Leave Mode'
                      : 'जीडी संख्या / GD Entry No.'}
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-semibold text-slate-900">
                    {pass.is_ministerial
                      ? 'लागू नहीं — मिनिस्ट्रियल संवर्ग (स्वतः रवानगी व स्वतः आमद) / N/A — Non-GD Ministerial Cadre (Auto)'
                      : `Dep: ${pass.gd_departure_no || 'Pending'}${pass.gd_return_no ? ` · Ret: ${pass.gd_return_no}` : ''}`}
                  </p>
                </div>

                {(pass.leave_address || pass.contact_mobile) && (
                  <div className="grid gap-3 rounded-lg border border-slate-300 px-3.5 py-2 sm:col-span-2 sm:grid-cols-2 print:col-span-2 print:grid-cols-2">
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

                <div className="rounded-lg border border-slate-300 px-3.5 py-2 sm:col-span-2 print:col-span-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    स्वीकृतकर्ता अधिकारी / Approved By
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-slate-900">
                    {cleanApprovedByTitle}
                    {pass.approving_officer_name
                      ? ` (${pass.approving_officer_name})`
                      : ''}
                  </p>
                </div>
              </div>

              {/* QR Code + Signatory Block */}
              <div className="mt-5 flex flex-col items-center justify-between gap-5 border-t border-slate-300 pt-5 sm:flex-row sm:items-end print:flex-row print:items-end print:justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="rounded-lg border border-slate-300 bg-white p-2">
                    <QRCodeSVG
                      value={verifyUrl}
                      size={92}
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
              <div className="mt-4 border-t border-slate-200 pt-2.5 text-center">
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
