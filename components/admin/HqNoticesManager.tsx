'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Edit2,
  FileText,
  Loader2,
  Megaphone,
  Pin,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compressImageForUpload } from '@/lib/image-compression';
import { useAuth } from '@/components/providers/AuthProvider';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { AttachmentViewButton } from '@/components/ui/AttachmentViewButton';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { formatTimestampIst } from '@/lib/leave-schedule';
import type { HqNotice, NoticeAudience } from '@/types/database';

const AUDIENCE_LABELS: Record<NoticeAudience, { en: string; hi: string }> = {
  ALL: { en: 'All Personnel (District-Wide)', hi: 'सभी कार्मिक (संपूर्ण जनपद)' },
  AUTHORITY: { en: 'Authorities (SHO / CO / ASP / SSP)', hi: 'अधिकारी वर्ग' },
  MUNSHI: { en: 'GD Munshis Only', hi: 'केवल जीडी मुंशी' },
  APPLICANT: { en: 'Applicants / Constabulary', hi: 'आवेदक / पुलिसकर्मी' },
};

export function HqNoticesManager() {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const toast = useToast();

  const [notices, setNotices] = useState<HqNotice[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Add / Edit Notice Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState<HqNotice | null>(null);
  const [titleEn, setTitleEn] = useState('');
  const [titleHi, setTitleHi] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<NoticeAudience>('ALL');
  const [isPinned, setIsPinned] = useState(true);
  const [isUrgent, setIsUrgent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [removeExistingAttachment, setRemoveExistingAttachment] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HqNotice | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const publishLockRef = useRef(false);

  function resetNoticeForm() {
    setEditingNotice(null);
    setTitleEn('');
    setTitleHi('');
    setBody('');
    setAudience('ALL');
    setIsPinned(true);
    setIsUrgent(false);
    setFile(null);
    setRemoveExistingAttachment(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function openPublishModal() {
    resetNoticeForm();
    setIsModalOpen(true);
  }

  function openEditModal(notice: HqNotice) {
    setEditingNotice(notice);
    setTitleEn(notice.title_en);
    setTitleHi(notice.title_hi === notice.title_en ? '' : notice.title_hi);
    setBody(notice.body);
    setAudience(notice.target_audience);
    setIsPinned(notice.is_pinned);
    setIsUrgent(notice.is_urgent);
    setFile(null);
    setRemoveExistingAttachment(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setIsModalOpen(true);
  }

  function closeNoticeModal() {
    if (isSaving) return;
    setIsModalOpen(false);
    resetNoticeForm();
  }

  const loadNotices = useCallback(async () => {
    setIsLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('hq_notices')
        .select('*')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      setNotices((data ?? []) as HqNotice[]);
    } catch (err) {
      toast.error(
        'Failed to load notices',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!profile || profile.role !== 'SUPER_ADMIN') return;
    let cancelled = false;
    const supabase = createClient();

    (async () => {
      try {
        const { data, error } = await supabase
          .from('hq_notices')
          .select('*')
          .order('is_pinned', { ascending: false })
          .order('created_at', { ascending: false });
        if (cancelled) return;
        if (error) {
          toast.error('Failed to load notices', error.message);
        } else {
          setNotices((data ?? []) as HqNotice[]);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile, toast]);

  async function handleSaveNotice(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (publishLockRef.current || !profile || !titleEn.trim() || !body.trim()) return;

    publishLockRef.current = true;
    setIsSaving(true);
    let uploadedPath: string | null = null;
    let uploadedName: string | null = null;
    try {
      const supabase = createClient();
      if (file) {
        const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `circulars/${Date.now()}-${cleanName}`;
        const { error: upErr } = await supabase.storage
          .from('hq-notices')
          .upload(path, file, { cacheControl: '3600', upsert: false });
        if (upErr) throw upErr;
        uploadedPath = path;
        uploadedName = file.name;
      }

      if (editingNotice) {
        const nextAttachmentPath = uploadedPath
          ? uploadedPath
          : removeExistingAttachment
            ? null
            : editingNotice.attachment_path;
        const nextAttachmentName = uploadedPath
          ? uploadedName
          : removeExistingAttachment
            ? null
            : editingNotice.attachment_name;

        const { error } = await supabase
          .from('hq_notices')
          .update({
            title_en: titleEn.trim(),
            title_hi: titleHi.trim() || titleEn.trim(),
            body: body.trim(),
            target_audience: audience,
            is_pinned: isPinned,
            is_urgent: isUrgent,
            attachment_path: nextAttachmentPath,
            attachment_name: nextAttachmentName,
          })
          .eq('id', editingNotice.id);

        if (error) {
          if (uploadedPath) {
            await supabase.storage.from('hq-notices').remove([uploadedPath]);
          }
          throw error;
        }

        const oldPathToRemove =
          editingNotice.attachment_path &&
          (uploadedPath !== null || removeExistingAttachment)
            ? editingNotice.attachment_path
            : null;
        if (oldPathToRemove) {
          await supabase.storage.from('hq-notices').remove([oldPathToRemove]);
        }

        toast.success(
          language === 'hi' ? 'आदेश अपडेट हो गया' : 'HQ Notice Updated'
        );
      } else {
        const { error } = await supabase.from('hq_notices').insert({
          title_en: titleEn.trim(),
          title_hi: titleHi.trim() || titleEn.trim(),
          body: body.trim(),
          target_audience: audience,
          is_pinned: isPinned,
          is_urgent: isUrgent,
          attachment_path: uploadedPath,
          attachment_name: uploadedName,
          created_by: profile.id,
        });

        if (error) {
          if (uploadedPath) {
            await supabase.storage.from('hq-notices').remove([uploadedPath]);
          }
          throw error;
        }

        toast.success(
          language === 'hi' ? 'आदेश प्रकाशित हो गया' : 'HQ Notice Published'
        );
      }

      setIsModalOpen(false);
      resetNoticeForm();
      await loadNotices();
    } catch (err) {
      toast.error(
        editingNotice ? 'Failed to update notice' : 'Failed to publish notice',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      publishLockRef.current = false;
      setIsSaving(false);
    }
  }

  async function handleToggleActive(notice: HqNotice) {
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('hq_notices')
        .update({ is_active: !notice.is_active })
        .eq('id', notice.id);
      if (error) throw error;
      setNotices((prev) =>
        prev.map((n) =>
          n.id === notice.id ? { ...n, is_active: !notice.is_active } : n
        )
      );
    } catch (err) {
      toast.error(
        'Update failed',
        err instanceof Error ? err.message : undefined
      );
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('hq_notices')
        .delete()
        .eq('id', deleteTarget.id);
      if (error) throw error;
      if (deleteTarget.attachment_path) {
        await supabase.storage
          .from('hq-notices')
          .remove([deleteTarget.attachment_path]);
      }
      setNotices((prev) => prev.filter((n) => n.id !== deleteTarget.id));
      toast.success(language === 'hi' ? 'सूचना हटाई गई' : 'Notice deleted');
      setDeleteTarget(null);
    } catch (err) {
      toast.error(
        'Delete failed',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsDeleting(false);
    }
  }

  if (!profile) return null;
  if (profile.role !== 'SUPER_ADMIN') {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-amber-200 bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-600" />
        <p className="mt-3 text-sm font-semibold text-slate-900">
          Super Admin Access Only
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#0F2744] shadow-2xs">
            <Megaphone className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              {language === 'hi'
                ? 'मुख्यालय आदेश एवं सूचना पट'
                : 'HQ Notices & Circulars'}
            </h1>
            <p className="text-xs text-slate-500">
              {language === 'hi'
                ? 'एसएसपी / स्मार्ट सेल द्वारा सभी थानों एवं कार्मिकों हेतु आधिकारिक परिपत्र'
                : 'Broadcast official SSP orders, circulars, and PDF notices across the portal'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openPublishModal}
          className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#16365C] sm:h-9 sm:min-h-0 sm:w-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>
            {language === 'hi' ? 'नया आदेश प्रकाशित करें' : 'Publish Circular / Notice'}
          </span>
        </button>
      </div>

      {isLoading ? (
        <TableSkeleton rows={4} columns={4} />
      ) : notices.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Megaphone className="mx-auto h-9 w-9 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {language === 'hi'
              ? 'अभी कोई मुख्यालय सूचना प्रकाशित नहीं है'
              : 'No HQ Circulars Published Yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {language === 'hi'
              ? 'सभी थानों, अधिकारियों या मुंशियों के डैशबोर्ड पर आधिकारिक आदेश दिखाने के लिए प्रथम परिपत्र प्रकाशित करें।'
              : 'Publish an official order or circular to display a pinned announcement across dashboards.'}
          </p>
          <button
            type="button"
            onClick={openPublishModal}
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 text-xs font-semibold text-white hover:bg-[#16365C]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>
              {language === 'hi' ? 'पहला आदेश प्रकाशित करें' : 'Publish First Circular'}
            </span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {notices.map((n) => (
            <div
              key={n.id}
              className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {n.is_urgent && (
                    <span className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
                      {language === 'hi' ? 'अति आवश्यक' : 'URGENT'}
                    </span>
                  )}
                  {n.is_pinned && (
                    <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                      <Pin className="h-3 w-3" />
                      {language === 'hi' ? 'पिन किया गया' : 'Pinned'}
                    </span>
                  )}
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {AUDIENCE_LABELS[n.target_audience][language]}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {formatTimestampIst(n.created_at, language)}
                  </span>
                </div>
                <h2 className="text-sm font-bold text-slate-900">
                  {n.title_en} {n.title_hi !== n.title_en ? `· ${n.title_hi}` : ''}
                </h2>
                <p className="whitespace-pre-line text-xs leading-relaxed text-slate-600">
                  {n.body}
                </p>
                {n.attachment_path && (
                  <div className="pt-1">
                    <AttachmentViewButton
                      attachmentPath={n.attachment_path}
                      attachmentName={n.attachment_name}
                      bucketName="hq-notices"
                      compact
                    />
                  </div>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleActive(n)}
                  className={`inline-flex h-8 items-center justify-center whitespace-nowrap rounded-lg border px-3 text-xs font-semibold ${
                    n.is_active
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'
                  }`}
                >
                  {n.is_active
                    ? language === 'hi'
                      ? 'सक्रिय'
                      : 'Active'
                    : language === 'hi'
                      ? 'संग्रहीत'
                      : 'Archived'}
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(n)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Edit2 className="h-3.5 w-3.5" />
                  <span>{language === 'hi' ? 'संपादित' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(n)}
                  aria-label={language === 'hi' ? 'सूचना हटाएँ' : 'Delete notice'}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={isModalOpen}
        onClose={closeNoticeModal}
        title={
          editingNotice
            ? language === 'hi'
              ? 'मुख्यालय आदेश संपादित करें'
              : 'Edit HQ Circular / Notice'
            : language === 'hi'
              ? 'मुख्यालय आदेश / परिपत्र प्रकाशित करें'
              : 'Publish HQ Circular / Notice'
        }
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveNotice} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'शीर्षक (अंग्रेजी)' : 'Title (English)'}{' '}
                <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'उदा. Special Mela Duty Order'
                    : 'e.g. Special Mela Duty Order'
                }
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'शीर्षक (हिंदी)' : 'Title (Hindi)'}
              </label>
              <input
                type="text"
                value={titleHi}
                onChange={(e) => setTitleHi(e.target.value)}
                placeholder="उदा. विशेष मेला ड्यूटी आदेश"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
              {language === 'hi'
                ? 'परिपत्र विवरण / आदेश पाठ'
                : 'Circular Details / Order Text'}{' '}
              <span className="text-red-500">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={
                language === 'hi'
                  ? 'आधिकारिक आदेश या निर्देश का विवरण लिखें...'
                  : 'Write official notice details...'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi' ? 'लक्षित वर्ग' : 'Target Audience'}
              </label>
              <select
                value={audience}
                onChange={(e) => setAudience(e.target.value as NoticeAudience)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F2744] focus:outline-none"
              >
                {(Object.keys(AUDIENCE_LABELS) as NoticeAudience[]).map((k) => (
                  <option key={k} value={k}>
                    {AUDIENCE_LABELS[k][language]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
                {language === 'hi'
                  ? 'आदेश PDF / इमेज संलग्न करें'
                  : 'Attach Order PDF / Image'}
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  if (!chosen) {
                    setFile(null);
                    return;
                  }
                  const allowedMimeTypes = new Set([
                    'application/pdf',
                    'image/jpeg',
                    'image/jpg',
                    'image/png',
                    'image/webp',
                  ]);
                  if (!allowedMimeTypes.has(chosen.type)) {
                    toast.error(
                      language === 'hi' ? 'अमान्य फ़ाइल प्रकार' : 'Unsupported file type',
                      language === 'hi'
                        ? 'केवल PDF, JPG, PNG या WEBP फ़ाइल ही संलग्न करें।'
                        : 'Please attach a PDF, JPG, PNG, or WEBP file only.'
                    );
                    e.target.value = '';
                    setFile(null);
                    return;
                  }
                  if (chosen.size > 5 * 1024 * 1024) {
                    toast.error(
                      language === 'hi' ? 'फ़ाइल बहुत बड़ी है' : 'File too large',
                      language === 'hi'
                        ? 'अधिकतम अनुमन्य साइज 5 MB है।'
                        : 'Maximum attachment size is 5 MB.'
                    );
                    e.target.value = '';
                    setFile(null);
                    return;
                  }
                  const prepared = await compressImageForUpload(chosen);
                  if (prepared.size > 5 * 1024 * 1024) {
                    toast.error(
                      language === 'hi' ? 'फ़ाइल बहुत बड़ी है' : 'File too large',
                      language === 'hi'
                        ? 'अधिकतम अनुमन्य साइज 5 MB है।'
                        : 'Maximum attachment size is 5 MB.'
                    );
                    e.target.value = '';
                    setFile(null);
                    return;
                  }
                  setFile(prepared);
                  setRemoveExistingAttachment(false);
                }}
              />
              {file ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-emerald-700" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-800">{file.name}</p>
                      <p className="text-[10px] text-slate-500">
                        {Math.max(1, Math.round(file.size / 1024))} KB
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    aria-label="Remove selected file"
                    className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : editingNotice?.attachment_path && !removeExistingAttachment ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-[#0F2744]" />
                    <p className="truncate font-medium text-slate-700">
                      {editingNotice.attachment_name || 'Attached Order'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      {language === 'hi' ? 'बदलें' : 'Replace'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRemoveExistingAttachment(true)}
                      aria-label="Remove attachment"
                      className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-[#0F2744] hover:bg-slate-100/70"
                >
                  <Upload className="h-3.5 w-3.5 text-[#0F2744]" />
                  <span>
                    {language === 'hi'
                      ? 'PDF या फोटो चुनें (Max 5 MB)'
                      : 'Choose PDF or Image (Max 5 MB)'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0F2744]"
              />
              <span>
                {language === 'hi' ? 'शीर्ष बैनर पर पिन करें' : 'Pin to Top Banner'}
              </span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-red-700">
              <input
                type="checkbox"
                checked={isUrgent}
                onChange={(e) => setIsUrgent(e.target.checked)}
                className="h-4 w-4 rounded border-red-300 text-red-600"
              />
              <span>
                {language === 'hi' ? 'अति आवश्यक (URGENT) चिह्नित करें' : 'Mark as URGENT'}
              </span>
            </label>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={closeNoticeModal}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16365C] disabled:opacity-60"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {editingNotice
                  ? language === 'hi'
                    ? 'बदलाव सहेजें'
                    : 'Save Changes'
                  : language === 'hi'
                    ? 'प्रकाशित करें'
                    : 'Publish'}
              </span>
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !isDeleting && setDeleteTarget(null)}
        title={language === 'hi' ? 'मुख्यालय सूचना हटाएँ?' : 'Delete HQ Notice?'}
        maxWidthClass="max-w-md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50/70 p-3.5 text-xs text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <p className="font-semibold">
                  {deleteTarget.title_en}
                  {deleteTarget.title_hi !== deleteTarget.title_en
                    ? ` · ${deleteTarget.title_hi}`
                    : ''}
                </p>
                <p className="mt-1 text-red-700">
                  {language === 'hi'
                    ? 'यह आदेश पोर्टल और संबद्ध फ़ाइल से स्थायी रूप से हट जाएगा।'
                    : 'This circular and any attached file will be permanently removed from the portal.'}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {language === 'hi' ? 'रद्द करें' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {isDeleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{language === 'hi' ? 'हाँ, हटाएँ' : 'Yes, Delete'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
