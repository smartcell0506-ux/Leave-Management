import { RoutingMatrixManager } from '@/components/admin/RoutingMatrixManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminRoutingPage() {
  await enforceSuperAdminPage();
  return <RoutingMatrixManager />;
}
