-- =============================================================================
-- Ayodhya Police Leave Management System
-- Practical Production Upgrades Migration:
--   1. EXPIRED status, AUTO_EXPIRE audit action & Approver Snapshot columns
--   2. Strict DB-level duplicate active leave prevention (Partial Unique Index)
--   3. Midnight Auto-Expiry RPC (expire_unactioned_leaves)
--   4. Self-Approval Lock & Auto-Skip Lower/Own Seats in Routing
--   5. Updated get_public_leave_pass() & get_login_by_identifier()
-- Idempotent: safe to execute multiple times.
-- =============================================================================

-- =============================================================================
-- 1. ADD COLUMNS & UPDATE STATUS / ACTION CHECK CONSTRAINTS
-- =============================================================================

ALTER TABLE public.leave_applications
  ADD COLUMN IF NOT EXISTS approved_by_seat_title text,
  ADD COLUMN IF NOT EXISTS approved_by_officer_name text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

DO $$
DECLARE
  v_con record;
BEGIN
  -- Drop existing status check constraints on leave_applications
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'leave_applications'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.leave_applications DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  -- Drop existing action check constraints on approval_logs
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

ALTER TABLE public.leave_applications
  ADD CONSTRAINT leave_applications_status_check
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'DEPARTED', 'RETURNED', 'OVERSTAY', 'EXPIRED'));

ALTER TABLE public.approval_logs
  ADD CONSTRAINT approval_logs_action_check
  CHECK (action IN ('RECOMMEND', 'NOT_RECOMMEND', 'APPROVE', 'REJECT', 'AUTO_ESCALATE', 'AUTO_EXPIRE'));

-- Backfill approver snapshot for previously approved records if missing
UPDATE public.leave_applications la
SET
  approved_by_seat_title = COALESCE(
    la.approved_by_seat_title,
    CASE
      WHEN nullif(trim(s.title_hi), '') IS NOT NULL THEN s.title_en || ' / ' || s.title_hi
      ELSE s.title_en
    END
  ),
  approved_by_officer_name = COALESCE(la.approved_by_officer_name, al.actor_name),
  approved_at = COALESCE(la.approved_at, al.created_at)
FROM (
  SELECT DISTINCT ON (application_id)
    application_id,
    actor_seat_id,
    actor_name,
    created_at
  FROM public.approval_logs
  WHERE action = 'APPROVE'
  ORDER BY application_id, created_at DESC
) al
LEFT JOIN public.seats s ON s.id = al.actor_seat_id
WHERE la.id = al.application_id
  AND la.status IN ('APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY')
  AND la.approved_at IS NULL;

-- =============================================================================
-- 2. STRICT DUPLICATE ACTIVE LEAVE PREVENTION (DB-LEVEL PARTIAL UNIQUE INDEX)
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_leave_apps_one_active_per_applicant
  ON public.leave_applications (applicant_id)
  WHERE status IN ('PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY');

-- =============================================================================
-- 3. UPDATED INSERT TRIGGER: DUPLICATE BLOCK + AUTO-SKIP OWN/LOWER SEATS
-- =============================================================================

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
  v_applicant_seat_id uuid := NULL;
  v_min_stage smallint := 1;
  v_first_stage smallint := NULL;
  v_first_seat uuid := NULL;
BEGIN
  IF NEW.leave_type = 'CL' AND NEW.applied_days > 14 THEN
    RAISE EXCEPTION 'CL cannot exceed 14 days per application';
  END IF;

  IF current_user IN ('postgres', 'service_role') OR public.is_super_admin() THEN
    RETURN NEW;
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

  -- Dual-mode AUTHORITY auto-skip: skip own seat and any lower levels
  IF v_applicant.role = 'AUTHORITY' THEN
    v_applicant_seat_id := COALESCE(
      v_applicant.seat_id,
      (SELECT id FROM public.seats WHERE user_id = v_applicant.id LIMIT 1)
    );
  END IF;

  IF v_applicant_seat_id IS NOT NULL THEN
    IF v_route.level_4_seat_id = v_applicant_seat_id THEN
      v_min_stage := 5;
    ELSIF v_route.level_3_seat_id = v_applicant_seat_id THEN
      v_min_stage := 4;
    ELSIF v_route.level_2_seat_id = v_applicant_seat_id THEN
      v_min_stage := 3;
    ELSIF v_route.level_1_seat_id = v_applicant_seat_id THEN
      v_min_stage := 2;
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

