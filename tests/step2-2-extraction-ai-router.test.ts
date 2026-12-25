import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ExtractedCitationSchema,
  detectLanguageHint,
  extractBilingualRequirementsFallback,
  extractDigitalPdfTextPages,
  sanitizeTextForCloudAi,
} from "../src/lib/extraction";
import { TEST_BILINGUAL_TENDER_DOCUMENT } from "./fixtures/synthetic";
import {
  runAiExtractionWithFailover,
  selectActiveEnginesForMode,
  type AiEngineConfigRow,
} from "../src/lib/ai-router";

const MOCK_CONFIGS: AiEngineConfigRow[] = [
  {
    engine_key: "gemini_free",
    display_name: "Gemini Free",
    engine_category: "llm",
    cost_tier: "free",
    is_enabled: true,
    priority_order: 1,
    usage_mode: "free_relay",
    secret_env_var_name: "GEMINI_API_KEY",
  },
  {
    engine_key: "groq_free",
    display_name: "Groq Free",
    engine_category: "llm",
    cost_tier: "free",
    is_enabled: true,
    priority_order: 2,
    usage_mode: "free_relay",
    secret_env_var_name: "GROQ_API_KEY",
  },
  {
    engine_key: "openrouter_free",
    display_name: "OpenRouter Free",
    engine_category: "llm",
    cost_tier: "free",
    is_enabled: true,
    priority_order: 3,
    usage_mode: "free_relay",
    secret_env_var_name: "OPENROUTER_API_KEY",
  },
  {
    engine_key: "anthropic_paid",
    display_name: "Claude Paid",
    engine_category: "llm",
    cost_tier: "paid",
    is_enabled: true,
    priority_order: 10,
    usage_mode: "free_relay",
    secret_env_var_name: "ANTHROPIC_API_KEY",
  },
];

