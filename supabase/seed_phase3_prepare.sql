-- BidCommand Phase 3 Sample Seed Data
-- Note: Every entry below is explicitly marked [SAMPLE DATA] and is_sample_data = true.
-- Zero real tenders, partner records, or market prices are invented here.

insert into public.si_partners (company_name, gstin, city, state_code, status)
values
  ('[SAMPLE DATA] Sahyadri IT Integrators Pvt Ltd', '27AABCS0000A1Z5', 'Pune', 'MH', 'active'),
  ('[SAMPLE DATA] Deccan Micro Systems', '36AABCD0000B1Z2', 'Hyderabad', 'TG', 'active')
on conflict do nothing;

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
    '2026-10-15',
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
    '2026-11-04',
    true,
    '[SAMPLE DATA] Synthetic reference benchmark for Pricing Desk testing only.'
  )
on conflict do nothing;
