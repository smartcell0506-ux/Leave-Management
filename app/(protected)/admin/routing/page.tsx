import { RoutingMatrixManager } from '@/components/admin/RoutingMatrixManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

interface AdminRoutingPageProps {
  searchParams: Promise<{
    search?: string | string[];
  }>;
}

export default async function AdminRoutingPage({
  searchParams,
}: AdminRoutingPageProps) {
  await enforceSuperAdminPage();
  const resolved = await searchParams;
  return <RoutingMatrixManager initialSearch={pickSearchParam(resolved.search)} />;
}
