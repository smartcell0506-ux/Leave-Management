import { MasterLeaveTrackerView } from '@/components/admin/MasterLeaveTrackerView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminMasterLeavesPage() {
  await enforceSuperAdminPage();
  return <MasterLeaveTrackerView />;
}
