-- =============================================================================
-- Migration: Stability, Security & Privacy Hardening (Phase 2)
-- =============================================================================
-- 1. Redact leave_address and contact_mobile in get_public_leave_pass(uuid)
--    for unauthenticated/anon callers while preserving visibility for active
--    authorized portal users inside LeavePassModal.
-- 2. Add a 3-day IST review window for backdated PENDING MEDICAL leaves and
--    approved_at grace for retroactive APPROVED MEDICAL leaves in
--    expire_unactioned_leaves(), leaving CL/EL/CCL auto-expiry untouched.
-- 3. Allow Munshi Emergency Override Departure in guard_leave_application_update()
--    when prefixed with 'Emergency Override Departure:' + non-empty reason.
-- 4. Update storage.objects leave_attachments_select_authorized policy to use
--    public.is_my_munshi_unit(la.unit_id) for multi-unit / shared GD support.
-- 5. Scope has_approval_logs() to officer decision actions only so REMINDER_SENT
--    and AUTO_ESCALATE do not block applicant pending leave withdrawal.
-- 6. Guard leave_apps_select_applicant with active profile check (is_active).
-- 7. Ensure approval_logs_action_check includes all valid workflow actions.
-- =============================================================================

-- 1. Ensure approval_logs_action_check includes all actions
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
      AND t.relname = 'approval_logs'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE public.approval_logs DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END;
$$;

ALTER TABLE public.approval_logs
  ADD CONSTRAINT approval_logs_action_check
  CHECK (
    action IN (
      'RECOMMEND',
      'NOT_RECOMMEND',
      'NOT_RECOMMENDED',
      'APPROVE',
      'REJECT',
      'CANCEL',
      'RECALL',
      'AUTO_ESCALATE',
      'AUTO_EXPIRE',
      'REMINDER_SENT'
    )
  );

-- 2. Redact PII in get_public_leave_pass(uuid) for anon / unauthorized callers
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
      WHEN auth.uid() IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.profiles cp
          WHERE cp.id = auth.uid() AND cp.is_active = true
        )
        AND (
          la.applicant_id = auth.uid()
          OR public.is_super_admin()
          OR public.is_ssp_authority()
          OR public.is_my_munshi_unit(la.unit_id)
          OR public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
        )
      THEN la.leave_address
      ELSE NULL::text
    END AS leave_address,
    CASE
      WHEN auth.uid() IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.profiles cp
          WHERE cp.id = auth.uid() AND cp.is_active = true
        )
        AND (
          la.applicant_id = auth.uid()
          OR public.is_super_admin()
          OR public.is_ssp_authority()
          OR public.is_my_munshi_unit(la.unit_id)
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

REVOKE ALL ON FUNCTION public.get_public_leave_pass(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_leave_pass(uuid) TO anon, authenticated;

-- 3. Grace window for backdated MEDICAL leaves in expire_unactioned_leaves()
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
        OR (
          leave_type = 'MEDICAL'
          AND end_date < v_today_ist
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date <= (v_today_ist - 3)
        )
      )
    ) OR (
      status = 'APPROVED'
      AND departed_at IS NULL
      AND (
        (leave_type <> 'MEDICAL' AND end_date < v_today_ist)
        OR (
          leave_type = 'MEDICAL'
          AND GREATEST(
            end_date,
            COALESCE((approved_at AT TIME ZONE 'Asia/Kolkata')::date, end_date)
          ) < v_today_ist
        )
      )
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

-- 4. Support Munshi Emergency Override Departure with explicit reason in guard trigger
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

-- 5. Storage RLS: support multi-unit Munshi GD coverage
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
            OR public.is_my_munshi_unit(la.unit_id)
          )
      )
    )
  );

-- 6. has_approval_logs() checks only officer action decisions (excludes reminders & escalations)
CREATE OR REPLACE FUNCTION public.has_approval_logs(p_application_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.approval_logs al
    WHERE al.application_id = p_application_id
      AND al.action IN ('RECOMMEND', 'NOT_RECOMMEND', 'NOT_RECOMMENDED', 'APPROVE', 'REJECT')
  );
$$;

-- 7. Require active profile on applicant SELECT RLS
DROP POLICY IF EXISTS leave_apps_select_applicant ON public.leave_applications;
CREATE POLICY leave_apps_select_applicant ON public.leave_applications
  FOR SELECT TO authenticated
  USING (
    applicant_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

NOTIFY pgrst, 'reload schema';
