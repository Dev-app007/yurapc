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
