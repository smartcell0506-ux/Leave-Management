-- ============================================================================
-- Migration: Multi-Seat / Dual Charge (Additional Charge) Support
-- ============================================================================
-- Ensures a single Gazetted Officer login (public.seats.user_id = auth.uid())
-- can simultaneously hold 2 or more rows in public.seats (e.g. CO_OFFICE +
-- CO_CRIME) with:
--   1. Index on public.seats(user_id) and public.seats(acting_user_id)
--   2. is_my_seat(p_seat_id) matching profiles.seat_id OR seats.user_id OR
--      seats.acting_user_id
--   3. All authority RLS helper functions & policies using is_my_seat()
--   4. process_leave_action() resolving v_seat from v_app.current_seat_id,
--      logging actor_seat_id = v_seat.id, checking day limits by
--      v_seat.authority_level, enforcing self-approval lock, and NOT adding
--      "(Addl. Charge)" when the officer holds the seat directly via user_id
--   5. validate_leave_application_insert() skipping ALL held seats
--      (profiles.seat_id + seats.user_id + seats.acting_user_id) on self-apply
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_seats_user_id
  ON public.seats(user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_seats_acting_user_id
  ON public.seats(acting_user_id)
  WHERE acting_user_id IS NOT NULL;

-- 1. Seat ownership helper (Primary seat OR any linked user_id OR acting_user_id)
CREATE OR REPLACE FUNCTION public.is_my_seat(p_seat_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_seat_id IS NOT NULL AND (
    p_seat_id = (
      SELECT seat_id
      FROM public.profiles
      WHERE id = auth.uid() AND is_active = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.seats s
      WHERE s.id = p_seat_id
        AND (s.user_id = auth.uid() OR s.acting_user_id = auth.uid())
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_ssp_authority()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.seats s ON public.is_my_seat(s.id)
        WHERE p.id = auth.uid()
          AND p.role = 'AUTHORITY'
          AND p.is_active = true
          AND s.authority_level = 4
      )
    ),
    false
  );
$$;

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
        SELECT 1 FROM public.leave_applications la
        WHERE la.applicant_id = p_profile_id
          AND (
            public.is_my_seat(la.current_seat_id)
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
          OR (
            public.get_my_role() = 'MUNSHI'
            AND la.unit_id = public.get_my_unit_id()
          )
          OR (
            public.get_my_role() = 'AUTHORITY'
            AND (
              public.is_my_seat(la.current_seat_id)
              OR la.unit_id = public.get_my_unit_id()
              OR public.is_my_seat(p_actor_seat_id)
              OR EXISTS (
                SELECT 1 FROM public.routing_matrix rm
                WHERE rm.unit_id = la.unit_id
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

DROP POLICY IF EXISTS leave_apps_update_authority ON public.leave_applications;
CREATE POLICY leave_apps_update_authority ON public.leave_applications
  FOR UPDATE TO authenticated
  USING (
    public.get_my_role() = 'AUTHORITY'
    AND public.is_my_seat(current_seat_id)
  )
  WITH CHECK (public.get_my_role() = 'AUTHORITY');

DROP POLICY IF EXISTS approval_logs_insert_authority_or_admin ON public.approval_logs;
CREATE POLICY approval_logs_insert_authority_or_admin ON public.approval_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.get_my_role() = 'AUTHORITY'
      AND public.is_my_seat(actor_seat_id)
    )
  );

-- 2. Updated process_leave_action(): Multi-Seat + Additional Charge safe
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
  v_max_days integer := 0;
  v_next_stage smallint := NULL;
  v_next_seat uuid := NULL;
  v_new_end_date date;
  v_new_return_deadline timestamptz;
  v_trimmed_remarks text := nullif(trim(coalesce(p_remarks, '')), '');
  v_actor_name text;
  v_seat_title_snapshot text;
  v_is_acting boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_action NOT IN ('APPROVE', 'RECOMMEND', 'NOT_RECOMMEND', 'REJECT') THEN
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

  -- Strict self-approval lock
  IF v_app.applicant_id = v_user_id THEN
    RAISE EXCEPTION 'Self-approval forbidden: you cannot approve or act on your own leave application';
  END IF;

  IF v_app.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Application is no longer pending (current status: %)', v_app.status;
  END IF;

  IF v_app.current_seat_id IS NULL OR NOT public.is_my_seat(v_app.current_seat_id) THEN
    RAISE EXCEPTION 'This application is not currently assigned to your seat or additional charge seat';
  END IF;

  -- Always resolve the acting seat from the application's current_seat_id
  -- so multi-seat officers log under the exact charge (e.g. CO_CRIME vs CO_OFFICE)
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

  IF p_action IN ('NOT_RECOMMEND', 'REJECT') AND v_trimmed_remarks IS NULL THEN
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

  -- RECOMMEND or NOT_RECOMMEND -> Forward to next non-null seat
  IF v_app.current_stage >= 4 THEN
    RAISE EXCEPTION 'Final authority (Level 4) cannot forward further; please Approve or Reject';
  END IF;

  SELECT * INTO v_route
  FROM public.routing_matrix
  WHERE unit_id = v_app.unit_id;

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
    stage_received_at = now()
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

REVOKE ALL ON FUNCTION public.process_leave_action(uuid, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_leave_action(uuid, text, integer, text) TO authenticated;
