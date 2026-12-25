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
