-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: 5 Clean Unit Types (THANA, POLICE_LINE, WING, PESHI, OFFICE)
--            + Seed Fire Service Wing (+ default Seat & Routing)
--            + Expand duty_posts.unit_scope CHECK constraint to include OFFICE
-- Idempotent: safe to run multiple times.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Drop old unit_type CHECK constraint temporarily
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.units'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%unit_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.units DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Classify all active units cleanly into the 5 types:
--    - THANA       (21 Thanas — keep as THANA)
--    - POLICE_LINE (1: Reserve Police Lines)
--    - WING        (4: Traffic Police, UP-112 / PRV, Police Control Room / Radio, Fire Service)
--    - PESHI       (14: CO Offices & Addl. SP Offices ONLY)
--    - OFFICE      (44: All remaining HQ offices, cells & specialized branches)
-- -----------------------------------------------------------------------------

-- Ensure Fire Service Wing exists
INSERT INTO public.units (name_en, name_hi, unit_type, is_active, gd_unit_id)
SELECT 'Fire Service', 'फायर सर्विस / अग्निशमन', 'WING', true, NULL
WHERE NOT EXISTS (
  SELECT 1
  FROM public.units u
  WHERE lower(trim(u.name_en)) IN ('fire service', 'fire brigade', 'agnishaman')
);

-- 2a. Reserve Police Lines -> POLICE_LINE
UPDATE public.units
SET unit_type = 'POLICE_LINE'
WHERE lower(trim(name_en)) = 'reserve police lines'
  AND is_active = true
  AND unit_type IS DISTINCT FROM 'POLICE_LINE';

-- 2b. Only the 4 Wings -> WING
UPDATE public.units
SET unit_type = 'WING'
WHERE is_active = true
  AND lower(trim(name_en)) IN (
    'traffic police',
    'up-112 / prv',
    'police control room / radio',
    'fire service'
  );

-- 2c. Only CO and Addl. SP personal offices -> PESHI (14)
UPDATE public.units
SET unit_type = 'PESHI'
WHERE is_active = true
  AND lower(trim(name_en)) IN (
    'addl. sp city office',
    'addl. sp rural office',
    'addl. sp security office',
    'addl. sp protocol & vvip cell',
    'co city office',
    'co ayodhya office',
    'co bikapur office',
    'co milkipur office',
    'co sadar office',
    'co rudauli office',
    'co traffic office',
    'co lines office',
    'co parisar office',
    'co office'
  );

-- 2d. Everything else active (except THANA, POLICE_LINE, WING, PESHI listed above) -> OFFICE
UPDATE public.units
SET unit_type = 'OFFICE'
WHERE is_active = true
  AND unit_type <> 'THANA'
  AND lower(trim(name_en)) NOT IN (
    'reserve police lines',
    'traffic police',
    'up-112 / prv',
    'police control room / radio',
    'fire service',
    'addl. sp city office',
    'addl. sp rural office',
    'addl. sp security office',
    'addl. sp protocol & vvip cell',
    'co city office',
    'co ayodhya office',
    'co bikapur office',
    'co milkipur office',
    'co sadar office',
    'co rudauli office',
    'co traffic office',
    'co lines office',
    'co parisar office',
    'co office'
  );

-- -----------------------------------------------------------------------------
-- 3. Configure default Seat + Routing Matrix for newly created Fire Service Wing
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_fire_unit_id uuid;
  v_fire_l1_seat_id uuid;
  v_l2_seat_id uuid;
  v_l3_seat_id uuid;
  v_l4_seat_id uuid;
BEGIN
  SELECT id INTO v_fire_unit_id
  FROM public.units
  WHERE lower(trim(name_en)) = 'fire service' AND is_active = true
  LIMIT 1;

  IF v_fire_unit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.routing_matrix rm WHERE rm.unit_id = v_fire_unit_id
  ) THEN
    SELECT id INTO v_l4_seat_id
    FROM public.seats
    WHERE authority_level = 4
    ORDER BY (seat_code = 'SSP_AYODHYA') DESC, created_at ASC
    LIMIT 1;

    IF v_l4_seat_id IS NOT NULL THEN
      INSERT INTO public.seats (seat_code, title_en, title_hi, authority_level)
      VALUES ('INCHARGE_FIRE_SERVICE', 'Incharge Fire Service', 'प्रभारी फायर सर्विस', 1)
      ON CONFLICT (seat_code) DO NOTHING;

      SELECT id INTO v_fire_l1_seat_id
      FROM public.seats
      WHERE seat_code = 'INCHARGE_FIRE_SERVICE'
      LIMIT 1;

      SELECT id INTO v_l2_seat_id
      FROM public.seats
      WHERE seat_code = 'CO_OFFICE' AND authority_level = 2
      LIMIT 1;

      SELECT id INTO v_l3_seat_id
      FROM public.seats
      WHERE seat_code IN ('ASP_CITY', 'ASP_TRAFFIC') AND authority_level = 3
      ORDER BY (seat_code = 'ASP_CITY') DESC
      LIMIT 1;

      INSERT INTO public.routing_matrix (
        unit_id,
        level_1_seat_id,
        level_2_seat_id,
        level_3_seat_id,
        level_4_seat_id
      )
      VALUES (
        v_fire_unit_id,
        v_fire_l1_seat_id,
        v_l2_seat_id,
        v_l3_seat_id,
        v_l4_seat_id
      )
      ON CONFLICT (unit_id) DO NOTHING;
    END IF;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 4. Re-add constraints for 5 Unit Types and expanded duty_posts.unit_scope
-- -----------------------------------------------------------------------------
ALTER TABLE public.units
  ADD CONSTRAINT units_unit_type_check
  CHECK (unit_type IN ('THANA', 'POLICE_LINE', 'WING', 'PESHI', 'OFFICE'));

DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.duty_posts'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%unit_scope%'
  LOOP
    EXECUTE format('ALTER TABLE public.duty_posts DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END
$$;

ALTER TABLE public.duty_posts
  ADD CONSTRAINT duty_posts_unit_scope_check
  CHECK (unit_scope IN ('ALL', 'THANA', 'POLICE_LINE', 'THANA_LINE', 'WING', 'PESHI', 'OFFICE'));

COMMIT;

NOTIFY pgrst, 'reload schema';
