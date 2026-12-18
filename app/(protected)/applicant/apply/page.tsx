import { ApplyLeaveForm } from '@/components/applicant/ApplyLeaveForm';
import { pickSearchParam } from '@/lib/url-params';

interface ApplicantApplyPageProps {
  searchParams: Promise<{
    leaveType?: string | string[];
    days?: string | string[];
    reason?: string | string[];
    address?: string | string[];
  }>;
}

export default async function ApplicantApplyPage({
  searchParams,
}: ApplicantApplyPageProps) {
  const resolved = await searchParams;
  return (
    <ApplyLeaveForm
      initialLeaveType={pickSearchParam(resolved.leaveType)}
      initialDays={pickSearchParam(resolved.days)}
      initialReason={pickSearchParam(resolved.reason)}
      initialAddress={pickSearchParam(resolved.address)}
    />
  );
}
