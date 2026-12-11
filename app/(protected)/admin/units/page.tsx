import { UnitsManager } from '@/components/admin/UnitsManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminUnitsPage() {
  await enforceSuperAdminPage();
  return <UnitsManager />;
}
