-- =============================================================================
-- BidCommand Complete Setup SQL: Phases 2, 3, and 4 (Schema + Sample Seeds)
-- Safe & Idempotent: Run this entire script ONCE in Supabase SQL Editor.
-- Company: Yuratech Global Private Limited (YURAPC)
-- =============================================================================

-- >>>>> PHASE 2 SCHEMA (supabase/migrations/202612250002_phase2_qualify.sql) <<<<<
-- BidCommand Phase 2 (Qualify) Schema
-- Covers Step 2.1 (Catalogue & Vault) through Step 2.4 (Extraction, Rules, Restrictive Clauses, Clarifications).
-- Enforces:
--   1. Every certificate starts UNVERIFIED and CANNOT be marked VERIFIED without number, expiry date, and file path.
--   2. MSME category defaults to UNCONFIRMED.
--   3. Missing/unclear eligibility rule outcome is locked to 'FIX' (never 'GO').
--   4. Every AI extraction requires source doc, page number, quote snippet, and confidence score.
--   5. Strict internal-only RLS on all Phase 2 tables (SI partners & anon blocked).

-- ---------------------------------------------------------------------------
-- 1. Company Compliance Profile (MSME & Turnover)
-- ---------------------------------------------------------------------------

create table if not exists public.company_compliance_profile (
  id bigint generated always as identity primary key,
  profile_key text not null unique default 'yurapc_default',
  company_name text not null default 'Yuratech Global Private Limited',
  brand_name text not null default 'YURAPC',
  msme_category text not null default 'UNCONFIRMED' check (
    msme_category in ('UNCONFIRMED', 'Micro', 'Small', 'Medium', 'Not Applicable')
  ),
  udyam_number text,
  udyam_document_path text,
  msme_verified boolean not null default false,
  annual_turnover_fy1_inr numeric(14,2) check (annual_turnover_fy1_inr is null or annual_turnover_fy1_inr >= 0),
  annual_turnover_fy2_inr numeric(14,2) check (annual_turnover_fy2_inr is null or annual_turnover_fy2_inr >= 0),
  annual_turnover_fy3_inr numeric(14,2) check (annual_turnover_fy3_inr is null or annual_turnover_fy3_inr >= 0),
  turnover_verified boolean not null default false,
  mii_declaration_verified boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. YURAPC Product Catalogue
-- ---------------------------------------------------------------------------

create table if not exists public.products (
  id bigint generated always as identity primary key,
  model_code text not null unique,
  family_name text not null,
  category text not null,
  form_factor text,
  cpu_platform text,
  make_in_india_claimed boolean not null default false,
  local_content_percent numeric(5,2) check (local_content_percent is null or (local_content_percent >= 0 and local_content_percent <= 100)),
  local_content_verified boolean not null default false,
  specs_json jsonb not null default '{}'::jsonb,
  spec_status text not null default 'DRAFT' check (spec_status in ('DRAFT', 'VERIFIED')),
  spec_sheet_path text,
  is_active boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists products_family_active_idx on public.products (family_name, is_active);
create index if not exists products_specs_gin_idx on public.products using gin (specs_json jsonb_path_ops);

-- ---------------------------------------------------------------------------
-- 3. Document & Certificate Vault
-- ---------------------------------------------------------------------------

create table if not exists public.certificates (
  id bigint generated always as identity primary key,
  cert_code text not null unique,
  cert_name text not null,
  scope_note text,
  verification_status text not null default 'UNVERIFIED' check (
    verification_status in ('UNVERIFIED', 'VERIFIED', 'EXPIRED')
  ),
  certificate_number text,
  issuing_body text,
  issued_at timestamptz,
  expires_at timestamptz,
  document_file_name text,
  document_storage_path text,
  document_sha256 text,
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  -- Guardrail: Cannot mark VERIFIED without number, expiry date, and uploaded document
  constraint certificates_verified_requires_proof check (
    verification_status <> 'VERIFIED'
    or (
      certificate_number is not null
      and length(trim(certificate_number)) > 0
      and expires_at is not null
      and document_storage_path is not null
      and length(trim(document_storage_path)) > 0
    )
  )
);

create index if not exists certificates_status_expiry_idx
  on public.certificates (verification_status, expires_at);

-- ---------------------------------------------------------------------------
-- 4. Editable Eligibility Rules (Missing/Unclear = FIX)
-- ---------------------------------------------------------------------------

create table if not exists public.eligibility_rules (
  id bigint generated always as identity primary key,
  rule_key text not null unique,
  rule_name text not null,
  rule_category text not null check (
    rule_category in ('certification', 'msme', 'mii', 'turnover', 'experience', 'oem_auth', 'delivery', 'emd', 'restrictive')
  ),
  description text not null,
  rule_config jsonb not null default '{}'::jsonb,
  -- Hard guardrail: missing or unclear data ALWAYS returns FIX, never GO
  missing_data_outcome text not null default 'FIX' check (missing_data_outcome = 'FIX'),
  is_active boolean not null default true,
  version_number integer not null default 1 check (version_number >= 1),
  approved_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. AI-Extracted Bid Requirements (Source Doc + Page + Snippet + Confidence)
-- ---------------------------------------------------------------------------

create table if not exists public.tender_extractions (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  source_document_id bigint references public.tender_documents(id) on delete set null,
  source_file_name text not null,
  field_key text not null,
  field_label text not null,
  extracted_value_text text,
  extracted_payload jsonb not null default '{}'::jsonb,
  page_number integer not null check (page_number >= 1),
  source_snippet text not null check (length(trim(source_snippet)) > 0),
  confidence_score numeric(5,2) not null check (confidence_score >= 0 and confidence_score <= 100),
  ocr_tool_used text not null,
  llm_provider_used text not null,
  human_verified boolean not null default false,
  verified_by uuid references auth.users(id) on delete set null,
  embedding extensions.vector(768),
  created_at timestamptz not null default now()
);

create index if not exists tender_extractions_tender_id_idx on public.tender_extractions (tender_id, field_key);
create index if not exists tender_extractions_doc_id_idx on public.tender_extractions (source_document_id);
create index if not exists tender_extractions_payload_gin_idx on public.tender_extractions using gin (extracted_payload jsonb_path_ops);

-- ---------------------------------------------------------------------------
-- 6. GO / FIX / NO-GO Matrix, Restrictive Clauses & Buyer Clarifications
-- ---------------------------------------------------------------------------

create table if not exists public.qualification_matrix_items (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  extraction_id bigint references public.tender_extractions(id) on delete set null,
  rule_id bigint references public.eligibility_rules(id) on delete set null,
  clause_title text not null,
  clause_text text not null,
  outcome text not null check (outcome in ('GO', 'FIX', 'NO_GO')),
  outcome_reason text not null,
  best_product_id bigint references public.products(id) on delete set null,
  spec_shortfalls jsonb not null default '[]'::jsonb,
  owner_id uuid references auth.users(id) on delete set null,
  due_at timestamptz,
  resolution_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists qual_matrix_tender_outcome_idx on public.qualification_matrix_items (tender_id, outcome);
create index if not exists qual_matrix_owner_idx on public.qualification_matrix_items (owner_id);

create table if not exists public.restrictive_clauses_and_representations (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  extraction_id bigint references public.tender_extractions(id) on delete set null,
  clause_category text not null check (
    clause_category in ('state_registration', 'local_office', 'brand_specific', 'tailored_spec', 'unfair_turnover', 'other')
  ),
  clause_quote text not null,
  risk_reason text not null,
  draft_representation_text text not null,
  review_status text not null default 'DRAFT' check (review_status in ('DRAFT', 'HUMAN_APPROVED', 'SUBMITTED', 'DISMISSED')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists restrictive_clauses_tender_idx on public.restrictive_clauses_and_representations (tender_id);

create table if not exists public.buyer_clarifications (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  question_summary text not null,
  request_detail text not null,
  urgency text not null default 'urgent' check (urgency in ('normal', 'urgent', 'critical')),
  response_due_at timestamptz not null,
  status text not null default 'OPEN' check (status in ('OPEN', 'DRAFTED', 'SUBMITTED', 'CLOSED')),
  owner_id uuid references auth.users(id) on delete set null,
  response_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists buyer_clarifications_tender_status_idx on public.buyer_clarifications (tender_id, status, response_due_at);

-- ---------------------------------------------------------------------------
-- 7. Row-Level Security (Strictly Internal YURAPC Roles Only)
-- ---------------------------------------------------------------------------

alter table public.company_compliance_profile enable row level security;
alter table public.company_compliance_profile force row level security;
alter table public.products enable row level security;
alter table public.certificates enable row level security;
alter table public.certificates force row level security;
alter table public.eligibility_rules enable row level security;
alter table public.tender_extractions enable row level security;
alter table public.qualification_matrix_items enable row level security;
alter table public.restrictive_clauses_and_representations enable row level security;
alter table public.buyer_clarifications enable row level security;

drop policy if exists company_compliance_select_internal on public.company_compliance_profile;
drop policy if exists company_compliance_write_privileged on public.company_compliance_profile;
drop policy if exists company_compliance_insert_privileged on public.company_compliance_profile;
drop policy if exists company_compliance_update_privileged on public.company_compliance_profile;
drop policy if exists company_compliance_delete_privileged on public.company_compliance_profile;

create policy company_compliance_select_internal on public.company_compliance_profile
  for select to authenticated using ((select private.is_internal_user()));
create policy company_compliance_insert_privileged on public.company_compliance_profile
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'finance', 'bid_manager'));
create policy company_compliance_update_privileged on public.company_compliance_profile
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'finance', 'bid_manager'))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'finance', 'bid_manager'));
create policy company_compliance_delete_privileged on public.company_compliance_profile
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

drop policy if exists products_select_internal on public.products;
drop policy if exists products_write_product_team on public.products;
drop policy if exists products_insert_product_team on public.products;
drop policy if exists products_update_product_team on public.products;
drop policy if exists products_delete_product_team on public.products;

create policy products_select_internal on public.products
  for select to authenticated using ((select private.is_internal_user()));
create policy products_insert_product_team on public.products
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'product_presales', 'bid_manager', 'leadership'));
create policy products_update_product_team on public.products
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'product_presales', 'bid_manager', 'leadership'))
  with check ((select private.current_user_role()) in ('admin', 'product_presales', 'bid_manager', 'leadership'));
