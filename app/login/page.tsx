import { redirect } from 'next/navigation';
import { getServerAuthContext } from '@/lib/supabase/profile';
import { ROLE_DEFAULT_ROUTES } from '@/lib/navigation';
import { LoginForm } from '@/components/login/LoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const { userId, profile } = await getServerAuthContext();

  if (userId && profile?.is_active) {
    redirect(ROLE_DEFAULT_ROUTES[profile.role]);
  }

  return <LoginForm />;
}
