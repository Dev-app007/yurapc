import { canAccessPricingDesk, type UserRole } from "./roles";

export interface PricingInput {
  quantity: number;
  baseBomCostInr: number;
  freightLogisticsInr: number;
  installationSupportInr: number;
  otherOverheadsInr: number;
  gstPercent: number;
  targetMarginPercent: number;
  minMarginFloorPercent: number;
  raDecrementPercent: number;
  manualQuotedExGstUnitInr?: number | null;
}

export interface RaRoundStep {
  round: number;
  decrementedExGstUnitInr: number;
  decrementedInclGstUnitInr: number;
  resultingMarginPercent: number;
  isSafeAboveFloor: boolean;
}

export interface PricingBreakdown {
  quantity: number;
  landedCostPerUnitInr: number;
  totalLandedCostInr: number;
  quotedExGstUnitInr: number;
  gstPerUnitInr: number;
  quotedInclGstUnitInr: number;
  totalQuotedExGstInr: number;
  totalGstInr: number;
  totalQuotedInclGstInr: number;
  realizedMarginPercent: number;
  profitPerUnitInr: number;
  totalProfitInr: number;
  minMarginFloorPercent: number;
  belowMarginFloor: boolean;
  raWalkawayFloorExGstUnitInr: number;
  raWalkawayFloorInclGstUnitInr: number;
  raRounds: RaRoundStep[];
}

