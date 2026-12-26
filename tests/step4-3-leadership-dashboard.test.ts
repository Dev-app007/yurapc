import { describe, expect, it } from "vitest";
import {
  canAccessLeadershipDashboard,
  computeLeadershipMetrics,
  getEmptyLeadershipMetrics,
} from "../src/lib/leadership";
import { NAVIGATION_ITEMS, type UserRole } from "../src/lib/roles";
import { INITIAL_COMPANY_PROFILE, INITIAL_YURAPC_CERTIFICATES } from "../src/lib/vault";
import {
  TEST_LEADERSHIP_TENDERS,
  TEST_POST_AWARD_CONTRACTS,
  TEST_PUBLISHED_RESULTS,
} from "./fixtures/synthetic";

describe("Phase 4 Step 4.3 — Leadership Executive Dashboard & Complete Platform Checks", () => {
  const allRoles: UserRole[] = [
    "admin",
    "leadership",
    "bid_manager",
    "bid_executive",
    "product_presales",
    "finance",
    "si_partner",
  ];

  it("permits ONLY admin and leadership to access Leadership Executive Dashboard", () => {
    for (const r of allRoles) {
      const expected = r === "admin" || r === "leadership";
      expect(canAccessLeadershipDashboard(r)).toBe(expected);
    }
  });

  it("aggregates active pipeline INR in Lakh/Crore, pass rate (n = X), win rate (n = X), and loss/skip reasons", () => {
    const metrics = computeLeadershipMetrics({
      tenders: TEST_LEADERSHIP_TENDERS,
      publishedResults: TEST_PUBLISHED_RESULTS,
      contracts: TEST_POST_AWARD_CONTRACTS,
      certificates: INITIAL_YURAPC_CERTIFICATES,
      companyProfile: INITIAL_COMPANY_PROFILE,
    });

    expect(metrics.activePipelineCount).toBe(2); // 48.5L + 1.65Cr = 2.135Cr -> ₹2.13 Cr
    expect(metrics.activePipelineValueInr).toBe(21_350_000);
    expect(metrics.activePipelineValueDisplay).toBe("₹2.13 Cr");
    expect(metrics.wonCount).toBe(1);
    expect(metrics.wonValueDisplay).toBe("₹64.50 L");
    expect(metrics.technicalPassDisplay).toBe("50.0% (n = 2)");
    expect(metrics.winRateDisplay).toBe("50.0% (n = 2)");
    expect(metrics.lossAndSkipReasons.length).toBeGreaterThanOrEqual(3);
    expect(metrics.disqualificationThemes.length).toBeGreaterThanOrEqual(2);
    expect(metrics.disqualificationThemes[0]?.shareDisplay).toContain("n = 2");
    expect(metrics.verifiedCertCount).toBe(0);
    expect(metrics.msmeCategory).toBe("UNCONFIRMED");
  });

  it("handles zero decided tenders safely without NaN and always prints (n = 0)", () => {
    const empty = getEmptyLeadershipMetrics();

    expect(empty.activePipelineValueDisplay).toBe("₹0");
    expect(empty.technicalPassDisplay).toBe("N/A (n = 0)");
    expect(empty.winRateDisplay).toBe("N/A (n = 0)");
    expect(empty.lossAndSkipReasons).toEqual([]);
  });

  it("recognizes YURATECH GLOBAL PRIVATE LIMITED published GeM outcomes for self pass & win rates", () => {
    const metrics = computeLeadershipMetrics({
      tenders: [],
      publishedResults: [
        {
          id: 101,
          portal_name: "GeM",
          bid_number: "GEM/2026/B/1001",
          tender_title: "Desktop Computer",
          buyer_name: "Dibrugarh University",
          state_code: "AS",
          model_family: "YURAPC",
          bidder_name: "YURATECH GLOBAL PRIVATE LIMITED",
          technical_qualified: true,
          rank_position: 2,
          unit_price_incl_gst_inr: 76000,
          l1_unit_price_incl_gst_inr: 74890,
          gap_to_l1_percent: 1.48,
          won_contract: false,
          rejection_reason: null,
          result_date: "2026-09-09",
          is_sample_data: false,
        },
        {
          id: 102,
          portal_name: "GeM",
          bid_number: "GEM/2026/B/1002",
          tender_title: "Desktop Computer",
          buyer_name: "NHAI Hyderabad",
          state_code: "TG",
          model_family: "YURAPC",
          bidder_name: "YURATECH GLOBAL PRIVATE LIMITED",
          technical_qualified: false,
          rank_position: null,
          unit_price_incl_gst_inr: null,
          l1_unit_price_incl_gst_inr: 69500,
          gap_to_l1_percent: null,
          won_contract: false,
          rejection_reason: "Technically disqualified (reason not shown)",
          result_date: "2026-09-12",
          is_sample_data: false,
        },
      ],
      contracts: [],
      certificates: INITIAL_YURAPC_CERTIFICATES,
      companyProfile: INITIAL_COMPANY_PROFILE,
    });

    expect(metrics.technicalPassDisplay).toBe("50.0% (n = 2)");
    expect(metrics.winRateDisplay).toBe("0.0% (n = 2)");
    expect(metrics.disqualificationThemes).toHaveLength(1);
    expect(metrics.disqualificationThemes[0]?.selfAffectedCount).toBe(1);
    expect(metrics.disqualificationThemes[0]?.category).toBe("experience");
  });

  it("marks all 14 navigation modules across Phases 1–4 as Live", () => {
    expect(NAVIGATION_ITEMS).toHaveLength(14);
    for (const item of NAVIGATION_ITEMS) {
      expect(item.phaseBadge).toBe("Live");
    }
  });
});
