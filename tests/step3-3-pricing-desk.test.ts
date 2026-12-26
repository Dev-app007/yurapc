import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertPricingDeskAccess,
  computeMaxAllowedLandedCostFromL1,
  computePricingBreakdown,
  summarizeMarketBenchmarks,
  validatePricingInputs,
} from "../src/lib/pricing-desk";
import { TEST_L1_BENCHMARKS, TEST_PRICING_SHEET } from "./fixtures/synthetic";
import type { UserRole } from "../src/lib/roles";

describe("Phase 3 Step 3.3 — Restricted Pricing Desk (Leadership & Finance ONLY)", () => {
  const allRoles: UserRole[] = [
    "admin",
    "leadership",
    "bid_manager",
    "bid_executive",
    "product_presales",
    "finance",
    "si_partner",
  ];

  it("permits ONLY leadership and finance while strictly blocking admin, managers, and SI partners", () => {
    for (const role of allRoles) {
      const check = assertPricingDeskAccess(role);
      const shouldAllow = role === "leadership" || role === "finance";
      expect(check.allowed).toBe(shouldAllow);
      if (!shouldAllow) {
        expect(check.error).toContain("Leadership and Finance only");
      }
    }
  });

  it("computes exact landed cost, 18% GST, realized margin, and RA walk-away floor", () => {
    const out = computePricingBreakdown(TEST_PRICING_SHEET);

    // 31500 + 950 + 1250 + 600 = 34300 landed unit cost
    expect(out.landedCostPerUnitInr).toBe(34300);
    // 34300 / (1 - 0.12) = 38977.27 ex-GST
    expect(out.quotedExGstUnitInr).toBe(38977.27);
    expect(out.belowMarginFloor).toBe(false);
    expect(out.realizedMarginPercent).toBeGreaterThanOrEqual(8);
    expect(out.quotedInclGstUnitInr).toBeGreaterThan(out.raWalkawayFloorInclGstUnitInr);
    expect(out.raRounds).toHaveLength(5);
  });

  it("flags margin floor violations and respects manual override price quotes", () => {
    const thinMargin = computePricingBreakdown({
      ...TEST_PRICING_SHEET,
      manualQuotedExGstUnitInr: 35000, // landed cost = 34300 -> 2% margin < 8% floor!
    });

    expect(thinMargin.realizedMarginPercent).toBe(2);
    expect(thinMargin.belowMarginFloor).toBe(true);
    expect(thinMargin.raRounds.every((r) => !r.isSafeAboveFloor)).toBe(true);
  });

  it("rejects negative BOM costs, invalid GST rates, and excessive decrements", () => {
    expect(
      validatePricingInputs({ ...TEST_PRICING_SHEET, baseBomCostInr: -500 }).valid
    ).toBe(false);
    expect(
      validatePricingInputs({ ...TEST_PRICING_SHEET, gstPercent: 40 }).valid
    ).toBe(false);
    expect(
      validatePricingInputs({ ...TEST_PRICING_SHEET, raDecrementPercent: 15 }).valid
    ).toBe(false);
    expect(validatePricingInputs(TEST_PRICING_SHEET).valid).toBe(true);
  });

  it("enforces Postgres RLS strictly to leadership and finance on both pricing tables", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250003_phase3_prepare_price.sql"),
      "utf8"
    );

    expect(sql).toContain("alter table public.pricing_desks force row level security;");
    expect(sql).toContain("alter table public.historical_l1_benchmarks force row level security;");
    expect(sql).toContain("create policy pricing_desks_leadership_finance_only");
    expect(sql).toContain("create policy l1_benchmarks_leadership_finance_only");
  });

  it("summarizes historical L1 market prices and compares quote vs RA walkaway floor", () => {
    const multiBenchmarks = [
      ...TEST_L1_BENCHMARKS,
      {
        ...TEST_L1_BENCHMARKS[0],
        id: 2,
        bid_reference: "TEST-L1-GEM-102",
        l1_unit_price_incl_gst_inr: 48000,
      },
      {
        ...TEST_L1_BENCHMARKS[0],
        id: 3,
        bid_reference: "TEST-L1-GEM-103",
        l1_unit_price_incl_gst_inr: 51000,
      },
    ];

    const strong = summarizeMarketBenchmarks(multiBenchmarks, 46000, 44000);
    expect(strong.sampleSize).toBe(3);
    expect(strong.lowestL1Inr).toBe(44850);
    expect(strong.medianL1Inr).toBe(48000);
    expect(strong.benchmarksBeatenByQuote).toBe(2);
    expect(strong.benchmarksBeatenByRaFloor).toBe(3);
    expect(strong.competitivenessTier).toBe("BEATS_MEDIAN");

    const raSave = summarizeMarketBenchmarks(multiBenchmarks, 49500, 46500);
    expect(raSave.competitivenessTier).toBe("RA_CAN_BEAT");

    const empty = summarizeMarketBenchmarks([], 46000, 44000);
    expect(empty.sampleSize).toBe(0);
    expect(empty.competitivenessTier).toBe("NO_DATA");
  });

  it("reverse-calculates maximum landed cost ceiling from historical L1 unit price", () => {
    const ceiling = computeMaxAllowedLandedCostFromL1({
      l1UnitPriceInclGstInr: 48500,
      gstPercent: 18,
      minMarginFloorPercent: 8,
      targetMarginPercent: 12,
    });
    expect(ceiling).not.toBeNull();
    // 48500 / 1.18 = 41101.69; * (1 - 0.08) = 37813.55; * (1 - 0.12) = 36169.49
    expect(ceiling!.maxExGstQuoteInr).toBe(41101.69);
    expect(ceiling!.maxLandedCostAtFloorInr).toBe(37813.55);
    expect(ceiling!.targetLandedCostAtTargetInr).toBe(36169.49);

    const verifyAtFloor = computePricingBreakdown({
      ...TEST_PRICING_SHEET,
      baseBomCostInr: ceiling!.maxLandedCostAtFloorInr,
      freightLogisticsInr: 0,
      installationSupportInr: 0,
      otherOverheadsInr: 0,
      gstPercent: 18,
      targetMarginPercent: 8,
      minMarginFloorPercent: 8,
    });
    expect(Math.abs(verifyAtFloor.quotedInclGstUnitInr - 48500)).toBeLessThanOrEqual(0.05);
    expect(verifyAtFloor.belowMarginFloor).toBe(false);

    expect(
      computeMaxAllowedLandedCostFromL1({
        l1UnitPriceInclGstInr: 0,
        gstPercent: 18,
        minMarginFloorPercent: 8,
      })
    ).toBeNull();
  });
});
