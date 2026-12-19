import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { normalizeIndianPhone10 } from '@/lib/leave-schedule';

interface BulkProvisionBody {
  defaultPassword?: string;
}

interface SeatRow {
  id: string;
  seat_code: string;
  title_en: string;
  cug_number: string | null;
  user_id: string | null;
}

interface FailedSeatItem {
  seat_code: string;
  error: string;
}

function makeAdminClient(supabaseUrl: string, serviceRoleKey: string) {
  return createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

async function buildAuthEmailLookup(
  adminClient: ReturnType<typeof makeAdminClient>
): Promise<Map<string, string>> {
  const emailToId = new Map<string, string>();
  const perPage = 1000;
  let page = 1;

  while (true) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error || !data?.users?.length) {
      break;
    }

    for (const u of data.users) {
      if (u.email) {
        emailToId.set(u.email.toLowerCase(), u.id);
      }
    }

    if (data.users.length < perPage) {
      break;
    }
    page += 1;
  }

  return emailToId;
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
          error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
        },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as BulkProvisionBody;
    const defaultPassword =
      typeof body.defaultPassword === 'string' ? body.defaultPassword : '';

    if (defaultPassword.length < 8) {
      return NextResponse.json(
        { error: 'Temporary default password must be at least 8 characters.' },
        { status: 400 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);

    const { data: seats, error: seatsError } = await adminClient
      .from('seats')
      .select('id, seat_code, title_en, cug_number, user_id')
      .not('cug_number', 'is', null)
      .is('user_id', null)
      .order('authority_level', { ascending: true })
      .order('seat_code', { ascending: true });

    if (seatsError) {
      return NextResponse.json(
        { error: seatsError.message },
        { status: 400 }
      );
    }

    const unprovisionedSeats = (seats ?? []) as SeatRow[];
    let createdCount = 0;
    let skippedCount = 0;
    const failed: FailedSeatItem[] = [];
    let emailLookupCache: Map<string, string> | null = null;

    for (const seat of unprovisionedSeats) {
      const rawCug = (seat.cug_number ?? '').trim();
      if (!rawCug) {
        skippedCount += 1;
        continue;
      }

      const cleanCug = normalizeIndianPhone10(rawCug);
      if (!cleanCug) {
        failed.push({
          seat_code: seat.seat_code,
          error: `Invalid 10-digit CUG number: "${rawCug}".`,
        });
        continue;
      }

      const authEmail = `${cleanCug}@cug.ayodhyapolice.in`.toLowerCase();
      let authUserId: string | null = null;
      let existedInAuth = false;

      const { data: createdAuth, error: createUserError } =
        await adminClient.auth.admin.createUser({
          email: authEmail,
          password: defaultPassword,
          email_confirm: true,
          user_metadata: {
            full_name: seat.title_en,
            pno_number: seat.seat_code,
            cug_number: cleanCug,
          },
        });

      if (!createUserError && createdAuth.user) {
        authUserId = createdAuth.user.id;
      } else {
        const msg = (createUserError?.message ?? '').toLowerCase();
        const isAlreadyRegistered =
          msg.includes('already') ||
          msg.includes('exists') ||
          msg.includes('registered');

        if (isAlreadyRegistered) {
          if (!emailLookupCache) {
            emailLookupCache = await buildAuthEmailLookup(adminClient);
          }
          authUserId = emailLookupCache.get(authEmail) ?? null;
          existedInAuth = Boolean(authUserId);
        }

        if (!authUserId) {
          failed.push({
            seat_code: seat.seat_code,
            error: createUserError?.message || 'Failed to create auth user.',
          });
          continue;
        }
      }

      const { error: upsertProfileError } = await adminClient
        .from('profiles')
        .upsert(
          {
            id: authUserId,
            pno_number: seat.seat_code,
            full_name: seat.title_en,
            cug_number: cleanCug,
            role: 'AUTHORITY',
            seat_id: seat.id,
            is_active: true,
          },
          { onConflict: 'id' }
        );

      if (upsertProfileError) {
        if (!existedInAuth) {
          await adminClient.auth.admin.deleteUser(authUserId);
        }
        failed.push({
          seat_code: seat.seat_code,
          error: upsertProfileError.message,
        });
        continue;
      }

      const { error: updateSeatError } = await adminClient
        .from('seats')
        .update({ user_id: authUserId })
        .eq('id', seat.id);

      if (updateSeatError) {
        if (!existedInAuth) {
          await adminClient.from('profiles').delete().eq('id', authUserId);
          await adminClient.auth.admin.deleteUser(authUserId);
        }
        failed.push({
          seat_code: seat.seat_code,
          error: updateSeatError.message,
        });
        continue;
      }

      if (existedInAuth) {
        skippedCount += 1;
      } else {
        createdCount += 1;
      }
    }

    return NextResponse.json({
      createdCount,
      skippedCount,
      failed,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Unexpected server error.',
      },
      { status: 500 }
    );
  }
}
