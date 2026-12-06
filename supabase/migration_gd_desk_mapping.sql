-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: GD Desk Mapping & Munshi Appointment System
--   1. Adds gd_unit_id & munshi_user_id to public.units
--   2. Idempotently maps SSP Office branches & CO / Senior Offices to
--      Reserve Police Lines GD while keeping Thanas & Police Lines Own-GD
--   3. Adds is_my_munshi_unit(p_unit_id) helper and updates Munshi RLS,
--      guard triggers, recall_from_leave, and confirm_unit_transfer_joining
-- =============================================================================

ALTER TABLE public.units
  ADD COLUMN IF NOT EXISTS gd_unit_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS munshi_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_units_gd_unit_id
  ON public.units(gd_unit_id)
  WHERE gd_unit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_units_munshi_user_id
  ON public.units(munshi_user_id)
  WHERE munshi_user_id IS NOT NULL;

-- Idempotent default GD mapping:
-- Keep all THANA units and Police Lines with gd_unit_id = NULL (Own GD).
-- Map all SSP_OFFICE branches and CO / Senior Office units (not yet configured
-- with their own Munshi or GD) to Reserve Police Lines GD.
DO $$
DECLARE
  v_police_lines_id uuid;
BEGIN
  SELECT id
  INTO v_police_lines_id
  FROM public.units
  WHERE name_en ILIKE '%Police Lines%'
  ORDER BY is_active DESC, created_at ASC
  LIMIT 1;

  IF v_police_lines_id IS NOT NULL THEN
    -- Ensure Police Lines itself always operates its Own Independent GD
    UPDATE public.units
    SET gd_unit_id = NULL
    WHERE id = v_police_lines_id
      AND gd_unit_id IS NOT NULL;

    UPDATE public.units
    SET gd_unit_id = v_police_lines_id
    WHERE id <> v_police_lines_id
      AND gd_unit_id IS NULL
      AND munshi_user_id IS NULL
      AND (
        unit_type = 'SSP_OFFICE'
        OR (
          unit_type = 'OFFICE'
          AND (
            name_en ~* '^(CO\s|Addl\.?\s*SP\b|ASP\b|SP\b)'
            OR name_hi LIKE '%कार्यालय क्षेत्राधिकारी%'
            OR name_hi LIKE '%अपर पुलिस अधीक्षक%'
          )
        )
      );
  END IF;
END;
$$;