create policy products_delete_product_team on public.products
  for delete to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership'));

drop policy if exists certificates_select_internal on public.certificates;
drop policy if exists certificates_write_privileged on public.certificates;
drop policy if exists certificates_insert_privileged on public.certificates;
drop policy if exists certificates_update_privileged on public.certificates;
drop policy if exists certificates_delete_privileged on public.certificates;

create policy certificates_select_internal on public.certificates
  for select to authenticated using ((select private.is_internal_user()));
create policy certificates_insert_privileged on public.certificates
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'bid_manager', 'finance', 'leadership'));
create policy certificates_update_privileged on public.certificates
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'bid_manager', 'finance', 'leadership'))
  with check ((select private.current_user_role()) in ('admin', 'bid_manager', 'finance', 'leadership'));
create policy certificates_delete_privileged on public.certificates
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

drop policy if exists eligibility_rules_select_internal on public.eligibility_rules;
drop policy if exists eligibility_rules_write_privileged on public.eligibility_rules;
drop policy if exists eligibility_rules_insert_privileged on public.eligibility_rules;
drop policy if exists eligibility_rules_update_privileged on public.eligibility_rules;
drop policy if exists eligibility_rules_delete_privileged on public.eligibility_rules;

create policy eligibility_rules_select_internal on public.eligibility_rules
  for select to authenticated using ((select private.is_internal_user()));
