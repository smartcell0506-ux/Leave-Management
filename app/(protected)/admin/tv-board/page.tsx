import { LiveTvBoardView } from '@/components/admin/LiveTvBoardView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

export const dynamic = 'force-dynamic';

interface AdminTvBoardPageProps {
  searchParams: Promise<{
    tab?: string | string[];
    circle?: string | string[];
  }>;
}

export default async function AdminTvBoardPage({
  searchParams,
}: AdminTvBoardPageProps) {
  await enforceSuperAdminPage(true);
  const resolved = await searchParams;
  return (
    <LiveTvBoardView
      initialTab={pickSearchParam(resolved.tab)}
      initialCircle={pickSearchParam(resolved.circle)}
    />
  );
}
