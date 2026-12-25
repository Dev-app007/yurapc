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
