-- =============================================================================
-- Ayodhya Police Leave Management System
-- Official Offices, Major Wings & SSP Office Branches/Cells Seed Script
-- Idempotent: safe to run multiple times without duplicating existing Thanas.
-- Strictly designation/unit-based: NO personal officer names.
-- =============================================================================

-- =============================================================================
-- 1. ADDITIONAL / SPECIALIZED POLICE STATIONS (unit_type = 'THANA')
-- =============================================================================

-- Standardize legacy English names if present (preserving existing profile FKs)
UPDATE public.units
SET name_en = 'Thana Cyber Crime',
    name_hi = 'थाना साइबर क्राइम',
    is_active = true
WHERE lower(trim(name_en)) = 'cyber crime thana'
  AND NOT EXISTS (
    SELECT 1 FROM public.units u WHERE lower(trim(u.name_en)) = 'thana cyber crime'
  );

UPDATE public.units
SET name_en = 'Thana AHTU',
    name_hi = 'थाना एएचटी',
    is_active = true
WHERE lower(trim(name_en)) IN ('anti human trafficking thana', 'thana anti-human trafficking')
  AND NOT EXISTS (
    SELECT 1 FROM public.units u WHERE lower(trim(u.name_en)) = 'thana ahtu'
  );

WITH remaining_thanas(name_en, name_hi) AS (
  VALUES
    ('Thana Cyber Crime', 'थाना साइबर क्राइम'),
    ('Thana AHTU', 'थाना एएचटी')
)
INSERT INTO public.units (name_en, name_hi, unit_type, is_active)
SELECT s.name_en, s.name_hi, 'THANA', true
FROM remaining_thanas s
WHERE NOT EXISTS (
  SELECT 1
  FROM public.units u
  WHERE lower(trim(u.name_en)) = lower(trim(s.name_en))
);

-- =============================================================================
-- 2. RESERVE POLICE LINE (unit_type = 'POLICE_LINE')
-- =============================================================================
INSERT INTO public.units (name_en, name_hi, unit_type, is_active)
SELECT 'Reserve Police Lines', 'रिजर्व पुलिस लाइन', 'POLICE_LINE', true
WHERE NOT EXISTS (
  SELECT 1 FROM public.units u WHERE lower(trim(u.name_en)) = 'reserve police lines'
);

-- =============================================================================
-- 3. SPECIALIZED WINGS (unit_type = 'WING')
--    Traffic Police, UP-112 / PRV, Radio / Control Room, Fire Service
-- =============================================================================
WITH seed_wings(name_en, name_hi) AS (
  VALUES
    ('Traffic Police', 'यातायात पुलिस'),
    ('UP-112 / PRV', 'यूपी-112'),
    ('Police Control Room / Radio', 'पुलिस कंट्रोल रूम / रेडियो'),
    ('Fire Service', 'फायर सर्विस / अग्निशमन')
)
INSERT INTO public.units (name_en, name_hi, unit_type, is_active)
SELECT s.name_en, s.name_hi, 'WING', true
FROM seed_wings s
WHERE NOT EXISTS (
  SELECT 1
  FROM public.units u
  WHERE lower(trim(u.name_en)) = lower(trim(s.name_en))
);

-- =============================================================================
-- 4. CO & ADDL. SP PESHI (unit_type = 'PESHI')
-- =============================================================================
WITH seed_peshi(name_en, name_hi) AS (
  VALUES
    ('Addl. SP City Office', 'कार्यालय अपर पुलिस अधीक्षक नगर'),
    ('Addl. SP Rural Office', 'कार्यालय अपर पुलिस अधीक्षक ग्रामीण'),
    ('Addl. SP Security Office', 'कार्यालय अपर पुलिस अधीक्षक सुरक्षा'),
    ('Addl. SP Protocol & VVIP Cell', 'कार्यालय अ०पु०अ० प्रोटोकाल / वीवीआईपी सेल'),
    ('CO City Office', 'कार्यालय क्षेत्राधिकारी नगर'),
    ('CO Ayodhya Office', 'कार्यालय क्षेत्राधिकारी अयोध्या'),
    ('CO Bikapur Office', 'कार्यालय क्षेत्राधिकारी बीकापुर'),
    ('CO Milkipur Office', 'कार्यालय क्षेत्राधिकारी मिल्कीपुर'),
    ('CO Sadar Office', 'कार्यालय क्षेत्राधिकारी सदर'),
    ('CO Rudauli Office', 'कार्यालय क्षेत्राधिकारी रूदौली'),
    ('CO Traffic Office', 'कार्यालय क्षेत्राधिकारी यातायात'),
    ('CO Lines Office', 'कार्यालय क्षेत्राधिकारी लाइंस'),
    ('CO Parisar Office', 'कार्यालय क्षेत्राधिकारी परिसर'),
    ('CO Office', 'कार्यालय क्षेत्राधिकारी कार्यालय')
)
INSERT INTO public.units (name_en, name_hi, unit_type, is_active)
SELECT s.name_en, s.name_hi, 'PESHI', true
FROM seed_peshi s
WHERE NOT EXISTS (
  SELECT 1
  FROM public.units u
  WHERE lower(trim(u.name_en)) = lower(trim(s.name_en))
);

