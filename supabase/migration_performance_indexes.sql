-- =============================================================================
-- Ayodhya Police Leave Management System
-- Performance Optimization Migration:
--   1. Composite indexes for unit leave status, calendar, overlap, SLA & force lookups
--   2. Combined get_admin_pending_badge_counts() RPC (replaces 3 separate count roundtrips)
-- Idempotent: safe to run multiple times.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_leave_apps_unit_status_dates
  ON public.leave_applications(unit_id, status, start_date, end_date);

CREATE INDEX IF NOT EXISTS idx_leave_apps_created_desc
  ON public.leave_applications(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_approval_logs_action_created
  ON public.approval_logs(action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_profiles_active_unit
  ON public.profiles(is_active, unit_id);

CREATE INDEX IF NOT EXISTS idx_profiles_created_desc
  ON public.profiles(created_at DESC);

CREATE OR REPLACE FUNCTION public.get_admin_pending_badge_counts()
RETURNS TABLE (
  pending_transfers integer,
  open_discrepancies integer,
  open_password_resets integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RETURN QUERY SELECT 0, 0, 0;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*)::integer FROM public.unit_transfer_requests WHERE status = 'PENDING'),
    (SELECT COUNT(*)::integer FROM public.force_discrepancy_reports WHERE status = 'OPEN'),
    (SELECT COUNT(*)::integer FROM public.password_reset_requests WHERE status = 'OPEN');
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_pending_badge_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_admin_pending_badge_counts() TO authenticated;

NOTIFY pgrst, 'reload schema';
