import { UnitLeaveStatusView } from '@/components/authority/UnitLeaveStatusView';
import { pickSearchParam } from '@/lib/url-params';

interface AuthorityUnitStatusPageProps {
  searchParams: Promise<{
    status?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AuthorityUnitStatusPage({
  searchParams,
}: AuthorityUnitStatusPageProps) {
  const resolved = await searchParams;
  return (
    <UnitLeaveStatusView
      initialStatus={pickSearchParam(resolved.status)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
