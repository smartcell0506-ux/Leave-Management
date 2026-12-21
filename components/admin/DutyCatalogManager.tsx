'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  Edit2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useLanguage } from '@/components/providers/LanguageProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { TableSkeleton } from '@/components/ui/TableSkeleton';
import { getDutyToneLight } from '@/lib/duty-badges';
import {
  DUTY_POST_SCOPE_OPTIONS,
  getDutyPostScopeLabel,
} from '@/lib/unit-types';
import type {
  DutyBadgeTone,
  DutyPost,
  DutyPostScope,
  ExternalDutyType,
} from '@/types/database';

const TONE_OPTIONS: Array<{ value: DutyBadgeTone; en: string; hi: string }> = [
  { value: 'amber', en: 'Amber (RJB)', hi: 'पीला-अंबर (RJB)' },
  { value: 'orange', en: 'Orange (Yellow Zone)', hi: 'नारंगी (Yellow Zone)' },
  { value: 'rose', en: 'Red / Rose', hi: 'लाल (Red)' },
  { value: 'violet', en: 'Violet (VVIP)', hi: 'बैंगनी (VVIP)' },
  { value: 'sky', en: 'Blue / Sky (Court)', hi: 'नीला (Court)' },
  { value: 'indigo', en: 'Indigo', hi: 'गहरा नीला (Indigo)' },
  { value: 'emerald', en: 'Green (Emerald)', hi: 'हरा (Green)' },
  { value: 'slate', en: 'Grey (Slate)', hi: 'स्लेटी (Grey)' },
];

async function fetchDutyCatalogData(): Promise<{
  dutyPosts: DutyPost[];
  externalDutyTypes: ExternalDutyType[];
}> {
  const res = await fetch('/api/duty-catalog?includeInactive=1', {
    cache: 'no-store',
  });
  const json = (await res.json()) as {
    dutyPosts?: DutyPost[];
    externalDutyTypes?: ExternalDutyType[];
    error?: string;
  };
  if (!res.ok) throw new Error(json.error || 'Unable to load duty catalog');
  return {
    dutyPosts: json.dutyPosts ?? [],
    externalDutyTypes: json.externalDutyTypes ?? [],
  };
}

