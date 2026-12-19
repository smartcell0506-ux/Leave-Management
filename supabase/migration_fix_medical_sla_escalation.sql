-- =============================================================================
-- Migration: Fix 24h SLA Auto-Escalation for Backdated MEDICAL Leaves
-- =============================================================================
-- Backdated MEDICAL leaves remain PENDING for up to 3 days under
-- expire_unactioned_leaves(), so escalate_overdue_leaves() must include any
-- active MEDICAL application within that approval window instead of skipping
-- rows where start_date < today (IST).
-- Preserves COALESCE(routing_unit_id, unit_id) routing for RJB/out-duty leaves.
-- Safe & Idempotent: Run anytime in Supabase SQL Editor.
-- =============================================================================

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
      AND (
        start_date >= v_today_ist
        OR (
          leave_type = 'MEDICAL'
          AND (
            end_date >= v_today_ist
            OR (created_at AT TIME ZONE 'Asia/Kolkata')::date > (v_today_ist - 3)
          )
        )
      )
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
    WHERE unit_id = COALESCE(v_app.routing_unit_id, v_app.unit_id);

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
