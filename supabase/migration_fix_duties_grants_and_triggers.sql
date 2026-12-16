-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Fix Table GRANTS + Transfer/SSI Acting Edge Cases
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- 1. CRITICAL FIX: Grant SELECT to authenticated on new duty catalog & deployment tables
GRANT SELECT ON public.duty_posts TO authenticated;
GRANT SELECT ON public.external_duty_types TO authenticated;
GRANT SELECT ON public.external_duty_deployments TO authenticated;

GRANT ALL ON public.duty_posts TO service_role;
GRANT ALL ON public.external_duty_types TO service_role;
GRANT ALL ON public.external_duty_deployments TO service_role;

-- 2. Helper: Restore auto-promoted SSI role back to APPLICANT only when they hold 0 seats
CREATE OR REPLACE FUNCTION public.restore_auto_acting_ssi_role(
  p_user_id uuid,
  p_prev_role text DEFAULT 'APPLICANT'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_still_holds_seat boolean;
BEGIN
  IF p_user_id IS NULL OR p_prev_role IS DISTINCT FROM 'APPLICANT' THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = p_user_id
      AND p.seat_id IS NOT NULL
  ) OR EXISTS (
    SELECT 1
    FROM public.seats s
    WHERE s.user_id = p_user_id
       OR s.acting_user_id = p_user_id
  )
  INTO v_still_holds_seat;

  IF NOT v_still_holds_seat THEN
    UPDATE public.profiles
    SET role = 'APPLICANT'
    WHERE id = p_user_id
      AND role = 'AUTHORITY';
  END IF;
END;
$$;

-- 3. Fix Cross-Unit SSI selection: scope SSI strictly to units routed to THAT seat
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
      AND EXISTS (
        SELECT 1
        FROM public.routing_matrix rm
        WHERE rm.level_1_seat_id = v_seat.id
          AND rm.unit_id = p.unit_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.leave_applications la
        WHERE la.applicant_id = p.id
          AND la.status IN ('DEPARTED', 'OVERSTAY')
      )
    ORDER BY
      (NOT EXISTS (
        SELECT 1
        FROM public.external_duty_deployments ed
        WHERE ed.personnel_id = p.id
          AND ed.status = 'ACTIVE'
      )) DESC,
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

-- 4. Resync / Failover helper for a unit (handles DEPARTED & OVERSTAY SHO + stale SSI cleanup)
CREATE OR REPLACE FUNCTION public.resync_unit_acting_ssi(p_unit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat record;
  v_acting_valid boolean;
  v_active_sho_leave record;
BEGIN
  SELECT s.*
  INTO v_seat
  FROM public.routing_matrix rm
  JOIN public.seats s ON s.id = rm.level_1_seat_id
  WHERE rm.unit_id = p_unit_id
    AND s.authority_level = 1
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- If current acting user was auto-assigned, verify they are still valid active SSI in this seat's units
  IF v_seat.acting_user_id IS NOT NULL AND v_seat.auto_acting_from_leave_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = v_seat.acting_user_id
        AND p.is_active = true
        AND p.duty_post_code = 'SSI'
        AND EXISTS (
          SELECT 1
          FROM public.routing_matrix rm2
          WHERE rm2.level_1_seat_id = v_seat.id
            AND rm2.unit_id = p.unit_id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.leave_applications la
          WHERE la.applicant_id = p.id
            AND la.status IN ('DEPARTED', 'OVERSTAY')
        )
    )
    INTO v_acting_valid;

    IF NOT v_acting_valid THEN
      PERFORM set_config('app.auto_ssi_sync', 'true', true);

      UPDATE public.seats
      SET
        acting_user_id = NULL,
        auto_acting_from_leave_id = NULL,
        auto_acting_prev_role = NULL
      WHERE id = v_seat.id;

      PERFORM public.restore_auto_acting_ssi_role(
        v_seat.acting_user_id,
        v_seat.auto_acting_prev_role
      );
      v_seat.acting_user_id := NULL;
    END IF;
  END IF;

  -- If seat is currently open for acting and SHO is DEPARTED or OVERSTAY, assign eligible SSI
  IF v_seat.user_id IS NOT NULL AND v_seat.acting_user_id IS NULL THEN
    SELECT la.id, la.unit_id
    INTO v_active_sho_leave
    FROM public.leave_applications la
    WHERE la.applicant_id = v_seat.user_id
      AND la.status IN ('DEPARTED', 'OVERSTAY')
    ORDER BY la.departed_at DESC NULLS LAST, la.updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      PERFORM public.assign_ssi_acting_for_leave(
        v_active_sho_leave.id,
        v_seat.user_id,
        COALESCE(v_active_sho_leave.unit_id, p_unit_id)
      );
    END IF;
  END IF;
