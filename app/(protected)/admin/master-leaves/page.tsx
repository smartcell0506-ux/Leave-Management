import { MasterLeaveTrackerView } from '@/components/admin/MasterLeaveTrackerView';
import { enforceSuperAdminPage } from '@/lib/supabase/profile';
import { pickSearchParam } from '@/lib/url-params';

interface AdminMasterLeavesPageProps {
  searchParams: Promise<{
    status?: string | string[];
    slice?: string | string[];
    unit?: string | string[];
    seat?: string | string[];
    search?: string | string[];
  }>;
}

export default async function AdminMasterLeavesPage({
  searchParams,
}: AdminMasterLeavesPageProps) {
  await enforceSuperAdminPage();
  const resolved = await searchParams;
  return (
    <MasterLeaveTrackerView
      initialStatus={pickSearchParam(resolved.status)}
      initialSlice={pickSearchParam(resolved.slice)}
      initialUnit={pickSearchParam(resolved.unit)}
      initialSeat={pickSearchParam(resolved.seat)}
      initialSearch={pickSearchParam(resolved.search)}
    />
  );
}
