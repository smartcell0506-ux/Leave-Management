-- =============================================================================
-- Migration: Configurable Approval Time Limit (SLA) Rules (L1, L2, L3 ONLY)
-- =============================================================================
-- Rules & Constraints:
--   1. public.system_settings stores SLA keys ONLY for Level 1, Level 2, Level 3:
--        - sla_l1_hours = '24' (Level 1: SHO / Branch Incharge)
--        - sla_l2_hours = '24' (Level 2: CO)
--        - sla_l3_hours = '24' (Level 3: Addl. SP)
--        - sla_breach_action = 'ALERT_ONLY' ('ALERT_ONLY' | 'AUTO_ESCALATE')
--   2. Level 4 (SSP) has UNLIMITED time: NO sla_l4_hours key, NEVER overdue,
--      and NEVER auto-escalated.
--   3. public.leave_applications.current_level_assigned_at resets automatically
--      on creation and on every stage/seat transition.
--   4. Strictly preserves Midnight Auto-Expiry (expire_unactioned_leaves is NOT
--      modified). SLA auto-escalation ONLY touches PENDING rows where
--      start_date >= today (IST) and current_stage IN (1, 2, 3).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.system_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  description text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT system_settings_no_l4_sla CHECK (key <> 'sla_l4_hours')
);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_settings TO authenticated;
GRANT ALL PRIVILEGES ON public.system_settings TO service_role;

DROP POLICY IF EXISTS system_settings_select_authenticated ON public.system_settings;
CREATE POLICY system_settings_select_authenticated ON public.system_settings
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS system_settings_admin_all ON public.system_settings;
CREATE POLICY system_settings_admin_all ON public.system_settings
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

INSERT INTO public.system_settings (key, value, description)
VALUES
  ('sla_l1_hours', '24', 'Level 1 (SHO / Branch Incharge) pending approval time limit in hours'),
  ('sla_l2_hours', '24', 'Level 2 (CO) pending approval time limit in hours'),
  ('sla_l3_hours', '24', 'Level 3 (Addl. SP) pending approval time limit in hours'),
  ('sla_breach_action', 'ALERT_ONLY', 'SLA breach action: ALERT_ONLY or AUTO_ESCALATE (L4 SSP always unlimited)')
ON CONFLICT (key) DO NOTHING;

-- Ensure current_level_assigned_at exists on public.leave_applications
ALTER TABLE public.leave_applications
  ADD COLUMN IF NOT EXISTS current_level_assigned_at timestamptz DEFAULT now();

UPDATE public.leave_applications
SET current_level_assigned_at = COALESCE(stage_received_at, created_at, now())
WHERE current_level_assigned_at IS NULL;

ALTER TABLE public.leave_applications
  ALTER COLUMN current_level_assigned_at SET DEFAULT now();

ALTER TABLE public.leave_applications
  ALTER COLUMN current_level_assigned_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leave_apps_sla_level_assigned
  ON public.leave_applications(status, current_stage, current_level_assigned_at);

