-- BidCommand Phase 1 Foundation Schema
-- Company: Yuratech Global Private Limited (YURAPC)
-- Rules enforced at database layer:
--   1. No portal credentials, passwords, OTPs, or DSC certificates stored anywhere.
--   2. Every public table has Row-Level Security (RLS) enabled.
--   3. All timestamps are timestamptz (displayed in IST Asia/Kolkata by app).
--   4. All INR values use numeric(14,2) for exact arithmetic.
--   5. Public web sources cannot be enabled without lawyer approval metadata.
--   6. Skipped tenders require a non-empty skip_reason.
--   7. Duplicate tenders blocked by unique (portal_name, bid_number).

create extension if not exists vector with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Users, Roles, SI Partners & Audit Log
-- ---------------------------------------------------------------------------

create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null,
  role text not null check (
    role in (
      'admin',
      'leadership',
      'bid_manager',
      'bid_executive',
      'product_presales',
      'finance',
      'si_partner'
    )
  ),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_profiles_role_active_idx
  on public.user_profiles (role, is_active);

create table if not exists public.si_partners (
  id bigint generated always as identity primary key,
  company_name text not null,
  gstin text,
  city text,
  state_code text,
  status text not null default 'active' check (status in ('active', 'suspended', 'pending')),
  agreement_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.partner_users (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  partner_id bigint not null references public.si_partners(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, partner_id)
);

create index if not exists partner_users_user_id_idx on public.partner_users (user_id);
create index if not exists partner_users_partner_id_idx on public.partner_users (partner_id);

-- Private helper functions for fast, cached RLS evaluation
create or replace function private.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select up.role
  from public.user_profiles up
  where up.id = (select auth.uid())
    and up.is_active = true
  limit 1;
$$;

create or replace function private.is_internal_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_user_role() in (
    'admin',
    'leadership',
    'bid_manager',
    'bid_executive',
    'product_presales',
    'finance'
  ), false);
$$;

create or replace function private.is_user_in_partner(target_partner_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.partner_users pu
    where pu.partner_id = target_partner_id
      and pu.user_id = (select auth.uid())
  );
$$;

revoke execute on function private.current_user_role() from public, anon;
revoke execute on function private.is_internal_user() from public, anon;
revoke execute on function private.is_user_in_partner(bigint) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.current_user_role() to authenticated;
grant execute on function private.is_internal_user() to authenticated;
grant execute on function private.is_user_in_partner(bigint) to authenticated;

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  summary text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

-- BRIN index keeps append-only timeline tiny (saves Free-tier storage)
create index if not exists audit_logs_created_brin_idx
  on public.audit_logs using brin (created_at);

