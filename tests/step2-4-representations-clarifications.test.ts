import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractBilingualRequirementsFallback } from "../src/lib/extraction";
import { TEST_BILINGUAL_TENDER_DOCUMENT } from "./fixtures/synthetic";
import {
  canTransitionRepresentationStatus,
  evaluateClarificationUrgency,
  scanAndDraftRestrictiveClauses,
} from "../src/lib/representations-clarifications";

describe("Phase 2 Step 2.4 — Restrictive Clause Drafter & Urgent Clarifications", () => {
  it("flags restrictive local office, state registration, and brand-specific clauses as DRAFT awaiting human review", () => {
    const sampleExtracts = extractBilingualRequirementsFallback(
      TEST_BILINGUAL_TENDER_DOCUMENT.sourceFileName,
      TEST_BILINGUAL_TENDER_DOCUMENT.pages
    );

    const detected = scanAndDraftRestrictiveClauses({
      tenderTitle: "GeM Supply of Desktops — Maharashtra Dept",
      portalName: "GeM",
      bidNumber: "GEM/2026/B/001",
      extractions: sampleExtracts,
      additionalText:
        "State registration required in UP prior to bid. Only HP or Dell allowed with no equivalent accepted.",
    });

    const categories = new Set(detected.map((d) => d.clauseCategory));
    expect(categories.has("local_office")).toBe(true);
    expect(categories.has("state_registration")).toBe(true);
    expect(categories.has("brand_specific")).toBe(true);

    for (const item of detected) {
      expect(item.reviewStatus).toBe("DRAFT");
      expect(item.draftRepresentationText).toContain("do not auto-submit");
      expect(item.clauseQuote.length).toBeGreaterThan(5);
    }
  });

  it("blocks marking a representation Submitted unless HUMAN_APPROVED first (Rule #1 / Safety Gate)", () => {
    const blocked = canTransitionRepresentationStatus("DRAFT", "SUBMITTED");
    expect(blocked.valid).toBe(false);
    expect(blocked.reason).toContain("HUMAN_APPROVED");

    const approveFirst = canTransitionRepresentationStatus("DRAFT", "HUMAN_APPROVED");
    expect(approveFirst.valid).toBe(true);

    const submitAfterApproval = canTransitionRepresentationStatus("HUMAN_APPROVED", "SUBMITTED");
    expect(submitAfterApproval.valid).toBe(true);
  });

  it("auto-escalates buyer clarifications due within 24h to critical urgency", () => {
    const now = new Date("2026-12-25T12:00:00Z");

    const under24h = evaluateClarificationUrgency("2026-12-26T06:00:00Z", "normal", now);
    expect(under24h.valid).toBe(true);
    expect(under24h.effectiveUrgency).toBe("critical");
    expect(under24h.alertSeverity).toBe("critical");

    const under48h = evaluateClarificationUrgency("2026-12-27T04:00:00Z", "normal", now);
    expect(under48h.valid).toBe(true);
    expect(under48h.effectiveUrgency).toBe("urgent");
    expect(under48h.alertSeverity).toBe("warning");

    const invalidDate = evaluateClarificationUrgency("not-a-date", "urgent", now);
    expect(invalidDate.valid).toBe(false);
  });

  it("enforces RLS and internal-only boundaries across every Phase 2 table", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250002_phase2_qualify.sql"),
      "utf8"
    );
    const tables = [
      ...sql.matchAll(/create table if not exists public\.([a-z0-9_]+)/g),
    ].map((m) => m[1]);

    expect(tables).toEqual(
      expect.arrayContaining([
        "company_compliance_profile",
        "products",
        "certificates",
        "eligibility_rules",
        "tender_extractions",
        "qualification_matrix_items",
        "restrictive_clauses_and_representations",
        "buyer_clarifications",
      ])
    );

    for (const tbl of tables) {
      expect(sql).toContain(`alter table public.${tbl} enable row level security;`);
    }
    expect(sql).not.toContain("'si_partner'");
  });
});
