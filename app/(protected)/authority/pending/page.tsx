import { PendingApprovalsInbox } from '@/components/authority/PendingApprovalsInbox';
import { pickSearchParam } from '@/lib/url-params';

interface AuthorityPendingPageProps {
  searchParams: Promise<{
    sla?: string | string[];
  }>;
}

export default async function AuthorityPendingPage({
  searchParams,
}: AuthorityPendingPageProps) {
  const resolved = await searchParams;
  const initialSla = pickSearchParam(resolved.sla);
  return <PendingApprovalsInbox initialSla={initialSla} />;
}
