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
  nextUserId: string | null
) {
  const supabase = createClient();

  if (previousUserId && previousUserId !== nextUserId) {
    const [{ data: prevProfile }, { data: otherSeats }] = await Promise.all([
      supabase
        .from('profiles')
        .select('seat_id')
        .eq('id', previousUserId)
        .maybeSingle(),
      supabase
        .from('seats')
        .select('id')
        .eq('user_id', previousUserId)
        .neq('id', seatId)
        .limit(1),
    ]);

    const remainingSeatId = otherSeats?.[0]?.id ?? null;
    if (!remainingSeatId) {
      await supabase
        .from('profiles')
        .update({
          seat_id: null,
          role: 'APPLICANT',
        })
        .eq('id', previousUserId);
    } else if (prevProfile?.seat_id === seatId || !prevProfile?.seat_id) {
      await supabase
        .from('profiles')
        .update({
          seat_id: remainingSeatId,
          role: 'AUTHORITY',
        })
        .eq('id', previousUserId);
    }
  }

  if (nextUserId) {
    const { data: nextProfile } = await supabase
      .from('profiles')
      .select('seat_id')
      .eq('id', nextUserId)
      .maybeSingle();

    await supabase
      .from('profiles')
      .update({
        role: 'AUTHORITY',
        seat_id: nextProfile?.seat_id ?? seatId,
      })
      .eq('id', nextUserId);
  }
}
