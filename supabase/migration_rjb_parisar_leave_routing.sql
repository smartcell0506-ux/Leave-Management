-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: RJB Parisar Duty Leave Routing & Independent RJB Parisar GD Desk
--
-- Features:
--   1. Adds routing_unit_id to external_duty_types (links RJB_DUTY -> RJB Parisar Suraksha)
--      and routing_unit_id to leave_applications (stores routing override while keeping
--      leave_applications.unit_id anchored to the applicant's substantive home Thana/Unit).
--   2. Ensures 'RJB Parisar Suraksha' unit exists with OWN independent GD (gd_unit_id = NULL).
--   3. Creates Level 1 seat RJB_PARISAR_CHOWKI_INCHARGE ('RJB Parisar Chowki Incharge' /
--      'आरजेबी परिसर चौकी प्रभारी', unassigned user_id = NULL) and ensures CO_PARISAR (L2),
--      ASP_SECURITY (L3), SSP_AYODHYA (L4) routing_matrix on RJB Parisar Suraksha.
--   4. Auto-routes leaves submitted while on active RJB_DUTY via RJB Parisar Suraksha ->
--      CO Parisar -> Addl. SP Security -> SSP Ayodhya in validate_leave_application_insert(),
--      process_leave_action(), and escalate_overdue_leaves().
--   5. Routes GD Departure/Return & Recall strictly to COALESCE(routing_unit_id, unit_id)
--      so ONLY RJB Parisar Suraksha's own GD Munshi handles RJB-routed leaves & permanent
--      RJB Parisar staff, while Thana strength/TV board stays accurate on the home Thana.
--   6. Updates Authority & External Deployment RLS so RJB Parisar Chowki Incharge,
--      CO Parisar, Addl. SP Security & RJB Munshi can view incoming RJB_DUTY staff.
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema Additions
-- -----------------------------------------------------------------------------
ALTER TABLE public.external_duty_types
  ADD COLUMN IF NOT EXISTS routing_unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_external_duty_types_routing
  ON public.external_duty_types(routing_unit_id)
  WHERE routing_unit_id IS NOT NULL;

ALTER TABLE public.leave_applications
  ADD COLUMN IF NOT EXISTS routing_unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leave_apps_routing_unit_status
  ON public.leave_applications(routing_unit_id, status)
  WHERE routing_unit_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. RJB Parisar Suraksha Unit (Own GD), Chowki Incharge Seat & Routing Matrix
-- -----------------------------------------------------------------------------
INSERT INTO public.seats (
  seat_code,
  title_en,
  title_hi,
  authority_level,
  current_officer_name,
  current_officer_mobile
)
VALUES
  (
    'RJB_PARISAR_CHOWKI_INCHARGE',
    'RJB Parisar Chowki Incharge',
    'आरजेबी परिसर चौकी प्रभारी',
    1,
    NULL,
    NULL
  ),
  (
    'CO_PARISAR',
    'CO Parisar',
    'क्षेत्राधिकारी परिसर',
    2,
    NULL,
    NULL
  ),
  (
    'ASP_SECURITY',
    'Addl. SP Security',
    'अपर पुलिस अधीक्षक सुरक्षा',
    3,
    NULL,
    NULL
  ),
  (
    'SSP_AYODHYA',
    'SSP Ayodhya',
    'वरिष्ठ पुलिस अधीक्षक अयोध्या',
    4,
    NULL,
    NULL
  )
ON CONFLICT (seat_code) DO UPDATE
SET
  title_en = CASE
    WHEN public.seats.seat_code = 'RJB_PARISAR_CHOWKI_INCHARGE'
      THEN EXCLUDED.title_en
    ELSE public.seats.title_en
  END,
  title_hi = CASE
    WHEN public.seats.seat_code = 'RJB_PARISAR_CHOWKI_INCHARGE'
      THEN EXCLUDED.title_hi
    ELSE public.seats.title_hi
  END;

DO $$
DECLARE
  v_rjb_unit_id uuid;
  v_l1_seat_id uuid;
  v_l2_seat_id uuid;
  v_l3_seat_id uuid;
  v_l4_seat_id uuid;
BEGIN
  -- Locate or create RJB Parisar Suraksha unit
  SELECT id
  INTO v_rjb_unit_id
  FROM public.units
  WHERE lower(trim(name_en)) IN (
    'rjb parisar suraksha',
    'rjb parisar',
    'rjb parisar office'
  )
  ORDER BY (lower(trim(name_en)) = 'rjb parisar suraksha') DESC, created_at ASC
  LIMIT 1;

  IF v_rjb_unit_id IS NULL THEN
    INSERT INTO public.units (name_en, name_hi, unit_type, is_active, gd_unit_id)
    VALUES (
      'RJB Parisar Suraksha',
      'रामजन्मभूमि परिसर सुरक्षा',
      'SSP_OFFICE',
      true,
      NULL
    )
    RETURNING id INTO v_rjb_unit_id;
  ELSE
    -- Operate as Own Independent GD Desk (do NOT forward GD to Reserve Police Lines)
    UPDATE public.units
    SET gd_unit_id = NULL,
        is_active = true
    WHERE id = v_rjb_unit_id;
  END IF;

  SELECT id INTO v_l1_seat_id FROM public.seats WHERE seat_code = 'RJB_PARISAR_CHOWKI_INCHARGE' LIMIT 1;
  SELECT id INTO v_l2_seat_id FROM public.seats WHERE seat_code = 'CO_PARISAR' LIMIT 1;
  SELECT id INTO v_l3_seat_id FROM public.seats WHERE seat_code = 'ASP_SECURITY' LIMIT 1;
  SELECT id INTO v_l4_seat_id FROM public.seats WHERE seat_code = 'SSP_AYODHYA' LIMIT 1;

  IF v_rjb_unit_id IS NOT NULL AND v_l4_seat_id IS NOT NULL THEN
    INSERT INTO public.routing_matrix (
      unit_id,
      level_1_seat_id,
      level_2_seat_id,
      level_3_seat_id,
      level_4_seat_id
    )
    VALUES (
      v_rjb_unit_id,
      v_l1_seat_id,
      v_l2_seat_id,
      v_l3_seat_id,
      v_l4_seat_id
    )
    ON CONFLICT (unit_id) DO UPDATE
    SET
      level_1_seat_id = EXCLUDED.level_1_seat_id,
      level_2_seat_id = EXCLUDED.level_2_seat_id,
      level_3_seat_id = EXCLUDED.level_3_seat_id,
      level_4_seat_id = EXCLUDED.level_4_seat_id;

    UPDATE public.external_duty_types
    SET routing_unit_id = v_rjb_unit_id
    WHERE code = 'RJB_DUTY';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. validate_leave_application_insert(): Auto-resolve RJB routing_unit_id
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_leave_application_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_applicant public.profiles%ROWTYPE;
  v_rule public.leave_rules%ROWTYPE;
  v_route public.routing_matrix%ROWTYPE;
  v_blackout public.blackout_periods%ROWTYPE;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_ytd_used integer := 0;
  v_target_year integer := EXTRACT(YEAR FROM NEW.start_date)::integer;
  v_min_stage smallint := 1;
  v_first_stage smallint;
  v_first_seat uuid;
  v_my_seat_ids uuid[];
  v_override_routing_unit_id uuid := NULL;
  v_effective_routing_unit_id uuid;
BEGIN
  IF NEW.leave_type = 'CL' AND NEW.applied_days > 14 THEN
    RAISE EXCEPTION 'CL cannot exceed 14 days per application';
  END IF;

  IF current_user IN ('postgres', 'service_role') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.leave_type <> 'MEDICAL' AND NEW.start_date < v_today_ist THEN
    RAISE EXCEPTION 'Backdated start date is only allowed for MEDICAL leave / पिछली तिथि का आवेदन केवल चिकित्सा अवकाश हेतु अनुमन्य है';
  END IF;

  SELECT * INTO v_applicant
  FROM public.profiles
  WHERE id = NEW.applicant_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active applicant profile not found';
  END IF;

  IF v_applicant.unit_id IS NULL OR NEW.unit_id IS DISTINCT FROM v_applicant.unit_id THEN
    RAISE EXCEPTION 'Application unit must match applicant assigned unit';
  END IF;

  -- Check whether applicant is currently deployed on an active external duty
  -- whose duty type specifies an overriding leave-routing unit (e.g. RJB_DUTY -> RJB Parisar Suraksha)
  SELECT edt.routing_unit_id
  INTO v_override_routing_unit_id
  FROM public.external_duty_deployments edd
  JOIN public.external_duty_types edt ON edt.code = edd.duty_type_code
  WHERE edd.personnel_id = NEW.applicant_id
    AND edd.status = 'ACTIVE'
    AND edt.is_active = true
    AND edt.routing_unit_id IS NOT NULL
  ORDER BY edd.started_at DESC
  LIMIT 1;

  IF v_override_routing_unit_id IS NOT NULL
     AND v_override_routing_unit_id IS DISTINCT FROM v_applicant.unit_id
  THEN
    NEW.routing_unit_id := v_override_routing_unit_id;
  ELSE
    NEW.routing_unit_id := NULL;
  END IF;

  v_effective_routing_unit_id := COALESCE(NEW.routing_unit_id, v_applicant.unit_id);

  SELECT * INTO v_rule
  FROM public.leave_rules
  WHERE rank_id = v_applicant.rank_id
    AND leave_type = NEW.leave_type
    AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active leave rule configured for applicant rank and leave type %', NEW.leave_type;
  END IF;

  IF NEW.applied_days > v_rule.max_days_per_application THEN
    RAISE EXCEPTION 'Applied days (%) exceed rank limit (% days)', NEW.applied_days, v_rule.max_days_per_application;
  END IF;

  IF v_rule.annual_quota_days IS NOT NULL THEN
    SELECT COALESCE(SUM(la.current_recommended_days), 0)::integer
    INTO v_ytd_used
    FROM public.leave_applications la
    WHERE la.applicant_id = NEW.applicant_id
      AND la.leave_type = NEW.leave_type
      AND la.status IN ('PENDING', 'APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY')
      AND EXTRACT(YEAR FROM la.start_date)::integer = v_target_year;

    IF (v_ytd_used + NEW.applied_days) > v_rule.annual_quota_days THEN
      RAISE EXCEPTION 'Annual % quota exceeded for %: % days already used/pending out of % annual limit',
        NEW.leave_type, v_target_year, v_ytd_used, v_rule.annual_quota_days;
    END IF;
  END IF;

  NEW.end_date := NEW.start_date + (NEW.applied_days - 1);

  -- Check active Festival / VVIP Blackout periods on either home unit or routing unit
  IF NEW.leave_type <> 'MEDICAL' THEN
    SELECT *
    INTO v_blackout
    FROM public.blackout_periods bp
    WHERE bp.is_active = true
      AND bp.enforcement_mode = 'BLOCK_NON_MEDICAL'
      AND (
        bp.unit_id IS NULL
        OR bp.unit_id = v_applicant.unit_id
        OR bp.unit_id = v_effective_routing_unit_id
      )
      AND bp.start_date <= NEW.end_date
      AND bp.end_date >= NEW.start_date
    ORDER BY bp.start_date ASC
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Non-medical leave restricted during "%": % to % / "%" अवधि (% से %) के दौरान केवल चिकित्सा अवकाश अनुमन्य है',
        v_blackout.title_en,
        v_blackout.start_date,
        v_blackout.end_date,
        v_blackout.title_hi,
        v_blackout.start_date,
        v_blackout.end_date;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.leave_applications la
    WHERE la.applicant_id = NEW.applicant_id
      AND la.status IN ('PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY')
  ) THEN
    RAISE EXCEPTION 'Cannot submit new leave while an active leave (PENDING, APPROVED, DEPARTED, or OVERSTAY) exists / सक्रिय अवकाश आवेदन पूर्ण होने तक नया आवेदन संभव नहीं है';
  END IF;

  SELECT * INTO v_route
  FROM public.routing_matrix
  WHERE unit_id = v_effective_routing_unit_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Routing matrix is not configured for your leave routing unit';
  END IF;

  -- Dual-mode AUTHORITY auto-skip: skip own primary or acting seats and any lower levels
  IF v_applicant.role = 'AUTHORITY' THEN
    SELECT ARRAY_REMOVE(
      ARRAY_AGG(DISTINCT s_id),
      NULL
    )
    INTO v_my_seat_ids
    FROM (
      SELECT v_applicant.seat_id AS s_id
      UNION ALL
      SELECT id FROM public.seats WHERE user_id = v_applicant.id OR acting_user_id = v_applicant.id
    ) sub;

    IF v_my_seat_ids IS NOT NULL THEN
      IF v_route.level_4_seat_id = ANY(v_my_seat_ids) THEN
        v_min_stage := 5;
      ELSIF v_route.level_3_seat_id = ANY(v_my_seat_ids) THEN
        v_min_stage := 4;
      ELSIF v_route.level_2_seat_id = ANY(v_my_seat_ids) THEN
        v_min_stage := 3;
      ELSIF v_route.level_1_seat_id = ANY(v_my_seat_ids) THEN
        v_min_stage := 2;
      END IF;
    END IF;
  END IF;

  IF v_min_stage <= 1 AND v_route.level_1_seat_id IS NOT NULL THEN
    v_first_stage := 1;
    v_first_seat := v_route.level_1_seat_id;
  ELSIF v_min_stage <= 2 AND v_route.level_2_seat_id IS NOT NULL THEN
    v_first_stage := 2;
    v_first_seat := v_route.level_2_seat_id;
  ELSIF v_min_stage <= 3 AND v_route.level_3_seat_id IS NOT NULL THEN
    v_first_stage := 3;
    v_first_seat := v_route.level_3_seat_id;
  ELSIF v_min_stage <= 4 AND v_route.level_4_seat_id IS NOT NULL THEN
    v_first_stage := 4;
    v_first_seat := v_route.level_4_seat_id;
  END IF;

  IF v_first_seat IS NULL THEN
    RAISE EXCEPTION 'No higher senior authority seat configured in unit routing matrix';
  END IF;

  NEW.current_recommended_days := NEW.applied_days;
  NEW.status := 'PENDING';
  NEW.current_stage := v_first_stage;
  NEW.current_seat_id := v_first_seat;
  NEW.stage_received_at := now();
  NEW.departure_eligible_at := GREATEST(
    now(),
    (((NEW.start_date - 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
  );
  NEW.return_deadline_at := (((NEW.end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. process_leave_action(): Route forwarding along COALESCE(routing_unit_id, unit_id)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_leave_action(
  p_application_id uuid,
  p_action text,
  p_days integer,
  p_remarks text DEFAULT NULL
)
RETURNS public.leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_seat public.seats%ROWTYPE;
  v_app public.leave_applications%ROWTYPE;
  v_applicant public.profiles%ROWTYPE;
  v_rule public.leave_rules%ROWTYPE;
  v_route public.routing_matrix%ROWTYPE;
  v_max_days integer;
  v_next_stage smallint;
  v_next_seat uuid;
  v_trimmed_remarks text := nullif(trim(coalesce(p_remarks, '')), '');
  v_new_end_date date;
  v_new_return_deadline timestamptz;
  v_is_acting boolean := false;
  v_actor_name text;
  v_seat_title_snapshot text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_action NOT IN ('APPROVE', 'RECOMMEND', 'NOT_RECOMMEND', 'NOT_RECOMMENDED', 'REJECT') THEN
    RAISE EXCEPTION 'Invalid action: %', p_action;
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id AND is_active = true;

  IF NOT FOUND OR v_profile.role <> 'AUTHORITY' THEN
    RAISE EXCEPTION 'Only active Authority officers can act on leave applications';
  END IF;

  SELECT * INTO v_app
  FROM public.leave_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Leave application not found';
  END IF;

  IF v_app.applicant_id = v_user_id THEN
    RAISE EXCEPTION 'Self-approval forbidden: you cannot approve or act on your own leave application';
  END IF;

  IF v_app.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Application is no longer pending (current status: %)', v_app.status;
  END IF;

  IF v_app.current_seat_id IS NULL OR NOT public.is_my_seat(v_app.current_seat_id) THEN
    RAISE EXCEPTION 'This application is not currently assigned to your seat or additional charge seat';
  END IF;

  SELECT * INTO v_seat
  FROM public.seats
  WHERE id = v_app.current_seat_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authority seat record not found';
  END IF;

  v_is_acting := (
    v_seat.acting_user_id = v_user_id
    AND v_seat.user_id IS DISTINCT FROM v_user_id
    AND v_profile.seat_id IS DISTINCT FROM v_seat.id
  );

  IF p_days IS NULL OR p_days < 1 OR p_days > v_app.applied_days THEN
    RAISE EXCEPTION 'Recommended days must be between 1 and %', v_app.applied_days;
  END IF;

  IF p_action IN ('NOT_RECOMMEND', 'NOT_RECOMMENDED', 'REJECT') AND v_trimmed_remarks IS NULL THEN
    RAISE EXCEPTION 'Remarks are mandatory for % action', p_action;
  END IF;

  v_actor_name := COALESCE(nullif(trim(v_profile.full_name), ''), v_seat.title_en);
  IF v_is_acting THEN
    v_actor_name := v_actor_name || ' (Addl. Charge)';
  END IF;

  v_seat_title_snapshot := CASE
    WHEN nullif(trim(v_seat.title_hi), '') IS NOT NULL
      THEN v_seat.title_en || ' / ' || v_seat.title_hi
    ELSE v_seat.title_en
  END;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  IF p_action = 'APPROVE' THEN
    IF v_seat.authority_level < 4 THEN
      SELECT * INTO v_applicant
      FROM public.profiles
      WHERE id = v_app.applicant_id;

      SELECT * INTO v_rule
      FROM public.leave_rules
      WHERE rank_id = v_applicant.rank_id
        AND leave_type = v_app.leave_type
        AND is_active = true
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'No active leave rule found for applicant rank and leave type %', v_app.leave_type;
      END IF;

      v_max_days := CASE v_seat.authority_level
        WHEN 1 THEN v_rule.level_1_max_days
        WHEN 2 THEN v_rule.level_2_max_days
        WHEN 3 THEN v_rule.level_3_max_days
        ELSE v_rule.level_4_max_days
      END;

      IF p_days > v_max_days THEN
        RAISE EXCEPTION 'Limit exceeded (Max % days). Please Recommend & Forward to senior authority.', v_max_days;
      END IF;
    END IF;

    v_new_end_date := v_app.start_date + (p_days - 1);
    v_new_return_deadline := (((v_new_end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

    UPDATE public.leave_applications
    SET
      status = 'APPROVED',
      current_recommended_days = p_days,
      end_date = v_new_end_date,
      return_deadline_at = v_new_return_deadline,
      approved_by_seat_title = v_seat_title_snapshot,
      approved_by_officer_name = v_actor_name,
      approved_at = now()
    WHERE id = v_app.id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (
      application_id, actor_seat_id, actor_name, action, days_recommended, remarks
    ) VALUES (
      v_app.id, v_seat.id, v_actor_name, 'APPROVE', p_days, v_trimmed_remarks
    );

    RETURN v_app;
  END IF;

  IF p_action = 'REJECT' THEN
    UPDATE public.leave_applications
    SET status = 'REJECTED'
    WHERE id = v_app.id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (
      application_id, actor_seat_id, actor_name, action, days_recommended, remarks
    ) VALUES (
      v_app.id, v_seat.id, v_actor_name, 'REJECT', p_days, v_trimmed_remarks
    );

    RETURN v_app;
  END IF;

  -- RECOMMEND, NOT_RECOMMEND, or NOT_RECOMMENDED -> Forward along effective routing unit
  IF v_app.current_stage >= 4 THEN
    RAISE EXCEPTION 'Final authority (Level 4) cannot forward further; please Approve or Reject';
  END IF;

  SELECT * INTO v_route
  FROM public.routing_matrix
  WHERE unit_id = COALESCE(v_app.routing_unit_id, v_app.unit_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Routing matrix not configured for unit';
  END IF;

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

  IF v_next_seat IS NULL THEN
    RAISE EXCEPTION 'No higher authority seat configured in unit routing matrix';
  END IF;

  UPDATE public.leave_applications
  SET
    current_recommended_days = p_days,
    current_stage = v_next_stage,
    current_seat_id = v_next_seat,
    stage_received_at = now(),
    current_level_assigned_at = now()
  WHERE id = v_app.id
  RETURNING * INTO v_app;

  INSERT INTO public.approval_logs (
    application_id, actor_seat_id, actor_name, action, days_recommended, remarks
  ) VALUES (
    v_app.id, v_seat.id, v_actor_name, p_action, p_days, v_trimmed_remarks
  );

  RETURN v_app;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. escalate_overdue_leaves(): Route auto-escalation via COALESCE(routing_unit_id, unit_id)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 6. RLS Helpers, GD Guard Trigger, Recall & Storage Access for routing_unit_id
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_authority_view_profile(
  p_profile_id uuid,
  p_profile_unit_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'AUTHORITY'
    AND (
      p_profile_unit_id = public.get_my_unit_id()
      OR EXISTS (
        SELECT 1 FROM public.routing_matrix rm
        WHERE rm.unit_id = p_profile_unit_id
          AND (
            public.is_my_seat(rm.level_1_seat_id)
            OR public.is_my_seat(rm.level_2_seat_id)
            OR public.is_my_seat(rm.level_3_seat_id)
            OR public.is_my_seat(rm.level_4_seat_id)
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.external_duty_deployments edd
        JOIN public.external_duty_types edt ON edt.code = edd.duty_type_code
        JOIN public.routing_matrix rm ON rm.unit_id = edt.routing_unit_id
        WHERE edd.personnel_id = p_profile_id
          AND edd.status = 'ACTIVE'
          AND edt.routing_unit_id IS NOT NULL
          AND (
            public.is_my_seat(rm.level_1_seat_id)
            OR public.is_my_seat(rm.level_2_seat_id)
            OR public.is_my_seat(rm.level_3_seat_id)
            OR public.is_my_seat(rm.level_4_seat_id)
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.leave_applications la
        WHERE la.applicant_id = p_profile_id
          AND (
            public.is_my_seat(la.current_seat_id)
            OR EXISTS (
              SELECT 1 FROM public.routing_matrix rm
              WHERE rm.unit_id = la.routing_unit_id
                AND (
                  public.is_my_seat(rm.level_1_seat_id)
                  OR public.is_my_seat(rm.level_2_seat_id)
                  OR public.is_my_seat(rm.level_3_seat_id)
                  OR public.is_my_seat(rm.level_4_seat_id)
                )
            )
            OR EXISTS (
              SELECT 1 FROM public.approval_logs al
              WHERE al.application_id = la.id
                AND public.is_my_seat(al.actor_seat_id)
            )
          )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_authority_view_leave(
  p_app_id uuid,
  p_app_unit_id uuid,
  p_current_seat_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'AUTHORITY'
    AND (
      public.is_my_seat(p_current_seat_id)
      OR p_app_unit_id = public.get_my_unit_id()
      OR EXISTS (
        SELECT 1 FROM public.routing_matrix rm
        WHERE rm.unit_id = p_app_unit_id
          AND (
            public.is_my_seat(rm.level_1_seat_id)
            OR public.is_my_seat(rm.level_2_seat_id)
            OR public.is_my_seat(rm.level_3_seat_id)
            OR public.is_my_seat(rm.level_4_seat_id)
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.leave_applications la
        JOIN public.routing_matrix rm ON rm.unit_id = la.routing_unit_id
        WHERE la.id = p_app_id
          AND la.routing_unit_id IS NOT NULL
          AND (
            public.is_my_seat(rm.level_1_seat_id)
            OR public.is_my_seat(rm.level_2_seat_id)
            OR public.is_my_seat(rm.level_3_seat_id)
            OR public.is_my_seat(rm.level_4_seat_id)
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.approval_logs al
        WHERE al.application_id = p_app_id
          AND public.is_my_seat(al.actor_seat_id)
      )
      OR EXISTS (
        SELECT 1
        FROM public.leave_applications la_self
        JOIN public.profiles prof ON prof.id = la_self.applicant_id
        JOIN public.routing_matrix rm_prof ON rm_prof.unit_id = prof.unit_id
        WHERE la_self.id = p_app_id
          AND (
            public.is_my_seat(rm_prof.level_1_seat_id)
            OR public.is_my_seat(rm_prof.level_2_seat_id)
            OR public.is_my_seat(rm_prof.level_3_seat_id)
            OR public.is_my_seat(rm_prof.level_4_seat_id)
          )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_approval_log(
  p_application_id uuid,
  p_actor_seat_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR public.is_ssp_authority()
    OR EXISTS (
      SELECT 1 FROM public.leave_applications la
      WHERE la.id = p_application_id
        AND (
          la.applicant_id = auth.uid()
          OR public.is_my_munshi_unit(COALESCE(la.routing_unit_id, la.unit_id))
          OR (
            public.get_my_role() = 'AUTHORITY'
            AND (
              public.is_my_seat(la.current_seat_id)
              OR la.unit_id = public.get_my_unit_id()
              OR public.is_my_seat(p_actor_seat_id)
              OR EXISTS (
                SELECT 1 FROM public.routing_matrix rm
                WHERE rm.unit_id IN (la.unit_id, la.routing_unit_id)
                  AND (
                    public.is_my_seat(rm.level_1_seat_id)
                    OR public.is_my_seat(rm.level_2_seat_id)
                    OR public.is_my_seat(rm.level_3_seat_id)
                    OR public.is_my_seat(rm.level_4_seat_id)
                  )
              )
            )
          )
        )
    );
$$;

-- Munshi Leave RLS: ONLY GD desk covering COALESCE(routing_unit_id, unit_id) may read/update GD
CREATE OR REPLACE FUNCTION public.can_munshi_view_routed_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'MUNSHI'
    AND (
      EXISTS (
        SELECT 1
        FROM public.leave_applications la
        WHERE la.applicant_id = p_profile_id
          AND la.routing_unit_id IS NOT NULL
          AND public.is_my_munshi_unit(la.routing_unit_id)
      )
      OR EXISTS (
        SELECT 1
        FROM public.external_duty_deployments edd
        JOIN public.external_duty_types edt ON edt.code = edd.duty_type_code
        WHERE edd.personnel_id = p_profile_id
          AND edd.status = 'ACTIVE'
          AND edt.routing_unit_id IS NOT NULL
          AND public.is_my_munshi_unit(edt.routing_unit_id)
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_munshi_view_routed_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_munshi_view_routed_profile(uuid) TO authenticated;

DROP POLICY IF EXISTS profiles_select_unit_staff ON public.profiles;
CREATE POLICY profiles_select_unit_staff ON public.profiles
  FOR SELECT TO authenticated
  USING (
    public.is_my_munshi_unit(unit_id)
    OR public.can_authority_view_profile(id, unit_id)
    OR public.can_munshi_view_routed_profile(id)
  );

DROP POLICY IF EXISTS leave_apps_select_munshi ON public.leave_applications;
CREATE POLICY leave_apps_select_munshi ON public.leave_applications
  FOR SELECT TO authenticated
  USING (public.is_my_munshi_unit(COALESCE(routing_unit_id, unit_id)));

DROP POLICY IF EXISTS leave_apps_update_munshi ON public.leave_applications;
CREATE POLICY leave_apps_update_munshi ON public.leave_applications
  FOR UPDATE TO authenticated
  USING (
    public.is_my_munshi_unit(COALESCE(routing_unit_id, unit_id))
    AND status IN ('APPROVED', 'DEPARTED', 'OVERSTAY')
  )
  WITH CHECK (public.is_my_munshi_unit(COALESCE(routing_unit_id, unit_id)));

-- External Duty Deployments RLS: Also allow target routing_unit_id Authority & Munshi to inspect incoming staff
DROP POLICY IF EXISTS external_duty_deployments_select_scoped ON public.external_duty_deployments;
CREATE POLICY external_duty_deployments_select_scoped ON public.external_duty_deployments
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'SUPER_ADMIN'
    OR public.is_ssp_authority()
    OR personnel_id = auth.uid()
    OR (
      public.get_my_role() = 'AUTHORITY'
      AND (
        unit_id = public.get_my_unit_id()
        OR EXISTS (
          SELECT 1
          FROM public.routing_matrix rm
          WHERE rm.unit_id = external_duty_deployments.unit_id
            AND (
              public.is_my_seat(rm.level_1_seat_id)
              OR public.is_my_seat(rm.level_2_seat_id)
              OR public.is_my_seat(rm.level_3_seat_id)
              OR public.is_my_seat(rm.level_4_seat_id)
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.external_duty_types edt
          JOIN public.routing_matrix rm ON rm.unit_id = edt.routing_unit_id
          WHERE edt.code = external_duty_deployments.duty_type_code
            AND edt.routing_unit_id IS NOT NULL
            AND (
              public.is_my_seat(rm.level_1_seat_id)
              OR public.is_my_seat(rm.level_2_seat_id)
              OR public.is_my_seat(rm.level_3_seat_id)
              OR public.is_my_seat(rm.level_4_seat_id)
            )
        )
      )
    )
    OR (
      public.get_my_role() = 'MUNSHI'
      AND (
        public.is_my_munshi_unit(unit_id)
        OR EXISTS (
          SELECT 1
          FROM public.external_duty_types edt
          WHERE edt.code = external_duty_deployments.duty_type_code
            AND edt.routing_unit_id IS NOT NULL
            AND public.is_my_munshi_unit(edt.routing_unit_id)
        )
      )
    )
  );

-- GD Update Guard Trigger preserving Emergency Override + routing_unit_id lock
CREATE OR REPLACE FUNCTION public.guard_leave_application_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_emergency_override boolean := false;
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR current_setting('app.bypass_leave_update_guard', true) = 'true'
     OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF public.get_my_role() = 'MUNSHI' THEN
    IF OLD.applicant_id = auth.uid() THEN
      RAISE EXCEPTION 'Self-action forbidden: Munshi cannot record GD entry for own leave';
    END IF;

    IF NOT public.is_my_munshi_unit(COALESCE(OLD.routing_unit_id, OLD.unit_id)) THEN
      RAISE EXCEPTION 'Forbidden: application belongs to another GD desk';
    END IF;

    IF NEW.applicant_id IS DISTINCT FROM OLD.applicant_id
       OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
       OR NEW.routing_unit_id IS DISTINCT FROM OLD.routing_unit_id
       OR NEW.leave_type IS DISTINCT FROM OLD.leave_type
       OR NEW.applied_days IS DISTINCT FROM OLD.applied_days
       OR NEW.current_recommended_days IS DISTINCT FROM OLD.current_recommended_days
       OR NEW.start_date IS DISTINCT FROM OLD.start_date
       OR NEW.end_date IS DISTINCT FROM OLD.end_date
       OR NEW.departure_eligible_at IS DISTINCT FROM OLD.departure_eligible_at
       OR NEW.return_deadline_at IS DISTINCT FROM OLD.return_deadline_at
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.leave_address IS DISTINCT FROM OLD.leave_address
       OR NEW.contact_mobile IS DISTINCT FROM OLD.contact_mobile
       OR NEW.current_stage IS DISTINCT FROM OLD.current_stage
       OR NEW.current_seat_id IS DISTINCT FROM OLD.current_seat_id
       OR NEW.stage_received_at IS DISTINCT FROM OLD.stage_received_at
       OR NEW.current_level_assigned_at IS DISTINCT FROM OLD.current_level_assigned_at
       OR NEW.attachment_path IS DISTINCT FROM OLD.attachment_path
       OR NEW.attachment_name IS DISTINCT FROM OLD.attachment_name
       OR NEW.approved_by_seat_title IS DISTINCT FROM OLD.approved_by_seat_title
       OR NEW.approved_by_officer_name IS DISTINCT FROM OLD.approved_by_officer_name
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'Munshi may only update GD departure/return fields';
    END IF;

    IF OLD.status = 'APPROVED' AND NEW.status = 'DEPARTED' THEN
      IF nullif(trim(coalesce(NEW.gd_departure_no, '')), '') IS NULL THEN
        RAISE EXCEPTION 'GD Departure Number is required';
      END IF;

      v_has_emergency_override :=
        coalesce(NEW.gd_remarks, '') LIKE 'Emergency Override Departure:%'
        AND length(
          btrim(substring(NEW.gd_remarks FROM length('Emergency Override Departure:') + 1))
        ) > 0;

      IF OLD.departure_eligible_at IS NOT NULL
         AND NEW.departed_at IS NOT NULL
         AND NEW.departed_at < OLD.departure_eligible_at
         AND NOT v_has_emergency_override THEN
        RAISE EXCEPTION 'Early departure forbidden: personnel may only depart after % (or supply Emergency Override reason)', OLD.departure_eligible_at;
      END IF;
      RETURN NEW;
    ELSIF OLD.status IN ('DEPARTED', 'OVERSTAY') AND NEW.status = 'RETURNED' THEN
      IF nullif(trim(coalesce(NEW.gd_return_no, '')), '') IS NULL THEN
        RAISE EXCEPTION 'GD Return Number is required';
      END IF;
      IF NEW.departed_at IS NOT NULL AND NEW.returned_at IS NOT NULL AND NEW.returned_at < NEW.departed_at THEN
        RAISE EXCEPTION 'Return time cannot be earlier than departure time';
      END IF;
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Invalid GD status transition from % to %', OLD.status, NEW.status;
    END IF;
  END IF;

  RAISE EXCEPTION 'Direct updates to leave_applications are not permitted; use workflow RPCs';
END;
$$;

-- Recall from leave: Munshi uses COALESCE(routing_unit_id, unit_id); Authority uses can_authority_view_leave()
CREATE OR REPLACE FUNCTION public.recall_from_leave(
  p_application_id uuid,
  p_gd_recall_no text,
  p_reason text
)
RETURNS public.leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_app public.leave_applications%ROWTYPE;
  v_gd_no text := nullif(trim(coalesce(p_gd_recall_no, '')), '');
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF v_gd_no IS NULL OR v_reason IS NULL THEN
    RAISE EXCEPTION 'GD Return/Recall Number and Recall Reason are mandatory';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active profile not found';
  END IF;

  SELECT * INTO v_app
  FROM public.leave_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Leave application not found';
  END IF;

  IF v_app.status <> 'DEPARTED' THEN
    RAISE EXCEPTION 'Only currently DEPARTED personnel can be recalled from leave';
  END IF;

  IF v_profile.role = 'SUPER_ADMIN' THEN
    NULL;
  ELSIF v_profile.role = 'MUNSHI'
        AND public.is_my_munshi_unit(COALESCE(v_app.routing_unit_id, v_app.unit_id))
        AND v_app.applicant_id <> v_user_id THEN
    NULL;
  ELSIF v_profile.role = 'AUTHORITY'
        AND v_app.applicant_id <> v_user_id
        AND (
          public.is_ssp_authority()
          OR public.can_authority_view_leave(v_app.id, v_app.unit_id, v_app.current_seat_id)
        ) THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'Forbidden: you may only recall personnel within your authorized unit/command chain';
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  UPDATE public.leave_applications
  SET
    status = 'RETURNED',
    gd_return_no = v_gd_no,
    returned_at = now(),
    gd_remarks = 'Emergency Duty Recall: ' || v_reason
  WHERE id = v_app.id
  RETURNING * INTO v_app;

  INSERT INTO public.approval_logs (
    application_id,
    actor_seat_id,
    actor_name,
    action,
    days_recommended,
    remarks
  ) VALUES (
    v_app.id,
    v_profile.seat_id,
    v_profile.full_name,
    'RECALL',
    v_app.current_recommended_days,
    'GD No: ' || v_gd_no || ' — ' || v_reason
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.recall_from_leave(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recall_from_leave(uuid, text, text) TO authenticated;

-- Storage attachments RLS: covering Munshi uses COALESCE(routing_unit_id, unit_id)
DROP POLICY IF EXISTS leave_attachments_select_authorized ON storage.objects;
CREATE POLICY leave_attachments_select_authorized ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'leave-attachments'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_super_admin()
      OR public.is_ssp_authority()
      OR EXISTS (
        SELECT 1
        FROM public.leave_applications la
        WHERE la.attachment_path = name
          AND (
            public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
            OR public.is_my_munshi_unit(COALESCE(la.routing_unit_id, la.unit_id))
          )
      )
    )
  );

NOTIFY pgrst, 'reload schema';
