import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

interface ImportStaffRowInput {
  pno_number?: string;
  full_name?: string;
  rank_id?: string | null;
  rank_name?: string;
  unit_id?: string | null;
  unit_name?: string;
  mobile?: string;
}

interface BulkImportStaffBody {
  defaultPassword?: string;
  rows?: ImportStaffRowInput[];
}

interface FailedImportItem {
  pno_number: string;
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
    if (error || !data?.users?.length) break;

    for (const u of data.users) {
      if (u.email) {
        emailToId.set(u.email.toLowerCase(), u.id);
      }
    }

    if (data.users.length < perPage) break;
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

    const body = (await request.json().catch(() => ({}))) as BulkImportStaffBody;
    const defaultPassword =
      typeof body.defaultPassword === 'string' ? body.defaultPassword : '';
    const inputRows = Array.isArray(body.rows) ? body.rows : [];

    if (defaultPassword.length < 6) {
      return NextResponse.json(
        { error: 'Temporary password must be at least 6 characters.' },
        { status: 400 }
      );
    }

    if (inputRows.length === 0) {
      return NextResponse.json(
        { error: 'No staff rows provided for import.' },
        { status: 400 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);

    const [ranksRes, unitsRes] = await Promise.all([
      adminClient
        .from('ranks')
        .select('id, name_en, name_hi, code')
        .eq('is_active', true),
      adminClient
        .from('units')
        .select('id, name_en, name_hi')
        .eq('is_active', true)
        .range(0, 999),
    ]);

    const rankLookup = new Map<string, string>();
    for (const r of ranksRes.data ?? []) {
      rankLookup.set(r.name_en.trim().toLowerCase(), r.id);
      rankLookup.set(r.name_hi.trim().toLowerCase(), r.id);
      rankLookup.set(r.code.trim().toLowerCase(), r.id);
    }

    const unitLookup = new Map<string, string>();
    for (const u of unitsRes.data ?? []) {
      unitLookup.set(u.name_en.trim().toLowerCase(), u.id);
      unitLookup.set(u.name_hi.trim().toLowerCase(), u.id);
    }

    let createdCount = 0;
    let updatedCount = 0;
    const failed: FailedImportItem[] = [];
    let emailLookupCache: Map<string, string> | null = null;

    for (const rawRow of inputRows) {
      const pnoNumber = (rawRow.pno_number ?? '').trim().toUpperCase();
      const fullName = (rawRow.full_name ?? '').trim();

      if (!pnoNumber || !fullName) {
        failed.push({
          pno_number: pnoNumber || 'MISSING_PNO',
          error: 'PNO Number and Full Name are required.',
        });
        continue;
      }

      const pnoSlug = pnoNumber.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!pnoSlug) {
        failed.push({
          pno_number: pnoNumber,
          error: 'Invalid PNO Number format.',
        });
        continue;
      }

      const mobileDigits = (rawRow.mobile ?? '').replace(/\D/g, '');
      const normalizedMobile =
        mobileDigits.length >= 10 ? mobileDigits.slice(-10) : null;

      if ((rawRow.mobile ?? '').trim() && !normalizedMobile) {
        failed.push({
          pno_number: pnoNumber,
          error: 'Invalid mobile number (requires 10 digits).',
        });
        continue;
      }

      const resolvedRankId =
        rawRow.rank_id ||
        (rawRow.rank_name
          ? rankLookup.get(rawRow.rank_name.trim().toLowerCase()) ?? null
          : null);
      const resolvedUnitId =
        rawRow.unit_id ||
        (rawRow.unit_name
          ? unitLookup.get(rawRow.unit_name.trim().toLowerCase()) ?? null
          : null);

      const authEmail = `${pnoSlug}@pno.ayodhyapolice.in`;
      let authUserId: string | null = null;
      let existedInAuth = false;

      const { data: createdAuth, error: createError } =
        await adminClient.auth.admin.createUser({
          email: authEmail,
          password: defaultPassword,
          email_confirm: true,
          user_metadata: {
            full_name: fullName,
            pno_number: pnoNumber,
            mobile: normalizedMobile,
          },
        });

      if (!createError && createdAuth.user) {
        authUserId = createdAuth.user.id;
      } else {
        const msg = (createError?.message ?? '').toLowerCase();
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
            pno_number: pnoNumber,
            error: createError?.message || 'Unable to create auth account.',
          });
          continue;
        }
      }

      const { error: upsertError } = await adminClient
        .from('profiles')
        .upsert(
          {
            id: authUserId,
            pno_number: pnoNumber,
            full_name: fullName,
            mobile: normalizedMobile,
            rank_id: resolvedRankId,
            unit_id: resolvedUnitId,
            role: 'APPLICANT',
            is_active: true,
          },
          { onConflict: 'id' }
        );

      if (upsertError) {
        if (!existedInAuth) {
          await adminClient.auth.admin.deleteUser(authUserId);
        }
        failed.push({
          pno_number: pnoNumber,
          error: upsertError.message,
        });
        continue;
      }

      if (existedInAuth) {
        updatedCount += 1;
      } else {
        createdCount += 1;
      }
    }

    return NextResponse.json({
      createdCount,
      updatedCount,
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
