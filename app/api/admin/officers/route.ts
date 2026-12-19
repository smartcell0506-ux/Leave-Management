import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

function makeAdminClient(supabaseUrl: string, serviceRoleKey: string) {
  return createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

async function fetchAuthEmailMap(
  adminClient: ReturnType<typeof makeAdminClient>
): Promise<Map<string, string>> {
  const emailById = new Map<string, string>();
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
        emailById.set(u.id, u.email.toLowerCase());
      }
    }

    if (data.users.length < perPage) break;
    page += 1;
  }

  return emailById;
}

interface RawOfficerProfileRow {
  id: string;
  pno_number: string | null;
  full_name: string;
  mobile: string | null;
  cug_number: string | null;
  role: string;
  seat_id: string | null;
  is_active: boolean;
  rank?:
    | { id: string; name_en: string; name_hi: string; code: string; is_gazetted?: boolean }
    | Array<{ id: string; name_en: string; name_hi: string; code: string; is_gazetted?: boolean }>
    | null;
  unit?:
    | { id: string; name_en: string; name_hi: string }
    | Array<{ id: string; name_en: string; name_hi: string }>
    | null;
}

function normalizeRow(
  row: RawOfficerProfileRow,
  emailById: Map<string, string>,
  heldSeatsByUserId: Map<string, string[]>
) {
  const rank = Array.isArray(row.rank) ? row.rank[0] ?? null : row.rank ?? null;
  const unit = Array.isArray(row.unit) ? row.unit[0] ?? null : row.unit ?? null;

  return {
    id: row.id,
    pno_number: row.pno_number ?? null,
    full_name: row.full_name,
    mobile: row.mobile ?? null,
    cug_number: row.cug_number ?? null,
    email: emailById.get(row.id) ?? null,
    role: row.role,
    seat_id: row.seat_id ?? null,
    held_seat_codes: heldSeatsByUserId.get(row.id) ?? [],
    is_active: Boolean(row.is_active),
    rank,
    unit,
  };
}

