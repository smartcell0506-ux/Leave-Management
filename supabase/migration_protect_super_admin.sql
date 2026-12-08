-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration:
--   1. Absolute Database-Level Protection for SUPER_ADMIN accounts
--   2. Support REMINDER_SENT action in public.approval_logs for Master Control Room
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- 1. Trigger to strictly block deleting, deactivating, or demoting any SUPER_ADMIN
CREATE OR REPLACE FUNCTION public.protect_super_admin_profile()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Protected: SUPER_ADMIN account cannot be deleted, deactivated, or demoted.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'SUPER_ADMIN' AND (
      NEW.is_active IS DISTINCT FROM true
      OR NEW.role IS DISTINCT FROM 'SUPER_ADMIN'
    ) THEN
      RAISE EXCEPTION 'Protected: SUPER_ADMIN account cannot be deleted, deactivated, or demoted.';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_super_admin ON public.profiles;
CREATE TRIGGER trg_protect_super_admin
  BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_super_admin_profile();

-- 2. Extend approval_logs action check constraint to include REMINDER_SENT
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'approval_logs'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE public.approval_logs DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END;
$$;

ALTER TABLE public.approval_logs
  ADD CONSTRAINT approval_logs_action_check
  CHECK (
    action IN (
      'RECOMMEND',
      'NOT_RECOMMEND',
      'NOT_RECOMMENDED',
      'APPROVE',
      'REJECT',
      'CANCEL',
      'RECALL',
      'AUTO_ESCALATE',
      'AUTO_EXPIRE',
      'REMINDER_SENT'
    )
  );
