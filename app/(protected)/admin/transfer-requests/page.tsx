import { TransferForceRequestsView } from '@/components/admin/TransferForceRequestsView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminTransferRequestsPage() {
  await enforceSuperAdminPage();
  return <TransferForceRequestsView />;
}
