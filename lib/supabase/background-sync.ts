'use client';

import { createClient } from '@/lib/supabase/client';

const CLIENT_MAINTENANCE_COOLDOWN_MS = 120_000;
let lastExpireSyncAt = 0;
let lastOverstaySyncAt = 0;
let lastEscalateSyncAt = 0;
let inFlightBackgroundSync: Promise<boolean> | null = null;

export interface SlaSyncResponse {
  skipped: boolean;
  expired_count: number;
  escalated_count: number;
  overstay_count: number;
  mutated: boolean;
  executed_at: string;
}

async function runFallbackRpcMaintenance(
  runExpire: boolean,
  runOverstay: boolean
): Promise<boolean> {
  if (!runExpire && !runOverstay) return false;

  const supabase = createClient();
  const tasks: Array<PromiseLike<{ data: unknown; error: unknown }>> = [];
  if (runExpire) tasks.push(supabase.rpc('expire_unactioned_leaves'));
  if (runOverstay) tasks.push(supabase.rpc('flag_overstay_leaves'));

  const results = await Promise.allSettled(tasks);
  const mutatedCount = results.reduce((sum, res) => {
    if (res.status === 'fulfilled' && !res.value.error && typeof res.value.data === 'number') {
      return sum + res.value.data;
    }
    return sum;
  }, 0);

  return mutatedCount > 0;
}

/**
 * Forces an immediate server-side SLA & expiry sync (`expire_unactioned_leaves`,
 * `escalate_overdue_leaves`, `flag_overstay_leaves`) for authorized executives.
 */
export async function runForcedSlaSync(): Promise<SlaSyncResponse> {
  const response = await fetch('/api/sla/sync?force=1', {
    method: 'POST',
    cache: 'no-store',
  });

  const payload = (await response.json().catch(() => ({}))) as Partial<SlaSyncResponse> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload.error || 'Failed to run SLA & expiry sync');
  }

  const now = Date.now();
  lastExpireSyncAt = now;
  lastOverstaySyncAt = now;
  lastEscalateSyncAt = now;

  return {
    skipped: Boolean(payload.skipped),
    expired_count: typeof payload.expired_count === 'number' ? payload.expired_count : 0,
    escalated_count: typeof payload.escalated_count === 'number' ? payload.escalated_count : 0,
    overstay_count: typeof payload.overstay_count === 'number' ? payload.overstay_count : 0,
    mutated: Boolean(payload.mutated),
    executed_at: payload.executed_at || new Date(now).toISOString(),
  };
}

/**
 * Triggers non-blocking leave maintenance (`expire_unactioned_leaves`,
 * `escalate_overdue_leaves`, `flag_overstay_leaves`) via `/api/sla/sync`,
 * throttled to at most once every 2 minutes per tab so initial renders never wait.
 */
export function triggerBackgroundLeaveMaintenance(options: {
  expire?: boolean;
  overstay?: boolean;
  escalate?: boolean;
  onChanged?: () => void;
}): void {
  const now = Date.now();
  const shouldExpire =
    Boolean(options.expire) && now - lastExpireSyncAt > CLIENT_MAINTENANCE_COOLDOWN_MS;
  const shouldOverstay =
    Boolean(options.overstay) && now - lastOverstaySyncAt > CLIENT_MAINTENANCE_COOLDOWN_MS;
  const shouldEscalate =
    Boolean(options.escalate) && now - lastEscalateSyncAt > CLIENT_MAINTENANCE_COOLDOWN_MS;

  if (!shouldExpire && !shouldOverstay && !shouldEscalate) return;

  if (shouldExpire) lastExpireSyncAt = now;
  if (shouldOverstay) lastOverstaySyncAt = now;
  if (shouldEscalate) lastEscalateSyncAt = now;

  if (!inFlightBackgroundSync) {
    inFlightBackgroundSync = (async () => {
      try {
        const response = await fetch('/api/sla/sync', {
          method: 'POST',
          cache: 'no-store',
        });

        if (response.ok) {
          const payload = (await response.json().catch(() => ({}))) as Partial<SlaSyncResponse>;
          const stamp = Date.now();
          lastExpireSyncAt = stamp;
          lastOverstaySyncAt = stamp;
          lastEscalateSyncAt = stamp;
          return Boolean(payload.mutated);
        }
      } catch {
        // Fall through to client RPC fallback for expire/overstay when needed.
      }

      return runFallbackRpcMaintenance(shouldExpire, shouldOverstay);
    })().finally(() => {
      inFlightBackgroundSync = null;
    });
  }

  void inFlightBackgroundSync.then((mutated) => {
    if (mutated && options.onChanged) {
      options.onChanged();
    }
  });
}
