-- BidCommand Phase 2 Seed Data
-- Enforces:
--   1. All 10 listed certificates start strictly UNVERIFIED until uploaded with number & expiry.
--   2. MSME category starts strictly UNCONFIRMED.
--   3. Make in India claimed = true for YD100, YA100, YW100, YM100 and false for YT100 Tablet.
--   4. Product technical specs start as DRAFT until Product/Pre-sales confirms datasheets.

insert into public.company_compliance_profile (
  profile_key,
  company_name,
  brand_name,
  msme_category,
  msme_verified,
  turnover_verified,
  mii_declaration_verified
)
values (
  'yurapc_default',
  'Yuratech Global Private Limited',
  'YURAPC',
  'UNCONFIRMED',
  false,
  false,
  false
)
on conflict (profile_key) do nothing;

insert into public.products (
  model_code,
  family_name,
  category,
  form_factor,
  cpu_platform,
  make_in_india_claimed,
  local_content_verified,
  specs_json,
  spec_status
)
values
  ('YD100-TWR-INTEL', 'YD100 Desktop', 'Desktop Computers', 'Tower', 'Intel', true, false, '{"notes":"Confirm Intel CPU generations, RAM slots, PCIe, and ports from datasheet."}'::jsonb, 'DRAFT'),
  ('YD100-TWR-AMD', 'YD100 Desktop', 'Desktop Computers', 'Tower', 'AMD', true, false, '{"notes":"Confirm AMD Ryzen / PRO variants, RAM slots, and ports from datasheet."}'::jsonb, 'DRAFT'),
  ('YD100-SFF-INTEL', 'YD100 Desktop', 'Desktop Computers', 'SFF', 'Intel', true, false, '{"notes":"Confirm Small Form Factor chassis dimensions, PSU wattage, and Intel specs."}'::jsonb, 'DRAFT'),
  ('YD100-SFF-AMD', 'YD100 Desktop', 'Desktop Computers', 'SFF', 'AMD', true, false, '{"notes":"Confirm Small Form Factor AMD specs and TPM/security details."}'::jsonb, 'DRAFT'),
  ('YD100-TNY-INTEL', 'YD100 Desktop', 'Desktop Computers', 'Tiny', 'Intel', true, false, '{"notes":"Confirm Tiny 1L volume, VESA mount, and Intel CPU specs."}'::jsonb, 'DRAFT'),
  ('YD100-TNY-AMD', 'YD100 Desktop', 'Desktop Computers', 'Tiny', 'AMD', true, false, '{"notes":"Confirm Tiny 1L volume and AMD CPU specs."}'::jsonb, 'DRAFT'),
  ('YA100', 'YA100 All-in-One', 'All-in-One PC', 'All-in-One', 'Intel / AMD', true, false, '{"notes":"Confirm panel size, integrated webcam, speaker, and CPU options."}'::jsonb, 'DRAFT'),
  ('YW100', 'YW100 Workstation', 'Workstations', 'Workstation', 'Intel / AMD', true, false, '{"notes":"Confirm ECC memory, discrete GPU options, ISV certs, and PSU capacity."}'::jsonb, 'DRAFT'),
  ('YM100', 'YM100 Monitor', 'Monitors', 'Monitor', 'Display', true, false, '{"notes":"Confirm panel sizes (21.5 / 24 / 27), panel type, HDMI/DP/VGA, brightness."}'::jsonb, 'DRAFT'),
  ('YT100', 'YT100 Tablet', 'Tablets', 'Tablet', 'Tablet', false, false, '{"notes":"Website does NOT claim Make in India for YT100 Tablet. Confirm processor, RAM/storage, battery, and SIM/Wi-Fi."}'::jsonb, 'DRAFT')
on conflict (model_code) do nothing;

insert into public.certificates (
  cert_code,
  cert_name,
  scope_note,
  verification_status
)
values
  ('ISO_9001', 'ISO 9001 (Quality Management)', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('ISO_14001', 'ISO 14001 (Environmental Management)', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('ISO_20000_1', 'ISO 20000-1 (IT Service Management)', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('ISO_27001', 'ISO 27001 (Information Security)', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('ISO_45001', 'ISO 45001 (Occupational Health & Safety)', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('BIS', 'BIS CRS Registration', 'Listed on yurapc.com — UNVERIFIED until registration PDF, R-number & expiry are uploaded.', 'UNVERIFIED'),
  ('CE', 'CE Conformity', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('ROHS', 'RoHS Compliance', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('UL', 'UL Safety Certification', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED'),
  ('BEE', 'BEE Star Rating', 'Listed on yurapc.com — UNVERIFIED until certificate PDF, number & expiry are uploaded.', 'UNVERIFIED')
on conflict (cert_code) do nothing;
