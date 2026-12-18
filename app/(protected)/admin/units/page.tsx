import { UnitsManager } from '@/components/admin/UnitsManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

interface AdminUnitsPageProps {
  searchParams: Promise<{
    filter?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AdminUnitsPage({
  searchParams,
}: AdminUnitsPageProps) {
  await enforceSuperAdminPage();
  const resolved = await searchParams;
  return (
    <UnitsManager
      initialFilter={pickSearchParam(resolved.filter)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