export async function GET(request: Request) {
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
        { error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.' },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    const url = new URL(request.url);
    const rawQuery = (url.searchParams.get('q') ?? '').trim();
    const cleaned = rawQuery.replace(/[(),]/g, ' ').trim();
    const escaped = cleaned.replace(/[\\%_]/g, '\\$&');
    const authorityLevel = Number(url.searchParams.get('level') ?? '1');

    // Only scan auth.users when searching by email; otherwise resolve emails only for non-PNO (Gazetted/Seat) rows
    const emailById = cleaned.includes('@')
      ? await fetchAuthEmailMap(adminClient)
      : new Map<string, string>();

    // Explicit LEFT joins only (no !inner so NULL unit_id / rank_id / pno_number always appear)
    const selectCols = `
      id, pno_number, full_name, mobile, cug_number, role, seat_id, is_active,
      rank:ranks (id, name_en, name_hi, code, is_gazetted),
      unit:units!profiles_unit_id_fkey (id, name_en, name_hi)
    `;

    let rows: RawOfficerProfileRow[] = [];

    if (!cleaned) {
      if (authorityLevel >= 2) {
        const { data, error } = await adminClient
          .from('profiles')
          .select(selectCols)
          .eq('is_active', true)
          .neq('role', 'SUPER_ADMIN')
          .or('role.eq.AUTHORITY,pno_number.is.null')
          .order('full_name', { ascending: true })
          .limit(60);

        if (error) {
          return NextResponse.json({ error: error.message }, { status: 400 });
        }
        rows = (data ?? []) as RawOfficerProfileRow[];
      }

      if (rows.length === 0) {
        const { data, error } = await adminClient
          .from('profiles')
          .select(selectCols)
          .eq('is_active', true)
          .neq('role', 'SUPER_ADMIN')
          .order('full_name', { ascending: true })
          .limit(30);

        if (error) {
          return NextResponse.json({ error: error.message }, { status: 400 });
        }
        rows = (data ?? []) as RawOfficerProfileRow[];
      }
    } else {
      const qLower = cleaned.toLowerCase();
      const emailMatchedIds: string[] = [];
      for (const [uid, mail] of emailById.entries()) {
        if (mail.includes(qLower)) {
          emailMatchedIds.push(uid);
          if (emailMatchedIds.length >= 50) break;
        }
      }

      // Also match seat_code / seat title (e.g. "co_city", "sho_kotwali")
      const { data: matchedSeats } = await adminClient
        .from('seats')
        .select('user_id, acting_user_id')
        .or(`seat_code.ilike.%${escaped}%,title_en.ilike.%${escaped}%`)
        .or('user_id.not.is.null,acting_user_id.not.is.null')
        .limit(30);

      const seatHolderIds = Array.from(
        new Set(
          (matchedSeats ?? [])
            .flatMap((s: { user_id: string | null; acting_user_id: string | null }) => [
              s.user_id,
              s.acting_user_id,
            ])
            .filter((id): id is string => Boolean(id))
        )
      );
      const idMatched = Array.from(new Set([...emailMatchedIds, ...seatHolderIds]));

      const orParts = [
        `full_name.ilike.%${escaped}%`,
        `pno_number.ilike.%${escaped}%`,
        `mobile.ilike.%${escaped}%`,
        `cug_number.ilike.%${escaped}%`,
      ];
      if (idMatched.length > 0) {
        orParts.push(`id.in.(${idMatched.slice(0, 60).join(',')})`);
      }

      const { data, error } = await adminClient
        .from('profiles')
        .select(selectCols)
        .eq('is_active', true)
        .neq('role', 'SUPER_ADMIN')
        .or(orParts.join(','))
        .order('full_name', { ascending: true })
        .limit(40);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      rows = (data ?? []) as RawOfficerProfileRow[];
    }

    if (rows.length > 0 && emailById.size === 0) {
      // Only fetch auth email for Gazetted / seat-based rows without PNO (eliminates 60 N+1 auth calls on PNO lookups)
      const gazettedRows = rows.filter((r) => !r.pno_number);
      await Promise.all(
        gazettedRows.map(async (r) => {
          const { data: authData } = await adminClient.auth.admin.getUserById(
            r.id
          );
          if (authData?.user?.email) {
            emailById.set(r.id, authData.user.email.toLowerCase());
          }
        })
      );
    }

    const heldSeatsByUserId = new Map<string, string[]>();
    if (rows.length > 0) {
      const matchedIds = rows.map((r) => r.id);
      const idList = matchedIds.join(',');
      const { data: holderSeats } = await adminClient
        .from('seats')
        .select('seat_code, user_id, acting_user_id')
        .or(`user_id.in.(${idList}),acting_user_id.in.(${idList})`);

      for (const s of (holderSeats ?? []) as Array<{
        seat_code: string;
        user_id: string | null;
        acting_user_id: string | null;
      }>) {
        if (s.user_id && matchedIds.includes(s.user_id)) {
          const arr = heldSeatsByUserId.get(s.user_id) ?? [];
          if (!arr.includes(s.seat_code)) arr.push(s.seat_code);
          heldSeatsByUserId.set(s.user_id, arr);
        }
        if (s.acting_user_id && matchedIds.includes(s.acting_user_id)) {
          const arr = heldSeatsByUserId.get(s.acting_user_id) ?? [];
          const tagged = `${s.seat_code} (Acting)`;
          if (!arr.includes(tagged)) arr.push(tagged);
          heldSeatsByUserId.set(s.acting_user_id, arr);
        }
      }
    }

    const normalized = rows.map((r) =>
      normalizeRow(r, emailById, heldSeatsByUserId)
    );

    // When Level 2+ (CO / Addl. SP / SSP), surface Gazetted (pno_number === null / is_gazetted) first
    if (authorityLevel >= 2) {
      normalized.sort((a, b) => {
        const aGaz =
          a.pno_number === null || Boolean(a.rank?.is_gazetted) ? 0 : 1;
        const bGaz =
          b.pno_number === null || Boolean(b.rank?.is_gazetted) ? 0 : 1;
        if (aGaz !== bGaz) return aGaz - bGaz;

        const aAuth = a.role === 'AUTHORITY' ? 0 : 1;
        const bAuth = b.role === 'AUTHORITY' ? 0 : 1;
        if (aAuth !== bAuth) return aAuth - bAuth;

        return a.full_name.localeCompare(b.full_name);
      });
    }

    return NextResponse.json({ officers: normalized });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Unable to search officers.',
      },
      { status: 500 }
    );
  }
}
