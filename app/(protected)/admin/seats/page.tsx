import { SeatsManager } from '@/components/admin/SeatsManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminSeatsPage() {
  await enforceSuperAdminPage();
  return <SeatsManager />;
}
