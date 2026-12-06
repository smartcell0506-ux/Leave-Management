-- =============================================================================
-- Ayodhya Police Leave Management System
-- Official Designation-Based CUG Number Seed Script (30 Authority Seats)
-- Idempotent: safe to run multiple times without duplicating or altering names.
-- Strictly designation-based: NO personal officer names.
-- =============================================================================

-- =============================================================================
-- 1. ENSURE cug_number COLUMNS & INDEXES EXIST
-- =============================================================================

ALTER TABLE public.seats
  ADD COLUMN IF NOT EXISTS cug_number text;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS cug_number text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_seats_cug_unique
  ON public.seats(cug_number)
  WHERE cug_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_cug_unique
  ON public.profiles(cug_number)
  WHERE cug_number IS NOT NULL;

-- =============================================================================
-- 2. SUPPORT 10-DIGIT CUG LOGIN IN get_login_by_identifier()
-- =============================================================================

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
  WHERE p.is_active = true
    AND (
      upper(trim(p.pno_number)) = upper(v_clean)
      OR (
        v_mobile_10 IS NOT NULL
        AND (
          right(regexp_replace(coalesce(p.mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(p.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
        )
      )
    )
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_login_by_identifier(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_login_by_identifier(text) TO anon, authenticated;

-- =============================================================================
-- 3. ASSIGN OFFICIAL CUG NUMBERS FOR ALL 30 DESIGNATION-BASED SEATS
-- =============================================================================

WITH cug_map(seat_code, cug_number) AS (
  VALUES
    -- Level 4: SSP
    ('SSP_AYODHYA', '9454400270'),

    -- Level 3: Addl. SP
    ('ASP_CITY', '9454401048'),
    ('ASP_RURAL', '9454401049'),
    ('ASP_SECURITY', '9454401047'),
    ('ASP_TRAFFIC', '8707431470'),

    -- Level 2: CO
    ('CO_CITY', '9454401393'),
    ('CO_AYODHYA', '9454401394'),
    ('CO_BIKAPUR', '9454401396'),
    ('CO_MILKIPUR', '9454401395'),
    ('CO_SADAR', '9454401397'),
    ('CO_RUDAULI', '9454401391'),

    -- Level 1: SHO
    ('SHO_KOTWALI_NAGAR', '9454403303'),
    ('SHO_CANTT', '9454403298'),
    ('SHO_MAHILA_THANA', '9454403306'),
    ('SHO_KOTWALI_AYODHYA', '9454403296'),
    ('SHO_RAMJANMABHOOMI', '9454403310'),
    ('SHO_POORAKALANDAR', '9454403309'),
    ('SHO_BIKAPUR', '9454403297'),
    ('SHO_TARUN', '9454403313'),
    ('SHO_HAIDERGANJ', '9454403300'),
    ('SHO_INAYATNAGAR', '9454403301'),
    ('SHO_KHANDASA', '9454403302'),
    ('SHO_KUMARGANJ', '9454403304'),
    ('SHO_RAUNAHI', '9454403311'),
    ('SHO_GOSAINGANJ', '9454403299'),
    ('SHO_GOSAIGANJ', '9454403299'),
    ('SHO_MAHARAJGANJ', '9454403305'),
    ('SHO_RUDAULI', '9454403312'),
    ('SHO_MAWAI', '9454403307'),
    ('SHO_BABA_BAZAR', '9454403314'),
    ('SHO_PATRANGA', '9454403308')
)
UPDATE public.seats AS s
SET
  cug_number = m.cug_number,
  updated_at = now()
FROM cug_map AS m
WHERE s.seat_code = m.seat_code
  AND s.cug_number IS DISTINCT FROM m.cug_number;
