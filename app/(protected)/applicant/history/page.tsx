import { LeaveHistoryView } from '@/components/applicant/LeaveHistoryView';
import { pickSearchParam } from '@/lib/url-params';

interface ApplicantHistoryPageProps {
  searchParams: Promise<{
    app?: string | string[];
  }>;
}

export default async function ApplicantHistoryPage({
  searchParams,
}: ApplicantHistoryPageProps) {
  const resolved = await searchParams;
  return <LeaveHistoryView initialAppId={pickSearchParam(resolved.app)} />;
}
