'use client';

export interface AdminAuditEntryPayload {
  actionType: string;
  entityType:
    | 'UNIT'
    | 'GD_DESK'
    | 'ROUTING'
    | 'SEAT'
    | 'PROFILE'
    | 'NOTICE'
    | 'LEAVE_RULE'
    | 'BLACKOUT';
  entityId?: string | null;
  targetLabel?: string | null;
  details?: string | null;
}

/**
 * Persists one or more Super Admin audit trail entries via the server route
 * so unit, GD desk, and routing matrix modifications are immutably tracked.
 * Never throws so non-blocking audit failures cannot break admin workflows.
 */
export async function recordAdminAuditLogs(
  entries: AdminAuditEntryPayload[]
): Promise<boolean> {
  if (!entries.length) return true;
  try {
    const res = await fetch('/api/admin/audit-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries }),
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function recordAdminAuditLog(
  entry: AdminAuditEntryPayload
): Promise<boolean> {
  return recordAdminAuditLogs([entry]);
}
