import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient, isServerSupabaseConfigured } from '@/lib/supabase/server';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';
import type { ProfileWithDetails, Seat } from '@/types/database';

type HeldSeatSnippet = Pick<
  Seat,
  'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'
>;

export interface ServerAuthContext {
  userId: string | null;
  email: string | null;
  profile: ProfileWithDetails | null;
}

export async function loadProfileWithHeldSeats(
  client: SupabaseClient,
  userId: string
): Promise<ProfileWithDetails | null> {
  const { data: profileData, error: profileError } = await client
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
      cug_number,
      is_active,
      created_at,
      updated_at,
      rank:ranks (id, name_en, name_hi, code),
      unit:units!profiles_unit_id_fkey (id, name_en, name_hi, unit_type),
      seat:seats (id, seat_code, title_en, title_hi, authority_level)
    `
    )
    .eq('id', userId)
    .maybeSingle();

  if (profileError || !profileData) {
    return null;
  }

  let heldSeats: HeldSeatSnippet[] = [];
  if (profileData.role === 'AUTHORITY') {
    const seatOr = profileData.seat_id
      ? `id.eq.${profileData.seat_id},user_id.eq.${userId},acting_user_id.eq.${userId}`
      : `user_id.eq.${userId},acting_user_id.eq.${userId}`;
    const { data: heldSeatsData } = await client
      .from('seats')
      .select('id, seat_code, title_en, title_hi, authority_level')
      .or(seatOr);

    heldSeats = ((heldSeatsData ?? []) as HeldSeatSnippet[]).sort((a, b) => {
      if (a.id === profileData.seat_id) return -1;
      if (b.id === profileData.seat_id) return 1;
      if (b.authority_level !== a.authority_level) {
        return b.authority_level - a.authority_level;
      }
      return a.title_en.localeCompare(b.title_en);
    });
  }

  const rawSeat = Array.isArray(profileData.seat)
    ? profileData.seat[0] ?? null
    : profileData.seat ?? null;
  const resolvedSeat = rawSeat || heldSeats[0] || null;

  return {
    ...profileData,
    rank: Array.isArray(profileData.rank)
      ? profileData.rank[0] ?? null
      : profileData.rank ?? null,
    unit: Array.isArray(profileData.unit)
      ? profileData.unit[0] ?? null
      : profileData.unit ?? null,
    seat: resolvedSeat,
    held_seats: heldSeats,
  } as ProfileWithDetails;
}

export async function loadProfileWithAdminFallback(
  userClient: SupabaseClient,
  userId: string
): Promise<ProfileWithDetails | null> {
  const fromUserClient = await loadProfileWithHeldSeats(userClient, userId);
  if (fromUserClient) return fromUserClient;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) return null;

  const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return loadProfileWithHeldSeats(adminClient, userId);
}

async function resolveFastUserIdentity(
  supabase: SupabaseClient
): Promise<{ userId: string; email: string | null } | null> {
  try {
    const { data: claimsData } = await supabase.auth.getClaims();
    const sub = claimsData?.claims?.sub;
    if (typeof sub === 'string' && sub.length > 0) {
      const claimEmail = claimsData?.claims?.email;
      return {
        userId: sub,
        email: typeof claimEmail === 'string' ? claimEmail : null,
      };
    }
  } catch {
    // Fallback to getUser() below
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) return null;
  return { userId: user.id, email: user.email ?? null };
}

export const getServerAuthContext = cache(async (): Promise<ServerAuthContext> => {
  if (!isServerSupabaseConfigured()) {
    return { userId: null, email: null, profile: null };
  }

  const supabase = await createClient();
  const identity = await resolveFastUserIdentity(supabase);
  if (!identity) {
    return { userId: null, email: null, profile: null };
  }

  const normalizedProfile = await loadProfileWithAdminFallback(
    supabase,
    identity.userId
  );

  return {
    userId: identity.userId,
    email: identity.email,
    profile: normalizedProfile,
  };
});

const getFastRoleGuardContext = cache(
  async (): Promise<{
    id: string;
    role: ProfileWithDetails['role'];
    seat_id: string | null;
    is_active: boolean;
    seats: Array<{ authority_level: number; seat_code: string | null }>;
  } | null> => {
    if (!isServerSupabaseConfigured()) return null;

    const supabase = await createClient();
    const identity = await resolveFastUserIdentity(supabase);
    if (!identity) return null;

    const loadGuardRow = async (client: SupabaseClient) => {
      const { data: row } = await client
        .from('profiles')
        .select('id, role, seat_id, is_active')
        .eq('id', identity.userId)
        .maybeSingle();

      if (!row) return null;
      const typed = row as {
        id: string;
        role: ProfileWithDetails['role'];
        seat_id: string | null;
        is_active: boolean;
      };

      if (typed.role !== 'AUTHORITY') {
        return { ...typed, seats: [] };
      }

      const seatOr = typed.seat_id
        ? `id.eq.${typed.seat_id},user_id.eq.${typed.id},acting_user_id.eq.${typed.id}`
        : `user_id.eq.${typed.id},acting_user_id.eq.${typed.id}`;
      const { data: seatRows } = await client
        .from('seats')
        .select('authority_level, seat_code')
        .or(seatOr);

      return {
        ...typed,
        seats: (seatRows ?? []) as Array<{
          authority_level: number;
          seat_code: string | null;
        }>,
      };
    };

    const direct = await loadGuardRow(supabase);
    if (direct) return direct;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) return null;

    const adminClient = createSupabaseAdmin(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    return loadGuardRow(adminClient);
  }
);

export async function enforceSuperAdminPage(allowSsp: boolean = false): Promise<void> {
  const guard = await getFastRoleGuardContext();
  if (!guard) {
    redirect('/login');
  }
  if (!guard.is_active) return;
  if (guard.role === 'SUPER_ADMIN') return;

  const isSsp =
    guard.role === 'AUTHORITY' &&
    guard.seats.some((s) => s.authority_level === 4);
  if (allowSsp && isSsp) return;

  const isHeadClerk =
    guard.role === 'AUTHORITY' &&
    guard.seats.some((s) => s.seat_code?.toUpperCase() === 'HEAD_CLERK');

  if (isHeadClerk) {
    redirect('/admin/hob-register');
  }
  if (isSsp) {
    redirect('/admin/dashboard');
  }
  redirect(ROLE_DEFAULT_ROUTES[guard.role]);
}
