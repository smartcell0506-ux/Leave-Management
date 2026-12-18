import { UsersManager } from '@/components/admin/UsersManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export const dynamic = 'force-dynamic';

function pickSingleParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return (val[0] ?? '').trim();
  return typeof val === 'string' ? val.trim() : '';
}

interface AdminUsersPageProps {
  searchParams: Promise<{
    search?: string | string[];
    unit?: string | string[];
    filter?: string | string[];
    resetUser?: string | string[];
  }>;
}

export default async function AdminUsersPage({
  searchParams,
}: AdminUsersPageProps) {
  await enforceSuperAdminPage();
  const canCreateAuthUsers = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const resolved = await searchParams;

  const initialSearch = pickSingleParam(resolved.search);
  const initialUnit = pickSingleParam(resolved.unit);
  const initialFilter = pickSingleParam(resolved.filter);
  const initialResetUserId = pickSingleParam(resolved.resetUser);

  return (
    <UsersManager
      canCreateAuthUsers={canCreateAuthUsers}
      initialSearch={initialSearch}
      initialUnit={initialUnit}
      initialFilter={initialFilter}
      initialResetUserId={initialResetUserId}
    />
  );
}
