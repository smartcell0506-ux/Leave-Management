import { AdminAuditLogsView } from '@/components/admin/AdminAuditLogsView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminAuditLogsPage() {
  await enforceSuperAdminPage();
  return <AdminAuditLogsView />;
}