-- Automatically maintain current_level_assigned_at whenever an application is
-- created or moves between authority stages/seats
CREATE OR REPLACE FUNCTION public.sync_leave_current_level_assigned_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.current_level_assigned_at := COALESCE(
      NEW.current_level_assigned_at,
      NEW.stage_received_at,
      now()
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.current_stage IS DISTINCT FROM OLD.current_stage
       OR NEW.current_seat_id IS DISTINCT FROM OLD.current_seat_id THEN
      NEW.current_level_assigned_at := now();
    ELSIF NEW.current_level_assigned_at IS NULL THEN
      NEW.current_level_assigned_at := COALESCE(
        OLD.current_level_assigned_at,
        NEW.stage_received_at,
        OLD.created_at,
        now()
      );
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_sync_leave_current_level_assigned_at ON public.leave_applications;
CREATE TRIGGER trg_zz_sync_leave_current_level_assigned_at
  BEFORE INSERT OR UPDATE ON public.leave_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_leave_current_level_assigned_at();

-- Configurable SLA Auto-Escalation strictly for L1, L2, L3 ONLY
-- Leaves whose start_date < today (IST) are left strictly to expire_unactioned_leaves().
CREATE OR REPLACE FUNCTION public.escalate_overdue_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app public.leave_applications%ROWTYPE;
  v_route public.routing_matrix%ROWTYPE;
  v_next_stage smallint;
  v_next_seat uuid;
  v_count integer := 0;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_breach_action text := 'ALERT_ONLY';
  v_l1_hours integer := 24;
  v_l2_hours integer := 24;
  v_l3_hours integer := 24;
  v_limit_hours integer := 24;
  v_raw_val text;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role')
     AND NOT public.is_super_admin()
     AND NOT public.is_ssp_authority() THEN
    RAISE EXCEPTION 'Forbidden: only Super Admin, SSP, or system cron may trigger escalation';
  END IF;

  SELECT upper(trim(value))
  INTO v_breach_action
  FROM public.system_settings
  WHERE key = 'sla_breach_action';

  IF COALESCE(v_breach_action, 'ALERT_ONLY') <> 'AUTO_ESCALATE' THEN
    RETURN 0;
  END IF;

  SELECT trim(value) INTO v_raw_val FROM public.system_settings WHERE key = 'sla_l1_hours';
  IF v_raw_val ~ '^[0-9]+$' AND v_raw_val::integer >= 1 THEN
    v_l1_hours := v_raw_val::integer;
  END IF;

  SELECT trim(value) INTO v_raw_val FROM public.system_settings WHERE key = 'sla_l2_hours';
  IF v_raw_val ~ '^[0-9]+$' AND v_raw_val::integer >= 1 THEN
    v_l2_hours := v_raw_val::integer;
  END IF;

  SELECT trim(value) INTO v_raw_val FROM public.system_settings WHERE key = 'sla_l3_hours';
  IF v_raw_val ~ '^[0-9]+$' AND v_raw_val::integer >= 1 THEN
    v_l3_hours := v_raw_val::integer;
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  FOR v_app IN
    SELECT *
    FROM public.leave_applications
    WHERE status = 'PENDING'
      AND current_stage IN (1, 2, 3)
      AND start_date >= v_today_ist
      AND (now() - COALESCE(current_level_assigned_at, stage_received_at)) > make_interval(
        hours => CASE current_stage
          WHEN 1 THEN v_l1_hours
          WHEN 2 THEN v_l2_hours
          ELSE v_l3_hours
        END
      )
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO v_route
    FROM public.routing_matrix
    WHERE unit_id = v_app.unit_id;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_limit_hours := CASE v_app.current_stage
      WHEN 1 THEN v_l1_hours
      WHEN 2 THEN v_l2_hours
      ELSE v_l3_hours
    END;

    v_next_stage := NULL;
    v_next_seat := NULL;

    IF v_app.current_stage < 2 AND v_route.level_2_seat_id IS NOT NULL THEN
      v_next_stage := 2;
      v_next_seat := v_route.level_2_seat_id;
    ELSIF v_app.current_stage < 3 AND v_route.level_3_seat_id IS NOT NULL THEN
      v_next_stage := 3;
      v_next_seat := v_route.level_3_seat_id;
    ELSIF v_app.current_stage < 4 AND v_route.level_4_seat_id IS NOT NULL THEN
      v_next_stage := 4;
      v_next_seat := v_route.level_4_seat_id;
    END IF;

    IF v_next_seat IS NOT NULL THEN
      UPDATE public.leave_applications
      SET
        current_stage = v_next_stage,
        current_seat_id = v_next_seat,
        stage_received_at = now(),
        current_level_assigned_at = now()
      WHERE id = v_app.id;

      INSERT INTO public.approval_logs (
        application_id,
        actor_seat_id,
        actor_name,
        action,
        days_recommended,
        remarks
      ) VALUES (
        v_app.id,
        v_app.current_seat_id,
        'System Auto-Escalation',
        'AUTO_ESCALATE',
        v_app.current_recommended_days,
        'Auto-escalated after exceeding Level ' || v_app.current_stage || ' SLA (' || v_limit_hours || 'h) without action'
      );

      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.escalate_overdue_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.escalate_overdue_leaves() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
