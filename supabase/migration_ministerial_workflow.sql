-- =====================================================================
-- Migration: Ministerial (Non-GD Office) Auto-Leave & Auto-Return Workflow
-- Target ranks ONLY:
--   ASI_LIPIK, SI_LIPIK, INS_LIPIK,
--   ASI_ACC,   SI_ACC,   INS_ACC,
--   SI_CONF,   INS_CONF
-- =====================================================================

-- 1. Add is_ministerial flag on ranks and enable ONLY for the 8 ministerial ranks
ALTER TABLE public.ranks
  ADD COLUMN IF NOT EXISTS is_ministerial boolean NOT NULL DEFAULT false;

UPDATE public.ranks
SET is_ministerial = CASE
  WHEN code IN (
    'ASI_LIPIK',
    'SI_LIPIK',
    'INS_LIPIK',
    'ASI_ACC',
    'SI_ACC',
    'INS_ACC',
    'SI_CONF',
    'INS_CONF'
  ) THEN true
  ELSE false
END;

-- 2. Helper function to check whether a rank belongs to Ministerial (Non-GD) cadre
CREATE OR REPLACE FUNCTION public.is_ministerial_rank(p_rank_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_rank_id IS NULL THEN false
    ELSE COALESCE(
      (SELECT r.is_ministerial FROM public.ranks r WHERE r.id = p_rank_id LIMIT 1),
      false
    )
  END;
$function$;

-- 3. Automatic state synchronizer for Ministerial leaves:
--    - APPROVED/DEPARTED with end_date < today (IST) => RETURNED automatically
--    - APPROVED with start_date <= today <= end_date => DEPARTED automatically
CREATE OR REPLACE FUNCTION public.sync_ministerial_leaves(p_applicant_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_return_count integer := 0;
  v_depart_count integer := 0;
BEGIN
  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  -- A. Auto-return leaves whose end_date has passed
  WITH locked_returns AS (
    SELECT la.id
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.applicant_id
    JOIN public.ranks r ON r.id = p.rank_id
    WHERE COALESCE(r.is_ministerial, false) = true
      AND (p_applicant_id IS NULL OR la.applicant_id = p_applicant_id)
      AND la.status IN ('APPROVED', 'DEPARTED')
      AND la.end_date < v_today_ist
    FOR UPDATE OF la SKIP LOCKED
  ),
  updated_returns AS (
    UPDATE public.leave_applications la
    SET
      status = 'RETURNED',
      departed_at = COALESCE(
        la.departed_at,
        GREATEST(
          COALESCE(
            la.approved_at,
            ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          ),
          ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
        )
      ),
      returned_at = COALESCE(
        la.returned_at,
        GREATEST(
          COALESCE(
            la.departed_at,
            la.approved_at,
            ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          ),
          LEAST(
            now(),
            (((la.end_date + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          )
        )
      ),
      gd_remarks = COALESCE(
        NULLIF(la.gd_remarks, ''),
        'Auto-returned on duty (Ministerial Non-GD Cadre)'
      )
    FROM locked_returns lr
    WHERE la.id = lr.id
    RETURNING la.id
  )
  SELECT count(*)::integer INTO v_return_count FROM updated_returns;

  -- B. Auto-depart leaves whose start_date has arrived (and end_date has not passed)
  WITH locked_departures AS (
    SELECT la.id
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.applicant_id
    JOIN public.ranks r ON r.id = p.rank_id
    WHERE COALESCE(r.is_ministerial, false) = true
      AND (p_applicant_id IS NULL OR la.applicant_id = p_applicant_id)
      AND la.status = 'APPROVED'
      AND la.departed_at IS NULL
      AND la.start_date <= v_today_ist
      AND la.end_date >= v_today_ist
    FOR UPDATE OF la SKIP LOCKED
  ),
  updated_departures AS (
    UPDATE public.leave_applications la
    SET
      status = 'DEPARTED',
      departed_at = GREATEST(
        COALESCE(la.approved_at, now()),
        ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
      ),
      gd_remarks = COALESCE(
        NULLIF(la.gd_remarks, ''),
        'Auto-departed on leave start date (Ministerial Non-GD Cadre)'
      )
    FROM locked_departures ld
    WHERE la.id = ld.id
    RETURNING la.id
  )
  SELECT count(*)::integer INTO v_depart_count FROM updated_departures;

  RETURN v_return_count + v_depart_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_ministerial_leaves(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_ministerial_leaves(uuid) TO service_role;

-- 4. Update validate_leave_application_insert so Ministerial staff start leave
--    on start_date morning (00:00 IST) instead of prev-day 12:00 PM GD window.
CREATE OR REPLACE FUNCTION public.validate_leave_application_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  v_is_ministerial boolean := false;
BEGIN
  IF NEW.leave_type IN ('CCL', 'MEDICAL') THEN
    RAISE EXCEPTION 'CCL and Medical leave options are disabled. Only CL and EL are allowed / CCL एवं चिकित्सा अवकाश विकल्प बंद हैं, केवल CL और EL अनुमन्य हैं।';
  END IF;

  IF NEW.leave_type = 'CL' AND NEW.applied_days > 14 THEN
    RAISE EXCEPTION 'CL cannot exceed 14 days per application';
  END IF;

  IF current_user IN ('postgres', 'service_role') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.start_date < v_today_ist THEN
    RAISE EXCEPTION 'Start date cannot be in the past / प्रारंभ तिथि आज से पहले की नहीं हो सकती';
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

  v_is_ministerial := public.is_ministerial_rank(v_applicant.rank_id);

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
    RAISE EXCEPTION 'Leave applications are restricted during "%": % to % / "%" अवधि (% से %) के दौरान अवकाश आवेदन प्रतिबंधित हैं',
      v_blackout.title_en,
      v_blackout.start_date,
      v_blackout.end_date,
      v_blackout.title_hi,
      v_blackout.start_date,
      v_blackout.end_date;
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

  IF v_is_ministerial THEN
    NEW.departure_eligible_at := GREATEST(
      now(),
      ((NEW.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
    );
    NEW.return_deadline_at := (((NEW.end_date + 1)::text || ' 10:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
  ELSE
    NEW.departure_eligible_at := GREATEST(
      now(),
      (((NEW.start_date - 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
    );
    NEW.return_deadline_at := (((NEW.end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
  END IF;

  RETURN NEW;
END;
$function$;

-- 5. Update process_leave_action: immediately mark Ministerial leave as DEPARTED
--    (or RETURNED if end_date already passed) when sanctioned on/after start_date.
CREATE OR REPLACE FUNCTION public.process_leave_action(
  p_application_id uuid,
  p_action text,
  p_days integer,
  p_remarks text DEFAULT NULL::text
)
RETURNS leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  v_is_ministerial boolean := false;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_new_status text := 'APPROVED';
  v_new_departed_at timestamptz := NULL;
  v_new_returned_at timestamptz := NULL;
  v_new_gd_remarks text := NULL;
  v_new_dep_eligible timestamptz;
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
    SELECT * INTO v_applicant
    FROM public.profiles
    WHERE id = v_app.applicant_id;

    v_is_ministerial := public.is_ministerial_rank(v_applicant.rank_id);

    IF v_seat.authority_level < 4 THEN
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
    v_new_dep_eligible := v_app.departure_eligible_at;
    v_new_departed_at := v_app.departed_at;
    v_new_returned_at := v_app.returned_at;
    v_new_gd_remarks := v_app.gd_remarks;

    IF v_is_ministerial THEN
      v_new_return_deadline := (((v_new_end_date + 1)::text || ' 10:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

      IF v_today_ist > v_new_end_date THEN
        v_new_status := 'RETURNED';
        v_new_departed_at := COALESCE(
          v_app.departed_at,
          ((v_app.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
        );
        v_new_returned_at := LEAST(
          now(),
          GREATEST(
            v_new_departed_at,
            (((v_new_end_date + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          )
        );
        v_new_gd_remarks := COALESCE(
          NULLIF(v_app.gd_remarks, ''),
          'Auto-departed and auto-returned on duty (Ministerial Non-GD Cadre)'
        );
      ELSIF v_today_ist >= v_app.start_date THEN
        v_new_status := 'DEPARTED';
        v_new_departed_at := now();
        v_new_gd_remarks := COALESCE(
          NULLIF(v_app.gd_remarks, ''),
          'Auto-departed on leave start date (Ministerial Non-GD Cadre)'
        );
      ELSE
        v_new_status := 'APPROVED';
        v_new_dep_eligible := ((v_app.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
      END IF;
    ELSE
      v_new_return_deadline := (((v_new_end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
      v_new_status := 'APPROVED';
    END IF;

    UPDATE public.leave_applications
    SET
      status = v_new_status,
      current_recommended_days = p_days,
      end_date = v_new_end_date,
      departure_eligible_at = v_new_dep_eligible,
      return_deadline_at = v_new_return_deadline,
      departed_at = v_new_departed_at,
      returned_at = v_new_returned_at,
      gd_remarks = v_new_gd_remarks,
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
$function$;

-- 6. Update expire_unactioned_leaves: sync Ministerial auto-departures / auto-returns
--    first, and never auto-expire APPROVED Ministerial leaves for missing GD.
CREATE OR REPLACE FUNCTION public.expire_unactioned_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_app public.leave_applications%ROWTYPE;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_count integer := 0;
  v_last_sync timestamptz;
  v_caller_id uuid := (SELECT auth.uid());
  v_self_only boolean := false;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') THEN
    IF public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT') THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT updated_at
    INTO v_last_sync
    FROM public.system_settings
    WHERE key = '_last_expire_sync_at';

    IF (v_last_sync IS NOT NULL AND now() - v_last_sync < interval '2 minutes')
       OR NOT pg_try_advisory_xact_lock(9041201) THEN
      v_self_only := true;
    END IF;
  END IF;

  IF NOT v_self_only THEN
    INSERT INTO public.system_settings (key, value, description, updated_at)
    VALUES (
      '_last_expire_sync_at',
      now()::text,
      'Internal cooldown timestamp for expire_unactioned_leaves',
      now()
    )
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value,
          updated_at = now();
  ELSIF v_caller_id IS NULL THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  -- Sync Ministerial leaves (scoped to caller during 2-min global cooldown, or all users globally)
  v_count := v_count + public.sync_ministerial_leaves(
    CASE WHEN v_self_only THEN v_caller_id ELSE NULL END
  );

  FOR v_app IN
    SELECT la.*
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.applicant_id
    LEFT JOIN public.ranks r ON r.id = p.rank_id
    WHERE (NOT v_self_only OR la.applicant_id = v_caller_id)
      AND (
        (
          la.status = 'PENDING'
          AND (
            (la.leave_type <> 'MEDICAL' AND la.start_date < v_today_ist)
            OR (
              la.leave_type = 'MEDICAL'
              AND la.end_date < v_today_ist
              AND (la.created_at AT TIME ZONE 'Asia/Kolkata')::date <= (v_today_ist - 3)
            )
          )
        ) OR (
          la.status = 'APPROVED'
          AND la.departed_at IS NULL
          AND COALESCE(r.is_ministerial, false) = false
          AND (
            (la.leave_type <> 'MEDICAL' AND la.end_date < v_today_ist)
            OR (
              la.leave_type = 'MEDICAL'
              AND GREATEST(
                la.end_date,
                COALESCE((la.approved_at AT TIME ZONE 'Asia/Kolkata')::date, la.end_date)
              ) < v_today_ist
            )
          )
        )
      )
    FOR UPDATE OF la SKIP LOCKED
  LOOP
    UPDATE public.leave_applications
    SET status = 'EXPIRED'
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
      NULL,
      'System Auto-Expiry',
      'AUTO_EXPIRE',
      v_app.current_recommended_days,
      CASE
        WHEN v_app.status = 'PENDING'
          THEN 'प्रारंभ तिथि निकल जाने तक स्वीकृति न होने के कारण स्वतः निरस्त (Auto-expired after start date passed)'
        ELSE 'स्वीकृत अवधि समाप्त होने तक रवानगी न होने के कारण स्वतः निरस्त (Auto-expired after leave period passed without departure)'
      END
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- 7. Update flag_overstay_leaves: sync Ministerial auto-returns first, and NEVER
--    flag Ministerial ranks as OVERSTAY.
CREATE OR REPLACE FUNCTION public.flag_overstay_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer := 0;
  v_synced_count integer := 0;
  v_last_sync timestamptz;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') THEN
    IF public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI') THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;

    IF NOT pg_try_advisory_xact_lock(9041202) THEN
      RETURN 0;
    END IF;

    SELECT updated_at
    INTO v_last_sync
    FROM public.system_settings
    WHERE key = '_last_overstay_sync_at';

    IF v_last_sync IS NOT NULL AND now() - v_last_sync < interval '2 minutes' THEN
      RETURN 0;
    END IF;
  END IF;

  INSERT INTO public.system_settings (key, value, description, updated_at)
  VALUES (
    '_last_overstay_sync_at',
    now()::text,
    'Internal cooldown timestamp for flag_overstay_leaves',
    now()
  )
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  v_synced_count := public.sync_ministerial_leaves(NULL);

  WITH locked_targets AS (
    SELECT la.id
    FROM public.leave_applications la
    JOIN public.profiles p ON p.id = la.applicant_id
    LEFT JOIN public.ranks r ON r.id = p.rank_id
    WHERE la.status = 'DEPARTED'
      AND COALESCE(r.is_ministerial, false) = false
      AND la.return_deadline_at IS NOT NULL
      AND now() > la.return_deadline_at
    FOR UPDATE OF la SKIP LOCKED
  ),
  updated AS (
    UPDATE public.leave_applications la
    SET status = 'OVERSTAY'
    FROM locked_targets lt
    WHERE la.id = lt.id
    RETURNING la.id
  )
  SELECT count(*)::integer INTO v_count FROM updated;

  RETURN v_count + v_synced_count;
END;
$function$;

-- 8. Defense-in-depth inside guard_leave_application_update: prevent GD Munshi
--    from manually recording GD departure/return on Ministerial leaves.
CREATE OR REPLACE FUNCTION public.guard_leave_application_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

    IF EXISTS (
      SELECT 1
      FROM public.profiles p
      JOIN public.ranks r ON r.id = p.rank_id
      WHERE p.id = OLD.applicant_id
        AND COALESCE(r.is_ministerial, false) = true
    ) THEN
      RAISE EXCEPTION 'Ministerial (Non-GD) cadre leaves are auto-managed without GD Munshi entry';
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
$function$;

-- 9. Update get_public_leave_pass (in place) + provide get_public_leave_pass_v2
--    with is_ministerial flag and live IST status projection
CREATE OR REPLACE FUNCTION public.get_public_leave_pass(p_app_id uuid)
RETURNS TABLE(
  application_id uuid,
  status text,
  leave_type text,
  approved_days integer,
  start_date date,
  end_date date,
  departure_eligible_at timestamp with time zone,
  return_deadline_at timestamp with time zone,
  gd_departure_no text,
  gd_return_no text,
  departed_at timestamp with time zone,
  returned_at timestamp with time zone,
  leave_address text,
  contact_mobile text,
  applicant_name text,
  pno_number text,
  rank_en text,
  rank_hi text,
  rank_code text,
  unit_en text,
  unit_hi text,
  approving_seat_en text,
  approving_seat_hi text,
  approving_seat_code text,
  approved_by_seat_title text,
  approving_officer_name text,
  approved_at timestamp with time zone
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    la.id AS application_id,
    CASE
      WHEN COALESCE(r.is_ministerial, false) = true THEN
        CASE
          WHEN la.status IN ('APPROVED', 'DEPARTED')
            AND (now() AT TIME ZONE 'Asia/Kolkata')::date > la.end_date
          THEN 'RETURNED'
          WHEN la.status = 'APPROVED'
            AND (now() AT TIME ZONE 'Asia/Kolkata')::date >= la.start_date
          THEN 'DEPARTED'
          ELSE la.status
        END
      WHEN la.status = 'DEPARTED'
        AND la.return_deadline_at IS NOT NULL
        AND now() > la.return_deadline_at
      THEN 'OVERSTAY'
      ELSE la.status
    END AS status,
    la.leave_type,
    la.current_recommended_days AS approved_days,
    la.start_date,
    la.end_date,
    la.departure_eligible_at,
    la.return_deadline_at,
    la.gd_departure_no,
    la.gd_return_no,
    CASE
      WHEN COALESCE(r.is_ministerial, false) = true
        AND la.status IN ('APPROVED', 'DEPARTED')
        AND (now() AT TIME ZONE 'Asia/Kolkata')::date >= la.start_date
      THEN COALESCE(
        la.departed_at,
        GREATEST(
          COALESCE(
            la.approved_at,
            ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          ),
          ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
        )
      )
      ELSE la.departed_at
    END AS departed_at,
    CASE
      WHEN COALESCE(r.is_ministerial, false) = true
        AND la.status IN ('APPROVED', 'DEPARTED')
        AND (now() AT TIME ZONE 'Asia/Kolkata')::date > la.end_date
      THEN COALESCE(
        la.returned_at,
        GREATEST(
          COALESCE(
            la.departed_at,
            la.approved_at,
            ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          ),
          LEAST(
            now(),
            (((la.end_date + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          )
        )
      )
      ELSE la.returned_at
    END AS returned_at,
    CASE
      WHEN (SELECT auth.uid()) IS NOT NULL
        AND public.is_active_user()
        AND (
          la.applicant_id = (SELECT auth.uid())
          OR public.is_super_admin()
          OR public.is_ssp_authority()
          OR public.is_my_munshi_unit(COALESCE(la.routing_unit_id, la.unit_id))
          OR public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
        )
      THEN la.leave_address
      ELSE NULL::text
    END AS leave_address,
    CASE
      WHEN (SELECT auth.uid()) IS NOT NULL
        AND public.is_active_user()
        AND (
          la.applicant_id = (SELECT auth.uid())
          OR public.is_super_admin()
          OR public.is_ssp_authority()
          OR public.is_my_munshi_unit(COALESCE(la.routing_unit_id, la.unit_id))
          OR public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
        )
      THEN COALESCE(la.contact_mobile, p.mobile)
      ELSE NULL::text
    END AS contact_mobile,
    p.full_name AS applicant_name,
    p.pno_number,
    r.name_en AS rank_en,
    r.name_hi AS rank_hi,
    r.code AS rank_code,
    u.name_en AS unit_en,
    u.name_hi AS unit_hi,
    COALESCE(app_seat.title_en, cur_seat.title_en) AS approving_seat_en,
    COALESCE(app_seat.title_hi, cur_seat.title_hi) AS approving_seat_hi,
    COALESCE(app_seat.seat_code, cur_seat.seat_code) AS approving_seat_code,
    la.approved_by_seat_title,
    COALESCE(la.approved_by_officer_name, app_log.actor_name) AS approving_officer_name,
    COALESCE(la.approved_at, app_log.created_at) AS approved_at
  FROM public.leave_applications la
  JOIN public.profiles p ON p.id = la.applicant_id
  LEFT JOIN public.ranks r ON r.id = p.rank_id
  JOIN public.units u ON u.id = la.unit_id
  LEFT JOIN LATERAL (
    SELECT al.actor_seat_id, al.actor_name, al.created_at
    FROM public.approval_logs al
    WHERE al.application_id = la.id
      AND al.action = 'APPROVE'
    ORDER BY al.created_at DESC
    LIMIT 1
  ) app_log ON true
  LEFT JOIN public.seats app_seat ON app_seat.id = app_log.actor_seat_id
  LEFT JOIN public.seats cur_seat ON cur_seat.id = la.current_seat_id
  WHERE la.id = p_app_id
    AND la.status IN ('APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY', 'CANCELLED', 'EXPIRED')
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_leave_pass_v2(p_app_id uuid)
RETURNS TABLE(
  application_id uuid,
  status text,
  leave_type text,
  approved_days integer,
  start_date date,
  end_date date,
  departure_eligible_at timestamp with time zone,
  return_deadline_at timestamp with time zone,
  gd_departure_no text,
  gd_return_no text,
  departed_at timestamp with time zone,
  returned_at timestamp with time zone,
  leave_address text,
  contact_mobile text,
  applicant_name text,
  pno_number text,
  rank_en text,
  rank_hi text,
  rank_code text,
  is_ministerial boolean,
  unit_en text,
  unit_hi text,
  approving_seat_en text,
  approving_seat_hi text,
  approving_seat_code text,
  approved_by_seat_title text,
  approving_officer_name text,
  approved_at timestamp with time zone
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    la.id AS application_id,
    CASE
      WHEN COALESCE(r.is_ministerial, false) = true THEN
        CASE
          WHEN la.status IN ('APPROVED', 'DEPARTED')
            AND (now() AT TIME ZONE 'Asia/Kolkata')::date > la.end_date
          THEN 'RETURNED'
          WHEN la.status = 'APPROVED'
            AND (now() AT TIME ZONE 'Asia/Kolkata')::date >= la.start_date
          THEN 'DEPARTED'
          ELSE la.status
        END
      WHEN la.status = 'DEPARTED'
        AND la.return_deadline_at IS NOT NULL
        AND now() > la.return_deadline_at
      THEN 'OVERSTAY'
      ELSE la.status
    END AS status,
    la.leave_type,
    la.current_recommended_days AS approved_days,
    la.start_date,
    la.end_date,
    la.departure_eligible_at,
    la.return_deadline_at,
    la.gd_departure_no,
    la.gd_return_no,
    CASE
      WHEN COALESCE(r.is_ministerial, false) = true
        AND la.status IN ('APPROVED', 'DEPARTED')
        AND (now() AT TIME ZONE 'Asia/Kolkata')::date >= la.start_date
      THEN COALESCE(
        la.departed_at,
        GREATEST(
          COALESCE(
            la.approved_at,
            ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          ),
          ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
        )
      )
      ELSE la.departed_at
    END AS departed_at,
    CASE
      WHEN COALESCE(r.is_ministerial, false) = true
        AND la.status IN ('APPROVED', 'DEPARTED')
        AND (now() AT TIME ZONE 'Asia/Kolkata')::date > la.end_date
      THEN COALESCE(
        la.returned_at,
        GREATEST(
          COALESCE(
            la.departed_at,
            la.approved_at,
            ((la.start_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          ),
          LEAST(
            now(),
            (((la.end_date + 1)::text || ' 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
          )
        )
      )
      ELSE la.returned_at
    END AS returned_at,
    CASE
      WHEN (SELECT auth.uid()) IS NOT NULL
        AND public.is_active_user()
        AND (
          la.applicant_id = (SELECT auth.uid())
          OR public.is_super_admin()
          OR public.is_ssp_authority()
          OR public.is_my_munshi_unit(COALESCE(la.routing_unit_id, la.unit_id))
          OR public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
        )
      THEN la.leave_address
      ELSE NULL::text
    END AS leave_address,
    CASE
      WHEN (SELECT auth.uid()) IS NOT NULL
        AND public.is_active_user()
        AND (
          la.applicant_id = (SELECT auth.uid())
          OR public.is_super_admin()
          OR public.is_ssp_authority()
          OR public.is_my_munshi_unit(COALESCE(la.routing_unit_id, la.unit_id))
          OR public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
        )
      THEN COALESCE(la.contact_mobile, p.mobile)
      ELSE NULL::text
    END AS contact_mobile,
    p.full_name AS applicant_name,
    p.pno_number,
    r.name_en AS rank_en,
    r.name_hi AS rank_hi,
    r.code AS rank_code,
    COALESCE(r.is_ministerial, false) AS is_ministerial,
    u.name_en AS unit_en,
    u.name_hi AS unit_hi,
    COALESCE(app_seat.title_en, cur_seat.title_en) AS approving_seat_en,
    COALESCE(app_seat.title_hi, cur_seat.title_hi) AS approving_seat_hi,
    COALESCE(app_seat.seat_code, cur_seat.seat_code) AS approving_seat_code,
    la.approved_by_seat_title,
    COALESCE(la.approved_by_officer_name, app_log.actor_name) AS approving_officer_name,
    COALESCE(la.approved_at, app_log.created_at) AS approved_at
  FROM public.leave_applications la
  JOIN public.profiles p ON p.id = la.applicant_id
  LEFT JOIN public.ranks r ON r.id = p.rank_id
  JOIN public.units u ON u.id = la.unit_id
  LEFT JOIN LATERAL (
    SELECT al.actor_seat_id, al.actor_name, al.created_at
    FROM public.approval_logs al
    WHERE al.application_id = la.id
      AND al.action = 'APPROVE'
    ORDER BY al.created_at DESC
    LIMIT 1
  ) app_log ON true
  LEFT JOIN public.seats app_seat ON app_seat.id = app_log.actor_seat_id
  LEFT JOIN public.seats cur_seat ON cur_seat.id = la.current_seat_id
  WHERE la.id = p_app_id
    AND la.status IN ('APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY', 'CANCELLED', 'EXPIRED')
  LIMIT 1;
$function$;

GRANT EXECUTE ON FUNCTION public.get_public_leave_pass_v2(uuid) TO anon, authenticated;
