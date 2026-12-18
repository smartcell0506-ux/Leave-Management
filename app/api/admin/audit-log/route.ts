import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { makeAdminClient } from '@/lib/unit-duties-server';

interface AuditEntryInput {
  actionType?: unknown;
  entityType?: unknown;
  entityId?: unknown;
  targetLabel?: unknown;
  details?: unknown;
}

const ALLOWED_CLIENT_ENTITY_TYPES = new Set([
  'UNIT',
  'GD_DESK',
  'ROUTING',
  'SEAT',
  'PROFILE',
  'NOTICE',
  'LEAVE_RULE',
  'BLACKOUT',
]);

function cleanText(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 3)}...` : trimmed;
}

export async function POST(request: Request) {
  try {
    const serverSupabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await serverSupabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.' },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    const { data: callerData } = await adminClient
      .from('profiles')
      .select('id, role, is_active, full_name, pno_number')
      .eq('id', user.id)
      .maybeSingle();

    const caller = callerData as {
      id: string;
      role: string;
      is_active: boolean;
      full_name: string;
      pno_number: string | null;
    } | null;

    if (!caller || !caller.is_active || caller.role !== 'SUPER_ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const rawEntries: AuditEntryInput[] = Array.isArray(
      (rawBody as { entries?: unknown }).entries
    )
      ? ((rawBody as { entries: AuditEntryInput[] }).entries).slice(0, 100)
      : [rawBody as AuditEntryInput];

    const actorName = caller.pno_number
      ? `${caller.full_name} (${caller.pno_number})`
      : caller.full_name || 'Super Admin';

    const rowsToInsert = rawEntries
      .map((entry) => {
        const actionType = cleanText(entry.actionType, 80)?.toUpperCase();
        const entityType = cleanText(entry.entityType, 60)?.toUpperCase();
        if (!actionType || !entityType || !ALLOWED_CLIENT_ENTITY_TYPES.has(entityType)) {
          return null;
        }
        return {
          actor_id: caller.id,
          actor_name: actorName,
          action_type: actionType,
          entity_type: entityType,
          entity_id: cleanText(entry.entityId, 120),
          target_label: cleanText(entry.targetLabel, 240),
          details: cleanText(entry.details, 600),
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    if (rowsToInsert.length === 0) {
      return NextResponse.json(
        { error: 'No valid audit log entries provided.' },
        { status: 400 }
      );
    }

    const { error: insertErr } = await adminClient
      .from('admin_audit_logs')
      .insert(rowsToInsert);

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 400 });
    }

    return NextResponse.json({ inserted: rowsToInsert.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to write audit log.' },
      { status: 500 }
    );
  }
}
