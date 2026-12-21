import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { makeAdminClient } from '@/lib/unit-duties-server';
import {
  PROTECTED_WORK_PROFILE_CODES,
  isDutyPostAllowedForUnit,
} from '@/lib/unit-types';
import type { DutyPost, UnitType } from '@/types/database';

/**
 * Allows an active logged-in user to update their non-command Work Profile / section
 * (for example, Reserve Police Lines' Cash Office, Armoury, Store, Canteen, etc.)
 * directly from their User Profile page (/applicant/profile).
 * Protected command/acting posts (SHO, SSI, GD Office) require Munshi/Authority/Admin.
 */
export async function PATCH(request: Request) {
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

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const body = rawBody as {
      dutyPostCode?: string | null;
      dutyPostNote?: string | null;
    };

    const nextCode =
      typeof body.dutyPostCode === 'string' && body.dutyPostCode.trim()
        ? body.dutyPostCode.trim()
        : null;
    const nextNote =
      nextCode && typeof body.dutyPostNote === 'string' && body.dutyPostNote.trim()
        ? body.dutyPostNote.trim().slice(0, 120)
        : null;

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);

    const { data: profileRow, error: profileErr } = await adminClient
      .from('profiles')
      .select(
        'id, role, is_active, unit_id, duty_post_code, unit:units!profiles_unit_id_fkey(id, unit_type)'
      )
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr || !profileRow) {
      return NextResponse.json({ error: 'Profile not found.' }, { status: 404 });
    }

    const typedProfile = profileRow as unknown as {
      id: string;
      role: string;
      is_active: boolean;
      unit_id: string | null;
      duty_post_code: string | null;
      unit?: { id: string; unit_type: UnitType } | { id: string; unit_type: UnitType }[] | null;
    };

    if (!typedProfile.is_active) {
      return NextResponse.json({ error: 'Account is inactive.' }, { status: 403 });
    }

    const unitObj = Array.isArray(typedProfile.unit)
      ? typedProfile.unit[0]
      : typedProfile.unit;
    const unitType = unitObj?.unit_type ?? null;

    if (typedProfile.role === 'APPLICANT') {
      if (
        typedProfile.duty_post_code &&
        PROTECTED_WORK_PROFILE_CODES.has(typedProfile.duty_post_code)
      ) {
        return NextResponse.json(
          {
            error:
              'Assigned command/GD posts (SHO, SSI, GD Office) can only be changed by your Unit Incharge, Munshi, or Super Admin.',
          },
          { status: 403 }
        );
      }
      if (nextCode && PROTECTED_WORK_PROFILE_CODES.has(nextCode)) {
        return NextResponse.json(
          {
            error:
              'Protected command/GD posts (SHO, SSI, GD Office) can only be assigned by your Unit Incharge, Munshi, or Super Admin.',
          },
          { status: 403 }
        );
      }
    }

    let postRow: DutyPost | null = null;
    if (nextCode) {
      const { data: postData, error: postErr } = await adminClient
        .from('duty_posts')
        .select('*')
        .eq('code', nextCode)
        .maybeSingle();

      if (postErr || !postData || !(postData as DutyPost).is_active) {
        return NextResponse.json(
          { error: `Invalid or inactive Work Profile: ${nextCode}` },
          { status: 400 }
        );
      }

      postRow = postData as DutyPost;
      if (!isDutyPostAllowedForUnit(postRow, unitType)) {
        return NextResponse.json(
          { error: 'This Work Profile option does not belong to your current unit type.' },
          { status: 400 }
        );
      }
    }

    const { error: updErr } = await adminClient
      .from('profiles')
      .update({
        duty_post_code: nextCode,
        duty_post_note: nextNote,
        duty_post_updated_at: new Date().toISOString(),
      })
      .eq('id', typedProfile.id);

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 400 });
    }

    return NextResponse.json({
      dutyPostCode: nextCode,
      dutyPostNote: nextNote,
      dutyPost: postRow,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to update Work Profile.' },
      { status: 500 }
    );
  }
}
