import { UsersManager } from '@/components/admin/UsersManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export const dynamic = 'force-dynamic';

export default async function AdminUsersPage() {
  await enforceSuperAdminPage();
  const canCreateAuthUsers = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);

  return <UsersManager canCreateAuthUsers={canCreateAuthUsers} />;
}
