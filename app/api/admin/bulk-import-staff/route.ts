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
  pno: string;
  error: string;
}

interface PreparedRow {
  pnoNumber: string;
  fullName: string;
  normalizedMobile: string | null;
  rankId: string | null;
  unitId: string | null;
  authEmail: string;
}

const MAX_BATCH_ROWS = 50;
const AUTH_CONCURRENCY = 5;

function makeAdminClient(supabaseUrl: string, serviceRoleKey: string) {
  return createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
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

    if (inputRows.length > MAX_BATCH_ROWS) {
      return NextResponse.json(
        {
          error: `Batch size exceeds limit of ${MAX_BATCH_ROWS} rows per request.`,
        },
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
    let skippedCount = 0;
    const failed: FailedImportItem[] = [];
    const preparedRows: PreparedRow[] = [];
    const seenBatchPnos = new Set<string>();

    for (const rawRow of inputRows) {
      const pnoNumber = (rawRow.pno_number ?? '').trim().toUpperCase();
      const fullName = (rawRow.full_name ?? '').trim();

      if (!pnoNumber || !fullName) {
        failed.push({
          pno: pnoNumber || 'MISSING_PNO',
          error: 'PNO Number and Full Name are required.',
        });
        continue;
      }

      if (seenBatchPnos.has(pnoNumber)) {
        skippedCount += 1;
        continue;
      }
      seenBatchPnos.add(pnoNumber);

      const pnoSlug = pnoNumber.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!pnoSlug) {
        failed.push({
          pno: pnoNumber,
          error: 'Invalid PNO Number format.',
        });
        continue;
      }

      const mobileDigits = (rawRow.mobile ?? '').replace(/\D/g, '');
      const normalizedMobile =
        mobileDigits.length >= 10 ? mobileDigits.slice(-10) : null;

      if ((rawRow.mobile ?? '').trim() && !normalizedMobile) {
        failed.push({
          pno: pnoNumber,
          error: 'Invalid mobile number (requires 10 digits).',
        });
        continue;
      }

      const rawRankName = rawRow.rank_name?.trim() ?? '';
      const resolvedRankId =
        rawRow.rank_id ||
        (rawRankName ? rankLookup.get(rawRankName.toLowerCase()) ?? null : null);
      if (rawRankName && !resolvedRankId) {
        failed.push({
          pno: pnoNumber,
          error: `Unmatched Rank name: "${rawRankName}".`,
        });
        continue;
      }

      const rawUnitName = rawRow.unit_name?.trim() ?? '';
      const resolvedUnitId =
        rawRow.unit_id ||
        (rawUnitName ? unitLookup.get(rawUnitName.toLowerCase()) ?? null : null);
      if (rawUnitName && !resolvedUnitId) {
        failed.push({
          pno: pnoNumber,
          error: `Unmatched Unit name: "${rawUnitName}".`,
        });
        continue;
      }

      preparedRows.push({
        pnoNumber,
        fullName,
        normalizedMobile,
        rankId: resolvedRankId,
        unitId: resolvedUnitId,
        authEmail: `${pnoSlug}@pno.ayodhyapolice.in`,
      });
    }

    if (preparedRows.length === 0) {
      return NextResponse.json({ createdCount, skippedCount, failed });
    }

    // Single batch query to skip any PNOs that already exist in public.profiles
    const candidatePnos = preparedRows.map((r) => r.pnoNumber);
    const { data: existingProfiles, error: existingErr } = await adminClient
      .from('profiles')
      .select('pno_number')
      .in('pno_number', candidatePnos);

    if (existingErr) {
      return NextResponse.json({ error: existingErr.message }, { status: 400 });
    }

    const existingPnoSet = new Set<string>(
      (existingProfiles ?? [])
        .map((p) => (p.pno_number ?? '').trim().toUpperCase())
        .filter(Boolean)
    );

    const newRows: PreparedRow[] = [];
    for (const row of preparedRows) {
      if (existingPnoSet.has(row.pnoNumber)) {
        skippedCount += 1;
      } else {
        newRows.push(row);
      }
    }

    if (newRows.length === 0) {
      return NextResponse.json({ createdCount, skippedCount, failed });
    }

    // Create Auth users in parallel chunks of 5 using Promise.allSettled
    const profilesToUpsert: Array<{
      id: string;
      pno_number: string;
      full_name: string;
      mobile: string | null;
      rank_id: string | null;
      unit_id: string | null;
      role: 'APPLICANT';
      is_active: boolean;
    }> = [];

    // Pre-fetch existing mobiles across DB so shared/duplicate mobiles never abort a valid PNO account
    const candidateMobiles = Array.from(
      new Set(
        newRows
          .map((r) => r.normalizedMobile)
          .filter((m): m is string => Boolean(m))
      )
    );
    const existingMobileSet = new Set<string>();
    if (candidateMobiles.length > 0) {
      const { data: mobileRows } = await adminClient
        .from('profiles')
        .select('mobile')
        .in('mobile', candidateMobiles);
      for (const mr of mobileRows ?? []) {
        if (mr.mobile) existingMobileSet.add(mr.mobile);
      }
    }

    const seenBatchMobiles = new Set<string>(existingMobileSet);

    for (let i = 0; i < newRows.length; i += AUTH_CONCURRENCY) {
      const slice = newRows.slice(i, i + AUTH_CONCURRENCY);
      const settled = await Promise.allSettled(
        slice.map(async (row) => {
          const { data: createdAuth, error: createError } =
            await adminClient.auth.admin.createUser({
              email: row.authEmail,
              password: defaultPassword,
              email_confirm: true,
              user_metadata: {
                full_name: row.fullName,
                pno_number: row.pnoNumber,
                mobile: row.normalizedMobile,
              },
            });

          return { row, createdAuth, createError };
        })
      );

      for (let j = 0; j < settled.length; j += 1) {
        const outcome = settled[j];
        const row = slice[j];

        if (outcome.status === 'rejected') {
          failed.push({
            pno: row.pnoNumber,
            error:
              outcome.reason instanceof Error
                ? outcome.reason.message
                : 'Auth request failed.',
          });
          continue;
        }

        const { createdAuth, createError } = outcome.value;
        if (!createError && createdAuth.user) {
          let mobileForProfile = row.normalizedMobile;
          if (mobileForProfile && seenBatchMobiles.has(mobileForProfile)) {
            mobileForProfile = null;
          } else if (mobileForProfile) {
            seenBatchMobiles.add(mobileForProfile);
          }

          profilesToUpsert.push({
            id: createdAuth.user.id,
            pno_number: row.pnoNumber,
            full_name: row.fullName,
            mobile: mobileForProfile,
            rank_id: row.rankId,
            unit_id: row.unitId,
            role: 'APPLICANT',
            is_active: true,
          });
        } else {
          const msg = (createError?.message ?? '').toLowerCase();
          const isAlreadyRegistered =
            msg.includes('already') ||
            msg.includes('exists') ||
            msg.includes('registered');

          if (isAlreadyRegistered) {
            skippedCount += 1;
          } else {
            failed.push({
              pno: row.pnoNumber,
              error: createError?.message || 'Unable to create auth account.',
            });
          }
        }
      }
    }

    // One single bulk upsert into public.profiles for the entire batch
    if (profilesToUpsert.length > 0) {
      const { error: batchUpsertError } = await adminClient
        .from('profiles')
        .upsert(profilesToUpsert, { onConflict: 'id' });

      if (!batchUpsertError) {
        createdCount += profilesToUpsert.length;
      } else {
        // Fallback per-row upsert only if a batch constraint (e.g. duplicate mobile) triggered
        for (const profileRow of profilesToUpsert) {
          const { error: singleErr } = await adminClient
            .from('profiles')
            .upsert(profileRow, { onConflict: 'id' });

          if (!singleErr) {
            createdCount += 1;
          } else {
            await adminClient.auth.admin.deleteUser(profileRow.id);
            failed.push({
              pno: profileRow.pno_number,
              error: singleErr.message,
            });
          }
        }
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