export function DutyCatalogManager() {
  const { language } = useLanguage();
  const toast = useToast();

  const [dutyPosts, setDutyPosts] = useState<DutyPost[]>([]);
  const [dutyTypes, setDutyTypes] = useState<ExternalDutyType[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [togglingCode, setTogglingCode] = useState<string | null>(null);

  const [modalKind, setModalKind] = useState<
    'DUTY_POST' | 'EXTERNAL_DUTY_TYPE' | null
  >(null);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [nameEn, setNameEn] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [shortLabel, setShortLabel] = useState('');
  const [sortOrder, setSortOrder] = useState<number>(100);
  const [isStationDesk, setIsStationDesk] = useState(true);
  const [unitScope, setUnitScope] = useState<DutyPostScope>('ALL');
  const [badgeTone, setBadgeTone] = useState<DutyBadgeTone>('indigo');
  const [showTvCol, setShowTvCol] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const loadCatalog = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchDutyCatalogData();
      setDutyPosts(res.dutyPosts);
      setDutyTypes(res.externalDutyTypes);
    } catch (err) {
      toast.error(
        'Catalog load failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    fetchDutyCatalogData()
      .then((res) => {
        if (cancelled) return;
        setDutyPosts(res.dutyPosts);
        setDutyTypes(res.externalDutyTypes);
      })
      .catch((err) => {
        if (cancelled) return;
        toast.error(
          'Catalog load failed',
          err instanceof Error ? err.message : 'Please try again.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  function openAddModal(kind: 'DUTY_POST' | 'EXTERNAL_DUTY_TYPE') {
    setModalKind(kind);
    setEditingCode(null);
    setNameEn('');
    setNameHi('');
    setShortLabel('');
    setSortOrder(200);
    setIsStationDesk(true);
    setUnitScope('ALL');
    setBadgeTone('rose');
    setShowTvCol(false);
  }

  function openEditPost(post: DutyPost) {
    setModalKind('DUTY_POST');
    setEditingCode(post.code);
    setNameEn(post.name_en);
    setNameHi(post.name_hi);
    setShortLabel(post.short_label);
    setSortOrder(post.sort_order ?? 100);
    setIsStationDesk(post.is_station_desk);
    setUnitScope(post.unit_scope ?? 'ALL');
  }

  function openEditType(t: ExternalDutyType) {
    setModalKind('EXTERNAL_DUTY_TYPE');
    setEditingCode(t.code);
    setNameEn(t.name_en);
    setNameHi(t.name_hi);
    setShortLabel(t.short_label);
    setSortOrder(t.sort_order ?? 100);
    setBadgeTone(t.badge_tone);
    setShowTvCol(t.show_dedicated_tv_col);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!modalKind || !nameEn.trim()) return;

    setIsSaving(true);
    try {
      const method = editingCode ? 'PATCH' : 'POST';
      const payload =
        modalKind === 'DUTY_POST'
          ? {
              kind: 'DUTY_POST',
              code: editingCode ?? undefined,
              name_en: nameEn.trim(),
              name_hi: nameHi.trim() || nameEn.trim(),
              short_label: shortLabel.trim() || nameEn.trim().slice(0, 10),
              sort_order: Number.isFinite(sortOrder) ? sortOrder : 100,
              is_station_desk: isStationDesk,
              unit_scope: unitScope,
            }
          : {
              kind: 'EXTERNAL_DUTY_TYPE',
              code: editingCode ?? undefined,
              name_en: nameEn.trim(),
              name_hi: nameHi.trim() || nameEn.trim(),
              short_label: shortLabel.trim() || nameEn.trim().slice(0, 10),
              sort_order: Number.isFinite(sortOrder) ? sortOrder : 100,
              badge_tone: badgeTone,
              show_dedicated_tv_col: showTvCol,
            };

      const res = await fetch('/api/duty-catalog', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to save catalog item');

      toast.success(
        editingCode
          ? language === 'hi'
            ? 'संपादित किया गया'
            : 'Updated'
          : language === 'hi'
            ? 'नया विकल्प जोड़ा गया'
            : 'Added',
        nameEn.trim()
      );
      setModalKind(null);
      await loadCatalog();
    } catch (err) {
      toast.error(
        'Save failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleToggleActive(
    kind: 'DUTY_POST' | 'EXTERNAL_DUTY_TYPE',
    code: string,
    currentActive: boolean
  ) {
    setTogglingCode(`${kind}:${code}`);
    try {
      const res = await fetch('/api/duty-catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          code,
          is_active: !currentActive,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to update status');
      await loadCatalog();
    } catch (err) {
      toast.error(
        'Toggle failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setTogglingCode(null);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#0F2744]">
            {language === 'hi'
              ? 'वर्क प्रोफ़ाइल (कार्य-पद) एवं बाहरी ड्यूटी मास्टर सूची'
              : 'Work Profiles (Duty Posts) & Out-Duty Master'}
          </h2>
          <p className="text-xs text-slate-500">
            {language === 'hi'
              ? 'थाना, पुलिस लाइन अनुभाग, मुंशी, प्रभारी व बल बोर्ड में उपयोग होने वाले पद व बाहरी ड्यूटी।'
              : 'Used across Thanas, Reserve Police Lines sections, User Profiles & Force Boards.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCatalog()}
          disabled={isLoading}
          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:h-9 sm:min-h-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>{language === 'hi' ? 'रिफ्रेश' : 'Refresh'}</span>
        </button>
      </div>

      {isLoading ? (
        <TableSkeleton rows={4} columns={3} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Station Duty Posts */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-[#0F2744]" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F2744]">
                  {language === 'hi'
                    ? `वर्क प्रोफ़ाइल / कार्य-पद (${dutyPosts.length})`
                    : `Work Profiles / Posts (${dutyPosts.length})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => openAddModal('DUTY_POST')}
                className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-lg bg-[#0F2744] px-2.5 text-[11px] font-semibold text-white sm:h-8 sm:min-h-0"
              >
                <Plus className="h-3 w-3" />
                {language === 'hi' ? 'नया पद' : 'Add Post'}
              </button>
            </div>

            {dutyPosts.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                {language === 'hi' ? 'कोई कार्य-पद उपलब्ध नहीं है।' : 'No duty posts configured.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white">
                {dutyPosts.map((post) => (
                  <div
                    key={post.code}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#0F2744]">
                          {language === 'hi' ? post.name_hi : post.name_en}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                          {post.short_label}
                        </span>
                        {post.is_station_desk && (
                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {language === 'hi' ? 'डेस्क / अनुभाग' : 'Desk / Office'}
                          </span>
                        )}
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {getDutyPostScopeLabel(post.unit_scope, language)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {post.name_en} · <span className="font-mono">{post.code}</span> · #{post.sort_order}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditPost(post)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                        title={language === 'hi' ? 'संपादित करें' : 'Edit'}
                      >
                        <Edit2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={togglingCode === `DUTY_POST:${post.code}`}
                        onClick={() =>
                          void handleToggleActive('DUTY_POST', post.code, post.is_active)
                        }
                        className={`inline-flex h-7 items-center rounded-full px-2.5 text-[10px] font-bold whitespace-nowrap ${
                          post.is_active
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {post.is_active
                          ? language === 'hi'
                            ? 'सक्रिय'
                            : 'Active'
                          : language === 'hi'
                            ? 'निष्क्रिय'
                            : 'Inactive'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* External Out-Duty Types */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-amber-700" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F2744]">
                  {language === 'hi'
                    ? `बाहरी ड्यूटी प्रकार (${dutyTypes.length})`
                    : `External Duty Types (${dutyTypes.length})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => openAddModal('EXTERNAL_DUTY_TYPE')}
                className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-lg bg-[#0F2744] px-2.5 text-[11px] font-semibold text-white sm:h-8 sm:min-h-0"
              >
                <Plus className="h-3 w-3" />
                {language === 'hi' ? 'नई ड्यूटी' : 'Add Duty Type'}
              </button>
            </div>

            {dutyTypes.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                {language === 'hi'
                  ? 'कोई बाहरी ड्यूटी प्रकार उपलब्ध नहीं है।'
                  : 'No external duty types configured.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white">
                {dutyTypes.map((dt) => (
                  <div
                    key={dt.code}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${getDutyToneLight(
                            dt.badge_tone
                          )}`}
                        >
                          {language === 'hi' ? dt.name_hi : dt.name_en}
                        </span>
                        {dt.show_dedicated_tv_col && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            {language === 'hi' ? 'अलग कॉलम' : 'Board Col'}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {dt.name_en} · <span className="font-mono">{dt.code}</span> · #{dt.sort_order}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditType(dt)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                        title={language === 'hi' ? 'संपादित करें' : 'Edit'}
                      >
                        <Edit2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={togglingCode === `EXTERNAL_DUTY_TYPE:${dt.code}`}
                        onClick={() =>
                          void handleToggleActive(
                            'EXTERNAL_DUTY_TYPE',
                            dt.code,
                            dt.is_active
                          )
                        }
                        className={`inline-flex h-7 items-center rounded-full px-2.5 text-[10px] font-bold whitespace-nowrap ${
                          dt.is_active
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {dt.is_active
                          ? language === 'hi'
                            ? 'सक्रिय'
                            : 'Active'
                          : language === 'hi'
                            ? 'निष्क्रिय'
                            : 'Inactive'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={modalKind !== null}
        onClose={() => {
          if (!isSaving) setModalKind(null);
        }}
        title={
          editingCode
            ? modalKind === 'DUTY_POST'
              ? language === 'hi'
                ? 'वर्क प्रोफ़ाइल / कार्य-पद संपादित करें'
                : 'Edit Work Profile / Duty Post'
              : language === 'hi'
                ? 'बाहरी ड्यूटी प्रकार संपादित करें'
                : 'Edit External Duty Type'
            : modalKind === 'DUTY_POST'
              ? language === 'hi'
                ? 'नया वर्क प्रोफ़ाइल / पद जोड़ें'
                : 'Add New Work Profile / Duty Post'
              : language === 'hi'
                ? 'नया बाहरी ड्यूटी प्रकार जोड़ें'
                : 'Add New External Duty Type'
        }
      >
        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'अंग्रेज़ी नाम *' : 'English Name *'}
            </label>
            <input
              type="text"
              required
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700">
              {language === 'hi' ? 'हिन्दी नाम' : 'Hindi Name'}
            </label>
            <input
              type="text"
              value={nameHi}
              onChange={(e) => setNameHi(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'छोटा बैज नाम' : 'Short Badge Label'}
              </label>
              <input
                type="text"
                maxLength={14}
                value={shortLabel}
                onChange={(e) => setShortLabel(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">
                {language === 'hi' ? 'क्रम संख्या' : 'Sort Order'}
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value) || 100)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {modalKind === 'EXTERNAL_DUTY_TYPE' ? (
            <>
              <div>
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'बैज रंग' : 'Badge Color'}
                </label>
                <select
                  value={badgeTone}
                  onChange={(e) => setBadgeTone(e.target.value as DutyBadgeTone)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {TONE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {language === 'hi' ? t.hi : t.en}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={showTvCol}
                  onChange={(e) => setShowTvCol(e.target.checked)}
                />
                {language === 'hi'
                  ? 'बल एवं ड्यूटी बोर्ड पर अलग कॉलम में दिखाएँ'
                  : 'Show as dedicated column on Force Strength Board'}
              </label>
            </>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">
                  {language === 'hi' ? 'लागू इकाई प्रकार (Unit Scope)' : 'Applicable Unit Scope'}
                </label>
                <select
                  value={unitScope}
                  onChange={(e) => setUnitScope(e.target.value as DutyPostScope)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {DUTY_POST_SCOPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {language === 'hi' ? opt.hi : opt.en}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isStationDesk}
                  onChange={(e) => setIsStationDesk(e.target.checked)}
                />
                {language === 'hi'
                  ? 'कार्यालय / अनुभाग डेस्क पद है (फोर्स बोर्ड पर गिनती दिखती है)'
                  : 'Desk / Office Section Role (counted on Force Board)'}
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalKind(null)}
              disabled={isSaving}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white"
            >
              {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <CheckCircle2 className="h-3.5 w-3.5" />
              {language === 'hi' ? 'सेव करें' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
