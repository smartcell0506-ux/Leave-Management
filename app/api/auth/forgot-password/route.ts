import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { normalizeIndianPhone10 } from '@/lib/leave-schedule';

const FORGOT_RATE_WINDOW_MS = 60_000;
const FORGOT_RATE_MAX = 10;
const forgotRateMap = new Map<string, number[]>();

function isForgotRateLimited(ip: string): boolean {
  const now = Date.now();
  if (forgotRateMap.size > 1000) {
    for (const [key, list] of forgotRateMap.entries()) {
      const fresh = list.filter((ts) => now - ts < FORGOT_RATE_WINDOW_MS);
      if (fresh.length === 0) forgotRateMap.delete(key);
      else forgotRateMap.set(key, fresh);
    }
  }
  const timestamps = (forgotRateMap.get(ip) ?? []).filter(
    (ts) => now - ts < FORGOT_RATE_WINDOW_MS
  );
  if (timestamps.length >= FORGOT_RATE_MAX) {
    forgotRateMap.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  forgotRateMap.set(ip, timestamps);
  return false;
}

export async function POST(request: Request) {
  try {
    const clientIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    if (isForgotRateLimited(clientIp)) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a minute and retry.' },
        { status: 429 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        {
          error:
            'Password reset service is not configured on the server. Please contact Smart Cell Ayodhya.',
        },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      pno_number?: string;
      mobile?: string;
      remarks?: string;
    } | null;

    const identifier = (body?.pno_number ?? '').trim();
    const mobile10 = normalizeIndianPhone10(body?.mobile);
    const remarks = (body?.remarks ?? '').trim() || null;

    if (!identifier || identifier.length < 3) {
      return NextResponse.json(
        { error: 'Please enter a valid PNO Number or Office / Seat Code.' },
        { status: 400 }
      );
    }

    if (!mobile10) {
      return NextResponse.json(
        { error: 'Please enter your valid 10-digit registered mobile number.' },
        { status: 400 }
      );
    }

    const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const upperCode = identifier.toUpperCase();
    const escapedIdentifier = identifier.replace(/[\\%_]/g, '\\$&');
    const { data: pnoMatches } = await adminClient
      .from('profiles')
      .select('id, pno_number, mobile, cug_number, is_active')
      .ilike('pno_number', escapedIdentifier)
      .eq('is_active', true)
      .limit(5);

    let matchedProfile = ((pnoMatches ?? []) as Array<{
      id: string;
      pno_number: string | null;
      mobile: string | null;
      cug_number: string | null;
      is_active: boolean;
    }>).find((p) => (p.pno_number ?? '').trim().toUpperCase() === upperCode);

    // Fallback: Gazetted Officers (null PNO) or authority seat login codes (e.g. CO_CITY, SSP)
    if (!matchedProfile) {
      const seatCodes = upperCode === 'SSP' ? ['SSP', 'SSP_AYODHYA'] : [upperCode];
      const { data: seatMatch } = await adminClient
        .from('seats')
        .select('user_id, acting_user_id, cug_number, current_officer_mobile')
        .in('seat_code', seatCodes)
        .or('user_id.not.is.null,acting_user_id.not.is.null')
        .limit(1)
        .maybeSingle();

      const targetHolderId =
        seatMatch?.user_id || seatMatch?.acting_user_id || null;
      if (targetHolderId) {
        const { data: holderProfile } = await adminClient
          .from('profiles')
          .select('id, pno_number, mobile, cug_number, is_active')
          .eq('id', targetHolderId)
          .eq('is_active', true)
          .maybeSingle();

        if (holderProfile) {
          matchedProfile = {
            ...holderProfile,
            cug_number:
              holderProfile.cug_number ||
              seatMatch?.cug_number ||
              seatMatch?.current_officer_mobile ||
              null,
          };
        }
      }
    }

    const pno = matchedProfile?.pno_number?.trim() || upperCode;

    const storedMobile10 = normalizeIndianPhone10(matchedProfile?.mobile);
    const storedCug10 = normalizeIndianPhone10(matchedProfile?.cug_number);

    if (
      !matchedProfile ||
      (storedMobile10 !== mobile10 && storedCug10 !== mobile10)
    ) {
      return NextResponse.json(
        {
          error:
            'PNO & registered mobile number did not match an active profile. Please verify or contact Smart Cell Ayodhya.',
        },
        { status: 400 }
      );
    }

    const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const escapedPno = pno.replace(/[\\%_]/g, '\\$&');
    const [byProfileCountRes, byPnoCountRes] = await Promise.all([
      adminClient
        .from('password_reset_requests')
        .select('id', { count: 'exact', head: true })
        .eq('profile_id', matchedProfile.id)
        .eq('status', 'OPEN')
        .gte('created_at', dayAgoIso),
      adminClient
        .from('password_reset_requests')
        .select('id', { count: 'exact', head: true })
        .ilike('pno_number', escapedPno)
        .eq('status', 'OPEN')
        .gte('created_at', dayAgoIso),
    ]);
    const recentOpenCount =
      (byProfileCountRes.count ?? 0) + (byPnoCountRes.count ?? 0);

    if ((recentOpenCount ?? 0) > 0) {
      return NextResponse.json(
        {
          error:
            'A password reset request for this PNO is already pending with Smart Cell.',
        },
        { status: 429 }
      );
    }

    const { error: insertError } = await adminClient
      .from('password_reset_requests')
      .insert({
        pno_number: pno,
        mobile: mobile10,
        profile_id: matchedProfile.id,
        remarks,
        status: 'OPEN',
      });

    if (insertError) {
      console.error('[forgot-password] insert failed:', insertError.message);
      return NextResponse.json(
        { error: 'Unable to submit password reset request. Please try again.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Unable to submit reset request.',
      },
      { status: 500 }
    );
  }
}