create policy eligibility_rules_insert_privileged on public.eligibility_rules
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'bid_manager', 'leadership'));
create policy eligibility_rules_update_privileged on public.eligibility_rules
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'bid_manager', 'leadership'))
  with check ((select private.current_user_role()) in ('admin', 'bid_manager', 'leadership'));
create policy eligibility_rules_delete_privileged on public.eligibility_rules
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

drop policy if exists tender_extractions_internal on public.tender_extractions;
create policy tender_extractions_internal on public.tender_extractions
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.is_internal_user()));

drop policy if exists qualification_matrix_internal on public.qualification_matrix_items;
create policy qualification_matrix_internal on public.qualification_matrix_items
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.is_internal_user()));

drop policy if exists restrictive_clauses_internal on public.restrictive_clauses_and_representations;
create policy restrictive_clauses_internal on public.restrictive_clauses_and_representations
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.is_internal_user()));

drop policy if exists buyer_clarifications_internal on public.buyer_clarifications;
create policy buyer_clarifications_internal on public.buyer_clarifications
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.is_internal_user()));

-- >>>>> PHASE 2 SAMPLE SEED (supabase/seed_phase2_catalogue.sql) <<<<<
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

-- Editable Eligibility Rules (Rule #4: missing_data_outcome strictly locked to FIX)
insert into public.eligibility_rules (
  rule_key,
  rule_name,
  rule_category,
  description,
  rule_config,
  missing_data_outcome,
  is_active,
  version_number
)
values
  ('rule_certificates_verified', 'Mandatory Certificates Verified & Unexpired', 'certification', 'Any certificate requested in the bid (ISO 9001/14001/20000-1/27001/45001, BIS, CE, RoHS, UL, BEE) must have a verified PDF copy, number, and expiry date beyond buffer days.', '{"minValidityBufferDays": 30, "missingOrUnverifiedOutcome": "FIX"}'::jsonb, 'FIX', true, 1),
  ('rule_msme_preference', 'MSME / Udyam Status Verification', 'msme', 'MSE purchase preference or exemption claims require confirmed Micro/Small status with Udyam registration.', '{"eligibleCategories": ["Micro", "Small"], "requireUdyamNumber": true}'::jsonb, 'FIX', true, 1),
  ('rule_mii_local_content', 'Make in India (MII) Class & Local Content', 'mii', 'Class-I (>=50% local content) or Class-II (>=20%) tenders must match a YURAPC MII-eligible model with verified declaration. YT100 Tablet does NOT claim Make in India.', '{"defaultClassOneMinPercent": 50, "defaultClassTwoMinPercent": 20}'::jsonb, 'FIX', true, 1),
  ('rule_annual_turnover', 'Minimum Average Annual Turnover (3 FY)', 'turnover', 'Checks bidder average annual turnover over 3 FY against tender threshold. Unverified financial turnover returns FIX.', '{"allowMseRelaxationWhenEligible": true}'::jsonb, 'FIX', true, 1),
  ('rule_past_performance', 'Past Performance & Govt Supply Experience', 'experience', 'Checks prior Government/PSU supply order copies or CRAC certificates matching tender percentage.', '{"requireCracOrPoUpload": true}'::jsonb, 'FIX', true, 1),
  ('rule_emd_exemption', 'EMD Payment or MSE Exemption Readiness', 'emd', 'Confirms whether Bid Security / EMD can be exempted via Udyam MSE or needs Finance payment clearance.', '{"requireFinanceSignoffIfNonExempt": true}'::jsonb, 'FIX', true, 1),
  ('rule_oem_authorisation', 'OEM Authorisation (MAF) Check', 'oem_auth', 'YURAPC is the direct OEM for YD100, YA100, YW100, YM100. Requires tender-specific MAF draft or OEM self-declaration.', '{"selfDeclarationSupportedForOem": true}'::jsonb, 'FIX', true, 1),
  ('rule_delivery_days', 'Delivery Timeline Feasibility', 'delivery', 'Flags unusually tight delivery windows below threshold days for Factory/Operations sign-off.', '{"minComfortableDeliveryDays": 21}'::jsonb, 'FIX', true, 1),
  ('rule_restrictive_atc', 'State Registration / Local Office / Restrictive Clauses', 'restrictive', 'Detects local service centre, state-specific registration, or brand-tailored ATC terms requiring Pre-Bid Representation.', '{"autoFlagForRepresentation": true}'::jsonb, 'FIX', true, 1)
on conflict (rule_key) do nothing;

-- >>>>> PHASE 3 SCHEMA (supabase/migrations/202612250003_phase3_prepare_price.sql) <<<<<
-- BidCommand Phase 3 (Prepare & Price) Schema
-- Covers:
--   Step 3.1: Bid Preparation Workspace, Checklist, Approvals, Two-Packet Price-Leak Blocker & ZIP Pack History
--   Step 3.2: Strict SI Partner Portal (deal registrations & MAF requests with zero price coordination)
--   Step 3.3: Leadership & Finance-ONLY Pricing Desk & L1 Benchmarks

-- ---------------------------------------------------------------------------
-- 1. Bid Preparation Workspace & Pack Exports (Step 3.1)
-- ---------------------------------------------------------------------------

create table if not exists public.bid_workspaces (
  id bigint generated always as identity primary key,
  tender_id bigint not null unique references public.tenders(id) on delete cascade,
  packet_mode text not null default 'two_packet' check (packet_mode in ('two_packet', 'single_packet')),
  matched_model_code text,
  portal_submission_status text not null default 'PREPARING' check (
    portal_submission_status in (
      'PREPARING',
      'READY_FOR_PACK',
      'PACK_GENERATED',
      'HANDED_OFF_FOR_MANUAL_PORTAL_SUBMISSION',
      'SUBMITTED_MANUALLY'
    )
  ),
  checklist_json jsonb not null default '[]'::jsonb,
  approvals_json jsonb not null default '{}'::jsonb,
  annexure_overrides_json jsonb not null default '{}'::jsonb,
  last_pack_sha256 text,
  last_price_leak_blocked boolean not null default false,
  manual_submitted_by_name text,
  manual_submitted_at timestamptz,
  portal_acknowledgement_ref text,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bid_workspaces_status_idx
  on public.bid_workspaces (portal_submission_status, updated_at desc);

create table if not exists public.bid_pack_exports (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  pack_type text not null check (pack_type in ('technical', 'combined')),
  price_leak_scan_passed boolean not null,
  blocked_reason text,
  file_name text not null,
  file_sha256 text,
  storage_path text,
  exported_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- Guardrail: Technical packet ZIP export CANNOT succeed if price-leak scan failed
  constraint bid_pack_exports_no_technical_leak check (
    pack_type <> 'technical' or price_leak_scan_passed = true or file_sha256 is null
  )
);

create index if not exists bid_pack_exports_tender_idx
  on public.bid_pack_exports (tender_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. SI Partner Deal Registrations & MAF Requests (Step 3.2)
-- Note: Zero pricing, margin, discount, or rival price columns exist on this table (Rule #5).
-- ---------------------------------------------------------------------------

create table if not exists public.si_deal_registrations (
  id bigint generated always as identity primary key,
  partner_id bigint not null references public.si_partners(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  portal_name text not null,
  bid_number text not null,
  tender_title text not null,
  buyer_name text not null,
  state_code text,
  model_code text not null,
  quantity integer not null check (quantity >= 1),
  closing_at timestamptz not null,
  deal_status text not null default 'REGISTERED' check (
    deal_status in ('REGISTERED', 'MAF_REQUESTED', 'MAF_APPROVED', 'DECLINED', 'EXPIRED')
  ),
  maf_sla_due_at timestamptz,
  maf_document_text text,
  internal_reviewer_notes text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  is_sample_data boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (partner_id, portal_name, bid_number)
);

create index if not exists si_deal_reg_partner_idx
  on public.si_deal_registrations (partner_id, deal_status, closing_at);
create index if not exists si_deal_reg_created_by_idx
  on public.si_deal_registrations (created_by);

-- ---------------------------------------------------------------------------
-- 3. Restricted Pricing Desk & Reference L1 Benchmarks (Step 3.3)
-- Strictly accessible ONLY to Leadership and Finance (Rule #5 / Stack Policy).
-- ---------------------------------------------------------------------------

create table if not exists public.pricing_desks (
  id bigint generated always as identity primary key,
  tender_id bigint not null unique references public.tenders(id) on delete cascade,
  model_code text not null,
  quantity integer not null default 1 check (quantity >= 1),
  base_bom_cost_inr numeric(14,2) not null default 0 check (base_bom_cost_inr >= 0),
  freight_logistics_inr numeric(14,2) not null default 0 check (freight_logistics_inr >= 0),
  installation_support_inr numeric(14,2) not null default 0 check (installation_support_inr >= 0),
  other_overheads_inr numeric(14,2) not null default 0 check (other_overheads_inr >= 0),
  landed_cost_per_unit_inr numeric(14,2) not null default 0 check (landed_cost_per_unit_inr >= 0),
  gst_percent numeric(5,2) not null default 18.00 check (gst_percent >= 0 and gst_percent <= 28),
  target_margin_percent numeric(5,2) not null default 12.00 check (target_margin_percent >= 0 and target_margin_percent <= 80),
  min_margin_floor_percent numeric(5,2) not null default 8.00 check (min_margin_floor_percent >= 0 and min_margin_floor_percent <= 50),
  quoted_ex_gst_unit_inr numeric(14,2) not null default 0 check (quoted_ex_gst_unit_inr >= 0),
  quoted_incl_gst_total_inr numeric(14,2) not null default 0 check (quoted_incl_gst_total_inr >= 0),
  ra_walkaway_floor_unit_inr numeric(14,2) not null default 0 check (ra_walkaway_floor_unit_inr >= 0),
  ra_decrement_percent numeric(5,2) not null default 0.50 check (ra_decrement_percent >= 0.1 and ra_decrement_percent <= 10),
  approved_by_finance uuid references auth.users(id) on delete set null,
  approved_by_leadership uuid references auth.users(id) on delete set null,
  notes text,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pricing_desks_tender_idx on public.pricing_desks (tender_id);

create table if not exists public.historical_l1_benchmarks (
  id bigint generated always as identity primary key,
  portal_name text not null,
  bid_reference text not null,
  buyer_name text not null,
  state_code text,
  model_family text not null,
  l1_unit_price_incl_gst_inr numeric(14,2) not null check (l1_unit_price_incl_gst_inr >= 0),
  l1_winner_name text not null,
  quantity integer check (quantity is null or quantity >= 1),
  awarded_date date,
  is_sample_data boolean not null default false,
  source_note text,
  created_at timestamptz not null default now()
);

create index if not exists historical_l1_family_idx
  on public.historical_l1_benchmarks (model_family, awarded_date desc);

-- ---------------------------------------------------------------------------
-- 4. Row-Level Security Policies (Database-Enforced Isolation & Pricing Locks)
-- ---------------------------------------------------------------------------

alter table public.bid_workspaces enable row level security;
alter table public.bid_pack_exports enable row level security;
alter table public.si_deal_registrations enable row level security;
alter table public.si_deal_registrations force row level security;
alter table public.pricing_desks enable row level security;
alter table public.pricing_desks force row level security;
alter table public.historical_l1_benchmarks enable row level security;
alter table public.historical_l1_benchmarks force row level security;

-- Bid workspaces & exports: internal YURAPC roles only (SI partners blocked)
drop policy if exists bid_workspaces_internal on public.bid_workspaces;
create policy bid_workspaces_internal on public.bid_workspaces
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive', 'product_presales', 'finance'));

drop policy if exists bid_pack_exports_internal on public.bid_pack_exports;
create policy bid_pack_exports_internal on public.bid_pack_exports
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'));

-- SI Deal Registrations: internal reads/reviews; SI Partner sees & inserts ONLY own partner_id!
drop policy if exists si_deals_select_scoped on public.si_deal_registrations;
create policy si_deals_select_scoped on public.si_deal_registrations
  for select to authenticated
  using (
    (select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive', 'product_presales')
    or (
      (select private.current_user_role()) = 'si_partner'
      and (select private.is_user_in_partner(partner_id))
    )
  );

drop policy if exists si_deals_insert_scoped on public.si_deal_registrations;
create policy si_deals_insert_scoped on public.si_deal_registrations
  for insert to authenticated
  with check (
    (
      (select private.current_user_role()) = 'si_partner'
      and (select private.is_user_in_partner(partner_id))
      and created_by = (select auth.uid())
    )
    or (select private.current_user_role()) in ('admin', 'bid_manager')
  );

drop policy if exists si_deals_update_internal_only on public.si_deal_registrations;
create policy si_deals_update_internal_only on public.si_deal_registrations
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'bid_manager', 'leadership'))
  with check ((select private.current_user_role()) in ('admin', 'bid_manager', 'leadership'));

drop policy if exists si_deals_delete_admin on public.si_deal_registrations;
create policy si_deals_delete_admin on public.si_deal_registrations
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- Pricing Desks & L1 Benchmarks: STRICTLY Leadership and Finance ONLY
drop policy if exists pricing_desks_leadership_finance_only on public.pricing_desks;
create policy pricing_desks_leadership_finance_only on public.pricing_desks
  for all to authenticated
  using ((select private.current_user_role()) in ('leadership', 'finance'))
  with check ((select private.current_user_role()) in ('leadership', 'finance'));

drop policy if exists l1_benchmarks_leadership_finance_only on public.historical_l1_benchmarks;
create policy l1_benchmarks_leadership_finance_only on public.historical_l1_benchmarks
  for all to authenticated
  using ((select private.current_user_role()) in ('leadership', 'finance'))
  with check ((select private.current_user_role()) in ('leadership', 'finance'));

-- >>>>> PHASE 3 SAMPLE SEED (supabase/seed_phase3_prepare.sql) <<<<<
-- BidCommand Phase 3 Sample Seed Data (100% Idempotent)
-- Note: Every entry below is explicitly marked [SAMPLE DATA] and is_sample_data = true.
-- Zero real tenders, partner records, or market prices are invented here.

insert into public.si_partners (company_name, gstin, city, state_code, status)
select v.company_name, v.gstin, v.city, v.state_code, v.status
from (
  values
    ('[SAMPLE DATA] Sahyadri IT Integrators Pvt Ltd', '27AABCS0000A1Z5', 'Pune', 'MH', 'active'),
    ('[SAMPLE DATA] Deccan Micro Systems', '36AABCD0000B1Z2', 'Hyderabad', 'TG', 'active')
) as v(company_name, gstin, city, state_code, status)
where not exists (
  select 1 from public.si_partners p where p.company_name = v.company_name
);

insert into public.historical_l1_benchmarks (
  portal_name,
  bid_reference,
  buyer_name,
  state_code,
  model_family,
  l1_unit_price_incl_gst_inr,
  l1_winner_name,
  quantity,
  awarded_date,
  is_sample_data,
  source_note
)
select
  v.portal_name,
  v.bid_reference,
  v.buyer_name,
  v.state_code,
  v.model_family,
  v.l1_unit_price_incl_gst_inr,
  v.l1_winner_name,
  v.quantity,
  v.awarded_date,
  v.is_sample_data,
  v.source_note
from (
  values
    (
      'GeM',
      'SAMPLE-L1-GEM-2026-101',
      '[SAMPLE DATA] State PWD Office',
      'MH',
      'YD100 Desktop',
      44850.00,
      '[SAMPLE DATA] Rival OEM A',
      100,
      date '2026-10-15',
      true,
      '[SAMPLE DATA] Synthetic reference benchmark for Pricing Desk testing only.'
    ),
    (
      'CPPP',
      'SAMPLE-L1-CPPP-2026-204',
      '[SAMPLE DATA] Central University Lab',
      'DL',
      'YW100 Workstation',
      118500.00,
      '[SAMPLE DATA] Rival OEM B',
      25,
      date '2026-11-04',
      true,
      '[SAMPLE DATA] Synthetic reference benchmark for Pricing Desk testing only.'
    )
) as v(
  portal_name,
  bid_reference,
  buyer_name,
  state_code,
  model_family,
  l1_unit_price_incl_gst_inr,
  l1_winner_name,
  quantity,
  awarded_date,
  is_sample_data,
  source_note
)
where not exists (
  select 1 from public.historical_l1_benchmarks b where b.bid_reference = v.bid_reference
);

-- >>>>> PHASE 4 SCHEMA (supabase/migrations/202612250004_phase4_rivals_results.sql) <<<<<
-- BidCommand Phase 4 (Rivals & Results) Schema
-- Covers:
--   Step 4.1: Published Bid Results & Rival Profiles (always reporting sample size n = X)
--   Step 4.2: Disqualification & Rejection Library (human-approved rule updates ONLY) + Post-Award ePBG / Delivery / EMD Refunds
--   Step 4.3: Leadership Executive Dashboard views/aggregations

-- ---------------------------------------------------------------------------
-- 1. Published Bid Results & Rival Intelligence (Step 4.1)
-- ---------------------------------------------------------------------------

create table if not exists public.published_bid_results (
  id bigint generated always as identity primary key,
  portal_name text not null,
  bid_number text not null,
  tender_title text not null,
  buyer_name text not null,
  state_code text,
  model_family text,
  bidder_name text not null,
  technical_qualified boolean not null,
  rank_position integer check (rank_position is null or rank_position >= 1),
  quoted_total_inr numeric(14,2) check (quoted_total_inr is null or quoted_total_inr >= 0),
  unit_price_incl_gst_inr numeric(14,2) check (unit_price_incl_gst_inr is null or unit_price_incl_gst_inr >= 0),
  l1_unit_price_incl_gst_inr numeric(14,2) check (l1_unit_price_incl_gst_inr is null or l1_unit_price_incl_gst_inr >= 0),
  gap_to_l1_percent numeric(7,2),
  won_contract boolean not null default false,
  rejection_reason text,
  result_date date,
  is_sample_data boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (portal_name, bid_number, bidder_name)
);

create index if not exists published_bid_results_bidder_idx
  on public.published_bid_results (bidder_name, technical_qualified, won_contract);
create index if not exists published_bid_results_state_model_idx
  on public.published_bid_results (state_code, model_family, result_date desc);

-- ---------------------------------------------------------------------------
-- 2. Rejection Library — Rule Proposals ONLY Applied After Human Approval (Step 4.2)
-- ---------------------------------------------------------------------------

create table if not exists public.rejection_library (
  id bigint generated always as identity primary key,
  result_id bigint references public.published_bid_results(id) on delete set null,
  portal_name text not null,
  bid_number text not null,
  bidder_name text not null,
  rule_category text not null check (
    rule_category in ('certification', 'msme', 'mii', 'turnover', 'experience', 'oem_auth', 'delivery', 'emd', 'restrictive')
  ),
  rejection_reason text not null check (length(trim(rejection_reason)) >= 5),
  proposed_rule_key text,
  proposed_rule_patch jsonb not null default '{}'::jsonb,
  approval_status text not null default 'PENDING_REVIEW' check (
    approval_status in ('PENDING_REVIEW', 'HUMAN_APPROVED', 'DISMISSED')
  ),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  is_sample_data boolean not null default false,
  created_at timestamptz not null default now(),
  -- Guardrail: HUMAN_APPROVED strictly requires an approving user id & timestamp
  constraint rejection_library_human_approval_required check (
    approval_status <> 'HUMAN_APPROVED'
    or (approved_by is not null and approved_at is not null)
  )
);

create index if not exists rejection_library_status_idx
  on public.rejection_library (approval_status, rule_category, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Post-Award Contract, ePBG, Delivery, Penalties, Payments & EMD Refunds (Step 4.2)
-- ---------------------------------------------------------------------------

create table if not exists public.post_award_contracts (
  id bigint generated always as identity primary key,
  tender_id bigint references public.tenders(id) on delete set null,
  contract_ref text not null unique,
  buyer_name text not null,
  contract_value_inr numeric(14,2) not null default 0 check (contract_value_inr >= 0),
  epbg_number text,
  epbg_amount_inr numeric(14,2) not null default 0 check (epbg_amount_inr >= 0),
  epbg_expires_at timestamptz,
  epbg_status text not null default 'PENDING' check (epbg_status in ('PENDING', 'SUBMITTED', 'RELEASED')),
  delivery_due_at timestamptz,
  delivery_completed_at timestamptz,
  delivery_status text not null default 'SCHEDULED' check (
    delivery_status in ('SCHEDULED', 'PARTIAL', 'DELIVERED', 'DELAYED')
  ),
  penalty_deducted_inr numeric(14,2) not null default 0 check (penalty_deducted_inr >= 0),
  invoice_total_inr numeric(14,2) not null default 0 check (invoice_total_inr >= 0),
  payment_received_inr numeric(14,2) not null default 0 check (payment_received_inr >= 0),
  emd_amount_inr numeric(14,2) not null default 0 check (emd_amount_inr >= 0),
  emd_status text not null default 'HELD' check (
    emd_status in ('NOT_APPLICABLE', 'HELD', 'REFUND_REQUESTED', 'REFUNDED')
  ),
  emd_refund_ref text,
  emd_refunded_at timestamptz,
  is_sample_data boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists post_award_status_idx
  on public.post_award_contracts (emd_status, epbg_status, delivery_status);

-- ---------------------------------------------------------------------------
-- 4. Row-Level Security Policies (Internal YURAPC Only; Post-Award excludes SI Partner)
-- ---------------------------------------------------------------------------

alter table public.published_bid_results enable row level security;
alter table public.rejection_library enable row level security;
alter table public.post_award_contracts enable row level security;

drop policy if exists published_results_select_internal on public.published_bid_results;
drop policy if exists published_results_write_internal on public.published_bid_results;
drop policy if exists published_results_insert_internal on public.published_bid_results;
drop policy if exists published_results_update_internal on public.published_bid_results;
drop policy if exists published_results_delete_internal on public.published_bid_results;

create policy published_results_select_internal on public.published_bid_results
  for select to authenticated
  using ((select private.is_internal_user()));
create policy published_results_insert_internal on public.published_bid_results
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'));
create policy published_results_update_internal on public.published_bid_results
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'));
create policy published_results_delete_internal on public.published_bid_results
  for delete to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership'));

drop policy if exists rejection_library_select_internal on public.rejection_library;
drop policy if exists rejection_library_write_privileged on public.rejection_library;
drop policy if exists rejection_library_insert_privileged on public.rejection_library;
drop policy if exists rejection_library_update_privileged on public.rejection_library;
drop policy if exists rejection_library_delete_privileged on public.rejection_library;

create policy rejection_library_select_internal on public.rejection_library
  for select to authenticated
  using ((select private.is_internal_user()));
create policy rejection_library_insert_privileged on public.rejection_library
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager'));
create policy rejection_library_update_privileged on public.rejection_library
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager'))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager'));
create policy rejection_library_delete_privileged on public.rejection_library
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

drop policy if exists post_award_select_authorized on public.post_award_contracts;
drop policy if exists post_award_write_authorized on public.post_award_contracts;
drop policy if exists post_award_insert_authorized on public.post_award_contracts;
drop policy if exists post_award_update_authorized on public.post_award_contracts;
drop policy if exists post_award_delete_authorized on public.post_award_contracts;

create policy post_award_select_authorized on public.post_award_contracts
  for select to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive', 'finance'));
create policy post_award_insert_authorized on public.post_award_contracts
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'finance'));
create policy post_award_update_authorized on public.post_award_contracts
  for update to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'finance'))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'finance'));
