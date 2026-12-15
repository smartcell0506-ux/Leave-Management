import { LiveTvBoardView } from '@/components/admin/LiveTvBoardView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';

export const dynamic = 'force-dynamic';

export default async function AdminTvBoardPage() {
  await enforceSuperAdminPage(true);
  return <LiveTvBoardView />;
}
