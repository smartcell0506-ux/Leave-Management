'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { triggerBackgroundLeaveMaintenance } from '@/lib/supabase/background-sync';
import { useToast } from '@/components/providers/ToastProvider';
import {
  fetchApplicantHistoryData,
  type SeatSummary,
} from '@/components/applicant/applicant-leave-utils';
import type { Language } from '@/lib/i18n/translations';
import type {
  ApprovalLog,
  LeaveApplication,
  LeaveRule,
  RoutingMatrix,
} from '@/types/database';

type SyncSource = 'initial' | 'manual' | 'realtime' | 'focus';

const FOCUS_SYNC_DEBOUNCE_MS = 5000;

export function useApplicantLeaveSync(params: {
  profileId: string | null;
  profileRankId: string | null;
  language: Language;
  loadErrorTitleEn: string;
  loadErrorTitleHi: string;
  onSyncApplications?: (applications: LeaveApplication[]) => void;
}) {
  const {
    profileId,
    profileRankId,
    language,
    loadErrorTitleEn,
    loadErrorTitleHi,
    onSyncApplications,
  } = params;
  const toast = useToast();

  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [logsByApp, setLogsByApp] = useState<Record<string, ApprovalLog[]>>({});
  const [seatsById, setSeatsById] = useState<Record<string, SeatSummary>>({});
  const [routingByUnitId, setRoutingByUnitId] = useState<
    Record<string, RoutingMatrix>
  >({});
  const [rules, setRules] = useState<LeaveRule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const languageRef = useRef(language);
  const onSyncRef = useRef(onSyncApplications);
  const errorEnRef = useRef(loadErrorTitleEn);
  const errorHiRef = useRef(loadErrorTitleHi);
  const lastSyncAtRef = useRef<number>(0);
  const lastChannelRetryAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    onSyncRef.current = onSyncApplications;
  }, [onSyncApplications]);

  useEffect(() => {
    errorEnRef.current = loadErrorTitleEn;
    errorHiRef.current = loadErrorTitleHi;
  }, [loadErrorTitleEn, loadErrorTitleHi]);

  const pendingSyncRef = useRef<SyncSource | null>(null);
  const syncNowRef = useRef<(source: SyncSource) => Promise<void>>(
    async () => undefined
  );

  const syncNow = useCallback(
    async (source: SyncSource) => {
      if (!profileId) return;
      if (inFlightRef.current) {
        if (source === 'manual' || !pendingSyncRef.current) {
          pendingSyncRef.current = source;
        }
        return;
      }

      if (source === 'focus') {
        lastSyncAtRef.current = Date.now();
      }
      inFlightRef.current = true;
      if (source === 'manual') {
        setIsRefreshing(true);
      }

      try {
        const res = await fetchApplicantHistoryData(profileId, profileRankId);
        lastSyncAtRef.current = Date.now();
        setLoadError(null);
        setApplications(res.applications);
        setLogsByApp(res.logsByApp);
        setSeatsById(res.seatsById);
        setRoutingByUnitId(res.routingByUnitId);
        setRules(res.rules);
        onSyncRef.current?.(res.applications);

        if (source === 'manual') {
          toast.success(
            languageRef.current === 'hi'
              ? 'स्टेटस अपडेट हो गया'
              : 'Status updated'
          );
        } else if (source === 'realtime') {
          toast.info(
            languageRef.current === 'hi'
              ? 'आपके अवकाश स्टेटस में नया अपडेट आया है'
              : 'Leave status updated'
          );
        }
      } catch (err) {
        if (source === 'initial' || source === 'manual') {
          const msg = err instanceof Error ? err.message : 'Unable to load records.';
          setLoadError(msg);
          toast.error(
            languageRef.current === 'hi' ? errorHiRef.current : errorEnRef.current,
            msg
          );
        }
      } finally {
        inFlightRef.current = false;
        setIsLoading(false);
        if (source === 'manual') {
          setIsRefreshing(false);
        }
        const queued = pendingSyncRef.current;
        if (queued) {
          pendingSyncRef.current = null;
          void syncNowRef.current(queued);
        }
      }
    },
    [profileId, profileRankId, toast]
  );

  useEffect(() => {
    syncNowRef.current = syncNow;
  }, [syncNow]);

  useEffect(() => {
    if (!profileId) return;
    let isMounted = true;
    inFlightRef.current = true;
    lastSyncAtRef.current = Date.now();

    fetchApplicantHistoryData(profileId, profileRankId)
      .then((res) => {
        if (!isMounted) return;
        lastSyncAtRef.current = Date.now();
        setLoadError(null);
        setApplications(res.applications);
        setLogsByApp(res.logsByApp);
        setSeatsById(res.seatsById);
        setRoutingByUnitId(res.routingByUnitId);
        setRules(res.rules);
        onSyncRef.current?.(res.applications);
        triggerBackgroundLeaveMaintenance({
          expire: true,
          overstay: true,
          escalate: true,
          onChanged: () => {
            if (isMounted) void syncNow('focus');
          },
        });
      })
      .catch((err) => {
        if (!isMounted) return;
        const msg = err instanceof Error ? err.message : 'Unable to load records.';
        setLoadError(msg);
        toast.error(
          languageRef.current === 'hi' ? errorHiRef.current : errorEnRef.current,
          msg
        );
      })
      .finally(() => {
        inFlightRef.current = false;
        if (isMounted) {
          setIsLoading(false);
          const queued = pendingSyncRef.current;
          if (queued) {
            pendingSyncRef.current = null;
            void syncNow(queued);
          }
        }
      });

    // Subscribe to Supabase Realtime postgres_changes on leave_applications for this user
    const supabase = createClient();
    const channel = supabase
      .channel(`applicant-leaves-live-${profileId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'leave_applications',
          filter: `applicant_id=eq.${profileId}`,
        },
        (payload) => {
          if (!isMounted) return;
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const nextStatus =
              (payload.new as { status?: string } | null)?.status ?? null;
            if (nextStatus === 'CANCELLED') {
              void syncNow('focus');
            } else {
              void syncNow('realtime');
            }
          } else if (payload.eventType === 'DELETE') {
            void syncNow('focus');
          }
        }
      )
      .subscribe((status) => {
        if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && isMounted) {
          const now = Date.now();
          if (
            document.visibilityState !== 'hidden' &&
            now - lastChannelRetryAtRef.current >= 15000
          ) {
            lastChannelRetryAtRef.current = now;
            void syncNow('focus');
          }
        }
      });

    function handleResumeSync() {
      if (!isMounted) return;
      if (document.visibilityState && document.visibilityState !== 'visible') {
        return;
      }
      if (inFlightRef.current) return;
      const now = Date.now();
      const elapsed = now - lastSyncAtRef.current;
      if (elapsed >= FOCUS_SYNC_DEBOUNCE_MS) {
        lastSyncAtRef.current = now;
        void syncNow('focus');
      }
    }

    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
      void supabase.removeChannel(channel);
    };
  }, [profileId, profileRankId, syncNow, toast]);

  const handleManualRefresh = useCallback(() => {
    void syncNow('manual');
  }, [syncNow]);

  return {
    applications,
    setApplications,
    logsByApp,
    seatsById,
    routingByUnitId,
    rules,
    isLoading,
    isRefreshing,
    loadError,
    handleManualRefresh,
  };
}