create policy post_award_delete_authorized on public.post_award_contracts
  for delete to authenticated
  using ((select private.current_user_role()) = 'admin');

-- >>>>> PHASE 4 SAMPLE SEED (supabase/seed_phase4_intelligence.sql) <<<<<
-- BidCommand Phase 4 Sample Intelligence Seed Data
-- Note: Every record below is explicitly flagged is_sample_data = true and prefixed [SAMPLE DATA].
-- Zero real tenders, competitor outcomes, prices, or EMD refunds are fabricated here.

insert into public.published_bid_results (
  portal_name,
  bid_number,
  tender_title,
  buyer_name,
  state_code,
  model_family,
  bidder_name,
  technical_qualified,
  rank_position,
  unit_price_incl_gst_inr,
  l1_unit_price_incl_gst_inr,
  gap_to_l1_percent,
  won_contract,
  rejection_reason,
  result_date,
  is_sample_data
)
values
  ('GeM', 'SAMPLE-RES-2026-01', '[SAMPLE DATA] State PWD Desktop Batch (100 Nos)', '[SAMPLE DATA] Maharashtra PWD', 'MH', 'YD100 Desktop', '[SAMPLE DATA] Rival OEM Alpha', true, 1, 44850.00, 44850.00, 0.00, true, null, '2026-10-15', true),
  ('GeM', 'SAMPLE-RES-2026-01', '[SAMPLE DATA] State PWD Desktop Batch (100 Nos)', '[SAMPLE DATA] Maharashtra PWD', 'MH', 'YD100 Desktop', '[SAMPLE DATA] Rival OEM Beta', true, 2, 47200.00, 44850.00, 5.24, false, null, '2026-10-15', true),
  ('GeM', 'SAMPLE-RES-2026-01', '[SAMPLE DATA] State PWD Desktop Batch (100 Nos)', '[SAMPLE DATA] Maharashtra PWD', 'MH', 'YD100 Desktop', '[SAMPLE DATA] Rival OEM Gamma', false, null, null, 44850.00, null, false, 'BIS CRS registration expired before closing date.', '2026-10-15', true),
  ('CPPP', 'SAMPLE-RES-2026-02', '[SAMPLE DATA] Central University Workstation Lab (25 Nos)', '[SAMPLE DATA] NIT Lab Delhi', 'DL', 'YW100 Workstation', '[SAMPLE DATA] Rival OEM Beta', true, 1, 118500.00, 118500.00, 0.00, true, null, '2026-11-04', true),
  ('CPPP', 'SAMPLE-RES-2026-02', '[SAMPLE DATA] Central University Workstation Lab (25 Nos)', '[SAMPLE DATA] NIT Lab Delhi', 'DL', 'YW100 Workstation', '[SAMPLE DATA] Rival OEM Alpha', true, 2, 123000.00, 118500.00, 3.80, false, null, '2026-11-04', true),
  ('GeM', 'SAMPLE-RES-2026-03', '[SAMPLE DATA] Health Directorate AiO Supply (80 Nos)', '[SAMPLE DATA] Gujarat Health Dept', 'GJ', 'YA100 All-in-One', '[SAMPLE DATA] Rival OEM Gamma', true, 1, 51400.00, 51400.00, 0.00, true, null, '2026-11-22', true),
  ('GeM', 'SAMPLE-RES-2026-03', '[SAMPLE DATA] Health Directorate AiO Supply (80 Nos)', '[SAMPLE DATA] Gujarat Health Dept', 'GJ', 'YA100 All-in-One', 'YURAPC (Sample Self Record)', false, null, null, 51400.00, null, false, 'MII local content CA certificate format lacked UDIN.', '2026-11-22', true)
