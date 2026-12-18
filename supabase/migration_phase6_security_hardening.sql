-- =============================================================================
-- Migration: Phase 6 Database Security & Index Hardening
-- Safe, Additive & Idempotent:
--   1. Pins search_path = public on all 4 mutable-search-path trigger functions.
--   2. Revokes direct RPC EXECUTE from PUBLIC/anon/authenticated on trigger functions
--      (Postgres triggers execute internally regardless of RPC grants).
--   3. Adds covering B-tree indexes for all 20 unindexed foreign keys.
-- Preserves all intentional RPCs (verify-pass, leave workflow, transfers, cron)
-- and RLS helper functions used by authenticated row policies.
-- =============================================================================

-- 1. Lock search_path on remaining mutable trigger functions
ALTER FUNCTION public.set_updated_at() SET search_path = public;
ALTER FUNCTION public.enforce_immutable_applied_days() SET search_path = public;
ALTER FUNCTION public.protect_super_admin_profile() SET search_path = public;
ALTER FUNCTION public.clear_stale_auto_acting_on_manual_seat_edit() SET search_path = public;

-- 2. Revoke direct API/RPC execution on all trigger functions
REVOKE ALL ON FUNCTION public.cleanup_duties_on_transfer_approval() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_duties_on_unit_transfer_joining() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_leave_application_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_leave_current_level_assigned_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_leave_with_external_duty_and_ssi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_audit_blackout_periods() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_audit_hq_notices() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_audit_leave_rules() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_audit_profiles() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_audit_seats() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_audit_transfer_and_discrepancy() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_leave_application_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_stale_auto_acting_on_manual_seat_edit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_immutable_applied_days() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_super_admin_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

-- 3. Add covering indexes for all 20 unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor_id
  ON public.admin_audit_logs(actor_id);

CREATE INDEX IF NOT EXISTS idx_blackout_periods_created_by
  ON public.blackout_periods(created_by);

CREATE INDEX IF NOT EXISTS idx_blackout_periods_unit_id
  ON public.blackout_periods(unit_id);

CREATE INDEX IF NOT EXISTS idx_duty_posts_created_by
  ON public.duty_posts(created_by);

CREATE INDEX IF NOT EXISTS idx_external_duty_deployments_marked_by
  ON public.external_duty_deployments(marked_by);

CREATE INDEX IF NOT EXISTS idx_external_duty_deployments_returned_by
  ON public.external_duty_deployments(returned_by);

CREATE INDEX IF NOT EXISTS idx_external_duty_types_created_by
  ON public.external_duty_types(created_by);

CREATE INDEX IF NOT EXISTS idx_force_discrepancy_reports_reported_by
  ON public.force_discrepancy_reports(reported_by);

CREATE INDEX IF NOT EXISTS idx_force_discrepancy_reports_resolved_by
  ON public.force_discrepancy_reports(resolved_by);

CREATE INDEX IF NOT EXISTS idx_hq_notices_created_by
  ON public.hq_notices(created_by);

CREATE INDEX IF NOT EXISTS idx_password_reset_requests_resolved_by
  ON public.password_reset_requests(resolved_by);

CREATE INDEX IF NOT EXISTS idx_profiles_duty_post_code
  ON public.profiles(duty_post_code);

CREATE INDEX IF NOT EXISTS idx_profiles_rank_id
  ON public.profiles(rank_id);

CREATE INDEX IF NOT EXISTS idx_routing_matrix_level_2_seat_id
  ON public.routing_matrix(level_2_seat_id);

CREATE INDEX IF NOT EXISTS idx_routing_matrix_level_3_seat_id
  ON public.routing_matrix(level_3_seat_id);

CREATE INDEX IF NOT EXISTS idx_routing_matrix_level_4_seat_id
  ON public.routing_matrix(level_4_seat_id);

CREATE INDEX IF NOT EXISTS idx_system_settings_updated_by
  ON public.system_settings(updated_by);

CREATE INDEX IF NOT EXISTS idx_unit_transfer_requests_joined_recorded_by
  ON public.unit_transfer_requests(joined_recorded_by);

CREATE INDEX IF NOT EXISTS idx_unit_transfer_requests_requested_by
  ON public.unit_transfer_requests(requested_by);

CREATE INDEX IF NOT EXISTS idx_unit_transfer_requests_reviewed_by
  ON public.unit_transfer_requests(reviewed_by);

NOTIFY pgrst, 'reload schema';
