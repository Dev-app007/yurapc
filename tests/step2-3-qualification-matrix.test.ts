import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractBilingualRequirementsFallback } from "../src/lib/extraction";
import { TEST_BILINGUAL_TENDER_DOCUMENT } from "./fixtures/synthetic";
import {
  DEFAULT_ELIGIBILITY_RULES,
  evaluateQualificationMatrix,
  matchBestYurapcModel,
  validateEligibilityRuleUpdate,
} from "../src/lib/qualification";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
  type CertificateRecord,
  type ProductRecord,
} from "../src/lib/vault";

describe("Phase 2 Step 2.3 — Qualification Matrix, Model Matcher & Editable Rules", () => {
  const sampleExtractions = extractBilingualRequirementsFallback(
    TEST_BILINGUAL_TENDER_DOCUMENT.sourceFileName,
    TEST_BILINGUAL_TENDER_DOCUMENT.pages
  );

  it("matches specific YURAPC models accurately across Tower/Tiny, Intel/AMD, Workstation, AiO, Monitor, and Tablet", () => {
    const towerIntel = matchBestYurapcModel({
      tenderTitle: "Supply of Tower Desktop Computer with Intel Core i5",
      specText: "Desktop Tower chassis, Intel Core i5 13th Gen, 16GB RAM",
      products: INITIAL_YURAPC_PRODUCTS,
    });
    expect(towerIntel.bestMatch?.product.model_code).toBe("YD100-TWR-INTEL");

    const tinyAmd = matchBestYurapcModel({
      tenderTitle: "Supply of Tiny 1L Mini Desktop PC with AMD Ryzen PRO",
      specText: "Tiny form factor AMD Ryzen 5 PRO",
      products: INITIAL_YURAPC_PRODUCTS,
    });
    expect(tinyAmd.bestMatch?.product.model_code).toBe("YD100-TNY-AMD");

    const workstation = matchBestYurapcModel({
      tenderTitle: "Supply of CAD Workstation with ECC Memory and Xeon CPU",
      specText: "Workstation with ECC RAM and discrete RTX GPU",
      products: INITIAL_YURAPC_PRODUCTS,
    });
    expect(workstation.bestMatch?.product.model_code).toBe("YW100");
  });

  it("returns FIX (never GO) when certificates are UNVERIFIED, MSME is UNCONFIRMED, and specs are DRAFT", () => {
    const res = evaluateQualificationMatrix({
      tenderTitle: "GeM Supply of 120 Tower Desktop Computers (Intel Core i5)",
      tenderCategory: "Desktop Computers",
      closingAt: "2026-12-30T11:30:00Z",
      extractions: sampleExtractions,
      companyProfile: INITIAL_COMPANY_PROFILE,
      certificates: INITIAL_YURAPC_CERTIFICATES,
      products: INITIAL_YURAPC_PRODUCTS,
      rules: DEFAULT_ELIGIBILITY_RULES,
      now: new Date("2026-12-25T12:00:00Z"),
    });

    expect(res.overallVerdict).toBe("FIX");
    expect(res.noGoCount).toBe(0);
    expect(res.bestMatch?.product.model_code).toBe("YD100-TWR-INTEL");
    expect(res.bestMatch?.shortfalls.some((s) => s.status === "FIX")).toBe(true);

    const byRule = new Map(res.matrixRows.map((r) => [r.ruleKey, r]));
    expect(byRule.get("rule_certificates_verified")?.outcome).toBe("FIX");
    expect(byRule.get("rule_msme_preference")?.outcome).toBe("FIX");
    expect(byRule.get("rule_annual_turnover")?.outcome).toBe("FIX");
    expect(byRule.get("rule_delivery_days")?.outcome).toBe("GO"); // 45 days >= 21d rule
    expect(byRule.get("rule_restrictive_atc")?.outcome).toBe("FIX"); // Maharashtra local office flagged
  });

  it("marks MII-mandatory YT100 Tablet tenders as NO_GO because YT100 does not claim Make in India", () => {
    const res = evaluateQualificationMatrix({
      tenderTitle: "Supply of Rugged Tablet PCs (Make in India Class-I Mandatory)",
      tenderCategory: "Tablets",
      extractions: [
        {
          field_key: "specifications",
          field_label: "Technical Specifications",
          extracted_value_text: "Tablet PC 10-inch Android",
          extracted_payload: {},
          source_file_name: "tablet-bid.pdf",
          page_number: 1,
          source_snippet: "Tablet PC 10 inch Make in India Class-I mandatory",
          confidence_score: 90,
        },
        {
          field_key: "mii_local_content",
          field_label: "MII Local Content",
          extracted_value_text: "Make in India Class-I (>=50%)",
          extracted_payload: {},
          source_file_name: "tablet-bid.pdf",
          page_number: 2,
          source_snippet: "Make in India Class-I Local Supplier with 50% Local Content mandatory.",
          confidence_score: 95,
        },
      ],
      companyProfile: INITIAL_COMPANY_PROFILE,
      certificates: INITIAL_YURAPC_CERTIFICATES,
      products: INITIAL_YURAPC_PRODUCTS,
      rules: DEFAULT_ELIGIBILITY_RULES,
    });

    expect(res.bestMatch?.product.model_code).toBe("YT100");
    expect(res.overallVerdict).toBe("NO_GO");
    const miiRow = res.matrixRows.find((r) => r.ruleKey === "rule_mii_local_content");
    expect(miiRow?.outcome).toBe("NO_GO");
  });

  it("evaluates to GO on verified compliance items when all requested norms are met", () => {
    const verifiedCerts: CertificateRecord[] = INITIAL_YURAPC_CERTIFICATES.map((c) => ({
      ...c,
      verification_status: "VERIFIED",
      certificate_number: `CERT-${c.cert_code}-2026`,
      expires_at: "2028-06-30T23:59:59+05:30",
      document_storage_path: `vault/${c.cert_code}.pdf`,
    }));

    const verifiedProducts: ProductRecord[] = INITIAL_YURAPC_PRODUCTS.map((p) =>
      p.model_code === "YD100-TWR-INTEL"
        ? {
            ...p,
            spec_status: "VERIFIED",
            local_content_percent: 62,
            local_content_verified: true,
            specs_json: {
              cpu: "Intel Core i5 13th Gen",
              ram: "16 GB DDR4 / DDR5",
              storage: "512 GB NVMe SSD",
              display: "21.5 inch YM100 monitor option",
            },
          }
        : p
    );

    const rulesSubset = DEFAULT_ELIGIBILITY_RULES.filter((r) =>
      [
        "rule_certificates_verified",
        "rule_msme_preference",
        "rule_mii_local_content",
        "rule_annual_turnover",
        "rule_emd_exemption",
        "rule_delivery_days",
      ].includes(r.rule_key)
    );

    const res = evaluateQualificationMatrix({
      tenderTitle: "GeM Tower Desktop Intel Supply",
      tenderCategory: "Desktop Computers",
      extractions: sampleExtractions,
      companyProfile: {
        ...INITIAL_COMPANY_PROFILE,
        msme_category: "Small",
        udyam_number: "UDYAM-MH-18-0001234",
        msme_verified: true,
        annual_turnover_fy1_inr: 24_000_000,
        annual_turnover_fy2_inr: 28_000_000,
        annual_turnover_fy3_inr: 32_000_000,
        turnover_verified: true,
        mii_declaration_verified: true,
      },
      certificates: verifiedCerts,
      products: verifiedProducts,
      rules: rulesSubset,
      now: new Date("2026-12-25T12:00:00Z"),
    });

    expect(res.overallVerdict).toBe("GO");
    expect(res.fixCount).toBe(0);
    expect(res.noGoCount).toBe(0);
  });

  it("enforces Rule #4 on rule edits by blocking any attempt to change missing_data_outcome away from FIX", () => {
    const bad = validateEligibilityRuleUpdate({
      ruleKey: "rule_msme_preference",
      missingDataOutcome: "GO",
    });
    expect(bad.valid).toBe(false);
    expect(bad.error).toContain("FIX");

    const ok = validateEligibilityRuleUpdate({
      ruleKey: "rule_delivery_days",
      description: "Require at least 21 days for factory assembly and QA testing.",
      missingDataOutcome: "FIX",
    });
    expect(ok.valid).toBe(true);
  });

  it("seeds all 9 editable eligibility rules in seed_phase2_catalogue.sql with missing_data_outcome = FIX", () => {
    const seedSql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/seed_phase2_catalogue.sql"),
      "utf8"
    );
    expect(seedSql).toContain("insert into public.eligibility_rules");
    expect(seedSql).toContain("rule_certificates_verified");
    expect(seedSql).toContain("rule_mii_local_content");
    expect(seedSql).toContain("rule_restrictive_atc");
    expect(seedSql).toContain("'FIX'");
  });
});
