import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { AuthorityLevel } from '@/types/database';

interface GazettedOfficerSeed {
  seatCode: string;
  alternateLookupCodes?: string[];
  officerName: string | null;
  mobile: string | null;
  titleEn: string;
  titleHi: string;
  authorityLevel: AuthorityLevel;
  rankCodes: string[];
  alsoLinkSeatCodes?: string[];
}

function resolveTempPassword(customPassword?: string): string {
  const candidate =
    customPassword?.trim() || process.env.GAZETTED_DEFAULT_PASSWORD?.trim();
  if (candidate && candidate.length >= 8) {
    return candidate;
  }
  return `Ap@${crypto.randomBytes(6).toString('base64url')}`;
}

const GAZETTED_OFFICER_SEEDS: GazettedOfficerSeed[] = [
  {
    seatCode: 'SSP_AYODHYA',
    alternateLookupCodes: ['SSP'],
    officerName: null,
    mobile: '9454400270',
    titleEn: 'SSP Ayodhya',
    titleHi: 'वरिष्ठ पुलिस अधीक्षक अयोध्या',
    authorityLevel: 4,
    rankCodes: ['SSP'],
  },
  {
    seatCode: 'ASP_CITY',
    officerName: 'श्री चक्रपाणि त्रिपाठी',
    mobile: '9454401048',
    titleEn: 'Addl. SP City',
    titleHi: 'अपर पुलिस अधीक्षक नगर',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'ASP_RURAL',
    officerName: 'श्री राधेश्याम राय',
    mobile: '9454401049',
    titleEn: 'Addl. SP Rural',
    titleHi: 'अपर पुलिस अधीक्षक ग्रामीण',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'ASP_SECURITY',
    officerName: 'श्री विजय शंकर मिश्र',
    mobile: '9454401047',
    titleEn: 'Addl. SP Security',
    titleHi: 'अपर पुलिस अधीक्षक सुरक्षा',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'ASP_PROTOCOL_TRAFFIC',
    officerName: 'श्री सुधीर जायसवाल',
    mobile: '8704731470',
    titleEn: 'Addl. SP Protocol & Traffic',
    titleHi: 'अपर पुलिस अधीक्षक प्रोटोकॉल एवं यातायात',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'CO_CITY',
    officerName: 'श्री अरूण कुमार सिंह',
    mobile: '9454401393',
    titleEn: 'CO City',
    titleHi: 'क्षेत्राधिकारी नगर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_AYODHYA',
    officerName: 'श्री जितेन्द्र कुमार शर्मा',
    mobile: '9454401394',
    titleEn: 'CO Ayodhya',
    titleHi: 'क्षेत्राधिकारी अयोध्या',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_MILKIPUR',
    officerName: 'श्री सुजीत कुमार दूबे',
    mobile: '9454401395',
    titleEn: 'CO Milkipur',
    titleHi: 'क्षेत्राधिकारी मिल्कीपुर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_BIKAPUR',
    officerName: 'श्री दिनेश गोदारा (ASP)',
    mobile: '9454401396',
    titleEn: 'CO Bikapur',
    titleHi: 'क्षेत्राधिकारी बीकापुर',
    authorityLevel: 2,
    rankCodes: ['ASP', 'CO', 'DSP'],
  },
  {
    seatCode: 'CO_SADAR',
    officerName: 'प्रतीक कुमार',
    mobile: '9454401397',
    titleEn: 'CO Sadar',
    titleHi: 'क्षेत्राधिकारी सदर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_RUDAULI',
    officerName: 'श्री अरविन्द सोनकर',
    mobile: '9454401391',
    titleEn: 'CO Rudauli',
    titleHi: 'क्षेत्राधिकारी रुदौली',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_PARISAR',
    officerName: 'श्रीमती रंजना गुप्ता',
    mobile: '9454401400',
    titleEn: 'CO Parisar',
    titleHi: 'क्षेत्राधिकारी परिसर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_PARISAR_2',
    officerName: 'श्री राजू निषाद',
    mobile: '9454401399',
    titleEn: 'CO Parisar II',
    titleHi: 'क्षेत्राधिकारी परिसर द्वितीय',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_YELLOW_ZONE',
    officerName: 'श्री मनोज कुमार सिंह',
    mobile: '9415863433',
    titleEn: 'CO Yellow Zone',
    titleHi: 'क्षेत्राधिकारी यलो जोन',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_LIU',
    officerName: 'पवन कुमार वर्मा',
    mobile: '9454401730',
    titleEn: 'DySP LIU Ayodhya',
    titleHi: 'पुलिस उपाधीक्षक एलआईयू अयोध्या',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_OFFICE',
    officerName: 'श्री विकास राय',
    mobile: null,
    titleEn: 'CO Office',
    titleHi: 'क्षेत्राधिकारी कार्यालय',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
    alsoLinkSeatCodes: ['CO_CRIME'],
  },
];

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

    const adminClient = makeAdminClient(supabaseUrl, serviceRoleKey);

    // 1. Ensure all target seats (including CO_PARISAR_2, CO_YELLOW_ZONE, CO_LIU, ASP_PROTOCOL_TRAFFIC, CO_CRIME) exist
    const { data: existingSeatsData, error: fetchSeatsErr } = await adminClient
      .from('seats')
      .select('id, seat_code, title_en, current_officer_name, current_officer_mobile, cug_number, user_id');

    if (fetchSeatsErr) {
      return NextResponse.json(
        { error: fetchSeatsErr.message },
        { status: 400 }
      );
    }

    const existingSeatCodes = new Set(
      (existingSeatsData ?? []).map((s: { seat_code: string }) =>
        s.seat_code.toUpperCase()
      )
    );

    const seatsToInsert = [
      ...GAZETTED_OFFICER_SEEDS.filter((s) => {
        if (existingSeatCodes.has(s.seatCode.toUpperCase())) return false;
        const altFound = (s.alternateLookupCodes ?? []).some((code) =>
          existingSeatCodes.has(code.toUpperCase())
        );
        return !altFound;
      }).map((s) => ({
        seat_code: s.seatCode,
        title_en: s.titleEn,
        title_hi: s.titleHi,
        authority_level: s.authorityLevel,
      })),
      ...(existingSeatCodes.has('CO_CRIME')
        ? []
        : [
            {
              seat_code: 'CO_CRIME',
              title_en: 'CO Crime',
              title_hi: 'क्षेत्राधिकारी अपराध',
              authority_level: 2 as AuthorityLevel,
            },
          ]),
    ];

    if (seatsToInsert.length > 0) {
      const { error: insertSeatsErr } = await adminClient
        .from('seats')
        .insert(seatsToInsert);
      if (insertSeatsErr) {
        return NextResponse.json(
          { error: insertSeatsErr.message },
          { status: 400 }
        );
      }
    }

    const body = (await request.json().catch(() => null)) as {
      defaultPassword?: string;
    } | null;
    const tempPassword = resolveTempPassword(body?.defaultPassword);

    const fetchAllProfiles = async () => {
      const pageSize = 1000;
      let from = 0;
      const all: Array<{
        id: string;
        pno_number: string | null;
        full_name: string;
        mobile: string | null;
        cug_number: string | null;
        seat_id: string | null;
        rank_id: string | null;
      }> = [];
      while (true) {
        const { data, error } = await adminClient
          .from('profiles')
          .select('id, pno_number, full_name, mobile, cug_number, seat_id, rank_id')
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = (data ?? []) as typeof all;
        all.push(...batch);
        if (batch.length < pageSize) break;
        from += pageSize;
      }
      return all;
    };

    const [allSeatsRes, ranksRes, allProfilesList, authEmailMap] =
      await Promise.all([
        adminClient
          .from('seats')
          .select('id, seat_code, title_en, current_officer_name, current_officer_mobile, cug_number, user_id')
          .range(0, 999),
        adminClient.from('ranks').select('id, code, is_active'),
        fetchAllProfiles(),
        buildAuthEmailLookup(adminClient),
      ]);

    const profilesRes = { data: allProfilesList };

    if (allSeatsRes.error) {
      return NextResponse.json(
        { error: allSeatsRes.error.message },
        { status: 400 }
      );
    }

    interface SeatLookupRow {
      id: string;
      seat_code: string;
      title_en: string;
      current_officer_name: string | null;
      current_officer_mobile: string | null;
      cug_number: string | null;
      user_id: string | null;
    }

    const seatByCode = new Map<string, SeatLookupRow>();
    for (const s of (allSeatsRes.data ?? []) as SeatLookupRow[]) {
      seatByCode.set(s.seat_code.toUpperCase(), s);
    }

    const rankByCode = new Map<string, string>();
    for (const r of (ranksRes.data ?? []) as Array<{
      id: string;
      code: string;
      is_active: boolean;
    }>) {
      rankByCode.set(r.code.toUpperCase(), r.id);
    }

    const existingProfiles = (profilesRes.data ?? []) as Array<{
      id: string;
      pno_number: string | null;
      full_name: string;
      mobile: string | null;
      cug_number: string | null;
      seat_id: string | null;
      rank_id: string | null;
    }>;

    let createdCount = 0;
    let updatedCount = 0;
    let linkedSeatsCount = 0;
    const failed: Array<{ seat_code: string; error: string }> = [];

    for (const entry of GAZETTED_OFFICER_SEEDS) {
      const primarySeat =
        seatByCode.get(entry.seatCode.toUpperCase()) ??
        (entry.alternateLookupCodes ?? [])
          .map((code) => seatByCode.get(code.toUpperCase()))
          .find(Boolean);

      if (!primarySeat) {
        failed.push({
          seat_code: entry.seatCode,
          error: 'Target seat row missing in public.seats.',
        });
        continue;
      }

      const resolvedSeatCode = primarySeat.seat_code;
      const authEmail = `${resolvedSeatCode.toLowerCase()}@seat.ayodhyapolice.in`;

      // Do not overwrite customized seat holder if already assigned to a distinct customized profile
      const existingHolderProfile = primarySeat.user_id
        ? existingProfiles.find((p) => p.id === primarySeat.user_id)
        : undefined;
      const isHolderPlaceholder =
        existingHolderProfile &&
        (existingHolderProfile.pno_number ?? '').toUpperCase() ===
          resolvedSeatCode.toUpperCase();

      let authUserId: string | null = null;
      if (
        existingHolderProfile &&
        !isHolderPlaceholder &&
        existingHolderProfile.id !== authEmailMap.get(authEmail)
      ) {
        authUserId = existingHolderProfile.id;
      } else {
        authUserId = authEmailMap.get(authEmail) ?? null;
      }

      let wasCreated = false;
      const defaultDisplayName =
        entry.officerName ?? primarySeat.current_officer_name ?? primarySeat.title_en;

      if (!authUserId) {
        const { data: createdAuth, error: createErr } =
          await adminClient.auth.admin.createUser({
            email: authEmail,
            password: tempPassword,
            email_confirm: true,
            user_metadata: {
              full_name: defaultDisplayName,
              seat_code: resolvedSeatCode,
              mobile: entry.mobile,
              force_password_change: true,
            },
          });

        if (createErr || !createdAuth.user) {
          failed.push({
            seat_code: resolvedSeatCode,
            error: createErr?.message || 'Failed to create auth user.',
          });
          continue;
        }

        authUserId = createdAuth.user.id;
        authEmailMap.set(authEmail, authUserId);
        wasCreated = true;
      }

      const currentOwnProfile = existingProfiles.find((p) => p.id === authUserId);

      // Unlink any old placeholder holder currently pointing to this seat
      await adminClient
        .from('profiles')
        .update({ seat_id: null })
        .eq('seat_id', primarySeat.id)
        .neq('id', authUserId);

      // Official CUG fallback without overwriting existing custom values
      const seatMobileToSet =
        primarySeat.current_officer_mobile?.trim() || entry.mobile || null;
      const seatCugToSet =
        primarySeat.cug_number?.trim() || entry.mobile || null;
      const seatOfficerNameToSet =
        primarySeat.current_officer_name?.trim() || entry.officerName || null;

      const profileMobileToSet =
        currentOwnProfile?.mobile?.trim() || seatMobileToSet || null;

      let cugToAssign: string | null =
        currentOwnProfile?.cug_number?.trim() || seatCugToSet || null;

      if (cugToAssign) {
        const cugOwner = existingProfiles.find(
          (p) => p.cug_number === cugToAssign && p.id !== authUserId
        );
        if (cugOwner) {
          const isOwnerPlaceholder =
            (cugOwner.pno_number ?? '').toUpperCase() ===
              resolvedSeatCode.toUpperCase() || cugOwner.seat_id === primarySeat.id;
          if (isOwnerPlaceholder) {
            await adminClient
              .from('profiles')
              .update({ cug_number: null, seat_id: null })
              .eq('id', cugOwner.id);
            cugOwner.cug_number = null;
          } else {
            cugToAssign = null;
          }
        }
      }

      // Check seats.cug_number uniqueness too before writing
      let safeSeatCug: string | null = seatCugToSet;
      if (safeSeatCug) {
        const otherSeatWithCug = Array.from(seatByCode.values()).find(
          (s) => s.id !== primarySeat.id && s.cug_number === safeSeatCug
        );
        if (otherSeatWithCug) {
          safeSeatCug = primarySeat.cug_number?.trim() || null;
        }
      }

      let matchedRankId: string | null = null;
      for (const rc of entry.rankCodes) {
        const id = rankByCode.get(rc.toUpperCase());
        if (id) {
          matchedRankId = id;
          break;
        }
      }

      const profileFullNameToSet =
        currentOwnProfile?.full_name?.trim() ||
        seatOfficerNameToSet ||
        primarySeat.title_en;

      const { error: upsertErr } = await adminClient.from('profiles').upsert(
        {
          id: authUserId,
          pno_number: currentOwnProfile?.pno_number ?? null,
          full_name: profileFullNameToSet,
          role: 'AUTHORITY',
          seat_id: currentOwnProfile?.seat_id || primarySeat.id,
          mobile: profileMobileToSet,
          cug_number: cugToAssign,
          rank_id: matchedRankId ?? currentOwnProfile?.rank_id ?? null,
          is_active: true,
        },
        { onConflict: 'id' }
      );

      if (upsertErr) {
        if (wasCreated) {
          await adminClient.auth.admin.deleteUser(authUserId);
          authEmailMap.delete(authEmail);
        }
        if (
          upsertErr.message.includes('pno_number') &&
          upsertErr.message.toLowerCase().includes('null')
        ) {
          return NextResponse.json(
            {
              error:
                'Database schema requires running supabase/migration_gazetted_no_pno.sql first so profiles.pno_number allows NULL.',
            },
            { status: 400 }
          );
        }
        failed.push({
          seat_code: resolvedSeatCode,
          error: upsertErr.message,
        });
        continue;
      }

      const { error: seatUpdErr } = await adminClient
        .from('seats')
        .update({
          current_officer_name: seatOfficerNameToSet,
          current_officer_mobile: seatMobileToSet,
          cug_number: safeSeatCug,
          user_id: authUserId,
        })
        .eq('id', primarySeat.id);

      if (seatUpdErr) {
        failed.push({
          seat_code: resolvedSeatCode,
          error: seatUpdErr.message,
        });
        continue;
      }

      linkedSeatsCount += 1;

      for (const extraCode of entry.alsoLinkSeatCodes ?? []) {
        const extraSeat = seatByCode.get(extraCode.toUpperCase());
        if (extraSeat) {
          const { error: extraErr } = await adminClient
            .from('seats')
            .update({
              current_officer_name:
                extraSeat.current_officer_name?.trim() || seatOfficerNameToSet,
              current_officer_mobile:
                extraSeat.current_officer_mobile?.trim() || seatMobileToSet,
              user_id: extraSeat.user_id || authUserId,
            })
            .eq('id', extraSeat.id);

          if (!extraErr) {
            linkedSeatsCount += 1;
          }
        }
      }

      if (wasCreated) {
        createdCount += 1;
      } else {
        updatedCount += 1;
      }
    }

    return NextResponse.json({
      createdCount,
      updatedCount,
      linkedSeatsCount,
      defaultPassword:
        createdCount > 0
          ? tempPassword
          : 'Preserved existing passwords (no new accounts created)',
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
