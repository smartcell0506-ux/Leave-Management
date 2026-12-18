import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

    const { data: callerProfile } = await serverSupabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (
      !callerProfile ||
      !callerProfile.is_active ||
      callerProfile.role !== 'SUPER_ADMIN'
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        {
          code: 'SERVICE_ROLE_MISSING',
          error:
            'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
        },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      user_id?: string;
      new_password?: string;
    } | null;

    if (!body) {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const targetUserId = (body.user_id ?? '').trim();
    const newPassword = body.new_password ?? '';

    if (!UUID_REGEX.test(targetUserId)) {
      return NextResponse.json(
        { error: 'Invalid target user ID.' },
        { status: 400 }
      );
    }

    if (newPassword.length < 6) {
      return NextResponse.json(
        { error: 'New password must be at least 6 characters.' },
        { status: 400 }
      );
    }

    const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const { error: updateError } =
      await adminClient.auth.admin.updateUserById(targetUserId, {
        password: newPassword,
      });

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 400 }
      );
    }

    const [{ data: actorProf }, { data: targetProf }] = await Promise.all([
      adminClient
        .from('profiles')
        .select('full_name, pno_number')
        .eq('id', user.id)
        .maybeSingle(),
      adminClient
        .from('profiles')
        .select('full_name, pno_number')
        .eq('id', targetUserId)
        .maybeSingle(),
    ]);

    await adminClient.from('admin_audit_logs').insert({
      actor_id: user.id,
      actor_name: actorProf
        ? `${actorProf.full_name}${actorProf.pno_number ? ` (${actorProf.pno_number})` : ''}`
        : 'Super Admin',
      action_type: 'PASSWORD_RESET',
      entity_type: 'PROFILE',
      entity_id: targetUserId,
      target_label: targetProf
        ? `${targetProf.full_name}${targetProf.pno_number ? ` (${targetProf.pno_number})` : ''}`
        : targetUserId,
      details: 'Password updated by Super Admin',
    });

    const resolvedAtIso = new Date().toISOString();
    let resolvedTicketsCount = 0;

    const { data: resolvedByProfile } = await adminClient
      .from('password_reset_requests')
      .update({
        status: 'RESOLVED',
        resolved_by: user.id,
        resolved_at: resolvedAtIso,
      })
      .eq('profile_id', targetUserId)
      .eq('status', 'OPEN')
      .select('id');

    resolvedTicketsCount += (resolvedByProfile ?? []).length;

    const targetPno = targetProf?.pno_number?.trim();
    if (targetPno) {
      const { data: resolvedByPno } = await adminClient
        .from('password_reset_requests')
        .update({
          status: 'RESOLVED',
          resolved_by: user.id,
          resolved_at: resolvedAtIso,
          profile_id: targetUserId,
        })
        .is('profile_id', null)
        .ilike('pno_number', targetPno)
        .eq('status', 'OPEN')
        .select('id');

      resolvedTicketsCount += (resolvedByPno ?? []).length;
    }

    return NextResponse.json({ success: true, resolvedTicketsCount });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Unexpected server error.',
      },
      { status: 500 }
    );
  }
}
