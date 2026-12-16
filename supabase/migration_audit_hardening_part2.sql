-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Audit Hardening Part 2 (RLS Recursion Prevention, Atomic Admin
--            Profile Cleanup RPC, RJB Pass/Recall Fixes, & Security Definer Grants)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. SECURITY DEFINER RLS Helpers (Prevent inline cross-table RLS recursion)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.can_munshi_request_transfer_for(
  p_personnel_id uuid,
  p_from_unit_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = p_personnel_id
      AND p.unit_id = p_from_unit_id
      AND p.is_active = true
      AND p.role <> 'SUPER_ADMIN'
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;

REVOKE ALL ON FUNCTION public.can_munshi_request_transfer_for(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_munshi_request_transfer_for(uuid, uuid) TO authenticated;

-- Update leave_apps_select_applicant & unit_transfer_requests_insert_munshi
DROP POLICY IF EXISTS leave_apps_select_applicant ON public.leave_applications;
CREATE POLICY leave_apps_select_applicant ON public.leave_applications
  FOR SELECT TO authenticated
  USING (
    applicant_id = (SELECT auth.uid())
    AND public.is_active_user()
  );

DROP POLICY IF EXISTS unit_transfer_requests_insert_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_insert_munshi ON public.unit_transfer_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_munshi_unit(from_unit_id)
    AND to_unit_id <> from_unit_id
    AND requested_by = (SELECT auth.uid())
    AND status = 'PENDING'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND public.can_munshi_request_transfer_for(personnel_id, from_unit_id)
  );

-- InitPlan-wrapped (SELECT auth.uid()) in external_duty_deployments & storage objects
DROP POLICY IF EXISTS external_duty_deployments_select_scoped ON public.external_duty_deployments;
CREATE POLICY external_duty_deployments_select_scoped ON public.external_duty_deployments
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'SUPER_ADMIN'
    OR public.is_ssp_authority()
    OR personnel_id = (SELECT auth.uid())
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

DROP POLICY IF EXISTS leave_attachments_select_authorized ON storage.objects;
CREATE POLICY leave_attachments_select_authorized ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'leave-attachments'
    AND (
      (storage.foldername(name))[1] = ((SELECT auth.uid()))::text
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

-- -----------------------------------------------------------------------------
-- 2. Atomic Super-Admin Cleanup RPC after Transfer / Unit Edit / Deactivation
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_sync_profile_cleanup(
  p_profile_id uuid,
  p_old_unit_id uuid DEFAULT NULL,
  p_release_other_seats boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_unit_changed boolean := false;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only Super Admin can execute profile cleanup';
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = p_profile_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_unit_changed := (p_old_unit_id IS NOT NULL AND v_profile.unit_id IS DISTINCT FROM p_old_unit_id);

  -- Close active external duties & clear duty post on deactivation or unit change
  IF NOT v_profile.is_active OR v_unit_changed THEN
    UPDATE public.external_duty_deployments
    SET
      status = 'RETURNED',
      returned_at = now(),
      return_remarks = CASE
        WHEN NOT v_profile.is_active THEN 'Auto-closed on Account Deactivation'
        ELSE 'Auto-closed on Admin Unit Transfer'
      END,
      returned_by = (SELECT auth.uid())
    WHERE personnel_id = p_profile_id
      AND status = 'ACTIVE';

    UPDATE public.profiles
    SET
      duty_post_code = NULL,
      duty_post_note = NULL,
      duty_post_updated_at = now()
    WHERE id = p_profile_id
      AND (duty_post_code IS NOT NULL OR duty_post_note IS NOT NULL);
  END IF;

  -- Clear Munshi appointment if deactivated, role changed from MUNSHI, or moved units
  UPDATE public.units
  SET munshi_user_id = NULL
  WHERE munshi_user_id = p_profile_id
    AND (
      NOT v_profile.is_active
      OR v_profile.role <> 'MUNSHI'
      OR (v_profile.unit_id IS NOT NULL AND id IS DISTINCT FROM v_profile.unit_id)
    );

  -- Release seat links if deactivated or demoted from AUTHORITY
  IF NOT v_profile.is_active OR v_profile.role <> 'AUTHORITY' THEN
    PERFORM set_config('app.auto_ssi_sync', 'true', true);

    UPDATE public.seats
    SET
      user_id = NULL,
      current_officer_name = NULL,
      current_officer_mobile = NULL
    WHERE user_id = p_profile_id;

    UPDATE public.seats
    SET
      acting_user_id = NULL,
      auto_acting_from_leave_id = NULL,
      auto_acting_prev_role = NULL
    WHERE acting_user_id = p_profile_id;

    UPDATE public.profiles
    SET seat_id = NULL
    WHERE id = p_profile_id
      AND seat_id IS NOT NULL;
  ELSIF p_release_other_seats THEN
    PERFORM set_config('app.auto_ssi_sync', 'true', true);

    UPDATE public.seats
    SET
      user_id = NULL,
      current_officer_name = NULL,
      current_officer_mobile = NULL
    WHERE user_id = p_profile_id
      AND (v_profile.seat_id IS NULL OR id IS DISTINCT FROM v_profile.seat_id);

    UPDATE public.seats
    SET
      acting_user_id = NULL,
      auto_acting_from_leave_id = NULL,
      auto_acting_prev_role = NULL
    WHERE acting_user_id = p_profile_id;
  END IF;

  -- Re-evaluate SSI acting status on both previous and current units
  IF p_old_unit_id IS NOT NULL THEN
    PERFORM public.resync_unit_acting_ssi(p_old_unit_id);
  END IF;
  IF v_profile.unit_id IS NOT NULL AND v_profile.unit_id IS DISTINCT FROM p_old_unit_id THEN
    PERFORM public.resync_unit_acting_ssi(v_profile.unit_id);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_sync_profile_cleanup(uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_sync_profile_cleanup(uuid, uuid, boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Fix get_public_leave_pass() PII check for RJB-routed Munshis & recall_from_leave() actor_seat_id
-- -----------------------------------------------------------------------------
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
$$;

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
  v_actor_seat_id uuid;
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

  v_actor_seat_id := CASE
    WHEN v_profile.role = 'AUTHORITY' THEN COALESCE(v_profile.seat_id, public.get_my_seat_id())
    ELSE v_profile.seat_id
  END;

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
    v_actor_seat_id,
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

-- -----------------------------------------------------------------------------
-- 4. Lock down PUBLIC execute grants on mutating & helper SECURITY DEFINER functions
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.write_admin_audit_log(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.write_admin_audit_log(text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.assign_ssi_acting_for_leave(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_ssi_acting_for_leave(uuid, uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.restore_auto_acting_ssi_role(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_auto_acting_ssi_role(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.sync_acting_ssi_for_unit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_acting_ssi_for_unit(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.resync_unit_acting_ssi(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resync_unit_acting_ssi(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_unit_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_unit_id() TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_seat_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_seat_id() TO authenticated;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;

REVOKE ALL ON FUNCTION public.is_ssp_authority() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ssp_authority() TO authenticated;

REVOKE ALL ON FUNCTION public.is_my_seat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_my_seat(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.can_authority_view_profile(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_authority_view_profile(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.can_authority_view_leave(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_authority_view_leave(uuid, uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.can_access_approval_log(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_approval_log(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.has_approval_logs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_approval_logs(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
