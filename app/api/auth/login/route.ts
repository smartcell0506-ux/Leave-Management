import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';
import type { UserRole } from '@/types/database';

interface LoginBody {
  identifier?: string;
  password?: string;
}

function makeAdminClient(supabaseUrl: string, serviceRoleKey: string) {
  return createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function last10Digits(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

async function resolveUserCredentials(
  adminClient: ReturnType<typeof makeAdminClient>,
  userId: string
): Promise<{
  authEmail: string | null;
  authPhone: string | null;
  role: UserRole | null;
} | null> {
  const { data: profileRow } = await adminClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', userId)
    .maybeSingle();

  const profile = profileRow as {
    id: string;
    role: UserRole;
    is_active: boolean;
  } | null;
  if (!profile) {
    return null;
  }

  const { data: userData, error } = await adminClient.auth.admin.getUserById(
    userId
  );
  if (error || !userData?.user) {
    return null;
  }

  return {
    authEmail: userData.user.email ?? null,
    authPhone: userData.user.phone ?? null,
    role: profile.role,
  };
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_IP_REQUESTS = 80;
const RATE_MAX_ID_REQUESTS = 10;
const loginRateMap = new Map<string, number[]>();

function checkBucket(key: string, maxRequests: number): boolean {
  const now = Date.now();
  if (loginRateMap.size > 1500) {
    for (const [k, list] of loginRateMap.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (fresh.length === 0) loginRateMap.delete(k);
      else loginRateMap.set(k, fresh);
    }
  }
  const timestamps = (loginRateMap.get(key) ?? []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );
  if (timestamps.length >= maxRequests) {
    loginRateMap.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  loginRateMap.set(key, timestamps);
  return false;
}

export async function POST(request: Request) {
  try {
    const clientIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    if (checkBucket(`ip:${clientIp}`, RATE_MAX_IP_REQUESTS)) {
      return NextResponse.json(
        { error: 'Too many sign-in attempts. Please wait a minute and retry.' },
        { status: 429 }
      );
    }

    const body = (await request.json().catch(() => null)) as LoginBody | null;
    const clean = (body?.identifier ?? '').trim();
    const password = body?.password ?? '';

    if (!clean || !password) {
      return NextResponse.json(
        { error: 'Identifier and password are required.' },
        { status: 400 }
      );
    }

    if (
      checkBucket(
        `id:${clientIp}:${clean.toLowerCase()}`,
        RATE_MAX_ID_REQUESTS
      )
    ) {
      return NextResponse.json(
        {
          error:
            'Too many sign-in attempts for this ID. Please wait a minute and retry.',
        },
        { status: 429 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        {
          code: 'SERVICE_ROLE_MISSING',
          error: 'Service role key not configured.',
        },
        { status: 503 }
      );
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    let resolved: {
      authEmail: string | null;
      authPhone: string | null;
      role: UserRole | null;
    } | null = null;

    if (clean.includes('@')) {
      resolved = { authEmail: clean.toLowerCase(), authPhone: null, role: null };
    } else {
      const digitsOnly = clean.replace(/\D/g, '');
      const isNumericOnly = /^\+?[\d\s-]+$/.test(clean);
      const mobile10 =
        isNumericOnly && digitsOnly.length >= 10 ? digitsOnly.slice(-10) : null;

      if (mobile10) {
        const { data: seatRows } = await adminClient
          .from('seats')
          .select('id, user_id, acting_user_id, current_officer_mobile, cug_number')
          .or('user_id.not.is.null,acting_user_id.not.is.null');

        const activeLinkedSeats = (seatRows ?? []) as Array<{
          id: string;
          user_id: string | null;
          acting_user_id: string | null;
          current_officer_mobile: string | null;
          cug_number: string | null;
        }>;

        const seatByOfficerMobile = activeLinkedSeats.find(
          (s) =>
            (s.user_id || s.acting_user_id) &&
            last10Digits(s.current_officer_mobile) === mobile10
        );
        const officerHolderId =
          seatByOfficerMobile?.user_id || seatByOfficerMobile?.acting_user_id || null;
        if (officerHolderId) {
          resolved = await resolveUserCredentials(adminClient, officerHolderId);
        }

        if (!resolved) {
          const seatByCug = activeLinkedSeats.find(
            (s) =>
              (s.user_id || s.acting_user_id) &&
              last10Digits(s.cug_number) === mobile10
          );
          const cugHolderId =
            seatByCug?.user_id || seatByCug?.acting_user_id || null;
          if (cugHolderId) {
            resolved = await resolveUserCredentials(adminClient, cugHolderId);
          }
        }

        if (!resolved) {
          const { data: profileMatches } = await adminClient
            .from('profiles')
            .select('id, mobile, cug_number, is_active')
            .or(`mobile.ilike.%${mobile10}%,cug_number.ilike.%${mobile10}%`)
            .limit(10);

          const candidates = (profileMatches ?? []) as Array<{
            id: string;
            mobile: string | null;
            cug_number: string | null;
            is_active: boolean;
          }>;
          const orderedCandidates = [
            ...candidates.filter((p) => p.is_active),
            ...candidates.filter((p) => !p.is_active),
          ];

          const exactMatch =
            orderedCandidates.find((p) => last10Digits(p.cug_number) === mobile10) ??
            orderedCandidates.find((p) => last10Digits(p.mobile) === mobile10);

          if (exactMatch) {
            resolved = await resolveUserCredentials(adminClient, exactMatch.id);
          }
        }
      } else {
        const upperClean = clean.toUpperCase();
        const escapedClean = escapeIlikePattern(clean);
        const { data: pnoMatches } = await adminClient
          .from('profiles')
          .select('id, pno_number, is_active')
          .ilike('pno_number', escapedClean)
          .limit(5);

        const pnoCandidates = (pnoMatches ?? []) as Array<{
          id: string;
          pno_number: string | null;
          is_active: boolean;
        }>;
        const orderedPnoCandidates = [
          ...pnoCandidates.filter((p) => p.is_active),
          ...pnoCandidates.filter((p) => !p.is_active),
        ];

        let exactPno = orderedPnoCandidates.find(
          (p) => (p.pno_number ?? '').trim().toUpperCase() === upperClean
        );

        if (!exactPno && /^\d+$/.test(clean)) {
          const strippedUpper = upperClean.replace(/^0+/, '');
          if (strippedUpper) {
            const { data: strippedMatches } = await adminClient
              .from('profiles')
              .select('id, pno_number, is_active')
              .ilike('pno_number', `%${escapeIlikePattern(strippedUpper)}`)
              .limit(10);

            const strippedCandidates = ((strippedMatches ?? []) as Array<{
              id: string;
              pno_number: string | null;
              is_active: boolean;
            }>).filter(
              (p) =>
                (p.pno_number ?? '').trim().toUpperCase().replace(/^0+/, '') ===
                strippedUpper
            );

            exactPno =
              strippedCandidates.find((p) => p.is_active) ??
              strippedCandidates[0];
          }
        }

        if (exactPno) {
          resolved = await resolveUserCredentials(adminClient, exactPno.id);
        }

        if (!resolved) {
          const seatCodesToCheck =
            upperClean === 'SSP' ? ['SSP', 'SSP_AYODHYA'] : [upperClean];
          const { data: seatMatches } = await adminClient
            .from('seats')
            .select('id, seat_code, user_id, acting_user_id')
            .or('user_id.not.is.null,acting_user_id.not.is.null')
            .in('seat_code', seatCodesToCheck)
            .limit(2);

          const matchedSeat = ((seatMatches ?? []) as Array<{
            id: string;
            seat_code: string;
            user_id: string | null;
            acting_user_id: string | null;
          }>).find((s) => Boolean(s.user_id || s.acting_user_id));

          const seatHolderId =
            matchedSeat?.user_id || matchedSeat?.acting_user_id || null;
          if (seatHolderId) {
            resolved = await resolveUserCredentials(adminClient, seatHolderId);
          }
        }
      }
    }

    if (!resolved || (!resolved.authEmail && !resolved.authPhone)) {
      return NextResponse.json(
        { error: 'Invalid credentials.' },
        { status: 401 }
      );
    }

    const serverSupabase = await createClient();
    const { data: signInData, error: signInError } = resolved.authEmail
      ? await serverSupabase.auth.signInWithPassword({
          email: resolved.authEmail,
          password,
        })
      : await serverSupabase.auth.signInWithPassword({
          phone: resolved.authPhone!.startsWith('+')
            ? resolved.authPhone!
            : `+${resolved.authPhone!}`,
          password,
        });

    if (signInError || !signInData.user) {
      return NextResponse.json(
        { error: 'Invalid credentials.' },
        { status: 401 }
      );
    }

    // Verify signed-in user is active before keeping session cookies
    const { data: profileRow } = await adminClient
      .from('profiles')
      .select('role, is_active')
      .eq('id', signInData.user.id)
      .maybeSingle();

    const typedProfile = profileRow as {
      role?: UserRole;
      is_active?: boolean;
    } | null;

    if (!typedProfile?.is_active) {
      await serverSupabase.auth.signOut();
      return NextResponse.json(
        { error: 'Account is deactivated or inactive.' },
        { status: 403 }
      );
    }

    const redirectTo =
      typedProfile.role && ROLE_DEFAULT_ROUTES[typedProfile.role]
        ? ROLE_DEFAULT_ROUTES[typedProfile.role]
        : '/';

    return NextResponse.json({ redirectTo });
  } catch {
    return NextResponse.json(
      { error: 'Unable to complete login request.' },
      { status: 500 }
    );
  }
}
