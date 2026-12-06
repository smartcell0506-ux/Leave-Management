-- =============================================================================
-- Ayodhya Police Leave Management System
-- Phase 2 Audit & Operational Upgrades Migration:
--   1. Additional Charge / Link Officer support (seats.acting_user_id + is_my_seat)
--   2. Annual Leave Quota column (leave_rules.annual_quota_days) + enforcement
--   3. Backdated start_date prevention (except MEDICAL) in validate_leave_application_insert
--   4. Updated get_public_leave_pass() returning leave_address, contact_mobile, CANCELLED & EXPIRED
--   5. Updated RLS policies & process_leave_action() supporting Additional Charge seats
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- 1. Columns & Indexes
ALTER TABLE public.seats
  ADD COLUMN IF NOT EXISTS acting_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_seats_acting_user_id
  ON public.seats(acting_user_id);

ALTER TABLE public.leave_rules
  ADD COLUMN IF NOT EXISTS annual_quota_days integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.leave_rules'::regclass
      AND conname = 'leave_rules_annual_quota_days_check'
  ) THEN
    ALTER TABLE public.leave_rules
      ADD CONSTRAINT leave_rules_annual_quota_days_check
      CHECK (annual_quota_days IS NULL OR annual_quota_days >= 1);
  END IF;
END;
$$;

-- 2. Seat ownership helper (Primary seat OR Additional Charge acting_user_id)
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

-- 3. Updated cross-table RLS helpers supporting primary + acting seats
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

-- 4. Updated validate_leave_application_insert():
--    - Backdated start_date rejected except MEDICAL
--    - Annual quota cap enforced if leave_rules.annual_quota_days IS NOT NULL
--    - Skips own primary OR acting seats in routing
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
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_ytd_used integer := 0;
  v_target_year integer := EXTRACT(YEAR FROM NEW.start_date)::integer;
  v_min_stage smallint := 1;
  v_first_stage smallint;
  v_first_seat uuid;
  v_my_seat_ids uuid[];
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

  IF EXISTS (
    SELECT 1 FROM public.leave_applications la
    WHERE la.applicant_id = NEW.applicant_id
      AND la.status IN ('PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY')
  ) THEN
    RAISE EXCEPTION 'Cannot submit new leave while an active leave (PENDING, APPROVED, DEPARTED, or OVERSTAY) exists / सक्रिय अवकाश आवेदन पूर्ण होने तक नया आवेदन संभव नहीं है';
  END IF;

  SELECT * INTO v_route
  FROM public.routing_matrix
  WHERE unit_id = v_applicant.unit_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Routing matrix is not configured for your unit';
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
  NEW.departure_eligible_at := (((NEW.start_date - 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
  NEW.return_deadline_at := (((NEW.end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

  RETURN NEW;
END;
$$;

-- 5. Updated process_leave_action() supporting Additional Charge seats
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

-- 6. Updated get_public_leave_pass() including leave_address, contact_mobile, CANCELLED & EXPIRED
DROP FUNCTION IF EXISTS public.get_public_leave_pass(uuid);

CREATE OR REPLACE FUNCTION public.get_public_leave_pass(p_app_id uuid)
RETURNS TABLE(
  application_id uuid,
  status text,
  leave_type text,
  approved_days integer,
  start_date date,
  end_date date,
  departure_eligible_at timestamptz,
  return_deadline_at timestamptz,
  gd_departure_no text,
  gd_return_no text,
  departed_at timestamptz,
  returned_at timestamptz,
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
  approved_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    la.id AS application_id,
    CASE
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
    la.departed_at,
    la.returned_at,
    la.leave_address,
    COALESCE(la.contact_mobile, p.mobile) AS contact_mobile,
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
$$;

REVOKE ALL ON FUNCTION public.get_public_leave_pass(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_leave_pass(uuid) TO anon, authenticated;
