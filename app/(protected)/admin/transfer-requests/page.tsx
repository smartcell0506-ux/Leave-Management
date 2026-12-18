import { TransferForceRequestsView } from '@/components/admin/TransferForceRequestsView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

interface AdminTransferRequestsPageProps {
  searchParams: Promise<{
    tab?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AdminTransferRequestsPage({
  searchParams,
}: AdminTransferRequestsPageProps) {
  await enforceSuperAdminPage();
  const resolved = await searchParams;
  return (
    <TransferForceRequestsView
      initialTab={pickSearchParam(resolved.tab)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
