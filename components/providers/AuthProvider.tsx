'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import type { ProfileWithDetails } from '@/types/database';

interface AuthContextValue {
  userId: string | null;
  email: string | null;
  profile: ProfileWithDetails | null;
  profileError: boolean;
  isLoading: boolean;
  profileResolved: boolean;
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
  const [profileError, setProfileError] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(
    Boolean(initialUserId && !initialProfile)
  );
  const [profileResolved, setProfileResolved] = useState<boolean>(
    Boolean(initialProfile) || !initialUserId
  );
  const [isSigningOut, setIsSigningOut] = useState(false);
  const isSigningOutRef = useRef(false);
  const isRefreshingRef = useRef(false);
  const profileStateRef = useRef({
    userId: initialUserId,
    hasProfile: Boolean(initialProfile),
    profileResolved: Boolean(initialProfile) || !initialUserId,
  });

  useEffect(() => {
    profileStateRef.current = {
      userId,
      hasProfile: Boolean(profile),
      profileResolved,
    };
  }, [userId, profile, profileResolved]);

  const refreshProfile = useCallback(async () => {
    if (!isSupabaseConfigured() || isSigningOutRef.current || isRefreshingRef.current) {
      return;
    }
    isRefreshingRef.current = true;
    // Keep mounted portal visible during background profile syncs so updates never blank the screen
    if (!profileStateRef.current.hasProfile) {
      setIsLoading(true);
      setProfileResolved(false);
    }
    setProfileError(false);

    try {
      const supabase = createClient();
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (isSigningOutRef.current) return;

      if (userError) {
        setProfileError(true);
        return;
      }

      if (!user) {
        if (profileStateRef.current.userId && typeof window !== 'undefined') {
          setUserId(null);
          setEmail(null);
          setProfile(null);
          window.location.replace('/login');
          return;
        }
        setUserId(null);
        setEmail(null);
        setProfile(null);
        return;
      }

      setUserId(user.id);
      setEmail(user.email ?? null);

      const { data: profileData, error: clientError } = await supabase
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
        duty_post_code,
        duty_post_note,
        duty_post_updated_at,
        is_active,
        created_at,
        updated_at,
        rank:ranks (id, name_en, name_hi, code, is_ministerial),
        unit:units!profiles_unit_id_fkey (id, name_en, name_hi, unit_type),
        seat:seats (id, seat_code, title_en, title_hi, authority_level),
        duty_post:duty_posts (code, name_en, name_hi, short_label, is_station_desk)
      `
        )
        .eq('id', user.id)
        .maybeSingle();

      if (isSigningOutRef.current) return;

      if (!clientError && profileData) {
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
          duty_post: Array.isArray(profileData.duty_post)
            ? profileData.duty_post[0] ?? null
            : profileData.duty_post ?? null,
          held_seats: heldSeats,
        } as unknown as ProfileWithDetails);
        return;
      }

      // Server-side resilient fallback (handles PostgREST reload or client join hiccups)
      const meRes = await fetch('/api/auth/me', { cache: 'no-store' });
      if (isSigningOutRef.current) return;

      if (meRes.ok) {
        const meJson = (await meRes.json()) as {
          profile?: ProfileWithDetails | null;
        };
        if (meJson.profile) {
          setProfile(meJson.profile);
          return;
        }
      }

      setProfileError(true);
    } catch {
      if (!isSigningOutRef.current) {
        setProfileError(true);
      }
    } finally {
      isRefreshingRef.current = false;
      if (!isSigningOutRef.current) {
        setIsLoading(false);
        setProfileResolved(true);
      }
    }
  }, []);

  useEffect(() => {
    if (initialUserId && !initialProfile) {
      queueMicrotask(() => {
        void refreshProfile();
      });
    }
  }, [initialUserId, initialProfile, refreshProfile]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (isSigningOutRef.current) return;

      if (event === 'SIGNED_OUT') {
        isSigningOutRef.current = true;
        setIsSigningOut(true);
        window.location.replace('/login');
        return;
      }

      if (!session?.user) {
        return;
      }

      if (
        event === 'INITIAL_SESSION' ||
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED'
      ) {
        const nextUserId = session.user.id;
        const alreadyLoaded =
          profileStateRef.current.userId === nextUserId &&
          profileStateRef.current.hasProfile &&
          profileStateRef.current.profileResolved;
        setUserId(nextUserId);
        setEmail(session.user.email ?? null);
        if (!alreadyLoaded && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
          setIsLoading(true);
          setProfileResolved(false);
          void refreshProfile();
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router, refreshProfile]);

  // Keep client role/seat state synchronized live if promoted/demoted (e.g. Auto-SSI Acting Charge)
  useEffect(() => {
    if (!userId || !isSupabaseConfigured()) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`auth-profile-sync-${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${userId}`,
        },
        () => {
          void refreshProfile();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, refreshProfile]);

  const signOut = useCallback(async () => {
    if (isSigningOutRef.current) return;
    isSigningOutRef.current = true;
    setIsSigningOut(true);
    try {
      if (isSupabaseConfigured()) {
        const supabase = createClient();
        await supabase.auth.signOut();
      }
    } finally {
      window.location.replace('/login');
    }
  }, []);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      userId,
      email,
      profile,
      profileError,
      isLoading,
      profileResolved,
      isSigningOut,
      signOut,
      refreshProfile,
    }),
    [
      userId,
      email,
      profile,
      profileError,
      isLoading,
      profileResolved,
      isSigningOut,
      signOut,
      refreshProfile,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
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
