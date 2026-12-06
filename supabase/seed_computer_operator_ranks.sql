-- =============================================================================
-- Ayodhya Police Leave Management System
-- Seed Script: Computer Operator Grade A & Computer Operator Grade B Ranks
-- Idempotent: safe to run multiple times without creating duplicates.
-- =============================================================================

INSERT INTO public.ranks (name_en, name_hi, code, is_gazetted, is_active)
VALUES
  ('Computer Operator Grade A', 'कम्प्यूटर ऑपरेटर ग्रेड ए', 'CO_GRADE_A', false, true),
  ('Computer Operator Grade B', 'कम्प्यूटर ऑपरेटर ग्रेड बी', 'CO_GRADE_B', false, true)
ON CONFLICT (code) DO NOTHING;

-- Seed default active CL leave rules (editable anytime by Super Admin)
INSERT INTO public.leave_rules (
  rank_id,
  leave_type,
  max_days_per_application,
  level_1_max_days,
  level_2_max_days,
  level_3_max_days,
  level_4_max_days,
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
  true
FROM public.ranks r
WHERE r.code IN ('CO_GRADE_A', 'CO_GRADE_B')
ON CONFLICT (rank_id, leave_type) DO NOTHING;
