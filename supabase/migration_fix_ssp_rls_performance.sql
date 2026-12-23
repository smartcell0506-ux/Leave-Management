-- =====================================================================
-- Migration: Fix SSP Ayodhya Statement Timeout (RLS InitPlan Optimization)
--
-- Root Cause:
--   1. is_ssp_authority() called is_my_seat(s.id) inside a JOIN over all
--      seats per evaluated row.
--   2. profiles / leave_applications / approval_logs / external_duty_deployments
--      RLS policies evaluated is_ssp_authority(), is_super_admin(), and
--      get_my_role() per row instead of wrapping them in (SELECT ...)
--      InitPlans and short-circuiting non-relevant role branches.
--      On 3,588+ profiles for SSP Ayodhya, paginated fetchAllRange queries
--      hit the 8s PostgREST statement_timeout (HTTP 500).
-- =====================================================================

-- 1. Optimize scalar helper functions to use (SELECT auth.uid()) InitPlan
--    and eliminate nested is_my_seat() loops inside is_ssp_authority().

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT role FROM public.profiles WHERE id = (SELECT auth.uid()) AND is_active = true;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_unit_id()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT unit_id FROM public.profiles WHERE id = (SELECT auth.uid()) AND is_active = true;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_seat_id()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT seat_id FROM public.profiles WHERE id = (SELECT auth.uid()) AND is_active = true),
    (SELECT id FROM public.seats WHERE user_id = (SELECT auth.uid()) LIMIT 1)
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
      AND p.is_active = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT role = 'SUPER_ADMIN' AND is_active = true FROM public.profiles WHERE id = (SELECT auth.uid())),
    false
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_my_seat(p_seat_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p_seat_id IS NOT NULL AND (
    p_seat_id = (
      SELECT seat_id
      FROM public.profiles
      WHERE id = (SELECT auth.uid()) AND is_active = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.seats s
      WHERE s.id = p_seat_id
        AND (s.user_id = (SELECT auth.uid()) OR s.acting_user_id = (SELECT auth.uid()))
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_ssp_authority()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.seats s ON (
      s.id = p.seat_id
      OR s.user_id = p.id
      OR s.acting_user_id = p.id
    )
    WHERE p.id = (SELECT auth.uid())
      AND p.role = 'AUTHORITY'
      AND p.is_active = true
      AND s.authority_level = 4
  );
$function$;

-- 2. Wrap RLS policies in scalar InitPlans + role guards so SSP Ayodhya &
--    Super Admin short-circuit at query start instead of scanning row-by-row.

ALTER POLICY profiles_admin_write ON public.profiles
  USING ((SELECT public.is_super_admin()))
  WITH CHECK ((SELECT public.is_super_admin()));

ALTER POLICY profiles_select_admin ON public.profiles
  USING (((SELECT public.is_super_admin()) OR (SELECT public.is_ssp_authority())));

ALTER POLICY profiles_select_munshi_transferred ON public.profiles
  USING ((((SELECT public.get_my_role()) = 'MUNSHI') AND public.can_munshi_view_transferred_profile(id)));

ALTER POLICY profiles_select_unit_staff ON public.profiles
  USING (
    (((SELECT public.get_my_role()) = 'MUNSHI') AND (public.is_my_munshi_unit(unit_id) OR public.can_munshi_view_routed_profile(id)))
    OR
    (((SELECT public.get_my_role()) = 'AUTHORITY') AND (NOT (SELECT public.is_ssp_authority())) AND public.can_authority_view_profile(id, unit_id))
  );

ALTER POLICY leave_apps_select_admin ON public.leave_applications
  USING (((SELECT public.is_super_admin()) OR (SELECT public.is_ssp_authority())));

ALTER POLICY leave_apps_select_applicant ON public.leave_applications
  USING ((applicant_id = (SELECT auth.uid())) AND (SELECT public.is_active_user()));

ALTER POLICY leave_apps_select_authority ON public.leave_applications
  USING ((((SELECT public.get_my_role()) = 'AUTHORITY') AND (NOT (SELECT public.is_ssp_authority())) AND public.can_authority_view_leave(id, unit_id, current_seat_id)));

ALTER POLICY leave_apps_select_munshi ON public.leave_applications
  USING ((((SELECT public.get_my_role()) = 'MUNSHI') AND public.is_my_munshi_unit(COALESCE(routing_unit_id, unit_id))));

ALTER POLICY approval_logs_select_authorized ON public.approval_logs
  USING (((SELECT public.is_super_admin()) OR (SELECT public.is_ssp_authority()) OR public.can_access_approval_log(application_id, actor_seat_id)));

ALTER POLICY external_duty_deployments_select_scoped ON public.external_duty_deployments
  USING (
    ((SELECT public.get_my_role()) = 'SUPER_ADMIN')
    OR (SELECT public.is_ssp_authority())
    OR (personnel_id = (SELECT auth.uid()))
    OR (
      ((SELECT public.get_my_role()) = 'AUTHORITY')
      AND (
        (unit_id = (SELECT public.get_my_unit_id()))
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
      ((SELECT public.get_my_role()) = 'MUNSHI')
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

ALTER POLICY system_settings_select_authenticated ON public.system_settings
  USING (((key !~~ like_escape('\_%'::text, '\'::text)) OR (SELECT public.is_super_admin())));
