import { LeaveRulesManager } from '@/components/admin/LeaveRulesManager';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminLeaveRulesPage() {
  await enforceSuperAdminPage();
  return <LeaveRulesManager />;
}
