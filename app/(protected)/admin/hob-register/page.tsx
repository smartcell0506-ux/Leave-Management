import { HobRegisterView } from '@/components/admin/HobRegisterView';
import { pickSearchParam } from '@/lib/url-params';

interface AdminHobRegisterPageProps {
  searchParams: Promise<{
    unit?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AdminHobRegisterPage({
  searchParams,
}: AdminHobRegisterPageProps) {
  const resolved = await searchParams;
  return (
    <HobRegisterView
      initialUnit={pickSearchParam(resolved.unit)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
