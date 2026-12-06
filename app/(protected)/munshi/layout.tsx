import { redirect } from 'next/navigation';
import { getServerAuthContext } from '@/lib/supabase/profile';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';

export default async function MunshiSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await getServerAuthContext();

  if (profile?.is_active && profile.role !== 'MUNSHI') {
    redirect(ROLE_DEFAULT_ROUTES[profile.role]);
  }

  return <>{children}</>;
}
