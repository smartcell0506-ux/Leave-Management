import { AdminDashboardView } from '@/components/admin/AdminDashboardView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminDashboardPage() {
  await enforceSuperAdminPage(true);
  return <AdminDashboardView />;
}