create index if not exists audit_logs_entity_idx
  on public.audit_logs (entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- 2. Approved Tender Sources & Daily Intake Runs (Phase 1)
-- ---------------------------------------------------------------------------

create table if not exists public.tender_sources (
  id bigint generated always as identity primary key,
  source_key text not null unique,
  display_name text not null,
  source_type text not null check (
    source_type in (
      'licensed_feed',
      'alert_email',
      'csv_upload',
      'pdf_upload',
      'approved_public_page'
    )
  ),
  is_enabled boolean not null default false,
  description text not null,
  legal_approved_by text,
  legal_approved_at timestamptz,
  legal_notes text,
  last_run_at timestamptz,
  last_health_status text not null default 'idle' check (
    last_health_status in ('healthy', 'failed', 'idle', 'disabled')
  ),
  last_error_message text,
  config_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Guardrail: Public pages CANNOT be enabled without recorded lawyer approval
  constraint tender_sources_public_page_requires_legal_approval check (
    source_type <> 'approved_public_page'
    or is_enabled = false
    or (
      legal_approved_by is not null
      and length(trim(legal_approved_by)) > 0
      and legal_approved_at is not null
    )
  )
);

create table if not exists public.intake_runs (
  id bigint generated always as identity primary key,
  source_id bigint not null references public.tender_sources(id) on delete cascade,
  run_date_ist date not null default ((now() at time zone 'Asia/Kolkata')::date),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check (status in ('running', 'succeeded', 'failed')),
  received_count integer not null default 0 check (received_count >= 0),
  matched_count integer not null default 0 check (matched_count >= 0),
  duplicate_count integer not null default 0 check (duplicate_count >= 0),
  ignored_count integer not null default 0 check (ignored_count >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  error_summary text,
  triggered_by uuid references auth.users(id) on delete set null
);

create index if not exists intake_runs_source_id_idx on public.intake_runs (source_id, started_at desc);
create index if not exists intake_runs_run_date_ist_idx on public.intake_runs (run_date_ist desc, status);

-- ---------------------------------------------------------------------------
-- 3. Tenders, Documents, Corrigenda & Alerts (Phase 1)
-- ---------------------------------------------------------------------------

create table if not exists public.tenders (
  id bigint generated always as identity primary key,
  portal_name text not null,
  bid_number text not null,
  title text not null,
  buyer_name text not null,
  department_name text,
  state_code text,
  category text,
  estimated_value_inr numeric(14,2) check (estimated_value_inr is null or estimated_value_inr >= 0),
  emd_amount_inr numeric(14,2) check (emd_amount_inr is null or emd_amount_inr >= 0),
  published_at timestamptz,
  closing_at timestamptz not null,
  stage text not null default 'New' check (
    stage in (
      'New',
      'Reviewing',
      'Go',
      'Preparing',
      'Submitted',
      'Technical',
      'Financial',
      'Won',
      'Lost',
      'Skipped'
    )
  ),
  skip_reason text,
  match_status text not null default 'matched' check (match_status in ('matched', 'ignored', 'needs_review')),
  match_score integer not null default 0 check (match_score between 0 and 100),
  match_reasons jsonb not null default '[]'::jsonb,
  matched_products text[] not null default '{}',
  source_id bigint references public.tender_sources(id) on delete set null,
  owner_id uuid references auth.users(id) on delete set null,
  is_sample_data boolean not null default false,
  corrigendum_count integer not null default 0 check (corrigendum_count >= 0),
  search_vector tsvector generated always as (
    to_tsvector(
      'english',
      coalesce(bid_number, '') || ' ' ||
      coalesce(title, '') || ' ' ||
      coalesce(buyer_name, '') || ' ' ||
      coalesce(portal_name, '') || ' ' ||
      coalesce(category, '')
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Guardrail: Skipped stage strictly requires a non-empty reason
  constraint tenders_skip_reason_required check (
    stage <> 'Skipped'
    or (skip_reason is not null and length(trim(skip_reason)) >= 5)
  )
);

-- Deduplication key: Portal + Bid Number
create unique index if not exists tenders_portal_bid_uniq_idx
  on public.tenders (lower(trim(portal_name)), lower(trim(bid_number)));

-- Partial + covering index for Home "What closes soon?" queries
create index if not exists tenders_active_closing_idx
  on public.tenders (closing_at, id)
  include (portal_name, bid_number, title, buyer_name, stage, owner_id, estimated_value_inr)
  where stage not in ('Won', 'Lost', 'Skipped');

-- Composite index for Pipeline Board & filtered lists (equality first, range last)
create index if not exists tenders_stage_state_closing_idx
  on public.tenders (stage, state_code, closing_at);

create index if not exists tenders_owner_id_idx on public.tenders (owner_id);
create index if not exists tenders_source_id_idx on public.tenders (source_id);
create index if not exists tenders_search_gin_idx on public.tenders using gin (search_vector);
create index if not exists tenders_matched_products_gin_idx on public.tenders using gin (matched_products);

create table if not exists public.tender_documents (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  doc_kind text not null check (doc_kind in ('bid_pdf', 'boq', 'atc', 'corrigendum', 'alert_email', 'other')),
  file_name text not null,
  storage_path text not null,
  file_sha256 text not null,
  page_count integer check (page_count is null or page_count >= 0),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists tender_documents_tender_id_idx on public.tender_documents (tender_id);
create index if not exists tender_documents_sha256_idx on public.tender_documents (file_sha256);

create table if not exists public.tender_corrigenda (
  id bigint generated always as identity primary key,
  tender_id bigint not null references public.tenders(id) on delete cascade,
  corrigendum_number text not null,
  issued_at timestamptz not null default now(),
  summary text not null,
  before_snapshot jsonb not null default '{}'::jsonb,
  after_snapshot jsonb not null default '{}'::jsonb,
  changed_fields text[] not null default '{}',
  document_id bigint references public.tender_documents(id) on delete set null,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tender_id, corrigendum_number)
);

create index if not exists tender_corrigenda_tender_id_idx on public.tender_corrigenda (tender_id, issued_at desc);

create table if not exists public.tender_alerts (
  id bigint generated always as identity primary key,
  tender_id bigint references public.tenders(id) on delete cascade,
  source_id bigint references public.tender_sources(id) on delete cascade,
  alert_type text not null check (
    alert_type in ('closing_7d', 'closing_3d', 'closing_24h', 'source_failed', 'clarification_urgent', 'corrigendum')
  ),
  severity text not null check (severity in ('info', 'warning', 'critical')),
  title text not null,
  detail text not null,
  due_at timestamptz,
  assigned_to uuid references auth.users(id) on delete set null,
  escalated_to uuid references auth.users(id) on delete set null,
  escalated_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists tender_alerts_unack_idx
  on public.tender_alerts (severity, due_at)
  where acknowledged_at is null;

create index if not exists tender_alerts_tender_id_idx on public.tender_alerts (tender_id);

create table if not exists public.saved_views (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  screen_key text not null,
  view_name text not null,
  is_shared_internal boolean not null default false,
  filter_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists saved_views_owner_screen_idx on public.saved_views (owner_id, screen_key);

-- ---------------------------------------------------------------------------
-- 4. Multi-Engine AI & Document Tools Router (Free Relay + Paid Best-Result)
-- ---------------------------------------------------------------------------

create table if not exists public.ai_provider_configs (
  id bigint generated always as identity primary key,
  engine_key text not null unique,
  display_name text not null,
  engine_category text not null check (engine_category in ('llm', 'ocr')),
  cost_tier text not null check (cost_tier in ('free', 'paid')),
  is_enabled boolean not null default false,
  priority_order integer not null default 100,
  usage_mode text not null default 'free_relay' check (
    usage_mode in ('free_relay', 'smart_hybrid', 'best_result_everywhere')
  ),
  -- References env var name only (never stores raw API secrets in table)
  secret_env_var_name text,
  monthly_budget_inr numeric(12,2) check (monthly_budget_inr is null or monthly_budget_inr >= 0),
  cooldown_until timestamptz,
  status_note text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists ai_provider_configs_routing_idx
  on public.ai_provider_configs (engine_category, cost_tier, is_enabled, priority_order);

create table if not exists public.ai_execution_logs (
  id bigint generated always as identity primary key,
  tender_id bigint references public.tenders(id) on delete set null,
  engine_key text not null,
  engine_category text not null check (engine_category in ('llm', 'ocr')),
  cost_tier text not null check (cost_tier in ('free', 'paid')),
  outcome text not null check (outcome in ('succeeded', 'rate_limited', 'quota_exhausted', 'invalid_json', 'failed')),
  failover_to_engine text,
  tokens_used integer check (tokens_used is null or tokens_used >= 0),
  pages_processed integer check (pages_processed is null or pages_processed >= 0),
  estimated_cost_inr numeric(10,4) not null default 0,
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  created_at timestamptz not null default now()
);

create index if not exists ai_execution_logs_created_brin_idx
  on public.ai_execution_logs using brin (created_at);

-- ---------------------------------------------------------------------------
-- 5. Security Invoker View for Home Closing Soon
-- ---------------------------------------------------------------------------

create or replace view public.tenders_closing_soon_view
with (security_invoker = true) as
select
  id,
  portal_name,
  bid_number,
  title,
  buyer_name,
  state_code,
  stage,
  estimated_value_inr,
  closing_at,
  owner_id,
  is_sample_data
from public.tenders
where stage not in ('Won', 'Lost', 'Skipped')
  and closing_at >= now()
order by closing_at asc;

-- ---------------------------------------------------------------------------
-- 6. Row-Level Security (Strict Database Locks)
-- ---------------------------------------------------------------------------

alter table public.user_profiles enable row level security;
alter table public.user_profiles force row level security;

alter table public.si_partners enable row level security;
alter table public.si_partners force row level security;

alter table public.partner_users enable row level security;
alter table public.partner_users force row level security;

alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;

alter table public.tender_sources enable row level security;
alter table public.intake_runs enable row level security;
alter table public.tenders enable row level security;
alter table public.tender_documents enable row level security;
alter table public.tender_corrigenda enable row level security;
alter table public.tender_alerts enable row level security;
alter table public.saved_views enable row level security;
alter table public.ai_provider_configs enable row level security;
alter table public.ai_provider_configs force row level security;
alter table public.ai_execution_logs enable row level security;

-- user_profiles: users read own profile; admins read/manage all
create policy user_profiles_select_self_or_internal on public.user_profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.is_internal_user()));

create policy user_profiles_admin_write on public.user_profiles
  for all to authenticated
  using ((select private.current_user_role()) = 'admin')
  with check ((select private.current_user_role()) = 'admin');

-- si_partners: internal sees directory; SI partner sees ONLY own company
create policy si_partners_select on public.si_partners
  for select to authenticated
  using ((select private.is_internal_user()) or (select private.is_user_in_partner(id)));

create policy si_partners_admin_write on public.si_partners
  for all to authenticated
  using ((select private.current_user_role()) in ('admin', 'bid_manager'))
  with check ((select private.current_user_role()) in ('admin', 'bid_manager'));

-- partner_users: user sees own mapping; admin manages
create policy partner_users_select on public.partner_users
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.current_user_role()) = 'admin');

create policy partner_users_admin_write on public.partner_users
  for all to authenticated
  using ((select private.current_user_role()) = 'admin')
  with check ((select private.current_user_role()) = 'admin');

-- audit_logs: admin & leadership can view; authenticated can append; NO update/delete
create policy audit_logs_select_privileged on public.audit_logs
  for select to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager'));

create policy audit_logs_insert_authenticated on public.audit_logs
  for insert to authenticated
  with check (actor_user_id = (select auth.uid()));

-- tender_sources: internal users read; admin manages
create policy tender_sources_select_internal on public.tender_sources
  for select to authenticated
  using ((select private.is_internal_user()));

create policy tender_sources_admin_write on public.tender_sources
  for all to authenticated
  using ((select private.current_user_role()) = 'admin')
  with check ((select private.current_user_role()) = 'admin');

-- intake_runs: internal reads; admin/bid_manager/bid_executive writes
create policy intake_runs_select_internal on public.intake_runs
  for select to authenticated
  using ((select private.is_internal_user()));

create policy intake_runs_insert_internal on public.intake_runs
  for insert to authenticated
  with check ((select private.current_user_role()) in ('admin', 'bid_manager', 'bid_executive'));

-- tenders, documents, corrigenda, alerts: strictly internal YURAPC roles only (SI partners isolated)
create policy tenders_select_internal on public.tenders
  for select to authenticated
  using ((select private.is_internal_user()));

create policy tenders_write_internal on public.tenders
  for all to authenticated
  using ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'));

create policy tender_documents_internal on public.tender_documents
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive', 'product_presales'));

create policy tender_corrigenda_internal on public.tender_corrigenda
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.current_user_role()) in ('admin', 'leadership', 'bid_manager', 'bid_executive'));

create policy tender_alerts_internal on public.tender_alerts
  for all to authenticated
  using ((select private.is_internal_user()))
  with check ((select private.is_internal_user()));

create policy saved_views_owner_or_shared on public.saved_views
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    or (is_shared_internal = true and (select private.is_internal_user()))
  );

create policy saved_views_owner_write on public.saved_views
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- AI provider configs & logs: internal reads status; ONLY admin updates config
create policy ai_provider_configs_select_internal on public.ai_provider_configs
  for select to authenticated
  using ((select private.is_internal_user()));

create policy ai_provider_configs_admin_write on public.ai_provider_configs
  for all to authenticated
  using ((select private.current_user_role()) = 'admin')
  with check ((select private.current_user_role()) = 'admin');

create policy ai_execution_logs_select_internal on public.ai_execution_logs
  for select to authenticated
  using ((select private.is_internal_user()));
