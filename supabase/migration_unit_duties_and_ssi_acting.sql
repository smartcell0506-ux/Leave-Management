-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration:
--   1. Extensible Master Catalog: public.duty_posts (SSI, CCTNS, GD, Malkhana, etc.)
--   2. Extensible Master Catalog: public.external_duty_types (RJB, Yellow Zone, etc.)
--   3. Personnel Functional Duty Post Tagging on public.profiles
--   4. Live External Duty Deployments (public.external_duty_deployments)
--   5. Auto-SSI Acting Charge when SHO is DEPARTED on Leave (+ auto restore on Return)
--   6. Mutual Exclusion Guardrails (Leave vs Out-Duty, Transfer auto-cleanup)
--   7. RLS Policies & Supabase Realtime Publication Setup
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Master Catalog: Station Functional Duty Posts (Extensible by Admin/SHO/Munshi)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.duty_posts (
  code text PRIMARY KEY,
  name_en text NOT NULL,
  name_hi text NOT NULL,
  short_label text NOT NULL,
  is_station_desk boolean NOT NULL DEFAULT false,
  is_system boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_duty_posts_updated_at ON public.duty_posts;
CREATE TRIGGER trg_duty_posts_updated_at
  BEFORE UPDATE ON public.duty_posts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.duty_posts (code, name_en, name_hi, short_label, is_station_desk, is_system, sort_order)
VALUES
  ('THANA_PRABHARI', 'Thana Prabhari (SHO)', 'थाना प्रभारी (SHO)', 'SHO', true, true, 10),
  ('SSI', 'Senior Sub-Inspector (SSI)', 'वरिष्ठ उप-निरीक्षक (SSI)', 'SSI', true, true, 20),
  ('CCTNS', 'CCTNS Operator', 'CCTNS ऑपरेटर', 'CCTNS', true, true, 30),
  ('GD_OFFICE', 'GD Office / Munshi', 'जीडी कार्यालय / मुंशी', 'GD', true, true, 40),
  ('MALKHANA_INCHARGE', 'Malkhana Incharge', 'मालखाना प्रभारी', 'Mal', true, true, 50),
  ('DIWAN_HM', 'Head Moharrir / Diwan', 'हेड मोहर्रिर / दीवान', 'HM', true, true, 60),
  ('BEAT_CHOWKI', 'Beat / Chowki Duty', 'चौकी / बीट ड्यूटी', 'Beat', false, true, 70),
  ('GENERAL', 'General Duty', 'सामान्य ड्यूटी', 'Gen', false, true, 80)
ON CONFLICT (code) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Master Catalog: External / Out-Station Duty Types (Extensible)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.external_duty_types (
  code text PRIMARY KEY,
  name_en text NOT NULL,
  name_hi text NOT NULL,
  short_label text NOT NULL,
  badge_tone text NOT NULL DEFAULT 'indigo'
    CHECK (badge_tone IN ('amber', 'orange', 'rose', 'sky', 'violet', 'indigo', 'emerald', 'slate')),
  show_dedicated_tv_col boolean NOT NULL DEFAULT false,
  is_system boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_external_duty_types_updated_at ON public.external_duty_types;
CREATE TRIGGER trg_external_duty_types_updated_at
  BEFORE UPDATE ON public.external_duty_types
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.external_duty_types (
  code, name_en, name_hi, short_label, badge_tone, show_dedicated_tv_col, is_system, sort_order
)
VALUES
  ('RJB_DUTY', 'RJB Duty', 'राम जन्मभूमि ड्यूटी (RJB)', 'RJB', 'amber', true, true, 10),
  ('YELLOW_ZONE', 'Yellow Zone Duty', 'येलो ज़ोन ड्यूटी', 'Yellow', 'orange', true, true, 20),
  ('VVIP_MELA', 'VVIP / Mela Duty', 'वीवीआईपी / मेला ड्यूटी', 'VVIP', 'violet', false, true, 30),
  ('COURT_PESHI', 'Court / Peshi Duty', 'न्यायालय / पेशी ड्यूटी', 'Court', 'sky', false, true, 40),
  ('TRAINING', 'Training / Course', 'प्रशिक्षण / कोर्स', 'Train', 'slate', false, true, 50),
  ('OTHER', 'Other Out-Duty', 'अन्य बाहरी ड्यूटी', 'Other', 'indigo', false, true, 90)
ON CONFLICT (code) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Personnel Functional Duty Post Columns on public.profiles
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS duty_post_code text REFERENCES public.duty_posts(code) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS duty_post_note text,
  ADD COLUMN IF NOT EXISTS duty_post_updated_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_profiles_unit_duty_post
  ON public.profiles(unit_id, duty_post_code)
  WHERE is_active = true;

-- Safe initial backfill for active Level 1 SHOs & Munshis who don't have a duty_post_code yet
UPDATE public.profiles p
SET
  duty_post_code = 'THANA_PRABHARI',
  duty_post_updated_at = COALESCE(p.duty_post_updated_at, now())
WHERE p.is_active = true
  AND p.duty_post_code IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.seats s
    JOIN public.routing_matrix rm ON rm.level_1_seat_id = s.id
    JOIN public.units u ON u.id = rm.unit_id
    WHERE s.authority_level = 1
      AND s.user_id = p.id
      AND u.unit_type = 'THANA'
  );

UPDATE public.profiles p
SET
  duty_post_code = 'GD_OFFICE',
  duty_post_updated_at = COALESCE(p.duty_post_updated_at, now())
WHERE p.is_active = true
  AND p.duty_post_code IS NULL
  AND p.role = 'MUNSHI';

-- -----------------------------------------------------------------------------
-- 4. External Duty Deployments Table (RJB, Yellow Zone, VVIP, Court, etc.)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.external_duty_deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  personnel_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  duty_type_code text NOT NULL REFERENCES public.external_duty_types(code) ON UPDATE CASCADE ON DELETE RESTRICT,
  duty_location text,
  ravanagi_gd_no text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  expected_return_date date,
  status text NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'RETURNED', 'CANCELLED')),
  return_gd_no text,
  returned_at timestamptz,
  return_remarks text,
  marked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  returned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_external_duty_one_active_per_person
  ON public.external_duty_deployments(personnel_id)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_external_duty_unit_status
  ON public.external_duty_deployments(unit_id, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_external_duty_type_active
  ON public.external_duty_deployments(duty_type_code)
  WHERE status = 'ACTIVE';

DROP TRIGGER IF EXISTS trg_external_duty_deployments_updated_at ON public.external_duty_deployments;
CREATE TRIGGER trg_external_duty_deployments_updated_at
  BEFORE UPDATE ON public.external_duty_deployments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Seats Metadata for Auto-SSI Acting Charge on SHO Leave
-- -----------------------------------------------------------------------------
ALTER TABLE public.seats
  ADD COLUMN IF NOT EXISTS auto_acting_from_leave_id uuid REFERENCES public.leave_applications(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS auto_acting_prev_role text;

CREATE INDEX IF NOT EXISTS idx_seats_auto_acting_leave
  ON public.seats(auto_acting_from_leave_id)
  WHERE auto_acting_from_leave_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.clear_stale_auto_acting_on_manual_seat_edit()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('app.auto_ssi_sync', true) IS DISTINCT FROM 'true'
     AND NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id
     AND NEW.auto_acting_from_leave_id IS NOT DISTINCT FROM OLD.auto_acting_from_leave_id
  THEN
    NEW.auto_acting_from_leave_id := NULL;
    NEW.auto_acting_prev_role := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seats_clear_stale_auto_acting ON public.seats;
CREATE TRIGGER trg_seats_clear_stale_auto_acting
  BEFORE UPDATE ON public.seats
  FOR EACH ROW EXECUTE FUNCTION public.clear_stale_auto_acting_on_manual_seat_edit();

-- Helper: Resolve & assign SSI as acting charge for a seat if SHO is currently DEPARTED
CREATE OR REPLACE FUNCTION public.assign_ssi_acting_for_leave(
  p_leave_id uuid,
  p_sho_user_id uuid,
  p_leave_unit_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat record;
  v_ssi record;
BEGIN
  FOR v_seat IN
    SELECT s.*
    FROM public.seats s
    WHERE s.authority_level = 1
      AND s.user_id = p_sho_user_id
      AND s.acting_user_id IS NULL
  LOOP
    SELECT p.id, p.role
    INTO v_ssi
    FROM public.profiles p
    WHERE p.is_active = true
      AND p.duty_post_code = 'SSI'
      AND p.id <> p_sho_user_id
      AND p.role IN ('APPLICANT', 'AUTHORITY')
      AND (
        p.unit_id = p_leave_unit_id
        OR EXISTS (
          SELECT 1
          FROM public.routing_matrix rm
          WHERE rm.level_1_seat_id = v_seat.id
            AND rm.unit_id = p.unit_id
        )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.leave_applications la
        WHERE la.applicant_id = p.id
          AND la.status IN ('DEPARTED', 'OVERSTAY')
      )
    ORDER BY
      (p.unit_id = p_leave_unit_id) DESC,
      (p.role = 'AUTHORITY') DESC,
      p.updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      PERFORM set_config('app.auto_ssi_sync', 'true', true);

      UPDATE public.seats
      SET
        acting_user_id = v_ssi.id,
        auto_acting_from_leave_id = p_leave_id,
        auto_acting_prev_role = v_ssi.role
      WHERE id = v_seat.id
        AND acting_user_id IS NULL;

      IF FOUND AND v_ssi.role = 'APPLICANT' THEN
        UPDATE public.profiles
        SET role = 'AUTHORITY'
        WHERE id = v_ssi.id
          AND role = 'APPLICANT';
      END IF;
    END IF;
  END LOOP;
END;
$$;

-- Helper: Sync Acting SSI for a specific unit (called when SSI tag is assigned while SHO is already DEPARTED)
CREATE OR REPLACE FUNCTION public.sync_acting_ssi_for_unit(p_unit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l1_seat_id uuid;
  v_sho_user_id uuid;
  v_active_sho_leave_id uuid;
BEGIN
  SELECT rm.level_1_seat_id
  INTO v_l1_seat_id
  FROM public.routing_matrix rm
  WHERE rm.unit_id = p_unit_id
  LIMIT 1;

  IF v_l1_seat_id IS NULL THEN
    RETURN;
  END IF;

  SELECT s.user_id
  INTO v_sho_user_id
  FROM public.seats s
  WHERE s.id = v_l1_seat_id
    AND s.authority_level = 1
    AND s.acting_user_id IS NULL;

  IF v_sho_user_id IS NULL THEN
    RETURN;
  END IF;

  SELECT la.id
  INTO v_active_sho_leave_id
  FROM public.leave_applications la
  WHERE la.applicant_id = v_sho_user_id
    AND la.status = 'DEPARTED'
  ORDER BY la.departed_at DESC NULLS LAST, la.updated_at DESC
  LIMIT 1;

  IF v_active_sho_leave_id IS NOT NULL THEN
    PERFORM public.assign_ssi_acting_for_leave(
      v_active_sho_leave_id,
      v_sho_user_id,
      p_unit_id
    );
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Leave Transition Trigger: Out-Duty Auto-Close + Auto-SSI Acting Charge
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_leave_with_external_duty_and_ssi()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat record;
  v_still_holds_seat boolean;
BEGIN
  -- A. Applicant just DEPARTED on leave
  IF OLD.status IS DISTINCT FROM 'DEPARTED' AND NEW.status = 'DEPARTED' THEN
    -- 1. Mutual Exclusion: auto-return any active external duty so nobody is double-subtracted
    UPDATE public.external_duty_deployments
    SET
      status = 'RETURNED',
      returned_at = COALESCE(NEW.departed_at, now()),
      return_gd_no = COALESCE(return_gd_no, NEW.gd_departure_no),
      return_remarks = COALESCE(
        return_remarks,
        'Auto-closed on Leave Departure (GD: ' || COALESCE(NEW.gd_departure_no, '-') || ')'
      ),
      returned_by = COALESCE(auth.uid(), returned_by)
    WHERE personnel_id = NEW.applicant_id
      AND status = 'ACTIVE';

    -- 2. If departing applicant is a substantive Level-1 SHO, assign unit SSI as acting charge
    PERFORM public.assign_ssi_acting_for_leave(NEW.id, NEW.applicant_id, NEW.unit_id);
  END IF;

  -- B. Applicant returned (or departed leave cancelled/expired)
  IF OLD.status IN ('DEPARTED', 'OVERSTAY')
     AND NEW.status IN ('RETURNED', 'CANCELLED', 'EXPIRED')
  THEN
    FOR v_seat IN
      SELECT id, acting_user_id, auto_acting_prev_role
      FROM public.seats
      WHERE auto_acting_from_leave_id = NEW.id
    LOOP
      PERFORM set_config('app.auto_ssi_sync', 'true', true);

      UPDATE public.seats
      SET
        acting_user_id = NULL,
        auto_acting_from_leave_id = NULL,
        auto_acting_prev_role = NULL
      WHERE id = v_seat.id;

      IF v_seat.acting_user_id IS NOT NULL
         AND v_seat.auto_acting_prev_role = 'APPLICANT'
      THEN
        SELECT EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = v_seat.acting_user_id
            AND p.seat_id IS NOT NULL
        ) OR EXISTS (
          SELECT 1
          FROM public.seats s
          WHERE s.user_id = v_seat.acting_user_id
             OR s.acting_user_id = v_seat.acting_user_id
        )
        INTO v_still_holds_seat;

        IF NOT v_still_holds_seat THEN
          UPDATE public.profiles
          SET role = 'APPLICANT'
          WHERE id = v_seat.acting_user_id
            AND role = 'AUTHORITY';
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_sync_external_duty_and_ssi ON public.leave_applications;
CREATE TRIGGER trg_leave_sync_external_duty_and_ssi
  AFTER UPDATE OF status ON public.leave_applications
  FOR EACH ROW EXECUTE FUNCTION public.sync_leave_with_external_duty_and_ssi();

-- -----------------------------------------------------------------------------
-- 7. Unit Transfer Cleanup: Close old unit Out-Duty & clear duty_post on Joining
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_duties_on_unit_transfer_joining()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.joining_date IS NOT NULL AND OLD.joining_date IS NULL THEN
    UPDATE public.external_duty_deployments
    SET
      status = 'RETURNED',
      returned_at = now(),
      return_gd_no = COALESCE(return_gd_no, NEW.joining_gd_no),
      return_remarks = COALESCE(return_remarks, 'Auto-closed on Unit Transfer Joining'),
      returned_by = COALESCE(auth.uid(), NEW.joined_recorded_by, returned_by)
    WHERE personnel_id = NEW.personnel_id
      AND status = 'ACTIVE';

    UPDATE public.profiles
    SET
      duty_post_code = NULL,
      duty_post_note = NULL,
      duty_post_updated_at = now()
    WHERE id = NEW.personnel_id
      AND duty_post_code IS DISTINCT FROM NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transfer_cleanup_duties ON public.unit_transfer_requests;
CREATE TRIGGER trg_transfer_cleanup_duties
  AFTER UPDATE OF joining_date ON public.unit_transfer_requests
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_duties_on_unit_transfer_joining();

-- -----------------------------------------------------------------------------
-- 8. Row Level Security (RLS)
-- -----------------------------------------------------------------------------
ALTER TABLE public.duty_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_duty_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_duty_deployments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS duty_posts_select_authenticated ON public.duty_posts;
CREATE POLICY duty_posts_select_authenticated ON public.duty_posts
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS duty_posts_admin_manage ON public.duty_posts;
CREATE POLICY duty_posts_admin_manage ON public.duty_posts
  FOR ALL TO authenticated
  USING (public.get_my_role() = 'SUPER_ADMIN')
  WITH CHECK (public.get_my_role() = 'SUPER_ADMIN');

DROP POLICY IF EXISTS external_duty_types_select_authenticated ON public.external_duty_types;
CREATE POLICY external_duty_types_select_authenticated ON public.external_duty_types
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS external_duty_types_admin_manage ON public.external_duty_types;
CREATE POLICY external_duty_types_admin_manage ON public.external_duty_types
  FOR ALL TO authenticated
  USING (public.get_my_role() = 'SUPER_ADMIN')
  WITH CHECK (public.get_my_role() = 'SUPER_ADMIN');

DROP POLICY IF EXISTS external_duty_deployments_select_scoped ON public.external_duty_deployments;
CREATE POLICY external_duty_deployments_select_scoped ON public.external_duty_deployments
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'SUPER_ADMIN'
    OR public.is_ssp_authority()
    OR personnel_id = auth.uid()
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
      )
    )
    OR (
      public.get_my_role() = 'MUNSHI'
      AND public.is_my_munshi_unit(unit_id)
    )
  );

-- -----------------------------------------------------------------------------
-- 9. Supabase Realtime Publication Setup (Idempotent)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'duty_posts',
    'external_duty_types',
    'external_duty_deployments',
    'seats',
    'profiles'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END
$$;
