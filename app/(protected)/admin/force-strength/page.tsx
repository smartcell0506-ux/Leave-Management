import { ForceStrengthBoardView } from '@/components/admin/ForceStrengthBoardView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

interface AdminForceStrengthPageProps {
  searchParams: Promise<{
    tab?: string | string[];
    circle?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AdminForceStrengthPage({
  searchParams,
}: AdminForceStrengthPageProps) {
  await enforceSuperAdminPage(true);
  const resolved = await searchParams;
  return (
    <ForceStrengthBoardView
      initialTab={pickSearchParam(resolved.tab)}
      initialCircle={pickSearchParam(resolved.circle)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
