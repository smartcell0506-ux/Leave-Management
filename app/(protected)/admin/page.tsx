import { redirect } from 'next/navigation';
import { getServerAuthContext } from '@/lib/supabase/profile';

export default async function AdminIndexPage() {
  const { profile } = await getServerAuthContext();
  const seats = [
    ...(profile?.held_seats ?? []),
    ...(profile?.seat ? [profile.seat] : []),
  ];
  const isSsp = seats.some((s) => s.authority_level === 4);
  const isHeadClerk = seats.some(
    (s) => s.seat_code?.toUpperCase() === 'HEAD_CLERK'
  );

  if (profile?.role === 'AUTHORITY' && isHeadClerk && !isSsp) {
    redirect('/admin/hob-register');
  }

  redirect('/admin/dashboard');
}
