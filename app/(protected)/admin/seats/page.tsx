import { SeatsManager } from '@/components/admin/SeatsManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

interface AdminSeatsPageProps {
  searchParams: Promise<{
    filter?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AdminSeatsPage({
  searchParams,
}: AdminSeatsPageProps) {
  await enforceSuperAdminPage();
  const resolved = await searchParams;
  return (
    <SeatsManager
      initialFilter={pickSearchParam(resolved.filter)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