on conflict (portal_name, bid_number, bidder_name) do nothing;

insert into public.rejection_library (
  portal_name,
  bid_number,
  bidder_name,
  rule_category,
  rejection_reason,
  proposed_rule_key,
  proposed_rule_patch,
  approval_status,
  is_sample_data
)
select
  v.portal_name,
  v.bid_number,
  v.bidder_name,
  v.rule_category,
  v.rejection_reason,
  v.proposed_rule_key,
  v.proposed_rule_patch,
  v.approval_status,
  v.is_sample_data
from (
  values
    (
      'GeM',
      'SAMPLE-RES-2026-01',
      '[SAMPLE DATA] Rival OEM Gamma',
      'certification',
      'BIS CRS registration expired 12 days prior to bid submission.',
      'rule_certificates_verified',
      '{"minValidityBufferDays": 45, "note": "Tighten validity buffer from 30d to 45d before bid closing."}'::jsonb,
      'PENDING_REVIEW',
      true
    ),
    (
      'GeM',
      'SAMPLE-RES-2026-03',
      'YURAPC (Sample Self Record)',
      'mii',
      'MII local content CA certificate rejected due to missing UDIN verification.',
      'rule_mii_local_content',
      '{"requireCaUdin": true, "note": "Always verify CA certificate carries valid UDIN before MII upload."}'::jsonb,
      'PENDING_REVIEW',
      true
    )
) as v(
  portal_name,
  bid_number,
  bidder_name,
  rule_category,
  rejection_reason,
  proposed_rule_key,
  proposed_rule_patch,
  approval_status,
  is_sample_data
)
where not exists (
  select 1
  from public.rejection_library r
  where r.portal_name = v.portal_name
    and r.bid_number = v.bid_number
    and r.bidder_name = v.bidder_name
);

