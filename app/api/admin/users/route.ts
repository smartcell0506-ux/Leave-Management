import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { UserRole } from '@/types/database';

interface CreatePersonnelBody {
  pno_number?: string | null;
  full_name: string;
  mobile: string;
  email?: string;
  password: string;
  rank_id: string | null;
  unit_id: string | null;
  role: UserRole;
  seat_id: string | null;
  is_active: boolean;
}

const VALID_ROLES: UserRole[] = ['SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT'];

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
            'SUPABASE_SERVICE_ROLE_KEY is not configured in .env.local. Add it on the server to create new personnel accounts.',
        },
        { status: 503 }
      );
    }

    const body = (await request.json()) as Partial<CreatePersonnelBody>;
    const trimmedPno = (body.pno_number ?? '').trim().toUpperCase();
    const pnoNumber = trimmedPno ? trimmedPno : null;
    const fullName = (body.full_name ?? '').trim();
    const mobileDigits = (body.mobile ?? '').replace(/\D/g, '');
    const normalizedMobile =
      mobileDigits.length >= 10 ? mobileDigits.slice(-10) : '';
    const password = body.password ?? '';
    const role = body.role;

    if (!fullName || !normalizedMobile || !password || !role) {
      return NextResponse.json(
        { error: 'Full Name, 10-digit Mobile, Role, and Password are required.' },
        { status: 400 }
      );
    }

    if (role !== 'AUTHORITY' && !pnoNumber) {
      return NextResponse.json(
        { error: 'PNO Number is required for non-gazetted staff.' },
        { status: 400 }
      );
    }

    if (!VALID_ROLES.includes(role)) {
      return NextResponse.json({ error: 'Invalid role selected.' }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Password must be at least 6 characters.' },
        { status: 400 }
      );
    }

    const cleanSlug = (pnoNumber ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const emailToUse =
      (body.email ?? '').trim() ||
      `${cleanSlug || normalizedMobile}@leave.ayodhyapolice.in`;

    const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const { data: createdAuth, error: createAuthError } =
      await adminClient.auth.admin.createUser({
        email: emailToUse,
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

    const { error: insertProfileError } = await adminClient
      .from('profiles')
      .insert({
        id: newUserId,
        pno_number: pnoNumber,
        full_name: fullName,
        mobile: normalizedMobile,
        rank_id: body.rank_id || null,
        unit_id: body.unit_id || null,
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
      await adminClient
        .from('seats')
        .update({
          user_id: newUserId,
          current_officer_name: fullName,
          current_officer_mobile: normalizedMobile,
        })
        .eq('id', seatIdToAssign);
    }

    return NextResponse.json({ id: newUserId }, { status: 201 });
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
