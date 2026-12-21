-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Disable CCL & Medical Leave Options + Set Annual CL Quotas
--   - All active ranks: CL = 30 days/year (max 14 days/application)
--   - URDUANUVADAK (URDU_ANU): CL = 14 days/year (max 14 days/application)
--   - Seed missing CL and EL rules across all active ranks so every rank works
--   - Disable CCL & MEDICAL leave_rules rows and block new CCL/MEDICAL inserts
-- Idempotent: preserves historical CCL/MEDICAL records safely.
-- =============================================================================

BEGIN;

-- 1. Disable CCL & MEDICAL leave rules
UPDATE public.leave_rules
SET is_active = false, updated_at = now()
WHERE leave_type IN ('CCL', 'MEDICAL')
  AND is_active = true;

-- 2. Upsert active CL rules for EVERY active rank
--    URDUANUVADAK -> 14 days/year; all other active ranks -> 30 days/year
INSERT INTO public.leave_rules (
  rank_id,
  leave_type,
  max_days_per_application,
  level_1_max_days,
  level_2_max_days,
  level_3_max_days,
  level_4_max_days,
  annual_quota_days,
  is_active
)
SELECT
  r.id,
  'CL',
  14,
  CASE
    WHEN r.is_gazetted THEN 3
    WHEN r.code IN ('INSP', 'INS_ACC', 'INS_CONF', 'INS_LIPIK', 'INS_MT', 'INSP_LIU', 'RI', 'TI') THEN 0
    WHEN r.code IN ('SI', 'SI_ACC', 'SI_AP', 'SI_CONF', 'SI_LIPIK', 'SI_LIU', 'SI_MP', 'SI_MT', 'TSI') THEN 0
    WHEN r.code = 'ASI_LIPIK' THEN 4
    ELSE 3
  END,
  CASE
    WHEN r.is_gazetted THEN 7
    WHEN r.code IN ('INSP', 'INS_ACC', 'INS_CONF', 'INS_LIPIK', 'INS_MT', 'INSP_LIU', 'RI', 'TI') THEN 0
    WHEN r.code IN ('SI', 'SI_ACC', 'SI_AP', 'SI_CONF', 'SI_LIPIK', 'SI_LIU', 'SI_MP', 'SI_MT', 'TSI') THEN 3
    WHEN r.code = 'ASI_LIPIK' THEN 10
    ELSE 7
  END,
  CASE
    WHEN r.is_gazetted THEN 14
    WHEN r.code IN ('INSP', 'INS_ACC', 'INS_CONF', 'INS_LIPIK', 'INS_MT', 'INSP_LIU', 'RI', 'TI') THEN 3
    WHEN r.code IN ('SI', 'SI_ACC', 'SI_AP', 'SI_CONF', 'SI_LIPIK', 'SI_LIU', 'SI_MP', 'SI_MT', 'TSI') THEN 7
    ELSE 14
  END,
  14,
  CASE
    WHEN upper(trim(r.code)) = 'URDU_ANU'
      OR lower(replace(trim(r.name_en), ' ', '')) = 'urduanuvadak'
    THEN 14
    ELSE 30
  END,
  true
FROM public.ranks r
WHERE r.is_active = true
ON CONFLICT (rank_id, leave_type) DO UPDATE
SET
  max_days_per_application = LEAST(public.leave_rules.max_days_per_application, 14),
  annual_quota_days = EXCLUDED.annual_quota_days,
  is_active = true,
  updated_at = now();

-- 3. Seed missing active EL rules for ranks that do not have EL configured yet
--    (Preserves any existing configured EL rules via DO NOTHING)
INSERT INTO public.leave_rules (
  rank_id,
  leave_type,
  max_days_per_application,
  level_1_max_days,
  level_2_max_days,
  level_3_max_days,
  level_4_max_days,
  annual_quota_days,
  is_active
)
SELECT
  r.id,
  'EL',
  30,
  CASE WHEN r.is_gazetted THEN 3 ELSE 0 END,
  CASE
    WHEN r.is_gazetted THEN 7
    WHEN r.code IN ('INSP', 'INS_ACC', 'INS_CONF', 'INS_LIPIK', 'INS_MT', 'INSP_LIU', 'RI', 'TI',
                    'SI', 'SI_ACC', 'SI_AP', 'SI_CONF', 'SI_LIPIK', 'SI_LIU', 'SI_MP', 'SI_MT', 'TSI')
    THEN 0
    ELSE 15
  END,
  15,
  30,
  CASE WHEN r.is_gazetted THEN NULL::integer ELSE 30 END,
  true
