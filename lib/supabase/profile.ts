import { cache } from 'react';
import { createClient, isServerSupabaseConfigured } from '@/lib/supabase/server';
import type { ProfileWithDetails } from '@/types/database';

export interface ServerAuthContext {
  userId: string | null;
  email: string | null;
  profile: ProfileWithDetails | null;
}

export const getServerAuthContext = cache(async (): Promise<ServerAuthContext> => {
  if (!isServerSupabaseConfigured()) {
    return { userId: null, email: null, profile: null };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { userId: null, email: null, profile: null };
  }

  const { data: profileData } = await supabase
    .from('profiles')
    .select(
      `
      id,
      pno_number,
      full_name,
      rank_id,
      unit_id,
      role,
      seat_id,
      mobile,
      is_active,
      created_at,
      updated_at,
      rank:ranks (id, name_en, name_hi, code),
      unit:units (id, name_en, name_hi, unit_type),
      seat:seats (id, seat_code, title_en, title_hi, authority_level)
    `
    )
    .eq('id', user.id)
    .maybeSingle();

  const normalizedProfile = profileData
    ? ({
        ...profileData,
        rank: Array.isArray(profileData.rank)
          ? profileData.rank[0] ?? null
          : profileData.rank ?? null,
        unit: Array.isArray(profileData.unit)
          ? profileData.unit[0] ?? null
          : profileData.unit ?? null,
        seat: Array.isArray(profileData.seat)
          ? profileData.seat[0] ?? null
          : profileData.seat ?? null,
      } as ProfileWithDetails)
    : null;

  return {
    userId: user.id,
    email: user.email ?? null,
    profile: normalizedProfile,
  };
});
