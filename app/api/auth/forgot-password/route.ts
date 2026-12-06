import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { normalizeIndianPhone10 } from '@/lib/leave-schedule';

export async function POST(request: Request) {
  try {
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

    const body = (await request.json()) as {
      pno_number?: string;
      mobile?: string;
      remarks?: string;
    };

    const pno = (body.pno_number ?? '').trim();
    const mobile10 = normalizeIndianPhone10(body.mobile);
    const remarks = (body.remarks ?? '').trim() || null;

    if (!pno || pno.length < 4) {
      return NextResponse.json(
        { error: 'Please enter a valid PNO Number or Office Code.' },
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

    const { data: matchedProfile } = await adminClient
      .from('profiles')
      .select('id, pno_number, mobile, cug_number, is_active')
      .eq('pno_number', pno)
      .eq('is_active', true)
      .maybeSingle();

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
    const { count: recentOpenCount } = await adminClient
      .from('password_reset_requests')
      .select('id', { count: 'exact', head: true })
      .eq('pno_number', pno)
      .eq('status', 'OPEN')
      .gte('created_at', dayAgoIso);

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
        pno_number: matchedProfile.pno_number,
        mobile: mobile10,
        profile_id: matchedProfile.id,
        remarks,
        status: 'OPEN',
      });

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500 });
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
