import { redirect } from 'next/navigation';
import { getServerAuthContext } from '@/lib/supabase/profile';
import { AuthProvider } from '@/components/providers/AuthProvider';
import { ToastProvider } from '@/components/providers/ToastProvider';
import { AppShell } from '@/components/layout/AppShell';

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { userId, email, profile } = await getServerAuthContext();

  if (!userId) {
    redirect('/login');
  }

  return (
    <AuthProvider
      initialUserId={userId}
      initialEmail={email}
      initialProfile={profile}
    >
      <ToastProvider>
        <AppShell>{children}</AppShell>
      </ToastProvider>
    </AuthProvider>
  );
}
