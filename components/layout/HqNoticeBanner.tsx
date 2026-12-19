'use client';

import React, { useEffect, useState } from 'react';
import { ChevronRight, Megaphone, Pin, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { formatTimestampIst } from '@/lib/leave-schedule';
import type { HqNotice } from '@/types/database';

export function HqNoticeBanner() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const [notices, setNotices] = useState<HqNotice[]>([]);
  const [isDismissed, setIsDismissed] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    if (!profile?.is_active) return;
    let cancelled = false;
    const supabase = createClient();

    supabase
      .from('hq_notices')
      .select(
        'id, title_en, title_hi, body, target_audience, is_pinned, is_urgent, attachment_path, attachment_name, is_active, created_by, created_at, updated_at'
      )
      .eq('is_active', true)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        setNotices(data as HqNotice[]);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.id, profile?.is_active]);

  if (!profile?.is_active || notices.length === 0) return null;

  const topNotice = notices[0];

  return (
    <>
      {!isDismissed && (
        <div
          className={`sp-page-enter mb-5 flex flex-col gap-2 rounded-2xl border px-4 py-3 text-xs shadow-2xs sm:flex-row sm:items-center sm:justify-between ${
            topNotice.is_urgent
              ? 'border-amber-300 bg-amber-50/90 text-amber-950'
              : 'border-sky-200 bg-white text-slate-800'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg sm:mt-0 ${
                topNotice.is_urgent
                  ? 'bg-amber-200/70 text-amber-900'
                  : 'bg-[#0F2744]/10 text-[#0F2744]'
              }`}
            >
              <Megaphone className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {topNotice.is_urgent && (
                  <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                    {language === 'hi' ? 'अति आवश्यक' : 'URGENT'}
                  </span>
                )}
                {topNotice.is_pinned && (
                  <Pin className="h-3 w-3 text-[#0F2744]" />
                )}
                <p className="truncate font-semibold">
                  {language === 'hi' ? topNotice.title_hi : topNotice.title_en}
                </p>
              </div>
              <p className="mt-0.5 line-clamp-1 text-[11px] opacity-80">
                {topNotice.body}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 sm:shrink-0">
            {topNotice.attachment_path && (
              <AttachmentViewButton
                attachmentPath={topNotice.attachment_path}
                attachmentName={topNotice.attachment_name}
                bucketName="hq-notices"
                compact
              />
            )}
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0F2744] hover:bg-slate-50 sm:h-8 sm:min-h-0 sm:px-2.5"
            >
              <span>
                {language === 'hi'
                  ? `सभी आदेश (${notices.length})`
                  : `View Circulars (${notices.length})`}
              </span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsDismissed(true)}
              aria-label="Dismiss notice banner"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 sm:h-8 sm:w-8 sm:min-h-0 sm:min-w-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <Modal
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={
          language === 'hi'
            ? 'मुख्यालय आदेश एवं सूचना पट (HQ Circulars)'
            : 'HQ Circulars & Official Notices'
        }
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-3">
          {notices.map((notice) => (
            <div
              key={notice.id}
              className={`rounded-xl border p-4 text-xs ${
                notice.is_urgent
                  ? 'border-amber-200 bg-amber-50/50'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {notice.is_urgent && (
                      <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        URGENT
                      </span>
                    )}
                    <h3 className="text-sm font-bold text-slate-900">
                      {language === 'hi' ? notice.title_hi : notice.title_en}
                    </h3>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {formatTimestampIst(notice.created_at, language)} ·{' '}
                    {notice.target_audience}
                  </p>
                </div>

                {notice.attachment_path && (
                  <AttachmentViewButton
                    attachmentPath={notice.attachment_path}
                    attachmentName={notice.attachment_name}
                    bucketName="hq-notices"
                    compact
                  />
                )}
              </div>

              <p className="mt-2.5 whitespace-pre-line leading-relaxed text-slate-700">
                {notice.body}
              </p>
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}
