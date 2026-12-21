-- =============================================================================
-- Ayodhya Police Leave Management System
-- Migration: Reclassify LIU (Local Intelligence Unit) under WING
-- Idempotent: safe to run multiple times.
-- =============================================================================

BEGIN;

UPDATE public.units
SET unit_type = 'WING'
WHERE is_active = true
  AND (
    lower(trim(name_en)) IN ('liu', 'l.i.u', 'local intelligence unit')
    OR trim(name_hi) = 'स्थानीय अभिसूचना इकाई'
  )
  AND unit_type IS DISTINCT FROM 'WING';

COMMIT;

NOTIFY pgrst, 'reload schema';
