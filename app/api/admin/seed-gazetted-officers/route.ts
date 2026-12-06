import { NextResponse } from 'next/server';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { AuthorityLevel } from '@/types/database';

interface GazettedOfficerSeed {
  seatCode: string;
  officerName: string;
  titleEn: string;
  titleHi: string;
  authorityLevel: AuthorityLevel;
  rankCodes: string[];
  alsoLinkSeatCodes?: string[];
}

const DEFAULT_TEMP_PASSWORD =
  process.env.GAZETTED_DEFAULT_PASSWORD || 'Ayodhya@2026';

const GAZETTED_OFFICER_SEEDS: GazettedOfficerSeed[] = [
  {
    seatCode: 'ASP_CITY',
    officerName: 'श्री चक्रपाणि त्रिपाठी',
    titleEn: 'Addl. SP City',
    titleHi: 'अपर पुलिस अधीक्षक नगर',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'ASP_RURAL',
    officerName: 'श्री राधेश्याम राय',
    titleEn: 'Addl. SP Rural',
    titleHi: 'अपर पुलिस अधीक्षक ग्रामीण',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'ASP_SECURITY',
    officerName: 'श्री विजय शंकर मिश्र',
    titleEn: 'Addl. SP Security',
    titleHi: 'अपर पुलिस अधीक्षक सुरक्षा',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'ASP_PROTOCOL_TRAFFIC',
    officerName: 'श्री सुधीर जायसवाल',
    titleEn: 'Addl. SP Protocol & Traffic',
    titleHi: 'अपर पुलिस अधीक्षक प्रोटोकॉल एवं यातायात',
    authorityLevel: 3,
    rankCodes: ['ADDL_SP', 'ASP'],
  },
  {
    seatCode: 'CO_BIKAPUR',
    officerName: 'श्री दिनेश गोदारा (ASP)',
    titleEn: 'CO Bikapur',
    titleHi: 'क्षेत्राधिकारी बीकापुर',
    authorityLevel: 2,
    rankCodes: ['ASP', 'CO', 'DSP'],
  },
  {
    seatCode: 'CO_RUDAULI',
    officerName: 'श्री अरविन्द सोनकर',
    titleEn: 'CO Rudauli',
    titleHi: 'क्षेत्राधिकारी रुदौली',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_SADAR',
    officerName: 'प्रतीक कुमार',
    titleEn: 'CO Sadar',
    titleHi: 'क्षेत्राधिकारी सदर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_OFFICE',
    officerName: 'श्री विकास राय',
    titleEn: 'CO Office',
    titleHi: 'क्षेत्राधिकारी कार्यालय',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
    alsoLinkSeatCodes: ['CO_CRIME'],
  },
  {
    seatCode: 'CO_YELLOW_ZONE',
    officerName: 'श्री मनोज कुमार सिंह',
    titleEn: 'CO Yellow Zone',
    titleHi: 'क्षेत्राधिकारी यलो जोन',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_PARISAR',
    officerName: 'श्रीमती रंजना गुप्ता',
    titleEn: 'CO Parisar',
    titleHi: 'क्षेत्राधिकारी परिसर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_MILKIPUR',
    officerName: 'श्री सुजीत कुमार दूबे',
    titleEn: 'CO Milkipur',
    titleHi: 'क्षेत्राधिकारी मिल्कीपुर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_AYODHYA',
    officerName: 'श्री जितेन्द्र कुमार शर्मा',
    titleEn: 'CO Ayodhya',
    titleHi: 'क्षेत्राधिकारी अयोध्या',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_CITY',
    officerName: 'श्री अरूण कुमार सिंह',
    titleEn: 'CO City',
    titleHi: 'क्षेत्राधिकारी नगर',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
  },
  {
    seatCode: 'CO_LIU',
    officerName: 'पवन कुमार वर्मा',
    titleEn: 'DySP LIU Ayodhya',
    titleHi: 'पुलिस उपाधीक्षक एलआईयू अयोध्या',
    authorityLevel: 2,
    rankCodes: ['CO', 'DSP'],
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

export async function POST() {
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

    // 1. Ensure all target seats (including CO_YELLOW_ZONE, CO_LIU, ASP_PROTOCOL_TRAFFIC, CO_CRIME) exist
    const { data: existingSeatsData, error: fetchSeatsErr } = await adminClient
      .from('seats')
      .select('id, seat_code, cug_number, user_id');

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
      ...GAZETTED_OFFICER_SEEDS.map((s) => ({
        seat_code: s.seatCode,
        title_en: s.titleEn,
        title_hi: s.titleHi,
        authority_level: s.authorityLevel,
      })),
      {
        seat_code: 'CO_CRIME',
        title_en: 'CO Crime',
        title_hi: 'क्षेत्राधिकारी अपराध',
        authority_level: 2 as AuthorityLevel,
      },
    ].filter((s) => !existingSeatCodes.has(s.seat_code.toUpperCase()));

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

    const [allSeatsRes, ranksRes, profilesRes, authEmailMap] =
      await Promise.all([
        adminClient
          .from('seats')
          .select('id, seat_code, cug_number, user_id'),
        adminClient.from('ranks').select('id, code, is_active'),
        adminClient
          .from('profiles')
          .select('id, pno_number, cug_number, seat_id, rank_id'),
        buildAuthEmailLookup(adminClient),
      ]);

    if (allSeatsRes.error) {
      return NextResponse.json(
        { error: allSeatsRes.error.message },
        { status: 400 }
      );
    }

    const seatByCode = new Map<
      string,
      { id: string; seat_code: string; cug_number: string | null; user_id: string | null }
    >();
    for (const s of (allSeatsRes.data ?? []) as Array<{
      id: string;
      seat_code: string;
      cug_number: string | null;
      user_id: string | null;
    }>) {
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
      cug_number: string | null;
      seat_id: string | null;
      rank_id: string | null;
    }>;

    let createdCount = 0;
    let updatedCount = 0;
    let linkedSeatsCount = 0;
    const failed: Array<{ seat_code: string; error: string }> = [];

    for (const entry of GAZETTED_OFFICER_SEEDS) {
      const primarySeat = seatByCode.get(entry.seatCode.toUpperCase());
      if (!primarySeat) {
        failed.push({
          seat_code: entry.seatCode,
          error: 'Target seat row missing in public.seats.',
        });
        continue;
      }

      const authEmail = `${entry.seatCode.toLowerCase()}@seat.ayodhyapolice.in`;
      let authUserId = authEmailMap.get(authEmail) ?? null;
      let wasCreated = false;

      if (!authUserId) {
        const { data: createdAuth, error: createErr } =
          await adminClient.auth.admin.createUser({
            email: authEmail,
            password: DEFAULT_TEMP_PASSWORD,
            email_confirm: true,
            user_metadata: {
              full_name: entry.officerName,
              seat_code: entry.seatCode,
              force_password_change: true,
            },
          });

        if (createErr || !createdAuth.user) {
          failed.push({
            seat_code: entry.seatCode,
            error: createErr?.message || 'Failed to create auth user.',
          });
          continue;
        }

        authUserId = createdAuth.user.id;
        authEmailMap.set(authEmail, authUserId);
        wasCreated = true;
      }

      // Unlink any old holder currently assigned to this seat
      await adminClient
        .from('profiles')
        .update({ seat_id: null })
        .eq('seat_id', primarySeat.id)
        .neq('id', authUserId);

      // Carry seat's official CUG cleanly onto the officer profile if unused or held by placeholder
      let cugToAssign: string | null = primarySeat.cug_number?.trim() || null;
      if (cugToAssign) {
        const cugOwner = existingProfiles.find(
          (p) => p.cug_number === cugToAssign && p.id !== authUserId
        );
        if (cugOwner) {
          const isPlaceholder =
            (cugOwner.pno_number ?? '').toUpperCase() ===
              entry.seatCode.toUpperCase() || cugOwner.seat_id === primarySeat.id;
          if (isPlaceholder) {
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

      let matchedRankId: string | null = null;
      for (const rc of entry.rankCodes) {
        const id = rankByCode.get(rc.toUpperCase());
        if (id) {
          matchedRankId = id;
          break;
        }
      }

      const currentOwnProfile = existingProfiles.find((p) => p.id === authUserId);

      const { error: upsertErr } = await adminClient.from('profiles').upsert(
        {
          id: authUserId,
          pno_number: null,
          full_name: entry.officerName,
          role: 'AUTHORITY',
          seat_id: primarySeat.id,
          cug_number: cugToAssign ?? currentOwnProfile?.cug_number ?? null,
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
        if (upsertErr.message.includes('pno_number') && upsertErr.message.toLowerCase().includes('null')) {
          return NextResponse.json(
            {
              error:
                'Database schema requires running supabase/migration_gazetted_no_pno.sql first so profiles.pno_number allows NULL.',
            },
            { status: 400 }
          );
        }
        failed.push({
          seat_code: entry.seatCode,
          error: upsertErr.message,
        });
        continue;
      }

      // Link primary seat
      const { error: seatUpdErr } = await adminClient
        .from('seats')
        .update({
          current_officer_name: entry.officerName,
          user_id: authUserId,
        })
        .eq('id', primarySeat.id);

      if (seatUpdErr) {
        failed.push({
          seat_code: entry.seatCode,
          error: seatUpdErr.message,
        });
        continue;
      }

      linkedSeatsCount += 1;

      // Also link secondary seat codes if present (e.g. CO_CRIME for CO_OFFICE)
      for (const extraCode of entry.alsoLinkSeatCodes ?? []) {
        const extraSeat = seatByCode.get(extraCode.toUpperCase());
        if (extraSeat) {
          const { error: extraErr } = await adminClient
            .from('seats')
            .update({
              current_officer_name: entry.officerName,
              user_id: authUserId,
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
      defaultPassword: DEFAULT_TEMP_PASSWORD,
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