insert into public.post_award_contracts (
  contract_ref,
  buyer_name,
  contract_value_inr,
  epbg_number,
  epbg_amount_inr,
  epbg_expires_at,
  epbg_status,
  delivery_due_at,
  delivery_status,
  penalty_deducted_inr,
  invoice_total_inr,
  payment_received_inr,
  emd_amount_inr,
  emd_status,
  is_sample_data
)
values
  (
    'SAMPLE-GEMC-2026-7701',
    '[SAMPLE DATA] State Technical Board',
    6450000.00,
    'SAMPLE-BG-0091',
    322500.00,
    '2028-03-31T23:59:59+05:30',
    'SUBMITTED',
    '2027-01-25T17:00:00+05:30',
    'PARTIAL',
    0.00,
    4000000.00,
    2500000.00,
    125000.00,
    'REFUND_REQUESTED',
    true
  ),
  (
    'SAMPLE-CPPP-2026-8812',
    '[SAMPLE DATA] PSU Research Centre',
    2800000.00,
    'SAMPLE-BG-0104',
    140000.00,
    '2027-12-15T23:59:59+05:30',
    'SUBMITTED',
    '2026-12-15T17:00:00+05:30',
    'DELIVERED',
    14000.00,
    2800000.00,
    2786000.00,
    60000.00,
    'HELD',
    true
  )
on conflict (contract_ref) do nothing;

-- Refresh Supabase Data API schema cache immediately
notify pgrst, 'reload schema';
