import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  aggregateBrandInsights,
  aggregateBuyerInsights,
  aggregateRivalProfiles,
  computeGapToL1Percent,
  formatRateWithSampleSize,
  parsePublishedResultsCsv,
} from "../src/lib/rivals";
import { TEST_PUBLISHED_RESULTS } from "./fixtures/synthetic";

describe("Phase 4 Step 4.1 — Published Results & Rival Profiles (Mandatory Sample Size n = X)", () => {
  it("always displays sample size (n = X) beside every rate and gap percentage", () => {
    expect(formatRateWithSampleSize(66.666, 3)).toBe("66.7% (n = 3)");
    expect(formatRateWithSampleSize(4.5, 2, true)).toBe("+4.5% (n = 2)");
    expect(formatRateWithSampleSize(null, 0)).toBe("N/A (n = 0)");

    const profiles = aggregateRivalProfiles(TEST_PUBLISHED_RESULTS);
    const alpha = profiles.find((p) => p.bidderName.includes("Alpha"))!;
    expect(alpha.totalBids).toBe(2);
    expect(alpha.technicalPassDisplay).toBe("100.0% (n = 2)");
    expect(alpha.winRateDisplay).toBe("50.0% (n = 2)");
    expect(alpha.avgGapDisplay).toBe("+1.9% (n = 2)");
    expect(alpha.states).toEqual(["MH", "DL"]);

    const gamma = profiles.find((p) => p.bidderName.includes("Gamma"))!;
    expect(gamma.technicalPassDisplay).toBe("50.0% (n = 2)");
    expect(gamma.rejectionReasons[0]).toContain("BIS CRS");

    const buyerSummaries = aggregateBuyerInsights(TEST_PUBLISHED_RESULTS);
    expect(buyerSummaries.length).toBeGreaterThan(0);
    const pwdBuyer = buyerSummaries.find((b) => b.stateCode === "MH");
    expect(pwdBuyer).toBeDefined();
    expect(pwdBuyer?.distinctTenders).toBe(1);
    expect(pwdBuyer?.l1SampleSize).toBe(1);
    expect(pwdBuyer?.lowestL1Inr).toBe(44850);
    expect(pwdBuyer?.medianL1Inr).toBe(44850);
    expect(pwdBuyer?.topWinnerName).toContain("Alpha");

    const brandSummaries = aggregateBrandInsights(TEST_PUBLISHED_RESULTS);
    expect(brandSummaries.length).toBeGreaterThan(0);
    const yd = brandSummaries.find((b) => b.brandName.includes("YD100"));
    expect(yd).toBeDefined();
    expect(yd?.totalBids).toBe(2);
    expect(yd?.technicalPassDisplay).toBe("100.0% (n = 2)");
    expect(yd?.winRateDisplay).toBe("50.0% (n = 2)");
    expect(yd?.medianQuoteInr).toBe(45525);
    expect(yd?.quoteSampleSize).toBe(2);
  });

  it("parses published results CSV and computes % gap to L1 cleanly", () => {
    expect(computeGapToL1Percent(46900, 45500)).toBe(3.08);
    expect(computeGapToL1Percent(45500, 0)).toBeNull();

    const csv = [
      "portal_name,bid_number,tender_title,buyer_name,state_code,model_family,bidder_name,technical_qualified,rank_position,unit_price,l1_price,won_contract,rejection_reason",
      'GeM,SAMPLE-GEM-99,"[SAMPLE DATA] Dept PCs",PWD,KA,YD100 Desktop,[SAMPLE DATA] Delta PCs,yes,2,"₹46,900","₹45,500",no,',
      "GeM,SAMPLE-GEM-99,[SAMPLE DATA] Dept PCs,PWD,KA,YD100 Desktop,[SAMPLE DATA] Epsilon PCs,no,,,,no,Missing ISO 9001",
      "GeM,,MissingBidNumberRow",
    ].join("\n");

    const parsed = parsePublishedResultsCsv(csv);
    expect(parsed.validRows).toHaveLength(2);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.validRows[0].gap_to_l1_percent).toBe(3.08);
    expect(parsed.validRows[1].technical_qualified).toBe(false);
    expect(parsed.validRows[1].rejection_reason).toBe("Missing ISO 9001");
  });

  it("enforces RLS and human-approval constraints on Phase 4 tables & sample seeds", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250004_phase4_rivals_results.sql"),
      "utf8"
    );
    const seedSql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/seed_phase4_intelligence.sql"),
      "utf8"
    );

    for (const tbl of ["published_bid_results", "rejection_library", "post_award_contracts"]) {
      expect(sql).toContain(`alter table public.${tbl} enable row level security;`);
    }
    expect(sql).toContain("rejection_library_human_approval_required");
    expect(seedSql).not.toContain("Rival OEM");
    expect(seedSql).toContain("Zero Fake Rivals");
  });
});
