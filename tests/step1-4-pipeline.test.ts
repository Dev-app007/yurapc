import { describe, expect, it } from "vitest";
import {
  buildPipelineCsvExport,
  DEFAULT_PIPELINE_FILTERS,
  filterPipelineTenders,
  summarizeByStage,
  type PipelineTenderRecord,
} from "../src/lib/pipeline";
import { PIPELINE_STAGES, validateStageTransition } from "../src/lib/sources";

const SAMPLE_TENDERS: PipelineTenderRecord[] = [
  {
    id: 1,
    portal_name: "Sample GeM",
    bid_number: "SAMPLE-GEM-2026-001",
    title: "[SAMPLE DATA] YD100 Desktops",
    buyer_name: "Higher Ed Dept",
    state_code: "MH",
    category: "Desktop Computers",
    estimated_value_inr: 4_850_000,
    closing_at: "2026-12-26T06:00:00.000Z", // +12h from reference now
    stage: "New",
    match_status: "matched",
    match_score: 75,
    match_reasons: [],
    matched_products: ["YD100 Desktop"],
    corrigendum_count: 1,
    is_sample_data: true,
    created_at: "2026-12-25T10:00:00.000Z",
  },
  {
    id: 2,
    portal_name: "Sample CPPP",
    bid_number: "SAMPLE-CPPP-2026-014",
    title: "[SAMPLE DATA] YW100 Workstations",
    buyer_name: "PSU Lab",
    state_code: "KA",
    category: "Workstations",
    estimated_value_inr: 16_500_000,
    closing_at: "2026-12-27T18:00:00.000Z", // +60h (under 3d)
    stage: "Go",
    match_status: "matched",
    match_score: 85,
    match_reasons: [],
    matched_products: ["YW100 Workstation"],
    corrigendum_count: 0,
    is_sample_data: true,
    created_at: "2026-12-25T10:05:00.000Z",
  },
  {
    id: 3,
    portal_name: "Sample GeM",
    bid_number: "SAMPLE-GEM-2026-099",
    title: "=CMD Formula Risk Title",
    buyer_name: "District Office",
    state_code: "MH",
    category: "Consumables",
    estimated_value_inr: 420_000,
    closing_at: "2026-12-24T06:00:00.000Z", // expired
    stage: "Skipped",
    skip_reason: "Exclusion keyword toner matched",
    match_status: "ignored",
    match_score: 0,
    match_reasons: [],
    matched_products: [],
    corrigendum_count: 0,
    is_sample_data: true,
    created_at: "2026-12-25T10:10:00.000Z",
  },
];

describe("Pipeline Filtering, Stage Aggregation & Export (Phase 1, Step 1.4)", () => {
  const refNow = new Date("2026-12-25T18:00:00.000Z");

  it("filters by stage, state, match status, search query, and closing window", () => {
    expect(
      filterPipelineTenders(
        SAMPLE_TENDERS,
        { ...DEFAULT_PIPELINE_FILTERS, stateCode: "MH", matchStatus: "matched" },
        refNow
      ).map((t) => t.id)
    ).toEqual([1]);

    expect(
      filterPipelineTenders(
        SAMPLE_TENDERS,
        { ...DEFAULT_PIPELINE_FILTERS, closingWindow: "under_24h" },
        refNow
      ).map((t) => t.id)
    ).toEqual([1]);

    expect(
      filterPipelineTenders(
        SAMPLE_TENDERS,
        { ...DEFAULT_PIPELINE_FILTERS, closingWindow: "under_3d" },
        refNow
      ).map((t) => t.id)
    ).toEqual([1, 2]);

    expect(
      filterPipelineTenders(
        SAMPLE_TENDERS,
        { ...DEFAULT_PIPELINE_FILTERS, search: "Workstation" },
        refNow
      ).map((t) => t.id)
    ).toEqual([2]);
  });

  it("computes counts and total INR values across all 10 pipeline stages", () => {
    const summary = summarizeByStage(SAMPLE_TENDERS);
    expect(Object.keys(summary)).toEqual([...PIPELINE_STAGES]);
    expect(summary.New).toEqual({ count: 1, totalInr: 4_850_000 });
    expect(summary.Go).toEqual({ count: 1, totalInr: 16_500_000 });
    expect(summary.Skipped).toEqual({ count: 1, totalInr: 420_000 });
    expect(summary.Won).toEqual({ count: 0, totalInr: 0 });
  });

  it("exports CSV with IST dates, INR Lakh/Crore display, and formula-injection sanitization", () => {
    const csv = buildPipelineCsvExport([SAMPLE_TENDERS[2]]);
    expect(csv).toContain("Closing (IST)");
    expect(csv).toContain("₹4.20 L");
    expect(csv).toContain("'=CMD Formula Risk Title");
    expect(csv).not.toContain(",=CMD");
  });

  it("strictly requires a meaningful skip reason for Skipped stage", () => {
    expect(validateStageTransition("Skipped", "").valid).toBe(false);
    expect(validateStageTransition("Skipped", "abc").valid).toBe(false);
    expect(validateStageTransition("Skipped", "Insufficient EMD margin").valid).toBe(true);
    expect(validateStageTransition("Reviewing", null).valid).toBe(true);
  });
});
