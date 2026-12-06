-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Gazetted Officer (No-PNO) Support, Missing CO/ASP Seats, & Login RPC
-- Safe & idempotent: can be executed multiple times cleanly.
-- =============================================================================

-- 1. Allow NULL in public.profiles.pno_number while preserving UNIQUE on non-null PNOs
ALTER TABLE public.profiles
  ALTER COLUMN pno_number DROP NOT NULL;

UPDATE public.profiles
SET pno_number = NULL
WHERE pno_number IS NOT NULL
  AND trim(pno_number) = '';

-- 2. Harden audit helpers so NULL pno_number never produces NULL target_label/actor_name
CREATE OR REPLACE FUNCTION public.write_admin_audit_log(
  p_action_type text,
  p_entity_type text,
  p_entity_id text,
  p_target_label text,
  p_details text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_name text := 'System / Service';
BEGIN
  IF v_actor_id IS NOT NULL THEN
    SELECT COALESCE(
      full_name || COALESCE(' (' || NULLIF(trim(pno_number), '') || ')', ''),
      'Authenticated User'
    )
    INTO v_actor_name
    FROM public.profiles
    WHERE id = v_actor_id;

    v_actor_name := COALESCE(v_actor_name, 'Authenticated User');
  END IF;

  INSERT INTO public.admin_audit_logs (
    actor_id, actor_name, action_type, entity_type, entity_id, target_label, details
  )
  VALUES (
    v_actor_id, v_actor_name, p_action_type, p_entity_type, p_entity_id, p_target_label, p_details
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_audit_profiles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_label text := NEW.full_name || COALESCE(' (' || NULLIF(trim(NEW.pno_number), '') || ')', ' (Gazetted / Seat)');
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_admin_audit_log(
      'USER_CREATED',
      'PROFILE',
      NEW.id::text,
      v_label,
      'Role: ' || NEW.role
    );
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      PERFORM public.write_admin_audit_log(
        CASE WHEN NEW.is_active THEN 'USER_REACTIVATED' ELSE 'USER_DEACTIVATED' END,
        'PROFILE',
        NEW.id::text,
        v_label,
        'is_active changed from ' || OLD.is_active || ' to ' || NEW.is_active
      );
    ELSIF NEW.unit_id IS DISTINCT FROM OLD.unit_id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.seat_id IS DISTINCT FROM OLD.seat_id
       OR NEW.rank_id IS DISTINCT FROM OLD.rank_id THEN
      PERFORM public.write_admin_audit_log(
        'USER_UPDATED',
        'PROFILE',
        NEW.id::text,
        v_label,
        'Role: ' || OLD.role || ' -> ' || NEW.role ||
        CASE WHEN NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN ' | Unit changed' ELSE '' END ||
        CASE WHEN NEW.seat_id IS DISTINCT FROM OLD.seat_id THEN ' | Seat changed' ELSE '' END ||
        CASE WHEN NEW.rank_id IS DISTINCT FROM OLD.rank_id THEN ' | Rank changed' ELSE '' END
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_audit_seats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_admin_audit_log(
      'SEAT_CREATED',
      'SEAT',
      NEW.id::text,
      NEW.title_en || ' (' || NEW.seat_code || ')',
      'Level ' || NEW.authority_level
    );
  ELSIF TG_OP = 'UPDATE' AND (
    NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id
    OR NEW.current_officer_name IS DISTINCT FROM OLD.current_officer_name
    OR NEW.current_officer_mobile IS DISTINCT FROM OLD.current_officer_mobile
    OR NEW.cug_number IS DISTINCT FROM OLD.cug_number
  ) THEN
    PERFORM public.write_admin_audit_log(
      'SEAT_UPDATED',
      'SEAT',
      NEW.id::text,
      NEW.title_en || ' (' || NEW.seat_code || ')',
      'Officer: ' || COALESCE(NEW.current_officer_name, 'Vacant') ||
      CASE WHEN NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id THEN ' | Additional Charge updated' ELSE '' END
    );
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Add missing Level 2 / Level 3 Gazetted Officer seats (idempotent)
INSERT INTO public.seats (
  seat_code,
  title_en,
  title_hi,
  authority_level,
  current_officer_name,
  current_officer_mobile
)
VALUES
  ('SSP_AYODHYA', 'SSP Ayodhya', 'वरिष्ठ पुलिस अधीक्षक अयोध्या', 4, NULL, NULL),
  ('ASP_PROTOCOL_TRAFFIC', 'Addl. SP Protocol & Traffic', 'अपर पुलिस अधीक्षक प्रोटोकॉल एवं यातायात', 3, NULL, NULL),
  ('CO_PARISAR', 'CO Parisar', 'क्षेत्राधिकारी परिसर', 2, NULL, NULL),
  ('CO_PARISAR_2', 'CO Parisar II', 'क्षेत्राधिकारी परिसर द्वितीय', 2, NULL, NULL),
  ('CO_YELLOW_ZONE', 'CO Yellow Zone', 'क्षेत्राधिकारी यलो जोन', 2, NULL, NULL),
  ('CO_LIU', 'DySP LIU Ayodhya', 'पुलिस उपाधीक्षक एलआईयू अयोध्या', 2, NULL, NULL),
  ('CO_OFFICE', 'CO Office', 'क्षेत्राधिकारी कार्यालय', 2, NULL, NULL),
  ('CO_CRIME', 'CO Crime', 'क्षेत्राधिकारी अपराध', 2, NULL, NULL)
ON CONFLICT (seat_code) DO NOTHING;

-- 4. Seed & activate standard Gazetted Ranks so Admin Users form shows them
INSERT INTO public.ranks (name_en, name_hi, code, is_gazetted, is_active)
VALUES
  ('SSP', 'वरिष्ठ पुलिस अधीक्षक', 'SSP', true, true),
  ('Addl. SP', 'अपर पुलिस अधीक्षक', 'ADDL_SP', true, true),
  ('ASP', 'सहायक पुलिस अधीक्षक', 'ASP', true, true),
  ('CO / DySP', 'क्षेत्राधिकारी / पुलिस उपाधीक्षक', 'CO', true, true)
ON CONFLICT (code) DO UPDATE
  SET is_gazetted = true,
      is_active = true;

UPDATE public.ranks
SET is_gazetted = true,
    is_active = true
WHERE code = 'DSP';

-- Seed default active leave rules for Gazetted ranks (if not already present)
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
  v.leave_type,
  v.max_days_per_application,
  v.level_1_max_days,
  v.level_2_max_days,
  v.level_3_max_days,
  v.level_4_max_days,
  v.annual_quota_days,
  true
FROM public.ranks r
CROSS JOIN (
  VALUES
    ('CL', 14, 3, 7, 14, 14, 30),
    ('EL', 30, 3, 7, 15, 30, NULL::integer),
    ('CCL', 30, 3, 7, 15, 30, NULL::integer),
    ('MEDICAL', 30, 3, 7, 15, 30, NULL::integer)
) AS v(
  leave_type,
  max_days_per_application,
  level_1_max_days,
  level_2_max_days,
  level_3_max_days,
  level_4_max_days,
  annual_quota_days
)
WHERE r.is_gazetted = true
  AND r.is_active = true
ON CONFLICT (rank_id, leave_type) DO NOTHING;

-- 5. Upgrade get_login_by_identifier() to resolve Seat Code (case-insensitive), 10-digit CUG/Mobile, and PNO
CREATE OR REPLACE FUNCTION public.get_login_by_identifier(p_identifier text)
RETURNS TABLE(auth_email text, auth_phone text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_clean text := trim(coalesce(p_identifier, ''));
  v_digits text := regexp_replace(v_clean, '[^0-9]', '', 'g');
  v_mobile_10 text := CASE WHEN length(v_digits) >= 10 THEN right(v_digits, 10) ELSE NULL END;
BEGIN
  IF v_clean = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT u.email::text, u.phone::text
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  LEFT JOIN public.seats s
    ON (s.id = p.seat_id OR s.user_id = p.id)
  WHERE p.is_active = true
    AND (
      (p.pno_number IS NOT NULL AND upper(trim(p.pno_number)) = upper(v_clean))
      OR (s.seat_code IS NOT NULL AND upper(trim(s.seat_code)) = upper(v_clean))
      OR (upper(v_clean) = 'SSP' AND upper(trim(coalesce(s.seat_code, ''))) = 'SSP_AYODHYA')
      OR (
        v_mobile_10 IS NOT NULL
        AND (
          right(regexp_replace(coalesce(p.mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(p.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(s.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(s.current_officer_mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
        )
      )
    )
  ORDER BY
    CASE WHEN v_mobile_10 IS NOT NULL AND right(regexp_replace(coalesce(s.current_officer_mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10 AND s.user_id = p.id THEN 0 ELSE 1 END,
    CASE WHEN v_mobile_10 IS NOT NULL AND right(regexp_replace(coalesce(s.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10 AND s.user_id = p.id THEN 0 ELSE 1 END,
    CASE WHEN s.seat_code IS NOT NULL AND upper(trim(s.seat_code)) = upper(v_clean) AND s.user_id = p.id THEN 0 ELSE 1 END,
    CASE WHEN s.user_id = p.id THEN 0 ELSE 1 END,
    p.created_at DESC
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_login_by_identifier(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_login_by_identifier(text) TO anon, authenticated;
