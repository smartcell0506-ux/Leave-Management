-- =============================================================================
-- Hotfix: Eliminate 42P17 infinite recursion on public.profiles RLS
-- Moves inline subqueries out of profiles_select_unit_staff into a
-- SECURITY DEFINER helper (can_munshi_view_routed_profile) so RLS policies
-- on leave_applications / external_duty_deployments do not re-enter profiles.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.can_munshi_view_routed_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'MUNSHI'
    AND (
      EXISTS (
        SELECT 1
        FROM public.leave_applications la
        WHERE la.applicant_id = p_profile_id
          AND la.routing_unit_id IS NOT NULL
          AND public.is_my_munshi_unit(la.routing_unit_id)
      )
      OR EXISTS (
        SELECT 1
        FROM public.external_duty_deployments edd
        JOIN public.external_duty_types edt ON edt.code = edd.duty_type_code
        WHERE edd.personnel_id = p_profile_id
          AND edd.status = 'ACTIVE'
          AND edt.routing_unit_id IS NOT NULL
          AND public.is_my_munshi_unit(edt.routing_unit_id)
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_munshi_view_routed_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_munshi_view_routed_profile(uuid) TO authenticated;

DROP POLICY IF EXISTS profiles_select_unit_staff ON public.profiles;
CREATE POLICY profiles_select_unit_staff ON public.profiles
  FOR SELECT TO authenticated
  USING (
    public.is_my_munshi_unit(unit_id)
    OR public.can_authority_view_profile(id, unit_id)
    OR public.can_munshi_view_routed_profile(id)
  );

NOTIFY pgrst, 'reload schema';
