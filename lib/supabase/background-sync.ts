'use client';

import { createClient } from '@/lib/supabase/client';

const CLIENT_MAINTENANCE_COOLDOWN_MS = 120_000;
let lastExpireSyncAt = 0;
let lastOverstaySyncAt = 0;

/**
 * Triggers non-blocking leave maintenance RPCs (`expire_unactioned_leaves` /
 * `flag_overstay_leaves`) throttled to at most once every 2 minutes per tab,
 * avoiding waterfall delays before initial dashboard/list renders.
 */
export function triggerBackgroundLeaveMaintenance(options: {
  expire?: boolean;
  overstay?: boolean;
  onChanged?: () => void;
}): void {
  const now = Date.now();
  const shouldExpire =
    Boolean(options.expire) && now - lastExpireSyncAt > CLIENT_MAINTENANCE_COOLDOWN_MS;
  const shouldOverstay =
    Boolean(options.overstay) && now - lastOverstaySyncAt > CLIENT_MAINTENANCE_COOLDOWN_MS;

  if (!shouldExpire && !shouldOverstay) return;

  const supabase = createClient();
  const tasks: Array<PromiseLike<{ data: unknown; error: unknown }>> = [];

  if (shouldExpire) {
    lastExpireSyncAt = now;
    tasks.push(supabase.rpc('expire_unactioned_leaves'));
  }
  if (shouldOverstay) {
    lastOverstaySyncAt = now;
    tasks.push(supabase.rpc('flag_overstay_leaves'));
  }

  void Promise.allSettled(tasks).then((results) => {
    const mutatedCount = results.reduce((sum, res) => {
      if (res.status === 'fulfilled' && !res.value.error && typeof res.value.data === 'number') {
        return sum + res.value.data;
      }
      return sum;
    }, 0);

    if (mutatedCount > 0 && options.onChanged) {
      options.onChanged();
    }
  });
}
