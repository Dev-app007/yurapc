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

export type MarketCompetitivenessTier =
  | "BEATS_MEDIAN"
  | "RA_CAN_BEAT"
  | "ABOVE_MARKET"
  | "AWAITING_QUOTE"
  | "NO_DATA";

export interface MarketBenchmarkSummary {
  sampleSize: number;
  lowestL1Inr: number | null;
  medianL1Inr: number | null;
  avgL1Inr: number | null;
  highestL1Inr: number | null;
  quoteGapToMedianPct: number | null;
  benchmarksBeatenByQuote: number;
  benchmarksBeatenByRaFloor: number;
  competitivenessTier: MarketCompetitivenessTier;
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

/**
 * Summarize real published L1 benchmarks and compare our quote & Reverse Auction walk-away floor.
 */
export function summarizeMarketBenchmarks(
  benchmarks: L1BenchmarkRecord[],
  quotedInclGstUnitInr: number,
  raWalkawayFloorInclGstUnitInr: number
): MarketBenchmarkSummary {
  const prices = benchmarks
    .map((b) => Number(b.l1_unit_price_incl_gst_inr))
    .filter((p) => Number.isFinite(p) && p > 0)
    .sort((a, b) => a - b);

  const sampleSize = prices.length;
  if (sampleSize === 0) {
    return {
      sampleSize: 0,
      lowestL1Inr: null,
      medianL1Inr: null,
      avgL1Inr: null,
      highestL1Inr: null,
      quoteGapToMedianPct: null,
      benchmarksBeatenByQuote: 0,
      benchmarksBeatenByRaFloor: 0,
      competitivenessTier: "NO_DATA",
    };
  }

  const mid = Math.floor(sampleSize / 2);
  const medianRaw =
    sampleSize % 2 === 1 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  const avgRaw = prices.reduce((acc, p) => acc + p, 0) / sampleSize;

  const lowestL1Inr = round2(prices[0]);
  const medianL1Inr = round2(medianRaw);
  const avgL1Inr = round2(avgRaw);
  const highestL1Inr = round2(prices[sampleSize - 1]);

  if (!Number.isFinite(quotedInclGstUnitInr) || quotedInclGstUnitInr <= 0) {
    return {
      sampleSize,
      lowestL1Inr,
      medianL1Inr,
      avgL1Inr,
      highestL1Inr,
      quoteGapToMedianPct: null,
      benchmarksBeatenByQuote: 0,
      benchmarksBeatenByRaFloor: 0,
      competitivenessTier: "AWAITING_QUOTE",
    };
  }

  const quoteGapToMedianPct =
    Math.round(((quotedInclGstUnitInr - medianL1Inr) / medianL1Inr) * 1000) / 10;
  const benchmarksBeatenByQuote = prices.filter((p) => quotedInclGstUnitInr <= p).length;
  const hasRaFloor = Number.isFinite(raWalkawayFloorInclGstUnitInr) && raWalkawayFloorInclGstUnitInr > 0;
  const benchmarksBeatenByRaFloor = hasRaFloor
    ? prices.filter((p) => raWalkawayFloorInclGstUnitInr <= p).length
    : 0;

  let competitivenessTier: MarketCompetitivenessTier = "ABOVE_MARKET";
  if (quotedInclGstUnitInr <= medianL1Inr) {
    competitivenessTier = "BEATS_MEDIAN";
  } else if (hasRaFloor && raWalkawayFloorInclGstUnitInr <= medianL1Inr) {
    competitivenessTier = "RA_CAN_BEAT";
  }

  return {
    sampleSize,
    lowestL1Inr,
    medianL1Inr,
    avgL1Inr,
    highestL1Inr,
    quoteGapToMedianPct,
    benchmarksBeatenByQuote,
    benchmarksBeatenByRaFloor,
    competitivenessTier,
  };
}

export interface TargetLandedCostFromL1 {
  maxExGstQuoteInr: number;
  maxLandedCostAtFloorInr: number;
  targetLandedCostAtTargetInr: number;
}

/**
 * Reverse-calculate the maximum unit landed cost (Factory + Freight + Install + Overheads)
 * that matches a published L1 Incl-GST unit price while preserving the margin floor or target margin.
 */
export function computeMaxAllowedLandedCostFromL1(params: {
  l1UnitPriceInclGstInr: number;
  gstPercent: number;
  minMarginFloorPercent: number;
  targetMarginPercent?: number;
}): TargetLandedCostFromL1 | null {
  const { l1UnitPriceInclGstInr, gstPercent, minMarginFloorPercent, targetMarginPercent } = params;
  if (!Number.isFinite(l1UnitPriceInclGstInr) || l1UnitPriceInclGstInr <= 0) {
    return null;
  }
  const safeGst = Math.min(28, Math.max(0, gstPercent));
  const safeFloor = Math.min(79.9, Math.max(0, minMarginFloorPercent));
  const safeTarget = Math.min(
    79.9,
    Math.max(0, targetMarginPercent ?? minMarginFloorPercent)
  );

  const maxExGstQuoteInr = round2(l1UnitPriceInclGstInr / (1 + safeGst / 100));
  const maxLandedCostAtFloorInr = round2(maxExGstQuoteInr * (1 - safeFloor / 100));
  const targetLandedCostAtTargetInr = round2(maxExGstQuoteInr * (1 - safeTarget / 100));

  return {
    maxExGstQuoteInr,
    maxLandedCostAtFloorInr,
    targetLandedCostAtTargetInr,
  };
}

export const EMPTY_PRICING_SHEET: PricingInput & { modelCode: string; notes: string } = {
  modelCode: "YD100-TWR-INTEL",
  quantity: 1,
  baseBomCostInr: 0,
  freightLogisticsInr: 0,
  installationSupportInr: 0,
  otherOverheadsInr: 0,
  gstPercent: 18,
  targetMarginPercent: 12,
  minMarginFloorPercent: 8,
  raDecrementPercent: 0.5,
  notes: "",
};
