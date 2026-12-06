-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Unit Force Visibility, Discrepancy Reporting, and Munshi Transfer Ravanagi
-- Tables:
--   1. public.unit_transfer_requests
--   2. public.force_discrepancy_reports
-- Functions & RLS:
--   - public.can_authority_report_unit_force(p_unit_id uuid)
--   - public.process_unit_transfer_request(p_request_id uuid, p_action text, p_rejection_reason text)
--   - RLS policies for AUTHORITY, MUNSHI, and SUPER_ADMIN
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- 1. Tables
CREATE TABLE IF NOT EXISTS public.unit_transfer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  personnel_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  from_unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  to_unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  transfer_order_no text NOT NULL,
  ravanagi_gd_no text NOT NULL,
  ravanagi_date date NOT NULL,
  remarks text,
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_unit_id <> to_unit_id)
);

CREATE INDEX IF NOT EXISTS idx_unit_transfer_requests_from_unit
  ON public.unit_transfer_requests(from_unit_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_unit_transfer_requests_status
  ON public.unit_transfer_requests(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_unit_transfer_requests_personnel_status
  ON public.unit_transfer_requests(personnel_id, status);

CREATE TABLE IF NOT EXISTS public.force_discrepancy_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  reported_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  issue_type text NOT NULL
    CHECK (issue_type IN ('MISSING_STAFF', 'EXTRA_STAFF', 'WRONG_RANK', 'OTHER')),
  pno_or_name text NOT NULL,
  details text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'RESOLVED')),
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_force_discrepancy_reports_unit
  ON public.force_discrepancy_reports(unit_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_force_discrepancy_reports_status
  ON public.force_discrepancy_reports(status, created_at DESC);

-- 2. Security Helper: Level 1 Authority unit scope (own unit OR Additional Charge level_1_seat_id)
CREATE OR REPLACE FUNCTION public.can_authority_report_unit_force(p_unit_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_unit_id IS NOT NULL
    AND public.get_my_role() = 'AUTHORITY'
    AND (
      (
        p_unit_id = public.get_my_unit_id()
        AND EXISTS (
          SELECT 1
          FROM public.seats s
          WHERE public.is_my_seat(s.id)
            AND s.authority_level = 1
        )
      )
      OR EXISTS (
        SELECT 1
        FROM public.routing_matrix rm
        JOIN public.seats s ON s.id = rm.level_1_seat_id
        WHERE rm.unit_id = p_unit_id
          AND public.is_my_seat(s.id)
      )
    );
$$;

-- 3. Enable RLS
ALTER TABLE public.unit_transfer_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.force_discrepancy_reports ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies: public.unit_transfer_requests
DROP POLICY IF EXISTS unit_transfer_requests_select_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_select_munshi ON public.unit_transfer_requests
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'MUNSHI'
    AND from_unit_id = public.get_my_unit_id()
  );

DROP POLICY IF EXISTS unit_transfer_requests_insert_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_insert_munshi ON public.unit_transfer_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_role() = 'MUNSHI'
    AND from_unit_id = public.get_my_unit_id()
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

DROP POLICY IF EXISTS unit_transfer_requests_select_admin ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_select_admin ON public.unit_transfer_requests
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS unit_transfer_requests_update_admin ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_update_admin ON public.unit_transfer_requests
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 5. RLS Policies: public.force_discrepancy_reports
DROP POLICY IF EXISTS force_discrepancy_reports_select_authority ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_select_authority ON public.force_discrepancy_reports
  FOR SELECT TO authenticated
  USING (public.can_authority_report_unit_force(unit_id));

DROP POLICY IF EXISTS force_discrepancy_reports_insert_authority ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_insert_authority ON public.force_discrepancy_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_authority_report_unit_force(unit_id)
    AND reported_by = auth.uid()
    AND status = 'OPEN'
    AND resolved_by IS NULL
    AND resolved_at IS NULL
  );

DROP POLICY IF EXISTS force_discrepancy_reports_select_admin ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_select_admin ON public.force_discrepancy_reports
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS force_discrepancy_reports_update_admin ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_update_admin ON public.force_discrepancy_reports
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 6. Atomic Approval / Rejection RPC for Super Admin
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

    -- Move personnel to destination unit; clear unit-specific seat link if present
    UPDATE public.profiles
    SET unit_id = v_req.to_unit_id,
        seat_id = CASE WHEN v_is_unit_specific_seat THEN NULL ELSE seat_id END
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

REVOKE ALL ON FUNCTION public.can_authority_report_unit_force(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_authority_report_unit_force(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.process_unit_transfer_request(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_unit_transfer_request(uuid, text, text) TO authenticated;

-- 7. Allow Munshi to keep viewing Name/PNO of staff transferred out via unit_transfer_requests history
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
        AND utr.from_unit_id = public.get_my_unit_id()
    );
$$;

DROP POLICY IF EXISTS profiles_select_munshi_transferred ON public.profiles;
CREATE POLICY profiles_select_munshi_transferred ON public.profiles
  FOR SELECT TO authenticated
  USING (public.can_munshi_view_transferred_profile(id));

REVOKE ALL ON FUNCTION public.can_munshi_view_transferred_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_munshi_view_transferred_profile(uuid) TO authenticated;

-- 8. Explicit table privileges for authenticated & service_role + schema cache reload
GRANT SELECT, INSERT, UPDATE ON public.unit_transfer_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.force_discrepancy_reports TO authenticated;
GRANT ALL PRIVILEGES ON public.unit_transfer_requests TO service_role;
GRANT ALL PRIVILEGES ON public.force_discrepancy_reports TO service_role;

NOTIFY pgrst, 'reload schema';
