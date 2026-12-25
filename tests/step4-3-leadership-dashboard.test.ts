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

  it("marks all 14 navigation modules across Phases 1–4 as Live", () => {
    expect(NAVIGATION_ITEMS).toHaveLength(14);
    for (const item of NAVIGATION_ITEMS) {
      expect(item.phaseBadge).toBe("Live");
    }
  });
});