-- =============================================================================
-- 4. UPDATED process_leave_action(): SELF-APPROVAL LOCK + APPROVER SNAPSHOT
-- =============================================================================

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

  SELECT * INTO v_seat
  FROM public.seats
  WHERE id = COALESCE(
    v_profile.seat_id,
    (SELECT id FROM public.seats WHERE user_id = v_user_id LIMIT 1)
  );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No authority seat is assigned to your profile';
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

  IF v_app.current_seat_id IS DISTINCT FROM v_seat.id THEN
    RAISE EXCEPTION 'This application is not currently assigned to your seat';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > v_app.applied_days THEN
    RAISE EXCEPTION 'Recommended days must be between 1 and %', v_app.applied_days;
  END IF;

  IF p_action IN ('NOT_RECOMMEND', 'REJECT') AND v_trimmed_remarks IS NULL THEN
    RAISE EXCEPTION 'Remarks are mandatory for % action', p_action;
  END IF;

  v_actor_name := COALESCE(nullif(trim(v_profile.full_name), ''), v_seat.title_en);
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

-- =============================================================================
-- 5. MIDNIGHT AUTO-EXPIRY FUNCTION (expire_unactioned_leaves)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.expire_unactioned_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app public.leave_applications%ROWTYPE;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_today_midnight_ist timestamptz := (v_today_ist::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_count integer := 0;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role')
     AND public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  FOR v_app IN
    SELECT *
    FROM public.leave_applications
    WHERE status IN ('PENDING', 'APPROVED')
      AND (
        start_date < v_today_ist
        OR (start_date = v_today_ist AND created_at < v_today_midnight_ist)
      )
    FOR UPDATE SKIP LOCKED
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
      'निर्धारित तिथि तक स्वीकृति/रवानगी न होने के कारण स्वतः निरस्त (Auto-expired at midnight)'
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_unactioned_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_unactioned_leaves() TO authenticated, service_role;

-- =============================================================================
-- 6. UPDATED get_public_leave_pass() WITH APPROVER SNAPSHOT
-- =============================================================================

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
    COALESCE(
      la.approved_by_seat_title,
      COALESCE(app_seat.title_en, cur_seat.title_en)
    ) AS approved_by_seat_title,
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
    AND la.status IN ('APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_leave_pass(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_leave_pass(uuid) TO anon, authenticated;

-- =============================================================================
-- 7. SUPPORT OFFICE SEAT CODE + PNO + CUG IN get_login_by_identifier()
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_login_by_identifier(p_identifier text)
RETURNS TABLE(auth_email text, auth_phone text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_clean text := trim(coalesce(p_identifier, ''));
  v_digits text := regexp_replace(v_clean, '[^0-9]', '', 'g');
  v_mobile_10 text := CASE WHEN length(v_digits) >= 10 THEN right(v_digits, 10) ELSE NULL END;
BEGIN
  IF v_clean = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT u.email::text, u.phone::text
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  LEFT JOIN public.seats s ON s.id = p.seat_id
  WHERE p.is_active = true
    AND (
      upper(trim(p.pno_number)) = upper(v_clean)
      OR upper(trim(coalesce(s.seat_code, ''))) = upper(v_clean)
      OR (
        v_mobile_10 IS NOT NULL
        AND (
          right(regexp_replace(coalesce(p.mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(p.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
        )
      )
    )
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_login_by_identifier(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_login_by_identifier(text) TO anon, authenticated;

-- =============================================================================
-- 8. ENSURE AUTHORITY CAN VIEW APPLICANT PAST LEAVE HISTORY ACROSS TRANSFERS
-- =============================================================================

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
      p_current_seat_id = public.get_my_seat_id()
      OR p_app_unit_id = public.get_my_unit_id()
      OR EXISTS (
        SELECT 1 FROM public.routing_matrix rm
        WHERE rm.unit_id = p_app_unit_id
          AND public.get_my_seat_id() IN (
            rm.level_1_seat_id,
            rm.level_2_seat_id,
            rm.level_3_seat_id,
            rm.level_4_seat_id
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.approval_logs al
        WHERE al.application_id = p_app_id
          AND al.actor_seat_id = public.get_my_seat_id()
      )
      OR EXISTS (
        SELECT 1
        FROM public.leave_applications la_self
        JOIN public.profiles prof ON prof.id = la_self.applicant_id
        JOIN public.routing_matrix rm_prof ON rm_prof.unit_id = prof.unit_id
        WHERE la_self.id = p_app_id
          AND public.get_my_seat_id() IN (
            rm_prof.level_1_seat_id,
            rm_prof.level_2_seat_id,
            rm_prof.level_3_seat_id,
            rm_prof.level_4_seat_id
          )
      )
    );
$$;

-- =============================================================================
-- 9. ENSURE service_role HAS FULL TABLE/SEQUENCE/ROUTINE PRIVILEGES IN public
-- =============================================================================

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
