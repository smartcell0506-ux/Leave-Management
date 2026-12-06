'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import type { ProfileWithDetails } from '@/types/database';

interface AuthContextValue {
  userId: string | null;
  email: string | null;
  profile: ProfileWithDetails | null;
  isSigningOut: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

interface AuthProviderProps {
  initialUserId: string | null;
  initialEmail: string | null;
  initialProfile: ProfileWithDetails | null;
  children: React.ReactNode;
}

export function AuthProvider({
  initialUserId,
  initialEmail,
  initialProfile,
  children,
}: AuthProviderProps) {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(initialUserId);
  const [email, setEmail] = useState<string | null>(initialEmail);
  const [profile, setProfile] = useState<ProfileWithDetails | null>(initialProfile);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const profileStateRef = useRef({
    userId: initialUserId,
    hasProfile: Boolean(initialProfile),
  });

  useEffect(() => {
    profileStateRef.current = {
      userId,
      hasProfile: Boolean(profile),
    };
  }, [userId, profile]);

  const refreshProfile = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setUserId(null);
      setEmail(null);
      setProfile(null);
      return;
    }

    setUserId(user.id);
    setEmail(user.email ?? null);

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

    if (profileData) {
      let heldSeats: NonNullable<ProfileWithDetails['held_seats']> = [];
      if (profileData.role === 'AUTHORITY') {
        const seatOr = profileData.seat_id
          ? `id.eq.${profileData.seat_id},user_id.eq.${user.id},acting_user_id.eq.${user.id}`
          : `user_id.eq.${user.id},acting_user_id.eq.${user.id}`;
        const { data: heldSeatsData } = await supabase
          .from('seats')
          .select('id, seat_code, title_en, title_hi, authority_level')
          .or(seatOr);

        heldSeats = (
          (heldSeatsData ?? []) as NonNullable<ProfileWithDetails['held_seats']>
        ).sort((a, b) => {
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

      setProfile({
        ...profileData,
        rank: Array.isArray(profileData.rank)
          ? profileData.rank[0] ?? null
          : profileData.rank ?? null,
        unit: Array.isArray(profileData.unit)
          ? profileData.unit[0] ?? null
          : profileData.unit ?? null,
        seat: resolvedSeat,
        held_seats: heldSeats,
      } as ProfileWithDetails);
    } else {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session?.user) {
        setUserId(null);
        setEmail(null);
        setProfile(null);
        router.replace('/login');
        router.refresh();
        return;
      }

      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        const nextUserId = session.user.id;
        const alreadyLoaded =
          profileStateRef.current.userId === nextUserId &&
          profileStateRef.current.hasProfile;
        setUserId(nextUserId);
        setEmail(session.user.email ?? null);
        if (event === 'SIGNED_IN' && !alreadyLoaded) {
          void refreshProfile();
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router, refreshProfile]);

  const signOut = useCallback(async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      if (isSupabaseConfigured()) {
        const supabase = createClient();
        await supabase.auth.signOut();
      }
      router.replace('/login');
      router.refresh();
    } finally {
      setIsSigningOut(false);
    }
  }, [isSigningOut, router]);

  return (
    <AuthContext.Provider
      value={{
        userId,
        email,
        profile,
        isSigningOut,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
