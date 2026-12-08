import { redirect } from 'next/navigation';
import { getServerAuthContext } from '@/lib/supabase/profile';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';

export default async function AdminSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await getServerAuthContext();

  if (profile?.is_active) {
    const seats = [
      ...(profile.held_seats ?? []),
      ...(profile.seat ? [profile.seat] : []),
    ];
    const isSspOrHeadClerk =
      profile.role === 'AUTHORITY' &&
      seats.some(
        (s) =>
          s.authority_level === 4 || s.seat_code?.toUpperCase() === 'HEAD_CLERK'
      );

    if (profile.role !== 'SUPER_ADMIN' && !isSspOrHeadClerk) {
      redirect(ROLE_DEFAULT_ROUTES[profile.role]);
    }
  }

  return <>{children}</>;
}
