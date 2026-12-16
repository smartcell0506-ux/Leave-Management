'use client';

import React, { useState } from 'react';
import { Loader2, Paperclip } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { AttachmentPreviewModal } from '@/components/AttachmentPreviewModal';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';

interface AttachmentViewButtonProps {
  leaveId?: string;
  attachmentPath?: string | null;
  attachmentName?: string | null;
  bucketName?: string;
  compact?: boolean;
  iconOnly?: boolean;
}

export function AttachmentViewButton({
  leaveId,
  attachmentPath,
  attachmentName,
  bucketName = 'leave-attachments',
  compact = false,
  iconOnly = false,
}: AttachmentViewButtonProps) {
  const { language } = useLanguage();
  const toast = useToast();
  const [isOpening, setIsOpening] = useState(false);
  const [previewState, setPreviewState] = useState<{
    previewUrl: string;
    downloadUrl: string;
  } | null>(null);

  if (!attachmentPath) return null;

  async function handleOpen() {
    if (!attachmentPath) return;

    // Leave attachments always go through the domain proxy (/api/attachments/[leaveId])
    // inside the in-app preview modal so *.supabase.co URLs are never exposed.
    if (leaveId && bucketName === 'leave-attachments') {
      const sameOriginUrl = `/api/attachments/${leaveId}`;
      setPreviewState({
        previewUrl: sameOriginUrl,
        downloadUrl: sameOriginUrl,
      });
      return;
    }

    setIsOpening(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.storage
        .from(bucketName)
        .createSignedUrl(attachmentPath, 300);

      if (error || !data?.signedUrl) {
        throw error ?? new Error('Unable to generate attachment link.');
      }

      setPreviewState({
        previewUrl: data.signedUrl,
        downloadUrl: data.signedUrl,
      });
    } catch (err) {
      toast.error(
        language === 'hi'
          ? 'संलग्नक खोलने में त्रुटि'
          : 'Failed to open attachment',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsOpening(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        disabled={isOpening}
        title={attachmentName || (language === 'hi' ? 'संलग्नक देखें' : 'View Attachment')}
        aria-label={
          attachmentName || (language === 'hi' ? 'संलग्नक देखें' : 'View Attachment')
        }
        className={`inline-flex items-center justify-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-60 ${
          iconOnly
            ? 'h-8 w-8 p-0 text-xs'
            : compact
              ? 'min-h-[34px] px-2.5 py-1 text-[11px] sm:min-h-0 sm:h-8'
              : 'min-h-[36px] px-2.5 py-1.5 text-xs sm:h-8'
        }`}
      >
        {isOpening ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Paperclip className="h-3.5 w-3.5" />
        )}
        {!iconOnly && (
          <span className="max-w-[140px] truncate">
            {language === 'hi' ? 'संलग्नक देखें' : 'View Attachment'}
          </span>
        )}
      </button>

      {previewState && (
        <AttachmentPreviewModal
          open={Boolean(previewState)}
          onClose={() => setPreviewState(null)}
          previewUrl={previewState.previewUrl}
          downloadUrl={previewState.downloadUrl}
          attachmentName={attachmentName}
          attachmentPath={attachmentPath}
        />
      )}
    </>
  );
}
