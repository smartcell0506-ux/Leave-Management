import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_ACTIONS = new Set([
  'APPROVE',
  'RECOMMEND',
  'NOT_RECOMMEND',
  'NOT_RECOMMENDED',
  'REJECT',
]);

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json(
        { error: 'Invalid leave application ID.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as {
      action?: unknown;
      days?: unknown;
      remarks?: unknown;
    } | null;

    const action =
      typeof body?.action === 'string' ? body.action.trim().toUpperCase() : '';
    const days =
      typeof body?.days === 'number'
        ? body.days
        : typeof body?.days === 'string' && body.days.trim() !== ''
          ? Number(body.days)
          : NaN;
    const trimmedRemarks =
      typeof body?.remarks === 'string' ? body.remarks.trim() : '';

    if (!ALLOWED_ACTIONS.has(action)) {
      return NextResponse.json(
        { error: `Invalid leave action: ${action || 'missing'}` },
        { status: 400 }
      );
    }

    if (!Number.isInteger(days) || days < 1) {
      return NextResponse.json(
        { error: 'Recommended/approved days must be a positive whole number.' },
        { status: 400 }
      );
    }

    if (
      (action === 'NOT_RECOMMEND' ||
        action === 'NOT_RECOMMENDED' ||
        action === 'REJECT') &&
      !trimmedRemarks
    ) {
      return NextResponse.json(
        {
          error:
            'Remarks are mandatory when choosing Not Recommended or Reject.',
        },
        { status: 400 }
      );
    }

    await supabase.rpc('expire_unactioned_leaves');

    const { data, error } = await supabase.rpc('process_leave_action', {
      p_application_id: id,
      p_action: action,
      p_days: days,
      p_remarks: trimmedRemarks || null,
    });

    if (error) {
      const msg = error.message || 'Failed to process leave action';
      const status = /^unauthorized$/i.test(msg)
        ? 401
        : /unauthorized|forbidden|self-approval|only active authority|not currently assigned/i.test(
              msg
            )
          ? 403
          : /leave application not found/i.test(msg)
            ? 404
            : /no longer pending/i.test(msg)
              ? 409
              : 400;
      return NextResponse.json({ error: msg }, { status });
    }

    return NextResponse.json({ application: data });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Unexpected server error.',
      },
      { status: 500 }
    );
  }
}
