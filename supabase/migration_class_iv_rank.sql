-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Add Class IV (चतुर्थ श्रेणी) Rank with default CL (30d) & EL (30d)
-- Idempotent: safe to run multiple times.
-- =============================================================================

BEGIN;

INSERT INTO public.ranks (name_en, name_hi, code, is_gazetted, is_active)
SELECT 'Class IV', 'चतुर्थ श्रेणी', 'CLASS_IV', false, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.ranks WHERE code = 'CLASS_IV'
);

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
  3,
  7,
  14,
  14,
  30,
  true
FROM public.ranks r
WHERE r.code = 'CLASS_IV'
ON CONFLICT (rank_id, leave_type) DO NOTHING;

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
  0,
  15,
  30,
  30,
  30,
  true
FROM public.ranks r
WHERE r.code = 'CLASS_IV'
ON CONFLICT (rank_id, leave_type) DO NOTHING;

COMMIT;

NOTIFY pgrst, 'reload schema';
