'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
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

  const languageRef = useRef(language);
  const onSyncRef = useRef(onSyncApplications);
  const errorEnRef = useRef(loadErrorTitleEn);
  const errorHiRef = useRef(loadErrorTitleHi);
  const lastSyncAtRef = useRef<number>(0);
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

  const syncNow = useCallback(
    async (source: SyncSource) => {
      if (!profileId) return;
      if (inFlightRef.current && source !== 'manual') return;

      inFlightRef.current = true;
      if (source === 'manual') {
        setIsRefreshing(true);
      }

      try {
        const res = await fetchApplicantHistoryData(profileId, profileRankId);
        lastSyncAtRef.current = Date.now();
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
              : 'Status updated / स्टेटस अपडेट हो गया'
          );
        } else if (source === 'realtime') {
          toast.info(
            languageRef.current === 'hi'
              ? 'आपके अवकाश स्टेटस में नया अपडेट आया है (Leave status updated)'
              : 'आपके अवकाश स्टेटस में नया अपडेट आया है (Leave status updated)'
          );
        }
      } catch (err) {
        if (source === 'initial' || source === 'manual') {
          toast.error(
            languageRef.current === 'hi' ? errorHiRef.current : errorEnRef.current,
            err instanceof Error ? err.message : undefined
          );
        }
      } finally {
        inFlightRef.current = false;
        setIsLoading(false);
        if (source === 'manual') {
          setIsRefreshing(false);
        }
      }
    },
    [profileId, profileRankId, toast]
  );

  useEffect(() => {
    if (!profileId) return;
    let isMounted = true;
    inFlightRef.current = true;

    fetchApplicantHistoryData(profileId, profileRankId)
      .then((res) => {
        if (!isMounted) return;
        lastSyncAtRef.current = Date.now();
        setApplications(res.applications);
        setLogsByApp(res.logsByApp);
        setSeatsById(res.seatsById);
        setRoutingByUnitId(res.routingByUnitId);
        setRules(res.rules);
        onSyncRef.current?.(res.applications);
      })
      .catch((err) => {
        if (!isMounted) return;
        toast.error(
          languageRef.current === 'hi' ? errorHiRef.current : errorEnRef.current,
          err instanceof Error ? err.message : undefined
        );
      })
      .finally(() => {
        inFlightRef.current = false;
        if (isMounted) setIsLoading(false);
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
      .subscribe();

    function handleResumeSync() {
      if (!isMounted) return;
      if (document.visibilityState && document.visibilityState !== 'visible') {
        return;
      }
      const elapsed = Date.now() - lastSyncAtRef.current;
      if (elapsed >= FOCUS_SYNC_DEBOUNCE_MS) {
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
    handleManualRefresh,
  };
}
