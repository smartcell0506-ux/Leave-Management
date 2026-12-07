import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';

interface ResolveLoginBody {
  identifier?: string;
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

async function resolveActiveUserCredentials(
  adminClient: ReturnType<typeof makeAdminClient>,
  userId: string
): Promise<{ authEmail: string | null; authPhone: string | null } | null> {
  const { data: profileRow } = await adminClient
    .from('profiles')
    .select('id, is_active')
    .eq('id', userId)
    .maybeSingle();

  const profile = profileRow as { id: string; is_active: boolean } | null;
  if (!profile || !profile.is_active) {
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
  };
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const resolveLoginRateMap = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (resolveLoginRateMap.get(ip) ?? []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    resolveLoginRateMap.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  resolveLoginRateMap.set(ip, timestamps);
  return false;
}

export async function POST(request: Request) {
  try {
    const clientIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    if (isRateLimited(clientIp)) {
      return NextResponse.json(
        { error: 'Too many login lookup requests. Please wait a minute and retry.' },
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

    const body = (await request.json().catch(() => ({}))) as ResolveLoginBody;
    const clean = (body.identifier ?? '').trim();

    if (!clean) {
      return NextResponse.json({ authEmail: null, authPhone: null });
    }

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);
    const digitsOnly = clean.replace(/\D/g, '');
    const isNumericOnly = /^\+?[\d\s-]+$/.test(clean);
    const mobile10 =
      isNumericOnly && digitsOnly.length >= 10 ? digitsOnly.slice(-10) : null;

    if (mobile10) {
      // 1. Priority 1: Check public.seats where current_officer_mobile (or cug_number) matches & user_id IS NOT NULL
      const { data: seatRows } = await adminClient
        .from('seats')
        .select('id, user_id, current_officer_mobile, cug_number')
        .not('user_id', 'is', null);

      const activeLinkedSeats = (seatRows ?? []) as Array<{
        id: string;
        user_id: string | null;
        current_officer_mobile: string | null;
        cug_number: string | null;
      }>;

      const seatByOfficerMobile = activeLinkedSeats.find(
        (s) =>
          s.user_id && last10Digits(s.current_officer_mobile) === mobile10
      );
      if (seatByOfficerMobile?.user_id) {
        const creds = await resolveActiveUserCredentials(
          adminClient,
          seatByOfficerMobile.user_id
        );
        if (creds) return NextResponse.json(creds);
      }

      const seatByCug = activeLinkedSeats.find(
        (s) => s.user_id && last10Digits(s.cug_number) === mobile10
      );
      if (seatByCug?.user_id) {
        const creds = await resolveActiveUserCredentials(
          adminClient,
          seatByCug.user_id
        );
        if (creds) return NextResponse.json(creds);
      }

      // 2. Fallback: Check public.profiles where mobile or cug_number matches
      const { data: profileMatches } = await adminClient
        .from('profiles')
        .select('id, mobile, cug_number, is_active')
        .eq('is_active', true)
        .or(`mobile.ilike.%${mobile10}%,cug_number.ilike.%${mobile10}%`)
        .limit(10);

      const candidates = (profileMatches ?? []) as Array<{
        id: string;
        mobile: string | null;
        cug_number: string | null;
        is_active: boolean;
      }>;

      const exactCugProfile = candidates.find(
        (p) => last10Digits(p.cug_number) === mobile10
      );
      if (exactCugProfile) {
        const creds = await resolveActiveUserCredentials(
          adminClient,
          exactCugProfile.id
        );
        if (creds) return NextResponse.json(creds);
      }

      const exactMobileProfile = candidates.find(
        (p) => last10Digits(p.mobile) === mobile10
      );
      if (exactMobileProfile) {
        const creds = await resolveActiveUserCredentials(
          adminClient,
          exactMobileProfile.id
        );
        if (creds) return NextResponse.json(creds);
      }

      return NextResponse.json({ authEmail: null, authPhone: null });
    }

    // Non-10-digit identifier: check PNO on profiles, then seat_code on seats
    const upperClean = clean.toUpperCase();
    const { data: pnoMatches } = await adminClient
      .from('profiles')
      .select('id, pno_number, is_active')
      .eq('is_active', true)
      .ilike('pno_number', clean)
      .limit(5);

    const exactPno = ((pnoMatches ?? []) as Array<{
      id: string;
      pno_number: string | null;
    }>).find((p) => (p.pno_number ?? '').trim().toUpperCase() === upperClean);

    if (exactPno) {
      const creds = await resolveActiveUserCredentials(adminClient, exactPno.id);
      if (creds) return NextResponse.json(creds);
    }

    const seatCodesToCheck =
      upperClean === 'SSP' ? ['SSP', 'SSP_AYODHYA'] : [upperClean];

    const { data: seatMatches } = await adminClient
      .from('seats')
      .select('id, seat_code, user_id')
      .not('user_id', 'is', null)
      .in('seat_code', seatCodesToCheck)
      .limit(2);

    const matchedSeat = ((seatMatches ?? []) as Array<{
      id: string;
      seat_code: string;
      user_id: string | null;
    }>).find((s) => Boolean(s.user_id));

    if (matchedSeat?.user_id) {
      const creds = await resolveActiveUserCredentials(
        adminClient,
        matchedSeat.user_id
      );
      if (creds) return NextResponse.json(creds);
    }

    return NextResponse.json({ authEmail: null, authPhone: null });
  } catch {
    return NextResponse.json(
      { authEmail: null, authPhone: null },
      { status: 500 }
    );
  }
}
