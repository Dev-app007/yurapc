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