-- =============================================================================
-- 5. OFFICES, BRANCHES & SPECIALIZED CELLS (unit_type = 'OFFICE')
-- =============================================================================
WITH seed_offices(name_en, name_hi) AS (
  VALUES
    ('Yellow Zone', 'यलो जोन'),
    ('RJB Parisar Suraksha', 'रामजन्मभूमि परिसर सुरक्षा'),
    ('SSP Peshi Kala', 'पेशी कला व०पु०अ०'),
    ('SSP Reader Office', 'वाचक व०पु०अ०'),
    ('PRO Cell', 'पी०आर०ओ० सेल'),
    ('IGRS Cell', 'आईजीआरएस सेल'),
    ('CM Dashboard Cell', 'सीएम डैशबोर्ड सेल'),
    ('Field Unit', 'फील्ड यूनिट'),
    ('Fingerprint Unit', 'अंगुलि चिन्ह इकाई'),
    ('Prosecution Office', 'अभियोजन कार्यालय'),
    ('Court Summon Cell', 'न्यायालय सम्मन सेल'),
    ('Jal Police Chauki', 'जल पुलिस चौकी'),
    ('Darshan Cell', 'दर्शन सेल'),
    ('LIU', 'स्थानीय अभिसूचना इकाई'),
    ('Mahila Prakoshth / Help Desk', 'महिला प्रकोष्ठ / हेल्प डेस्क'),
    ('District Training Unit / RTC / JTC', 'जिला प्रशिक्षण इकाई'),
    ('Head Clerk Office', 'प्रधान लिपिक कार्यालय'),
    ('SWAT / SOG Team', 'स्वाट / एसओजी टीम'),
    ('Confidential Office', 'गोपनीय कार्यालय'),
    ('Monitoring Cell', 'मॉनीटरिंग सेल'),
    ('Surveillance Cell', 'सर्विलांस सेल'),
    ('Special Inquiry Cell', 'विशेष जांच प्रकोष्ठ'),
    ('Airport Security', 'एयरपोर्ट सुरक्षा'),
    ('Legal Cell', 'विधि प्रकोष्ठ'),
    ('MT / Transport Branch', 'परिवहन / एमटी शाखा'),
    ('DCRB', 'डीसीआरबी'),
    ('Crime Branch', 'अपराध शाखा'),
    ('Complaint Cell', 'शिकायत प्रकोष्ठ'),
    ('Cyber Cell', 'साइबर सेल'),
    ('Accounts Branch', 'आंकिक शाखा'),
    ('Human Rights Cell', 'मानवाधिकार सेल'),
    ('Social Media Cell', 'सोशल मीडिया सेल'),
    ('CCTNS Office', 'सीसीटीएनएस कार्यालय'),
    ('Drone Cell', 'ड्रोन सेल'),
    ('RTI / Jansuchna Cell', 'जनसूचना सेल'),
    ('Smart Cell', 'स्मार्ट सेल'),
    ('SDM Court Duty', 'एसडीएम न्यायालय ड्यूटी'),
    ('Sadar Malkhana', 'सदर मालखाना'),
    ('Interpol Cell', 'इण्टरपोल सेल'),
    ('Passport Cell', 'पासपोर्ट सेल'),
    ('Operation Drishti / Trinetra Cell', 'ऑपरेशन दृष्टि / त्रिनेत्र सेल'),
    ('Narcotics Cell', 'नारकोटिक्स सेल'),
    ('MAC Cell', 'मैक सेल'),
    ('Dog Squad', 'डॉग स्क्वायड')
)
INSERT INTO public.units (name_en, name_hi, unit_type, is_active)
SELECT s.name_en, s.name_hi, 'OFFICE', true
FROM seed_offices s
WHERE NOT EXISTS (
  SELECT 1
  FROM public.units u
  WHERE lower(trim(u.name_en)) = lower(trim(s.name_en))
);
