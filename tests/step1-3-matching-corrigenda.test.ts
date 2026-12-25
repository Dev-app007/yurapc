import { describe, expect, it } from "vitest";
import { computeCorrigendumDiff, type TenderSnapshot } from "../src/lib/corrigenda";
import {
  DEFAULT_MATCHING_PROFILE,
  evaluateTenderMatch,
  parseCommaList,
} from "../src/lib/matching";

describe("Explainable Tender Matching Engine (Phase 1, Step 1.3)", () => {
  it("matches YURAPC products, category, keywords, and priority state with clear reasons", () => {
    const res = evaluateTenderMatch({
      title: "[SAMPLE DATA] Supply of 80 YD100 Desktop Computers (Tower)",
      category: "Desktop Computers",
      stateCode: "MH",
      buyerName: "Higher Education Dept",
    });

    expect(res.matchStatus).toBe("matched");
    expect(res.matchScore).toBeGreaterThanOrEqual(70);
    expect(res.matchedProducts).toContain("YD100 Desktop");
    expect(res.reasons.some((r) => r.kind === "product" && r.message.includes("YD100"))).toBe(true);
    expect(res.reasons.some((r) => r.kind === "state" && r.message.includes("MH"))).toBe(true);
  });

  it("ignores tenders hitting exclusion keywords and explains which exclusion matched", () => {
    const res = evaluateTenderMatch({
      title: "[SAMPLE DATA] Annual Supply of Printer Toner and Cartridge for Desktops",
      category: "Consumables",
      stateCode: "MH",
    });

    expect(res.matchStatus).toBe("ignored");
    expect(res.matchScore).toBe(0);
    expect(res.reasons[0].kind).toBe("exclusion");
    expect(res.reasons[0].message).toContain("toner");
  });

  it("ignores tenders from excluded states", () => {
    const res = evaluateTenderMatch(
      {
        title: "[SAMPLE DATA] Supply of YW100 Workstations",
        category: "Workstations",
        stateCode: "KL",
      },
      {
        ...DEFAULT_MATCHING_PROFILE,
        excludedStates: ["KL"],
      }
    );

    expect(res.matchStatus).toBe("ignored");
    expect(res.reasons[0].message).toContain("KL");
  });

  it("flags vague state-only tenders as needs_review instead of dropping silently", () => {
    const res = evaluateTenderMatch({
      title: "[SAMPLE DATA] General IT Infrastructure Upgrade",
      category: "IT Services",
      stateCode: "MH",
    });

    expect(res.matchStatus).toBe("needs_review");
    expect(res.matchScore).toBe(15);
  });

  it("deduplicates comma-separated rule lists cleanly", () => {
    expect(parseCommaList("MH, KA, mh, , DL ")).toEqual(["MH", "KA", "mh", "DL"]);
  });
});

describe("Corrigendum Before/After Diff Engine (Phase 1, Step 1.3)", () => {
  it("computes changed fields with IST timestamps and INR Lakh/Crore formatting", () => {
    const before: TenderSnapshot = {
      title: "[SAMPLE DATA] Supply of 80 YD100 Desktops",
      buyer_name: "State Education Dept",
      department_name: "IT Cell",
      state_code: "MH",
      category: "Desktop Computers",
      estimated_value_inr: 4_850_000,
      emd_amount_inr: 97_000,
      closing_at: "2026-12-30T11:30:00.000Z", // 30 Dec 2026, 17:00 IST
    };

    const after: TenderSnapshot = {
      ...before,
      estimated_value_inr: 5_400_000,
      closing_at: "2027-01-09T12:00:00.000Z", // 09 Jan 2027, 17:30 IST
    };

    const { changedFields, diffs } = computeCorrigendumDiff(before, after);
    expect(changedFields).toEqual(["closing_at", "estimated_value_inr"]);
    expect(diffs).toHaveLength(2);

    expect(diffs[0].beforeValue).toContain("30 Dec 2026");
    expect(diffs[0].beforeValue).toContain("IST");
    expect(diffs[0].afterValue).toContain("09 Jan 2027");
    expect(diffs[0].afterValue).toContain("17:30 IST");

    expect(diffs[1].beforeValue).toBe("₹48.50 L");
    expect(diffs[1].afterValue).toBe("₹54.00 L");
  });
});
