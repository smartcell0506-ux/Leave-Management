import { ForceStrengthBoardView } from '@/components/admin/ForceStrengthBoardView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export default async function AdminForceStrengthPage() {
  await enforceSuperAdminPage(true);
  return <ForceStrengthBoardView />;
}
