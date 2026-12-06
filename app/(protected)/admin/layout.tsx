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
    const isSspOrHeadClerk =
      profile.role === 'AUTHORITY' &&
      (profile.seat?.authority_level === 4 ||
        profile.seat?.seat_code?.toUpperCase() === 'HEAD_CLERK');

    if (profile.role !== 'SUPER_ADMIN' && !isSspOrHeadClerk) {
      redirect(ROLE_DEFAULT_ROUTES[profile.role]);
    }
  }

  return <>{children}</>;
}
