import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { UserRole } from '@/types/database';

interface CreateUserBody {
  email: string;
  password: string;
  pno_number?: string | null;
  full_name: string;
  mobile?: string;
  cug_number?: string;
  rank_id?: string | null;
  unit_id?: string | null;
  duty_post_code?: string | null;
  duty_post_note?: string | null;
  role: UserRole;
  seat_id?: string | null;
  is_active?: boolean;
}

const VALID_ROLES: UserRole[] = ['SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

    const body = (await request.json().catch(() => null)) as Partial<CreateUserBody> | null;
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';
    const trimmedPno = (body.pno_number ?? '').trim().toUpperCase();
    const pnoNumber = trimmedPno ? trimmedPno : null;
    const fullName = (body.full_name ?? '').trim();
    const mobileDigits = (body.mobile ?? '').replace(/\D/g, '');
    const normalizedMobile =
      mobileDigits.length >= 10 ? mobileDigits.slice(-10) : null;
    const cugDigits = (body.cug_number ?? '').replace(/\D/g, '');
    const normalizedCug =
      cugDigits.length >= 10 ? cugDigits.slice(-10) : null;
    const role = body.role;

    if (!email || !EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { error: 'Please provide a valid email address.' },
        { status: 400 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Temporary password must be at least 6 characters.' },
        { status: 400 }
      );
    }

    if (!fullName || !role || !VALID_ROLES.includes(role)) {
      return NextResponse.json(
        { error: 'Full Name and valid Role are required.' },
        { status: 400 }
      );
    }

    const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    let isGazettedRank = false;
    if (body.rank_id) {
      const { data: rankRow } = await adminClient
        .from('ranks')
        .select('code, name_en, is_gazetted')
        .eq('id', body.rank_id)
        .maybeSingle();

      if (rankRow) {
        const typedRank = rankRow as {
          code?: string | null;
          name_en?: string | null;
          is_gazetted?: boolean | null;
        };
        isGazettedRank = Boolean(
          typedRank.is_gazetted ||
            ['SSP', 'ADDL_SP', 'ADDL. SP', 'ASP', 'CO', 'DYSP', 'DSP'].includes(
              (typedRank.code ?? '').trim().toUpperCase()
            ) ||
            /^(SSP|ADDL\.?\s*SP|ASP|CO|DY\.?\s*SP|DSP)\b/i.test(
              (typedRank.name_en ?? '').trim()
            )
        );
      }
    }

    const isPnoOptional = role === 'AUTHORITY' || isGazettedRank;
    if (!isPnoOptional && !pnoNumber) {
      return NextResponse.json(
        { error: 'PNO Number is required for non-gazetted staff.' },
        { status: 400 }
      );
    }

    if ((body.mobile ?? '').trim() && !normalizedMobile) {
      return NextResponse.json(
        { error: 'Mobile number must contain 10 digits.' },
        { status: 400 }
      );
    }

    const { data: createdAuth, error: createAuthError } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: fullName,
          pno_number: pnoNumber,
          mobile: normalizedMobile,
        },
      });

    if (createAuthError || !createdAuth.user) {
      return NextResponse.json(
        { error: createAuthError?.message || 'Failed to create auth user.' },
        { status: 400 }
      );
    }

    const newUserId = createdAuth.user.id;
    const seatIdToAssign = role === 'AUTHORITY' && body.seat_id ? body.seat_id : null;
    const rawDutyPostCode =
      typeof body.duty_post_code === 'string' && body.duty_post_code.trim()
        ? body.duty_post_code.trim()
        : null;
    const rawDutyPostNote =
      rawDutyPostCode && typeof body.duty_post_note === 'string' && body.duty_post_note.trim()
        ? body.duty_post_note.trim().slice(0, 120)
        : null;

    if (rawDutyPostCode) {
      const { data: postRow, error: postErr } = await adminClient
        .from('duty_posts')
        .select('code, is_active')
        .eq('code', rawDutyPostCode)
        .maybeSingle();

      if (postErr || !postRow || !(postRow as { is_active?: boolean }).is_active) {
        await adminClient.auth.admin.deleteUser(newUserId);
        return NextResponse.json(
          { error: `Invalid or inactive Work Profile: ${rawDutyPostCode}` },
          { status: 400 }
        );
      }
    }

    const { error: insertProfileError } = await adminClient
      .from('profiles')
      .insert({
        id: newUserId,
        pno_number: pnoNumber,
        full_name: fullName,
        mobile: normalizedMobile,
        cug_number: normalizedCug,
        rank_id: body.rank_id || null,
        unit_id: body.unit_id || null,
        duty_post_code: rawDutyPostCode,
        duty_post_note: rawDutyPostNote,
        duty_post_updated_at: rawDutyPostCode ? new Date().toISOString() : null,
        role,
        seat_id: seatIdToAssign,
        is_active: body.is_active ?? true,
      });

    if (insertProfileError) {
      await adminClient.auth.admin.deleteUser(newUserId);
      return NextResponse.json(
        { error: insertProfileError.message },
        { status: 400 }
      );
    }

    if (seatIdToAssign) {
      const { error: unlinkErr } = await adminClient
        .from('profiles')
        .update({ seat_id: null })
        .eq('seat_id', seatIdToAssign)
        .neq('id', newUserId);

      if (unlinkErr) {
        await adminClient.from('profiles').delete().eq('id', newUserId);
        await adminClient.auth.admin.deleteUser(newUserId);
        return NextResponse.json({ error: unlinkErr.message }, { status: 400 });
      }

      const { data: existingSeat } = await adminClient
        .from('seats')
        .select('current_officer_mobile')
        .eq('id', seatIdToAssign)
        .maybeSingle();

      const seatUpdate: {
        user_id: string;
        current_officer_name: string;
        current_officer_mobile?: string | null;
      } = {
        user_id: newUserId,
        current_officer_name: fullName,
      };

      if (!existingSeat?.current_officer_mobile && normalizedMobile) {
        seatUpdate.current_officer_mobile = normalizedMobile;
      }

      const { error: seatUpdateErr } = await adminClient
        .from('seats')
        .update(seatUpdate)
        .eq('id', seatIdToAssign);

      if (seatUpdateErr) {
        await adminClient.from('profiles').delete().eq('id', newUserId);
        await adminClient.auth.admin.deleteUser(newUserId);
        return NextResponse.json(
          { error: seatUpdateErr.message },
          { status: 400 }
        );
      }
    }

    if (rawDutyPostCode === 'SSI' && body.unit_id) {
      await adminClient.rpc('resync_unit_acting_ssi', {
        p_unit_id: body.unit_id,
      });
    }

    return NextResponse.json({ id: newUserId }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Unexpected server error.',
      },
      { status: 500 }
    );
  }
}
