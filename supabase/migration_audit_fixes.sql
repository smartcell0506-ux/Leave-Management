-- =============================================================================
-- Ayodhya Police Leave Management System
-- Comprehensive Audit Fixes & Missing Workflow Migration:
--   1. Fix expire_unactioned_leaves() so advance APPROVED leaves are NOT
--      expired at 12:01 AM on start_date before GD departure
--   2. Add CANCELLED status + CANCEL / RECALL audit actions
--   3. Add Munshi self-GD lock in guard_leave_application_update()
--   4. Add cancel_approved_leave() & recall_from_leave() RPCs
--   5. Seed default active CCL & MEDICAL rules for all active ranks
-- Idempotent: safe to execute multiple times.
-- =============================================================================

-- 1. Update status & action check constraints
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
      AND t.relname = 'leave_applications'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.leave_applications DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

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
  CHECK (
    status IN (
      'PENDING',
      'APPROVED',
      'REJECTED',
      'DEPARTED',
      'RETURNED',
      'OVERSTAY',
      'EXPIRED',
      'CANCELLED'
    )
  );

ALTER TABLE public.approval_logs
  ADD CONSTRAINT approval_logs_action_check
  CHECK (
    action IN (
      'RECOMMEND',
      'NOT_RECOMMEND',
      'APPROVE',
      'REJECT',
      'AUTO_ESCALATE',
      'AUTO_EXPIRE',
      'REMINDER_SENT',
      'CANCEL',
      'RECALL'
    )
  );

-- 2. Fix expire_unactioned_leaves():
--    - PENDING expires only once start_date has strictly passed (start_date < today IST)
--    - APPROVED expires only if end_date has strictly passed without GD departure
CREATE OR REPLACE FUNCTION public.expire_unactioned_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app public.leave_applications%ROWTYPE;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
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
    WHERE (
      status = 'PENDING' AND start_date < v_today_ist
    ) OR (
      status = 'APPROVED' AND end_date < v_today_ist AND departed_at IS NULL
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
$$;

REVOKE ALL ON FUNCTION public.expire_unactioned_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_unactioned_leaves() TO authenticated, service_role;

-- 3. Add Munshi self-GD lock to guard_leave_application_update()
CREATE OR REPLACE FUNCTION public.guard_leave_application_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

    IF OLD.unit_id IS DISTINCT FROM public.get_my_unit_id() THEN
      RAISE EXCEPTION 'Forbidden: application belongs to another unit';
    END IF;

    IF NEW.applicant_id IS DISTINCT FROM OLD.applicant_id
       OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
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
       OR NEW.stage_received_at IS DISTINCT FROM OLD.stage_received_at THEN
      RAISE EXCEPTION 'Munshi may only update GD departure/return fields';
    END IF;

    IF OLD.status = 'APPROVED' AND NEW.status = 'DEPARTED' THEN
      IF nullif(trim(coalesce(NEW.gd_departure_no, '')), '') IS NULL THEN
        RAISE EXCEPTION 'GD Departure Number is required';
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

-- 4. Cancel Approved Leave RPC (Applicant before departure, or Super Admin)
CREATE OR REPLACE FUNCTION public.cancel_approved_leave(
  p_application_id uuid,
  p_reason text DEFAULT NULL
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
  v_trimmed_reason text := COALESCE(nullif(trim(coalesce(p_reason, '')), ''), 'Cancelled before departure');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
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

  IF v_profile.role = 'SUPER_ADMIN' THEN
    IF v_app.status NOT IN ('PENDING', 'APPROVED') OR v_app.departed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only PENDING or non-departed APPROVED applications can be cancelled';
    END IF;
  ELSE
    IF v_app.applicant_id IS DISTINCT FROM v_user_id THEN
      RAISE EXCEPTION 'Forbidden: you can only cancel your own leave application';
    END IF;
    IF v_app.status <> 'APPROVED' OR v_app.departed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only non-departed APPROVED leave can be cancelled via this action';
    END IF;
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  UPDATE public.leave_applications
  SET
    status = 'CANCELLED',
    gd_remarks = 'Cancelled: ' || v_trimmed_reason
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
    'CANCEL',
    v_app.current_recommended_days,
    v_trimmed_reason
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_approved_leave(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_approved_leave(uuid, text) TO authenticated;

-- 5. Emergency Duty Recall RPC (Super Admin, Munshi of unit, or Senior Authority)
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
  ELSIF v_profile.role = 'MUNSHI' AND v_profile.unit_id = v_app.unit_id AND v_app.applicant_id <> v_user_id THEN
    NULL;
  ELSIF v_profile.role = 'AUTHORITY' AND v_app.applicant_id <> v_user_id THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'Forbidden: only Super Admin, Authority, or unit Munshi may record Duty Recall';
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

-- 6. Seed default active CCL & MEDICAL leave rules for all active ranks
INSERT INTO public.leave_rules (
  rank_id,
  leave_type,
  max_days_per_application,
  level_1_max_days,
  level_2_max_days,
  level_3_max_days,
  level_4_max_days,
  is_active
)
SELECT
  r.id,
  v.leave_type,
  v.max_days_per_application,
  v.level_1_max_days,
  v.level_2_max_days,
  v.level_3_max_days,
  v.level_4_max_days,
  true
FROM public.ranks r
CROSS JOIN (
  VALUES
    ('CCL', 30, 3, 7, 15, 30),
    ('MEDICAL', 30, 3, 7, 15, 30)
) AS v(leave_type, max_days_per_application, level_1_max_days, level_2_max_days, level_3_max_days, level_4_max_days)
WHERE r.is_active = true
ON CONFLICT (rank_id, leave_type) DO NOTHING;