export interface L1BenchmarkRecord {
  id: number;
  portal_name: string;
  bid_reference: string;
  buyer_name: string;
  state_code: string | null;
  model_family: string;
  l1_unit_price_incl_gst_inr: number;
  l1_winner_name: string;
  quantity: number | null;
  awarded_date: string | null;
  is_sample_data: boolean;
  source_note: string | null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Strictly verify role is Leadership or Finance (Rule #5 / Pricing Privacy).
 */
export function assertPricingDeskAccess(role: UserRole): { allowed: boolean; error?: string } {
  if (!canAccessPricingDesk(role)) {
    return {
      allowed: false,
      error: `Access Blocked: Pricing Desk is strictly restricted to Leadership and Finance only (blocked role: "${role}").`,
    };
  }
  return { allowed: true };
}

/**
 * Validate pricing inputs (all INR costs non-negative, GST 0..28%, margin < 80%).
 */
export function validatePricingInputs(input: PricingInput): { valid: boolean; error?: string } {
  if (!Number.isInteger(input.quantity) || input.quantity < 1) {
    return { valid: false, error: "Quantity must be a positive whole number." };
  }
  const nonNegativeFields: Array<[string, number]> = [
    ["Base BOM cost", input.baseBomCostInr],
    ["Freight & logistics", input.freightLogisticsInr],
    ["Installation & warranty reserve", input.installationSupportInr],
    ["Other overheads", input.otherOverheadsInr],
  ];
  for (const [label, val] of nonNegativeFields) {
    if (!Number.isFinite(val) || val < 0) {
      return { valid: false, error: `${label} cannot be negative.` };
    }
  }
  if (!Number.isFinite(input.gstPercent) || input.gstPercent < 0 || input.gstPercent > 28) {
    return { valid: false, error: "GST percentage must be between 0% and 28%." };
  }
  if (
    !Number.isFinite(input.targetMarginPercent) ||
    input.targetMarginPercent < 0 ||
    input.targetMarginPercent >= 80
  ) {
    return { valid: false, error: "Target margin % must be between 0% and 79.9%." };
  }
  if (
    !Number.isFinite(input.minMarginFloorPercent) ||
    input.minMarginFloorPercent < 0 ||
    input.minMarginFloorPercent >= 80
  ) {
    return { valid: false, error: "Minimum margin floor % must be between 0% and 79.9%." };
  }
  if (
    !Number.isFinite(input.raDecrementPercent) ||
    input.raDecrementPercent < 0.1 ||
    input.raDecrementPercent > 10
  ) {
    return { valid: false, error: "RA decrement step % must be between 0.1% and 10%." };
  }
  return { valid: true };
}

/**
 * Compute exact landed cost, GST, margin floor compliance, and Reverse Auction walk-away floor.
 */
export function computePricingBreakdown(input: PricingInput): PricingBreakdown {
  const landedCostPerUnitInr = round2(
    input.baseBomCostInr +
      input.freightLogisticsInr +
      input.installationSupportInr +
      input.otherOverheadsInr
  );
  const totalLandedCostInr = round2(landedCostPerUnitInr * input.quantity);

  const quotedExGstUnitInr =
    input.manualQuotedExGstUnitInr !== undefined &&
    input.manualQuotedExGstUnitInr !== null &&
    input.manualQuotedExGstUnitInr >= 0
      ? round2(input.manualQuotedExGstUnitInr)
      : round2(landedCostPerUnitInr / (1 - input.targetMarginPercent / 100));

  const profitPerUnitInr = round2(quotedExGstUnitInr - landedCostPerUnitInr);
  const realizedMarginPercent =
    quotedExGstUnitInr > 0
      ? round2((profitPerUnitInr / quotedExGstUnitInr) * 100)
      : 0;

  const gstPerUnitInr = round2(quotedExGstUnitInr * (input.gstPercent / 100));
  const quotedInclGstUnitInr = round2(quotedExGstUnitInr + gstPerUnitInr);

  const totalQuotedExGstInr = round2(quotedExGstUnitInr * input.quantity);
  const totalGstInr = round2(gstPerUnitInr * input.quantity);
  const totalQuotedInclGstInr = round2(quotedInclGstUnitInr * input.quantity);
  const totalProfitInr = round2(profitPerUnitInr * input.quantity);

  const raWalkawayFloorExGstUnitInr = round2(
    landedCostPerUnitInr / (1 - input.minMarginFloorPercent / 100)
  );
  const raWalkawayFloorInclGstUnitInr = round2(
    raWalkawayFloorExGstUnitInr * (1 + input.gstPercent / 100)
  );

  const belowMarginFloor = realizedMarginPercent < input.minMarginFloorPercent;

  // Compute 5 Reverse Auction decrement rounds (for manual bidder guidance only — Rule #1)
  const raRounds: RaRoundStep[] = [];
  for (let r = 1; r <= 5; r += 1) {
    const factor = Math.pow(1 - input.raDecrementPercent / 100, r);
    const exGst = round2(quotedExGstUnitInr * factor);
    const inclGst = round2(exGst * (1 + input.gstPercent / 100));
    const marginPct = exGst > 0 ? round2(((exGst - landedCostPerUnitInr) / exGst) * 100) : 0;
    raRounds.push({
      round: r,
      decrementedExGstUnitInr: exGst,
      decrementedInclGstUnitInr: inclGst,
      resultingMarginPercent: marginPct,
      isSafeAboveFloor: marginPct >= input.minMarginFloorPercent,
    });
  }

  return {
    quantity: input.quantity,
    landedCostPerUnitInr,
    totalLandedCostInr,
    quotedExGstUnitInr,
    gstPerUnitInr,
    quotedInclGstUnitInr,
    totalQuotedExGstInr,
    totalGstInr,
    totalQuotedInclGstInr,
    realizedMarginPercent,
    profitPerUnitInr,
    totalProfitInr,
    minMarginFloorPercent: input.minMarginFloorPercent,
    belowMarginFloor,
    raWalkawayFloorExGstUnitInr,
    raWalkawayFloorInclGstUnitInr,
    raRounds,
  };
}

export const INITIAL_SAMPLE_L1_BENCHMARKS: L1BenchmarkRecord[] = [
  {
    id: 1,
    portal_name: "GeM",
    bid_reference: "SAMPLE-L1-GEM-2026-101",
    buyer_name: "[SAMPLE DATA] State PWD Office",
    state_code: "MH",
    model_family: "YD100 Desktop",
    l1_unit_price_incl_gst_inr: 44850.0,
    l1_winner_name: "[SAMPLE DATA] Rival OEM A",
    quantity: 100,
    awarded_date: "2026-10-15",
    is_sample_data: true,
    source_note: "[SAMPLE DATA] Reference L1 benchmark — replace with imported published results.",
  },
  {
    id: 2,
    portal_name: "CPPP",
    bid_reference: "SAMPLE-L1-CPPP-2026-204",
    buyer_name: "[SAMPLE DATA] Central University Lab",
    state_code: "DL",
    model_family: "YW100 Workstation",
    l1_unit_price_incl_gst_inr: 118500.0,
    l1_winner_name: "[SAMPLE DATA] Rival OEM B",
    quantity: 25,
    awarded_date: "2026-11-04",
    is_sample_data: true,
    source_note: "[SAMPLE DATA] Reference L1 benchmark — replace with imported published results.",
  },
];

export const INITIAL_SAMPLE_PRICING_SHEET: PricingInput & { modelCode: string; notes: string } = {
  modelCode: "YD100-TWR-INTEL",
  quantity: 120,
  baseBomCostInr: 31500,
  freightLogisticsInr: 950,
  installationSupportInr: 1250,
  otherOverheadsInr: 600,
  gstPercent: 18,
  targetMarginPercent: 12,
  minMarginFloorPercent: 8,
  raDecrementPercent: 0.5,
  notes: "[SAMPLE DATA] Starter BOM breakdown — replace with Finance verified BOM cost before signing.",
};
