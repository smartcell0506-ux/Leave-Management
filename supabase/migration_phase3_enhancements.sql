-- =============================================================================
-- Ayodhya Police Leave Management System
-- Phase 3 Enhancements Migration:
--   1. Supporting document attachments (leave_applications.attachment_path / attachment_name + Storage bucket & RLS)
--   2. Festival / VVIP Blackout Periods (public.blackout_periods + enforcement in validate_leave_application_insert)
--   3. Non-PII Unit Leave Overlap Summary RPC (public.get_unit_leave_overlap_summary)
--   4. Applicant self-correction submission policy on public.force_discrepancy_reports
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- 1. Attachment columns on leave_applications
ALTER TABLE public.leave_applications
  ADD COLUMN IF NOT EXISTS attachment_path text,
  ADD COLUMN IF NOT EXISTS attachment_name text;

-- 2. Festival / VVIP Blackout Periods table
CREATE TABLE IF NOT EXISTS public.blackout_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en text NOT NULL,
  title_hi text NOT NULL,
  unit_id uuid REFERENCES public.units(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  enforcement_mode text NOT NULL DEFAULT 'WARN'
    CHECK (enforcement_mode IN ('BLOCK_NON_MEDICAL', 'WARN')),
  reason text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_blackout_periods_active_dates
  ON public.blackout_periods(is_active, start_date, end_date);

DROP TRIGGER IF EXISTS trg_blackout_periods_updated_at ON public.blackout_periods;
CREATE TRIGGER trg_blackout_periods_updated_at
  BEFORE UPDATE ON public.blackout_periods
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.blackout_periods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS blackout_periods_select_authenticated ON public.blackout_periods;
CREATE POLICY blackout_periods_select_authenticated ON public.blackout_periods
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS blackout_periods_admin_all ON public.blackout_periods;
CREATE POLICY blackout_periods_admin_all ON public.blackout_periods
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

GRANT SELECT ON public.blackout_periods TO authenticated;
GRANT ALL PRIVILEGES ON public.blackout_periods TO service_role;
GRANT INSERT, UPDATE, DELETE ON public.blackout_periods TO authenticated;

-- 3. Allow any active user to submit self profile correction requests for their own unit
DROP POLICY IF EXISTS force_discrepancy_reports_insert_self_correction ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_insert_self_correction ON public.force_discrepancy_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    reported_by = auth.uid()
    AND unit_id = public.get_my_unit_id()
    AND status = 'OPEN'
    AND resolved_by IS NULL
    AND resolved_at IS NULL
  );

-- 4. Update validate_leave_application_insert() to enforce BLOCK_NON_MEDICAL blackout periods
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

  -- Check active Festival / VVIP Blackout periods blocking non-medical leaves
  IF NEW.leave_type <> 'MEDICAL' THEN
    SELECT *
    INTO v_blackout
    FROM public.blackout_periods bp
    WHERE bp.is_active = true
      AND bp.enforcement_mode = 'BLOCK_NON_MEDICAL'
      AND (bp.unit_id IS NULL OR bp.unit_id = v_applicant.unit_id)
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

-- 5. Safe non-PII unit leave overlap counts for applicant warning
CREATE OR REPLACE FUNCTION public.get_unit_leave_overlap_summary(
  p_unit_id uuid,
  p_start_date date,
  p_end_date date
)
RETURNS TABLE (
  total_unit_staff integer,
  overlapping_on_leave integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (
      SELECT COUNT(*)::integer
      FROM public.profiles p
      WHERE p.unit_id = p_unit_id
        AND p.is_active = true
        AND p.role <> 'SUPER_ADMIN'
    ) AS total_unit_staff,
    (
      SELECT COUNT(DISTINCT la.applicant_id)::integer
      FROM public.leave_applications la
      WHERE la.unit_id = p_unit_id
        AND la.status IN ('APPROVED', 'DEPARTED', 'OVERSTAY')
        AND la.start_date <= p_end_date
        AND la.end_date >= p_start_date
        AND la.applicant_id <> auth.uid()
    ) AS overlapping_on_leave;
$$;

REVOKE ALL ON FUNCTION public.get_unit_leave_overlap_summary(uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_unit_leave_overlap_summary(uuid, date, date) TO authenticated;

-- 6. Private Storage Bucket 'leave-attachments' + RLS
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'leave-attachments',
  'leave-attachments',
  false,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS leave_attachments_insert_own ON storage.objects;
CREATE POLICY leave_attachments_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'leave-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS leave_attachments_delete_own_or_admin ON storage.objects;
CREATE POLICY leave_attachments_delete_own_or_admin ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'leave-attachments'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_super_admin()
    )
  );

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
            OR (
              public.get_my_role() = 'MUNSHI'
              AND la.unit_id = public.get_my_unit_id()
            )
          )
      )
    )
  );

NOTIFY pgrst, 'reload schema';
