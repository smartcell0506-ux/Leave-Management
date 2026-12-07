-- =============================================================================
-- Migration: Enable Supabase Realtime for public.leave_applications
-- =============================================================================
-- Idempotent publication setup so applicant dashboards receive instant
-- postgres_changes events (INSERT / UPDATE) filtered by applicant_id.
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'leave_applications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.leave_applications;
  END IF;
END
$$;

ALTER TABLE public.leave_applications REPLICA IDENTITY FULL;
