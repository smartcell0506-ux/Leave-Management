-- =============================================================================
-- Ayodhya Police Leave Management System
-- Official Designation-Based Seed Script (19 Thanas, Authority Seats & Routing)
-- Idempotent: safe to run multiple times without creating duplicates.
-- Strictly designation-based: NO personal officer names or mobile numbers.
-- =============================================================================

-- =============================================================================
-- 1. INSERT 19 ACTIVE POLICE STATIONS (THANA)
-- =============================================================================

WITH seed_units(name_en, name_hi) AS (
  VALUES
    ('Kotwali Nagar', 'कोतवाली नगर'),
    ('Thana Cantt', 'थाना कैन्ट'),
    ('Mahila Thana', 'महिला थाना'),
    ('Kotwali Ayodhya', 'कोतवाली अयोध्या'),
    ('Ramjanmabhoomi', 'रामजन्मभूमि'),
    ('Poorakalandar', 'पूराकलन्दर'),
    ('Kotwali Bikapur', 'कोतवाली बीकापुर'),
    ('Tarun', 'तारून'),
    ('Haiderganj', 'हैदरगंज'),
    ('Inayatnagar', 'इनायतनगर'),
    ('Khandasa', 'खण्डासा'),
    ('Kumarganj', 'कुमारगंज'),
    ('Raunahi', 'रौनाही'),
    ('Gosainganj', 'गोसाईगंज'),
    ('Maharajganj', 'महराजगंज'),
    ('Rudauli', 'रुदौली'),
    ('Mawai', 'मवई'),
    ('Baba Bazar', 'बाबा बाजार'),
    ('Patranga', 'पटरंगा')
)
INSERT INTO public.units (name_en, name_hi, unit_type, is_active)
SELECT s.name_en, s.name_hi, 'THANA', true
FROM seed_units s
WHERE NOT EXISTS (
  SELECT 1
  FROM public.units u
  WHERE lower(trim(u.name_en)) = lower(trim(s.name_en))
);

-- =============================================================================
-- 2. INSERT DESIGNATION-BASED AUTHORITY SEATS (NO PERSONAL NAMES OR MOBILES)
-- =============================================================================

INSERT INTO public.seats (
  seat_code,
  title_en,
  title_hi,
  authority_level,
  current_officer_name,
  current_officer_mobile,
  user_id
)
VALUES
  -- Level 4 (SSP)
  ('SSP_AYODHYA', 'SSP Ayodhya', 'वरिष्ठ पुलिस अधीक्षक अयोध्या', 4, NULL, NULL, NULL),

  -- Level 3 (Addl. SP)
  ('ASP_CITY', 'Addl. SP City', 'अपर पुलिस अधीक्षक नगर', 3, NULL, NULL, NULL),
  ('ASP_RURAL', 'Addl. SP Rural', 'अपर पुलिस अधीक्षक ग्रामीण', 3, NULL, NULL, NULL),
  ('ASP_SECURITY', 'Addl. SP Security', 'अपर पुलिस अधीक्षक सुरक्षा', 3, NULL, NULL, NULL),
  ('ASP_TRAFFIC', 'Addl. SP Protocol & Traffic', 'अपर पुलिस अधीक्षक यातायात', 3, NULL, NULL, NULL),

  -- Level 2 (CO)
  ('CO_CITY', 'CO City', 'क्षेत्राधिकारी नगर', 2, NULL, NULL, NULL),
  ('CO_AYODHYA', 'CO Ayodhya', 'क्षेत्राधिकारी अयोध्या', 2, NULL, NULL, NULL),
  ('CO_BIKAPUR', 'CO Bikapur', 'क्षेत्राधिकारी बीकापुर', 2, NULL, NULL, NULL),
  ('CO_MILKIPUR', 'CO Milkipur', 'क्षेत्राधिकारी मिल्कीपुर', 2, NULL, NULL, NULL),
  ('CO_SADAR', 'CO Sadar', 'क्षेत्राधिकारी सदर', 2, NULL, NULL, NULL),
  ('CO_RUDAULI', 'CO Rudauli', 'क्षेत्राधिकारी रुदौली', 2, NULL, NULL, NULL),

  -- Level 1 (19 SHO Seats)
  ('SHO_KOTWALI_NAGAR', 'SHO Kotwali Nagar', 'थानाध्यक्ष कोतवाली नगर', 1, NULL, NULL, NULL),
  ('SHO_CANTT', 'SHO Thana Cantt', 'थानाध्यक्ष थाना कैन्ट', 1, NULL, NULL, NULL),
  ('SHO_MAHILA_THANA', 'SHO Mahila Thana', 'थानाध्यक्ष महिला थाना', 1, NULL, NULL, NULL),
  ('SHO_KOTWALI_AYODHYA', 'SHO Kotwali Ayodhya', 'थानाध्यक्ष कोतवाली अयोध्या', 1, NULL, NULL, NULL),
  ('SHO_RAMJANMABHOOMI', 'SHO Ramjanmabhoomi', 'थानाध्यक्ष रामजन्मभूमि', 1, NULL, NULL, NULL),
  ('SHO_POORAKALANDAR', 'SHO Poorakalandar', 'थानाध्यक्ष पूराकलन्दर', 1, NULL, NULL, NULL),
  ('SHO_BIKAPUR', 'SHO Kotwali Bikapur', 'थानाध्यक्ष कोतवाली बीकापुर', 1, NULL, NULL, NULL),
  ('SHO_TARUN', 'SHO Tarun', 'थानाध्यक्ष तारून', 1, NULL, NULL, NULL),
  ('SHO_HAIDERGANJ', 'SHO Haiderganj', 'थानाध्यक्ष हैदरगंज', 1, NULL, NULL, NULL),
  ('SHO_INAYATNAGAR', 'SHO Inayatnagar', 'थानाध्यक्ष इनायतनगर', 1, NULL, NULL, NULL),
  ('SHO_KHANDASA', 'SHO Khandasa', 'थानाध्यक्ष खण्डासा', 1, NULL, NULL, NULL),
  ('SHO_KUMARGANJ', 'SHO Kumarganj', 'थानाध्यक्ष कुमारगंज', 1, NULL, NULL, NULL),
  ('SHO_RAUNAHI', 'SHO Raunahi', 'थानाध्यक्ष रौनाही', 1, NULL, NULL, NULL),
  ('SHO_GOSAINGANJ', 'SHO Gosainganj', 'थानाध्यक्ष गोसाईगंज', 1, NULL, NULL, NULL),
  ('SHO_MAHARAJGANJ', 'SHO Maharajganj', 'थानाध्यक्ष महराजगंज', 1, NULL, NULL, NULL),
  ('SHO_RUDAULI', 'SHO Rudauli', 'थानाध्यक्ष रुदौली', 1, NULL, NULL, NULL),
  ('SHO_MAWAI', 'SHO Mawai', 'थानाध्यक्ष मवई', 1, NULL, NULL, NULL),
  ('SHO_BABA_BAZAR', 'SHO Baba Bazar', 'थानाध्यक्ष बाबा बाजार', 1, NULL, NULL, NULL),
  ('SHO_PATRANGA', 'SHO Patranga', 'थानाध्यक्ष पटरंगा', 1, NULL, NULL, NULL)
