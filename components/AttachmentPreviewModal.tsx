'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, ExternalLink, FileText, Loader2, X } from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';

interface AttachmentPreviewModalProps {
  open: boolean;
  onClose: () => void;
  previewUrl: string;
  downloadUrl: string;
  attachmentName?: string | null;
  attachmentPath?: string | null;
}

function detectFileKind(
  name?: string | null,
  path?: string | null
): 'image' | 'pdf' | 'other' {
  const candidates = [name, path].filter(Boolean) as string[];
  for (const item of candidates) {
    const clean = item.split('?')[0].toLowerCase();
    if (/\.(jpg|jpeg|png|webp|gif)$/.test(clean)) return 'image';
    if (/\.pdf$/.test(clean)) return 'pdf';
  }
  return 'other';
}

export function AttachmentPreviewModal({
  open,
  onClose,
  previewUrl,
  downloadUrl,
  attachmentName,
  attachmentPath,
}: AttachmentPreviewModalProps) {
  const { language } = useLanguage();
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const fileKind = detectFileKind(attachmentName, attachmentPath);
  const isMediaLoading =
    fileKind === 'image' && loadedUrl !== previewUrl && failedUrl !== previewUrl;
  const hasImageError = fileKind === 'image' && failedUrl === previewUrl;
  const displayName =
    attachmentName?.trim() ||
    attachmentPath?.split('/').pop()?.trim() ||
    (language === 'hi' ? 'संलग्न दस्तावेज़' : 'Supporting Document');

  async function handleDownload() {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      if (downloadUrl.startsWith('/')) {
        const res = await fetch(downloadUrl, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Download failed');
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = displayName;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
        return;
      }
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = displayName;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setIsDownloading(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/65 p-2 backdrop-blur-[1px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={language === 'hi' ? 'दस्तावेज़ पूर्वावलोकन' : 'Document Preview'}
      onClick={onClose}
    >
      <div
        className="flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#0F2744]/15 bg-[#0F2744]/5 text-[#0F2744]">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-900">
                दस्तावेज़ (Supporting Document)
              </h2>
              <p className="truncate text-[11px] text-slate-500">{displayName}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={isDownloading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-[#0F2744] disabled:opacity-60"
            >
              {isDownloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {language === 'hi' ? 'डाउनलोड' : 'Download'}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label={language === 'hi' ? 'बंद करें' : 'Close'}
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto bg-slate-100/70 p-3 sm:p-5">
          {fileKind === 'image' && !hasImageError ? (
            <div className="relative flex min-h-[240px] items-center justify-center">
              {isMediaLoading && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                  <Loader2 className="h-7 w-7 animate-spin text-[#0F2744]" />
                  <span className="text-xs font-medium text-slate-500">
                    {language === 'hi'
                      ? 'दस्तावेज़ लोड हो रहा है...'
                      : 'Loading document...'}
                  </span>
                </div>
              )}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={displayName}
                onLoad={() => setLoadedUrl(previewUrl)}
                onError={() => setFailedUrl(previewUrl)}
                className="mx-auto max-h-[80dvh] w-auto rounded-lg object-contain shadow-xs"
              />
            </div>
          ) : hasImageError ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-white px-6 py-10 text-center">
              <FileText className="h-10 w-10 text-red-500" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {language === 'hi'
                  ? 'दस्तावेज़ की छवि लोड नहीं हो सकी'
                  : 'Unable to load document image'}
              </p>
              <p className="mt-1 text-xs text-slate-500">{displayName}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setFailedUrl(null);
                    setLoadedUrl(null);
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
                >
                  {language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload()}
                  disabled={isDownloading}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {isDownloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>
                    {language === 'hi' ? 'डाउनलोड करें' : 'Download'}
                  </span>
                </button>
              </div>
            </div>
          ) : fileKind === 'pdf' ? (
            <div className="space-y-3">
              <iframe
                src={previewUrl}
                title={displayName}
                className="h-[54dvh] w-full rounded-lg border border-slate-200 bg-white sm:h-[76dvh]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                <span className="text-slate-600">
                  {language === 'hi'
                    ? 'यदि पीडीएफ पूर्वावलोकन दिखाई न दे, तो नीचे से खोलें या डाउनलोड करें।'
                    : 'If PDF preview does not render inline on your device:'}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 font-semibold text-white hover:bg-[#16365C]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>
                      {language === 'hi' ? 'पीडीएफ खोलें' : 'Open PDF'}
                    </span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleDownload()}
                    disabled={isDownloading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {isDownloading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {language === 'hi' ? 'डाउनलोड' : 'Download'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
              <FileText className="h-10 w-10 text-[#0F2744]" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {displayName}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {language === 'hi'
                  ? 'यह फ़ाइल सीधे डाउनलोड या नई विंडो में खोलने के लिए तैयार है।'
                  : 'Open or download this document using the secure portal link.'}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16365C]"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>
                    {language === 'hi' ? 'दस्तावेज़ खोलें' : 'Open Document'}
                  </span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleDownload()}
                  disabled={isDownloading}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {isDownloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>
                    {language === 'hi' ? 'डाउनलोड करें' : 'Download'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
