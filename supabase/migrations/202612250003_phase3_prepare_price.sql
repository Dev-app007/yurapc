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