-- Helper: checks whether authenticated MUNSHI covers p_unit_id
-- (either directly via munshi_user_id / fallback unit_id, or via gd_unit_id)
CREATE OR REPLACE FUNCTION public.is_my_munshi_unit(p_unit_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_unit_id IS NOT NULL
    AND public.get_my_role() = 'MUNSHI'
    AND EXISTS (
      SELECT 1
      FROM public.units target
      WHERE target.id = p_unit_id
        AND (
          target.munshi_user_id = auth.uid()
          OR (
            target.id = public.get_my_unit_id()
            AND NOT EXISTS (
              SELECT 1 FROM public.units u_explicit
              WHERE u_explicit.munshi_user_id = auth.uid()
            )
          )
          OR EXISTS (
            SELECT 1
            FROM public.units gd
            WHERE gd.id = target.gd_unit_id
              AND (
                gd.munshi_user_id = auth.uid()
                OR (
                  gd.id = public.get_my_unit_id()
                  AND NOT EXISTS (
                    SELECT 1 FROM public.units u_explicit2
                    WHERE u_explicit2.munshi_user_id = auth.uid()
                  )
                )
              )
          )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.is_my_munshi_unit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_my_munshi_unit(uuid) TO authenticated;

-- Update guard_leave_application_update() trigger to permit multi-unit GD Munshis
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

-- Update RLS policies for MUNSHI multi-unit coverage
DROP POLICY IF EXISTS profiles_select_unit_staff ON public.profiles;
CREATE POLICY profiles_select_unit_staff ON public.profiles
  FOR SELECT TO authenticated
  USING (
    public.is_my_munshi_unit(unit_id)
    OR public.can_authority_view_profile(id, unit_id)
  );

DROP POLICY IF EXISTS leave_apps_select_munshi ON public.leave_applications;
CREATE POLICY leave_apps_select_munshi ON public.leave_applications
  FOR SELECT TO authenticated
  USING (public.is_my_munshi_unit(unit_id));

DROP POLICY IF EXISTS leave_apps_update_munshi ON public.leave_applications;
CREATE POLICY leave_apps_update_munshi ON public.leave_applications
  FOR UPDATE TO authenticated
  USING (
    public.is_my_munshi_unit(unit_id)
    AND status IN ('APPROVED', 'DEPARTED', 'OVERSTAY')
  )
  WITH CHECK (public.is_my_munshi_unit(unit_id));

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

-- Transfer Ravanagi & Joining policies + RPCs for multi-unit GD Munshis
DROP POLICY IF EXISTS unit_transfer_requests_select_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_select_munshi ON public.unit_transfer_requests
  FOR SELECT TO authenticated
  USING (public.is_my_munshi_unit(from_unit_id));

DROP POLICY IF EXISTS unit_transfer_requests_insert_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_insert_munshi ON public.unit_transfer_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_munshi_unit(from_unit_id)
    AND to_unit_id <> from_unit_id
    AND requested_by = auth.uid()
    AND status = 'PENDING'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = personnel_id
        AND p.unit_id = from_unit_id
        AND p.is_active = true
        AND p.role <> 'SUPER_ADMIN'
    )
  );

DROP POLICY IF EXISTS unit_transfer_requests_select_dest_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_select_dest_munshi ON public.unit_transfer_requests
  FOR SELECT TO authenticated
  USING (
    public.is_my_munshi_unit(to_unit_id)
    AND status = 'APPROVED'
  );

CREATE OR REPLACE FUNCTION public.can_munshi_view_transferred_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'MUNSHI'
    AND EXISTS (
      SELECT 1
      FROM public.unit_transfer_requests utr
      WHERE utr.personnel_id = p_profile_id
        AND (
          public.is_my_munshi_unit(utr.from_unit_id)
          OR (utr.status = 'APPROVED' AND public.is_my_munshi_unit(utr.to_unit_id))
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.confirm_unit_transfer_joining(
  p_request_id uuid,
  p_joining_gd_no text,
  p_joining_date date
)
RETURNS public.unit_transfer_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.unit_transfer_requests%ROWTYPE;
  v_updated public.unit_transfer_requests%ROWTYPE;
BEGIN
  IF public.get_my_role() <> 'MUNSHI' THEN
    RAISE EXCEPTION 'Only Unit Munshi can record transfer joining Aamad.';
  END IF;

  IF p_joining_gd_no IS NULL OR btrim(p_joining_gd_no) = '' THEN
    RAISE EXCEPTION 'Joining GD Number is required.';
  END IF;

  IF p_joining_date IS NULL THEN
    RAISE EXCEPTION 'Joining date is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.unit_transfer_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer request not found.';
  END IF;

  IF NOT public.is_my_munshi_unit(v_req.to_unit_id) THEN
    RAISE EXCEPTION 'You can only record joining for transfers incoming to your GD desk unit(s).';
  END IF;

  IF v_req.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Transfer must be approved by Smart Cell before recording joining Aamad.';
  END IF;

  IF v_req.joined_at IS NOT NULL THEN
    RAISE EXCEPTION 'Transfer joining Aamad has already been recorded.';
  END IF;

  UPDATE public.unit_transfer_requests
  SET joining_gd_no = btrim(p_joining_gd_no),
      joining_date = p_joining_date,
      joined_recorded_by = auth.uid(),
      joined_at = now()
  WHERE id = v_req.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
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
  ELSIF v_profile.role = 'AUTHORITY' AND v_app.applicant_id <> v_user_id THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'Forbidden: only Super Admin, Authority, or covering GD Munshi may record Duty Recall';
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

NOTIFY pgrst, 'reload schema';