ON CONFLICT (seat_code) DO NOTHING;

-- =============================================================================
-- 3. INSERT COMPLETE ROUTING MATRIX FOR ALL 19 THANAS
-- =============================================================================

WITH routing_map(unit_name_en, l1_code, l2_code, l3_code, l4_code) AS (
  VALUES
    -- City Circle + ASP City
    ('Kotwali Nagar', 'SHO_KOTWALI_NAGAR', 'CO_CITY', 'ASP_CITY', 'SSP_AYODHYA'),
    ('Thana Cantt', 'SHO_CANTT', 'CO_CITY', 'ASP_CITY', 'SSP_AYODHYA'),
    ('Mahila Thana', 'SHO_MAHILA_THANA', 'CO_CITY', 'ASP_CITY', 'SSP_AYODHYA'),

    -- Ayodhya Circle + ASP City
    ('Kotwali Ayodhya', 'SHO_KOTWALI_AYODHYA', 'CO_AYODHYA', 'ASP_CITY', 'SSP_AYODHYA'),
    ('Ramjanmabhoomi', 'SHO_RAMJANMABHOOMI', 'CO_AYODHYA', 'ASP_CITY', 'SSP_AYODHYA'),
    ('Poorakalandar', 'SHO_POORAKALANDAR', 'CO_AYODHYA', 'ASP_CITY', 'SSP_AYODHYA'),

    -- Bikapur Circle + ASP Rural
    ('Kotwali Bikapur', 'SHO_BIKAPUR', 'CO_BIKAPUR', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Tarun', 'SHO_TARUN', 'CO_BIKAPUR', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Haiderganj', 'SHO_HAIDERGANJ', 'CO_BIKAPUR', 'ASP_RURAL', 'SSP_AYODHYA'),

    -- Milkipur Circle + ASP Rural
    ('Inayatnagar', 'SHO_INAYATNAGAR', 'CO_MILKIPUR', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Khandasa', 'SHO_KHANDASA', 'CO_MILKIPUR', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Kumarganj', 'SHO_KUMARGANJ', 'CO_MILKIPUR', 'ASP_RURAL', 'SSP_AYODHYA'),

    -- Sadar Circle + ASP Rural
    ('Raunahi', 'SHO_RAUNAHI', 'CO_SADAR', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Gosainganj', 'SHO_GOSAINGANJ', 'CO_SADAR', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Maharajganj', 'SHO_MAHARAJGANJ', 'CO_SADAR', 'ASP_RURAL', 'SSP_AYODHYA'),

    -- Rudauli Circle + ASP Rural
    ('Rudauli', 'SHO_RUDAULI', 'CO_RUDAULI', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Mawai', 'SHO_MAWAI', 'CO_RUDAULI', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Baba Bazar', 'SHO_BABA_BAZAR', 'CO_RUDAULI', 'ASP_RURAL', 'SSP_AYODHYA'),
    ('Patranga', 'SHO_PATRANGA', 'CO_RUDAULI', 'ASP_RURAL', 'SSP_AYODHYA')
)
INSERT INTO public.routing_matrix (
  unit_id,
  level_1_seat_id,
  level_2_seat_id,
  level_3_seat_id,
  level_4_seat_id
)
SELECT
  u.id,
  s1.id,
  s2.id,
  s3.id,
  s4.id
FROM routing_map m
JOIN public.units u ON lower(trim(u.name_en)) = lower(trim(m.unit_name_en))
JOIN public.seats s1 ON s1.seat_code = m.l1_code
JOIN public.seats s2 ON s2.seat_code = m.l2_code
JOIN public.seats s3 ON s3.seat_code = m.l3_code
JOIN public.seats s4 ON s4.seat_code = m.l4_code
ON CONFLICT (unit_id) DO NOTHING;
