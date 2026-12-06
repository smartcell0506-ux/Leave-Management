import { UsersManager } from '@/components/admin/UsersManager';

export const dynamic = 'force-dynamic';

export default function AdminUsersPage() {
  const canCreateAuthUsers = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);

  return <UsersManager canCreateAuthUsers={canCreateAuthUsers} />;
}
