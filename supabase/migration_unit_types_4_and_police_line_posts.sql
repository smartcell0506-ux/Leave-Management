-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: 4 Unit Types (THANA, PESHI, WING, POLICE_LINE)
--            + Unit-Scoped Work Profiles / Duty Posts (incl. 9 Reserve Police Lines Offices)
--            + Merge duplicate GD Office unit into Reserve Police Lines
-- Idempotent: safe to run multiple times.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Expand & Normalize units.unit_type CHECK constraint
--    Values: THANA | PESHI | WING | POLICE_LINE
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

-- Reclassify Reserve Police Lines -> POLICE_LINE
UPDATE public.units
SET unit_type = 'POLICE_LINE'
WHERE lower(trim(name_en)) = 'reserve police lines'
  AND unit_type IS DISTINCT FROM 'POLICE_LINE';

-- Merge standalone duplicate 'GD Office' unit (which was Police Line's GD) into Reserve Police Lines
DO $$
DECLARE
  v_lines_id uuid;
  v_dup_gd_id uuid;
BEGIN
  SELECT id
  INTO v_lines_id
  FROM public.units
  WHERE lower(trim(name_en)) = 'reserve police lines'
    AND is_active = true
  LIMIT 1;

  SELECT id
  INTO v_dup_gd_id
  FROM public.units
  WHERE lower(trim(name_en)) = 'gd office'
    AND is_active = true
  LIMIT 1;

  IF v_lines_id IS NOT NULL AND v_dup_gd_id IS NOT NULL AND v_dup_gd_id <> v_lines_id THEN
    UPDATE public.profiles
    SET
      unit_id = v_lines_id,
      duty_post_code = COALESCE(duty_post_code, 'GD_OFFICE'),
      duty_post_note = COALESCE(duty_post_note, 'GD Office (Reserve Police Lines)'),
      duty_post_updated_at = COALESCE(duty_post_updated_at, now())
    WHERE unit_id = v_dup_gd_id;

    UPDATE public.leave_applications
    SET unit_id = v_lines_id
    WHERE unit_id = v_dup_gd_id;

    UPDATE public.leave_applications
    SET routing_unit_id = v_lines_id
    WHERE routing_unit_id = v_dup_gd_id;

    UPDATE public.external_duty_deployments
    SET unit_id = v_lines_id
    WHERE unit_id = v_dup_gd_id;

    UPDATE public.force_discrepancy_reports
    SET unit_id = v_lines_id
    WHERE unit_id = v_dup_gd_id;

    UPDATE public.blackout_periods
    SET unit_id = v_lines_id
    WHERE unit_id = v_dup_gd_id;

    UPDATE public.units
    SET gd_unit_id = NULL
    WHERE gd_unit_id = v_dup_gd_id;

    UPDATE public.units
    SET
      is_active = false,
      unit_type = 'POLICE_LINE',
      gd_unit_id = v_lines_id,
      name_en = 'GD Office (Merged into Reserve Police Lines)',
      name_hi = 'जीडी कार्यालय (रिजर्व पुलिस लाइन में विलीन)'
    WHERE id = v_dup_gd_id;
  END IF;
END
$$;

-- Reclassify Field & Specialized Operational Units -> WING
UPDATE public.units
SET unit_type = 'WING'
WHERE unit_type IN ('OFFICE', 'SSP_OFFICE', 'WING')
  AND lower(trim(name_en)) IN (
    'traffic police',
    'up-112 / prv',
    'prosecution office',
    'yellow zone',
    'rjb parisar suraksha',
    'darshan cell',
    'court summon cell',
    'jal police chauki',
    'liu',
    'mahila prakoshth / help desk',
    'swat / sog team',
    'district training unit / rtc / jtc',
    'airport security',
    'mt / transport branch',
    'field unit',
    'sdm court duty',
    'fingerprint unit',
    'police control room / radio',
    'sadar malkhana',
    'dog squad'
  );

-- Reclassify all remaining OFFICE / SSP_OFFICE units (CO Peshi, Addl. SP Peshi, SSP Peshi, HQ Cells) -> PESHI
UPDATE public.units
SET unit_type = 'PESHI'
WHERE unit_type IN ('OFFICE', 'SSP_OFFICE');

ALTER TABLE public.units
  ADD CONSTRAINT units_unit_type_check
  CHECK (unit_type IN ('THANA', 'PESHI', 'WING', 'POLICE_LINE'));

-- -----------------------------------------------------------------------------
-- 2. Add unit_scope to public.duty_posts & Seed Reserve Police Lines' 9 Offices
--    Values: ALL | THANA | POLICE_LINE | THANA_LINE | PESHI | WING
-- -----------------------------------------------------------------------------
ALTER TABLE public.duty_posts
  ADD COLUMN IF NOT EXISTS unit_scope text NOT NULL DEFAULT 'ALL';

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
  CHECK (unit_scope IN ('ALL', 'THANA', 'POLICE_LINE', 'THANA_LINE', 'PESHI', 'WING'));

-- Set proper unit scopes for system posts
UPDATE public.duty_posts
SET unit_scope = 'THANA'
WHERE code IN (
  'THANA_PRABHARI',
  'SSI',
  'CCTNS',
  'MALKHANA_INCHARGE',
  'DIWAN_HM',
  'BEAT_CHOWKI'
);

UPDATE public.duty_posts
SET unit_scope = 'THANA_LINE'
WHERE code = 'GD_OFFICE';

UPDATE public.duty_posts
SET unit_scope = 'ALL'
WHERE code = 'GENERAL';

-- Seed the 8 new Reserve Police Lines internal offices (GD_OFFICE already exists with THANA_LINE)
INSERT INTO public.duty_posts (
  code,
  name_en,
  name_hi,
  short_label,
  is_station_desk,
  is_system,
  unit_scope,
  sort_order,
  is_active
)
VALUES
  ('CASH_OFFICE', 'Cash Office', 'कैश कार्यालय', 'Cash', true, true, 'POLICE_LINE', 110, true),
  ('GADNA_OFFICE', 'Gadna Office', 'गणना कार्यालय', 'Gadna', true, true, 'POLICE_LINE', 120, true),
  ('ARMOURY', 'Armoury', 'शस्त्रागार / आर्मरी', 'Armoury', true, true, 'POLICE_LINE', 130, true),
  ('STORE', 'Store', 'स्टोर / भंडार', 'Store', true, true, 'POLICE_LINE', 140, true),
  ('GAS_SERVICE', 'Gas Service', 'गैस सर्विस', 'Gas Svc', true, true, 'POLICE_LINE', 150, true),
  ('JAL_PAN_CANTEEN', 'Jal Pan Canteen', 'जलपान कैंटीन', 'Jal Pan', true, true, 'POLICE_LINE', 160, true),
  ('SUBSIDIARY_CANTEEN', 'Subsidiary Canteen', 'सब्सीडियरी कैंटीन', 'Sub Canteen', true, true, 'POLICE_LINE', 170, true),
  ('RO_PLANT', 'RO Plant', 'आर.ओ. प्लांट', 'RO Plant', true, true, 'POLICE_LINE', 180, true)
ON CONFLICT (code) DO UPDATE
SET
  name_en = EXCLUDED.name_en,
  name_hi = EXCLUDED.name_hi,
  short_label = EXCLUDED.short_label,
  is_station_desk = EXCLUDED.is_station_desk,
  unit_scope = EXCLUDED.unit_scope,
  sort_order = EXCLUDED.sort_order,
  is_active = true;

COMMIT;

NOTIFY pgrst, 'reload schema';
