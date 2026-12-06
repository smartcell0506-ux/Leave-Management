import { redirect } from 'next/navigation';
import { getServerAuthContext } from '@/lib/supabase/profile';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';
import { AuthProvider } from '@/components/providers/AuthProvider';
import { AppShell } from '@/components/layout/AppShell';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { userId, email, profile } = await getServerAuthContext();

  if (!userId) {
    redirect('/login');
  }

  if (profile?.is_active) {
    redirect(ROLE_DEFAULT_ROUTES[profile.role]);
  }

  return (
    <AuthProvider
      initialUserId={userId}
      initialEmail={email}
      initialProfile={profile}
    >
      <AppShell>
        <div />
      </AppShell>
    </AuthProvider>
  );
}
