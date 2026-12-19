import { createClient } from '@/lib/supabase/client';
import type { AuthorityLevel, Unit } from '@/types/database';

export function buildSeatAutoFill(
  unit: Pick<Unit, 'name_en' | 'name_hi' | 'unit_type'>,
  level: AuthorityLevel
): { seatCode: string; titleEn: string; titleHi: string } {
  const slug = unit.name_en
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (level === 1) {
    if (unit.unit_type === 'THANA') {
      return {
        seatCode: `SHO_${slug}`,
        titleEn: `SHO ${unit.name_en}`,
        titleHi: `थानाध्यक्ष ${unit.name_hi}`,
      };
    }
    return {
      seatCode: `INCHARGE_${slug}`,
      titleEn: `Incharge ${unit.name_en}`,
      titleHi: `प्रभारी ${unit.name_hi}`,
    };
  }

  if (level === 2) {
    return {
      seatCode: `CO_${slug}`,
      titleEn: `CO ${unit.name_en}`,
      titleHi: `क्षेत्राधिकारी ${unit.name_hi}`,
    };
  }

  if (level === 3) {
    return {
      seatCode: `ASP_${slug}`,
      titleEn: `Addl. SP ${unit.name_en}`,
      titleHi: `अपर पुलिस अधीक्षक ${unit.name_hi}`,
    };
  }

  return {
    seatCode: `SSP_${slug}`,
    titleEn: `SSP ${unit.name_en}`,
    titleHi: `वरिष्ठ पुलिस अधीक्षक ${unit.name_hi}`,
  };
}

/**
 * Multi-seat / dual-charge safe link synchronization between public.seats.user_id
 * and public.profiles.{role, seat_id}. Never clears other seats held by nextUserId.
 */
export async function syncProfileSeatLink(
  seatId: string,
  previousUserId: string | null,
  nextUserId: string | null,
  previousActingUserId: string | null = null,
  nextActingUserId: string | null = null
) {
  const supabase = createClient();

  const nextHolders = new Set(
    [nextUserId, nextActingUserId].filter((id): id is string => Boolean(id))
  );
  const removedHolders = Array.from(
    new Set(
      [previousUserId, previousActingUserId].filter(
        (id): id is string => Boolean(id) && !nextHolders.has(id as string)
      )
    )
  );

  for (const prevId of removedHolders) {
    const [
      { data: prevProfile, error: prevErr },
      { data: otherSeats, error: otherErr },
      { data: munshiUnits, error: munshiErr },
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('seat_id, role')
        .eq('id', prevId)
        .maybeSingle(),
      supabase
        .from('seats')
        .select('id')
        .or(`user_id.eq.${prevId},acting_user_id.eq.${prevId}`)
        .neq('id', seatId)
        .limit(1),
      supabase
        .from('units')
        .select('id')
        .eq('munshi_user_id', prevId)
        .eq('is_active', true)
        .limit(1),
    ]);

    if (prevErr) throw prevErr;
    if (otherErr) throw otherErr;
    if (munshiErr) throw munshiErr;

    const remainingSeatId = otherSeats?.[0]?.id ?? null;
    const isSuperAdmin = prevProfile?.role === 'SUPER_ADMIN';
    const hasMunshiDesk = Boolean(munshiUnits && munshiUnits.length > 0);
    if (!remainingSeatId) {
      const { error: clearErr } = await supabase
        .from('profiles')
        .update({
          seat_id: null,
          ...(isSuperAdmin ? {} : { role: hasMunshiDesk ? 'MUNSHI' : 'APPLICANT' }),
        })
        .eq('id', prevId);
      if (clearErr) throw clearErr;
    } else if (prevProfile?.seat_id === seatId || !prevProfile?.seat_id) {
      const { error: reassignErr } = await supabase
        .from('profiles')
        .update({
          seat_id: remainingSeatId,
          ...(isSuperAdmin ? {} : { role: 'AUTHORITY' }),
        })
        .eq('id', prevId);
      if (reassignErr) throw reassignErr;
    }
  }

  for (const holderId of nextHolders) {
    const { data: nextProfile, error: nextErr } = await supabase
      .from('profiles')
      .select('seat_id, role, duty_post_code')
      .eq('id', holderId)
      .maybeSingle();

    if (nextErr) throw nextErr;

    const isPrimaryForThisSeat = holderId === nextUserId;
    const nextSeatIdForProfile = isPrimaryForThisSeat
      ? nextProfile?.seat_id ?? seatId
      : nextProfile?.seat_id ?? null;

    const { error: linkErr } = await supabase
      .from('profiles')
      .update({
        ...(nextProfile?.role === 'SUPER_ADMIN' ? {} : { role: 'AUTHORITY' }),
        seat_id: nextSeatIdForProfile,
        ...(nextProfile?.role === 'MUNSHI' && nextProfile?.duty_post_code === 'GD_OFFICE'
          ? { duty_post_code: null }
          : {}),
      })
      .eq('id', holderId);
    if (linkErr) throw linkErr;

    if (nextProfile?.role === 'MUNSHI') {
      const { error: clearMunshiErr } = await supabase
        .from('units')
        .update({ munshi_user_id: null })
        .eq('munshi_user_id', holderId);
      if (clearMunshiErr) throw clearMunshiErr;
    }
  }
}