FROM public.ranks r
WHERE r.is_active = true
ON CONFLICT (rank_id, leave_type) DO NOTHING;

-- 4. Enforce CCL/MEDICAL retirement & clean blackout/date checks in insert trigger
CREATE OR REPLACE FUNCTION public.validate_leave_application_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  v_override_routing_unit_id uuid := NULL;
  v_effective_routing_unit_id uuid;
BEGIN
  IF NEW.leave_type IN ('CCL', 'MEDICAL') THEN
    RAISE EXCEPTION 'CCL and Medical leave options are disabled. Only CL and EL are allowed / CCL एवं चिकित्सा अवकाश विकल्प बंद हैं, केवल CL और EL अनुमन्य हैं।';
  END IF;

  IF NEW.leave_type = 'CL' AND NEW.applied_days > 14 THEN
    RAISE EXCEPTION 'CL cannot exceed 14 days per application';
  END IF;

  IF current_user IN ('postgres', 'service_role') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.start_date < v_today_ist THEN
    RAISE EXCEPTION 'Start date cannot be in the past / प्रारंभ तिथि आज से पहले की नहीं हो सकती';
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

  -- Check whether applicant is currently deployed on an active external duty
  -- whose duty type specifies an overriding leave-routing unit (e.g. RJB_DUTY -> RJB Parisar Suraksha)
  SELECT edt.routing_unit_id
  INTO v_override_routing_unit_id
  FROM public.external_duty_deployments edd
  JOIN public.external_duty_types edt ON edt.code = edd.duty_type_code
  WHERE edd.personnel_id = NEW.applicant_id
    AND edd.status = 'ACTIVE'
    AND edt.is_active = true
    AND edt.routing_unit_id IS NOT NULL
  ORDER BY edd.started_at DESC
  LIMIT 1;

  IF v_override_routing_unit_id IS NOT NULL
     AND v_override_routing_unit_id IS DISTINCT FROM v_applicant.unit_id
  THEN
    NEW.routing_unit_id := v_override_routing_unit_id;
  ELSE
    NEW.routing_unit_id := NULL;
  END IF;

  v_effective_routing_unit_id := COALESCE(NEW.routing_unit_id, v_applicant.unit_id);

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

  -- Check active Festival / VVIP Blackout periods on either home unit or routing unit
  SELECT *
  INTO v_blackout
  FROM public.blackout_periods bp
  WHERE bp.is_active = true
    AND bp.enforcement_mode = 'BLOCK_NON_MEDICAL'
    AND (
      bp.unit_id IS NULL
      OR bp.unit_id = v_applicant.unit_id
      OR bp.unit_id = v_effective_routing_unit_id
    )
    AND bp.start_date <= NEW.end_date
    AND bp.end_date >= NEW.start_date
  ORDER BY bp.start_date ASC
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Leave applications are restricted during "%": % to % / "%" अवधि (% से %) के दौरान अवकाश आवेदन प्रतिबंधित हैं',
      v_blackout.title_en,
      v_blackout.start_date,
      v_blackout.end_date,
      v_blackout.title_hi,
      v_blackout.start_date,
      v_blackout.end_date;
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
  WHERE unit_id = v_effective_routing_unit_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Routing matrix is not configured for your leave routing unit';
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
  NEW.departure_eligible_at := GREATEST(
    now(),
    (((NEW.start_date - 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
  );
  NEW.return_deadline_at := (((NEW.end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

  RETURN NEW;
END;
$function$;

COMMIT;

NOTIFY pgrst, 'reload schema';