END;
$$;

-- Keep backward-compatible wrapper name
CREATE OR REPLACE FUNCTION public.sync_acting_ssi_for_unit(p_unit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.resync_unit_acting_ssi(p_unit_id);
END;
$$;

-- 5. Hardened leave transition trigger (handles SHO leave, acting SSI departing, and return)
CREATE OR REPLACE FUNCTION public.sync_leave_with_external_duty_and_ssi()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seat record;
  v_unit_row record;
BEGIN
  -- A. Applicant just DEPARTED on leave
  IF OLD.status IS DISTINCT FROM 'DEPARTED' AND NEW.status = 'DEPARTED' THEN
    -- 1. Close any active external duty deployment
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

    -- 2. If departing user was an auto-assigned acting SSI, clear and fail over to next SSI if any
    FOR v_seat IN
      SELECT id, acting_user_id, auto_acting_prev_role
      FROM public.seats
      WHERE acting_user_id = NEW.applicant_id
        AND auto_acting_from_leave_id IS NOT NULL
    LOOP
      PERFORM set_config('app.auto_ssi_sync', 'true', true);

      UPDATE public.seats
      SET
        acting_user_id = NULL,
        auto_acting_from_leave_id = NULL,
        auto_acting_prev_role = NULL
      WHERE id = v_seat.id;

      PERFORM public.restore_auto_acting_ssi_role(
        v_seat.acting_user_id,
        v_seat.auto_acting_prev_role
      );

      FOR v_unit_row IN
        SELECT rm.unit_id
        FROM public.routing_matrix rm
        WHERE rm.level_1_seat_id = v_seat.id
      LOOP
        PERFORM public.resync_unit_acting_ssi(v_unit_row.unit_id);
      END LOOP;
    END LOOP;

    -- 3. If departing applicant is substantive Level-1 SHO, assign unit SSI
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

      PERFORM public.restore_auto_acting_ssi_role(
        v_seat.acting_user_id,
        v_seat.auto_acting_prev_role
      );
    END LOOP;

    -- Also check if returned person is an SSI in a unit whose SHO is still on leave
    PERFORM public.resync_unit_acting_ssi(NEW.unit_id);
  END IF;

  RETURN NEW;
END;
$$;

-- 6. Clean duties & acting-promoted AUTHORITY role immediately on Transfer APPROVAL too (not only on joining_date)
CREATE OR REPLACE FUNCTION public.cleanup_duties_on_transfer_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM 'APPROVED' AND NEW.status = 'APPROVED' THEN
    UPDATE public.external_duty_deployments
    SET
      status = 'RETURNED',
      returned_at = now(),
      return_gd_no = COALESCE(return_gd_no, NEW.ravanagi_gd_no),
      return_remarks = COALESCE(return_remarks, 'Auto-closed on Unit Transfer Approval'),
      returned_by = COALESCE(auth.uid(), NEW.reviewed_by, returned_by)
    WHERE personnel_id = NEW.personnel_id
      AND status = 'ACTIVE';

    UPDATE public.profiles
    SET
      duty_post_code = NULL,
      duty_post_note = NULL,
      duty_post_updated_at = now()
    WHERE id = NEW.personnel_id
      AND duty_post_code IS NOT NULL;

    -- If transferred user had been auto-promoted to AUTHORITY solely for acting SSI and now holds 0 seats, restore APPLICANT
    PERFORM public.restore_auto_acting_ssi_role(NEW.personnel_id, 'APPLICANT');

    -- Fail over acting SSI on the old unit if SHO is still away
    PERFORM public.resync_unit_acting_ssi(NEW.from_unit_id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transfer_approval_cleanup_duties ON public.unit_transfer_requests;
CREATE TRIGGER trg_transfer_approval_cleanup_duties
  AFTER UPDATE OF status ON public.unit_transfer_requests
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_duties_on_transfer_approval();
