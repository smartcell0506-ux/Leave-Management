-- =============================================================================
-- Migration: System Stability & Security Hardening
-- =============================================================================
-- 1. Exempt backdated active MEDICAL leaves from instant PENDING expiry in
--    expire_unactioned_leaves() (expires PENDING MEDICAL only after end_date passes)
--    while keeping CL/EL/CCL Midnight Auto-Expiry strictly unchanged.
-- 2. Protect 6 newer columns & enforce departure_eligible_at in
--    guard_leave_application_update().
-- 3. Scope Authority access in recall_from_leave() to unit/routing/SSP only.
-- 4. Clear units.munshi_user_id (and demote MUNSHI->APPLICANT if no other GD)
--    when a Munshi is transferred out in process_unit_transfer_request().
-- 5. Use is_my_munshi_unit() inside can_access_approval_log().
-- =============================================================================

-- 1. expire_unactioned_leaves()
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
      status = 'PENDING'
      AND (
        (leave_type <> 'MEDICAL' AND start_date < v_today_ist)
        OR (leave_type = 'MEDICAL' AND end_date < v_today_ist)
      )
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

-- 2. guard_leave_application_update()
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

    IF NOT public.is_my_munshi_unit(OLD.unit_id) THEN
      RAISE EXCEPTION 'Forbidden: application belongs to another GD desk';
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
      IF OLD.departure_eligible_at IS NOT NULL
         AND NEW.departed_at IS NOT NULL
         AND NEW.departed_at < OLD.departure_eligible_at THEN
        RAISE EXCEPTION 'Early departure forbidden: personnel may only depart after %', OLD.departure_eligible_at;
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

-- 3. recall_from_leave() with Authority unit/routing scope enforcement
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
        AND public.is_my_munshi_unit(v_app.unit_id)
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

-- 4. process_unit_transfer_request() clearing old units.munshi_user_id
CREATE OR REPLACE FUNCTION public.process_unit_transfer_request(
  p_request_id uuid,
  p_action text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS public.unit_transfer_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.unit_transfer_requests%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_seat public.seats%ROWTYPE;
  v_is_unit_specific_seat boolean := false;
  v_has_other_gd boolean := false;
  v_updated public.unit_transfer_requests%ROWTYPE;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only Super Admin can process unit transfer requests.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.unit_transfer_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer request not found.';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Transfer request has already been processed (%).', v_req.status;
  END IF;

  IF p_action = 'APPROVE' THEN
    SELECT *
    INTO v_prof
    FROM public.profiles
    WHERE id = v_req.personnel_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Personnel profile not found.';
    END IF;

    IF v_prof.role = 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Protected SUPER_ADMIN profile cannot be transferred via unit transfer request.';
    END IF;

    IF v_prof.seat_id IS NOT NULL THEN
      SELECT *
      INTO v_seat
      FROM public.seats
      WHERE id = v_prof.seat_id;

      IF FOUND AND (
        v_seat.authority_level = 1
        OR EXISTS (
          SELECT 1
          FROM public.routing_matrix rm
          WHERE rm.unit_id = v_req.from_unit_id
            AND rm.level_1_seat_id = v_seat.id
        )
      ) THEN
        v_is_unit_specific_seat := true;
      END IF;
    END IF;

    -- Clear old GD Munshi link on the departed unit
    UPDATE public.units
    SET munshi_user_id = NULL
    WHERE munshi_user_id = v_prof.id
      AND id = v_req.from_unit_id;

    SELECT EXISTS (
      SELECT 1
      FROM public.units u
      WHERE u.is_active = true
        AND u.munshi_user_id = v_prof.id
    )
    INTO v_has_other_gd;

    -- Move personnel to destination unit; clear unit-specific seat link and old MUNSHI role if no other GD
    UPDATE public.profiles
    SET unit_id = v_req.to_unit_id,
        seat_id = CASE WHEN v_is_unit_specific_seat THEN NULL ELSE seat_id END,
        role = CASE
          WHEN role = 'MUNSHI' AND NOT v_has_other_gd THEN 'APPLICANT'
          ELSE role
        END
    WHERE id = v_prof.id;

    -- Keep seats table synchronized so transferred officer no longer holds old unit seat
    IF v_is_unit_specific_seat AND v_prof.seat_id IS NOT NULL THEN
      UPDATE public.seats
      SET user_id = NULL
      WHERE id = v_prof.seat_id
        AND user_id = v_prof.id;
    END IF;

    -- Also release any Level 1 Additional Charge on the departed unit
    UPDATE public.seats s
    SET acting_user_id = NULL
    WHERE s.acting_user_id = v_prof.id
      AND s.authority_level = 1
      AND EXISTS (
        SELECT 1
        FROM public.routing_matrix rm
        WHERE rm.unit_id = v_req.from_unit_id
          AND rm.level_1_seat_id = s.id
      );

    UPDATE public.unit_transfer_requests
    SET status = 'APPROVED',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        rejection_reason = NULL
    WHERE id = v_req.id
    RETURNING * INTO v_updated;

    RETURN v_updated;
  ELSIF p_action = 'REJECT' THEN
    IF p_rejection_reason IS NULL OR btrim(p_rejection_reason) = '' THEN
      RAISE EXCEPTION 'Rejection reason is required.';
    END IF;

    UPDATE public.unit_transfer_requests
    SET status = 'REJECTED',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        rejection_reason = btrim(p_rejection_reason)
    WHERE id = v_req.id
    RETURNING * INTO v_updated;

    RETURN v_updated;
  ELSE
    RAISE EXCEPTION 'Invalid action: %. Expected APPROVE or REJECT.', p_action;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.process_unit_transfer_request(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_unit_transfer_request(uuid, text, text) TO authenticated;

-- 5. can_access_approval_log() supporting multi-unit Munshi coverage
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
          OR public.is_my_munshi_unit(la.unit_id)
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

NOTIFY pgrst, 'reload schema';
