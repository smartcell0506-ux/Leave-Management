-- =============================================================================
-- Ayodhya Police Leave Management System
-- Seed Script: Missing Level 2 Circle Officer (CO) Designation Seats
-- Idempotent: safe to run multiple times without duplicating existing seats.
-- Strictly designation-based: NO personal officer names.
-- =============================================================================

INSERT INTO public.seats (
  seat_code,
  title_en,
  title_hi,
  authority_level,
  current_officer_name,
  current_officer_mobile
)
VALUES
  ('CO_CRIME', 'CO Crime', 'क्षेत्राधिकारी अपराध', 2, NULL, NULL),
  ('CO_CYBER_CRIME', 'CO Cyber Crime', 'क्षेत्राधिकारी साइबर क्राइम', 2, NULL, NULL),
  ('CO_OFFICE', 'CO Office', 'क्षेत्राधिकारी कार्यालय', 2, NULL, NULL),
  ('CO_PARISAR', 'CO Parisar', 'क्षेत्राधिकारी परिसर', 2, NULL, NULL),
  ('CO_LINES', 'CO Lines', 'क्षेत्राधिकारी लाइन्स', 2, NULL, NULL),
  ('CO_TRAFFIC', 'CO Traffic', 'क्षेत्राधिकारी यातायात', 2, NULL, NULL)
ON CONFLICT (seat_code) DO NOTHING;
