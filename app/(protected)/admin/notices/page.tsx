import { HqNoticesManager } from '@/components/admin/HqNoticesManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminNoticesPage() {
  await enforceSuperAdminPage();
  return <HqNoticesManager />;
}