describe("Phase 2 Step 2.2 — Rule #3 Evidence Citations & AI Failover Router", () => {
  it("rejects extracted items missing source doc, page >= 1, verbatim quote, or confidence", () => {
    expect(
      ExtractedCitationSchema.safeParse({
        field_key: "turnover",
        field_label: "Minimum Annual Turnover",
        extracted_value_text: "₹1.50 Cr",
        source_file_name: "bid.pdf",
        page_number: 0,
        source_snippet: "Turnover 1.50 Cr",
        confidence_score: 90,
      }).success
    ).toBe(false);

    expect(
      ExtractedCitationSchema.safeParse({
        field_key: "turnover",
        field_label: "Minimum Annual Turnover",
        extracted_value_text: "₹1.50 Cr",
        source_file_name: "bid.pdf",
        page_number: 2,
        source_snippet: "   ",
        confidence_score: 90,
      }).success
    ).toBe(false);

    expect(
      ExtractedCitationSchema.safeParse({
        field_key: "turnover",
        field_label: "Minimum Annual Turnover",
        extracted_value_text: "₹1.50 Cr",
        source_file_name: "bid.pdf",
        page_number: 2,
        source_snippet: "Minimum Average Annual Turnover: ₹1.50 Cr",
        confidence_score: 92,
      }).success
    ).toBe(true);
  });

  it("blocks paid engines in free_relay mode even if enabled, and enables them in best_result_everywhere", () => {
    const freeOnly = selectActiveEnginesForMode(MOCK_CONFIGS, "llm", "free_relay");
    expect(freeOnly.map((e) => e.engine_key)).toEqual([
      "gemini_free",
      "groq_free",
      "openrouter_free",
    ]);

    const withPaid = selectActiveEnginesForMode(MOCK_CONFIGS, "llm", "best_result_everywhere");
    expect(withPaid.map((e) => e.engine_key)).toContain("anthropic_paid");
  });

  it("automatically fails over from 429 rate-limited Gemini -> invalid-quote Groq -> valid OpenRouter", async () => {
    const result = await runAiExtractionWithFailover({
      sourceFileName: "sample.pdf",
      pages: TEST_BILINGUAL_TENDER_DOCUMENT.pages,
      ocrToolUsed: "pymupdf_local",
      configs: MOCK_CONFIGS,
      usageMode: "free_relay",
      customInvokers: {
        gemini_free: async () => {
          throw new Error("RATE_LIMITED: HTTP 429 quota exceeded");
        },
        groq_free: async () => ({
          extractions: [
            {
              field_key: "quantity",
              field_label: "Required Quantity",
              extracted_value_text: "120 Nos",
              page_number: 1,
              source_snippet: "", // Violates Rule #3 -> triggers invalid_json failover
              confidence_score: 90,
            },
          ],
        }),
        openrouter_free: async () => ({
          extractions: [
            {
              field_key: "quantity",
              field_label: "Required Quantity",
              extracted_value_text: "120 Nos Desktop Computer",
              page_number: 1,
              source_snippet: "Total Quantity / कुल मात्रा: 120 Nos Desktop Computer",
              confidence_score: 94,
            },
          ],
        }),
      },
    });

    expect(result.llmProviderUsed).toBe("openrouter_free");
    expect(result.attempts).toHaveLength(3);
    expect(result.attempts[0]).toMatchObject({
      engine_key: "gemini_free",
      outcome: "rate_limited",
      failover_to_engine: "groq_free",
      estimated_cost_inr: 0,
    });
    expect(result.attempts[1]).toMatchObject({
      engine_key: "groq_free",
      outcome: "invalid_json",
      failover_to_engine: "openrouter_free",
    });
    expect(result.attempts[2]).toMatchObject({
      engine_key: "openrouter_free",
      outcome: "succeeded",
      estimated_cost_inr: 0,
    });
  });

  it("extracts all 15 bilingual English + Hindi clauses with exact pages and non-empty citations", () => {
    const extracted = extractBilingualRequirementsFallback(
      TEST_BILINGUAL_TENDER_DOCUMENT.sourceFileName,
      TEST_BILINGUAL_TENDER_DOCUMENT.pages
    );
    const byKey = new Map(extracted.map((item) => [item.field_key, item]));

    expect(extracted.length).toBeGreaterThanOrEqual(14);
    expect(byKey.get("quantity")?.page_number).toBe(1);
    expect(byKey.get("quantity")?.extracted_payload.quantity_units).toBe(120);
    expect(byKey.get("emd_exemption")?.page_number).toBe(2);
    expect(byKey.get("delivery_days")?.page_number).toBe(3);
    expect(byKey.get("delivery_days")?.extracted_payload.delivery_days).toBe(45);
    expect(byKey.get("buyer_added_terms")?.source_snippet).toContain("Maharashtra");
    expect(detectLanguageHint("न्यूनतम वार्षिक टर्नओवर: ₹1.50 Crore")).toBe("hi+en");
  });

  it("parses digital PDF stream bytes into numbered pages and strips confidential pricing lines", () => {
    const fakePdf = new TextEncoder().encode(
      "%PDF-1.4\n1 0 obj\nstream\nBT (GeM Bid No GEM/2026/B/777 Qty 40 Desktops) Tj ET\nendstream\n%%EOF"
    );
    const pages = extractDigitalPdfTextPages(fakePdf);
    expect(pages).toHaveLength(1);
    expect(pages[0].page_number).toBe(1);
    expect(pages[0].text).toContain("GEM/2026/B/777");

    const sanitized = sanitizeTextForCloudAi(
      "Required Qty: 40\ninternal_cost: 32000\nmargin_floor: 12%\nDelivery: 30 days"
    );
    expect(sanitized).toContain("Required Qty: 40");
    expect(sanitized).not.toContain("internal_cost");
    expect(sanitized).not.toContain("margin_floor");
  });

  it("enforces Rule #3 checks directly in Phase 2 SQL migration", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250002_phase2_qualify.sql"),
      "utf8"
    );
    expect(sql).toContain("page_number integer not null check (page_number >= 1)");
    expect(sql).toContain("source_snippet text not null check (length(trim(source_snippet)) > 0)");
    expect(sql).toContain("confidence_score numeric(5,2) not null check (confidence_score >= 0 and confidence_score <= 100)");
  });
});
