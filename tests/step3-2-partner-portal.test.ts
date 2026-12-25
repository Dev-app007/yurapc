import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  INITIAL_SAMPLE_SI_DEALS,
  filterAndSanitizeDealsForCaller,
  generatePartnerMafDocument,
  validatePartnerDealSubmission,
} from "../src/lib/partner-portal";

describe("Phase 3 Step 3.2 — SI Partner Portal Isolation & Zero Price Coordination (Rule #5)", () => {
  it("isolates SI Partner A strictly from SI Partner B deals and strips internal reviewer notes", () => {
    const partner1Deals = filterAndSanitizeDealsForCaller({
      deals: INITIAL_SAMPLE_SI_DEALS,
      callerRole: "si_partner",
      callerPartnerId: 1,
    });
    expect(partner1Deals).toHaveLength(1);
    expect(partner1Deals[0].partner_id).toBe(1);
    expect(partner1Deals[0].internal_reviewer_notes).toBeUndefined();

    const partner2Deals = filterAndSanitizeDealsForCaller({
      deals: INITIAL_SAMPLE_SI_DEALS,
      callerRole: "si_partner",
      callerPartnerId: 2,
    });
    expect(partner2Deals).toHaveLength(1);
    expect(partner2Deals[0].partner_id).toBe(2);

    const unmappedPartner = filterAndSanitizeDealsForCaller({
      deals: INITIAL_SAMPLE_SI_DEALS,
      callerRole: "si_partner",
      callerPartnerId: null,
    });
    expect(unmappedPartner).toHaveLength(0);

    const financeBlocked = filterAndSanitizeDealsForCaller({
      deals: INITIAL_SAMPLE_SI_DEALS,
      callerRole: "finance",
      callerPartnerId: null,
    });
    expect(financeBlocked).toHaveLength(0);

    const internalAll = filterAndSanitizeDealsForCaller({
      deals: INITIAL_SAMPLE_SI_DEALS,
      callerRole: "bid_manager",
      callerPartnerId: null,
    });
    expect(internalAll).toHaveLength(2);
  });

  it("forbids any price, margin, discount, or bid-coordination field or text inside Partner Portal", () => {
    const keyViolation = validatePartnerDealSubmission({
      portalName: "GeM",
      bidNumber: "GEM-100",
      tenderTitle: "YD100 Desktop Lot",
      buyerName: "PWD",
      quantity: 20,
      unit_price: 45000,
    });
    expect(keyViolation.valid).toBe(false);
    expect(keyViolation.error).toContain("Rule #5");

    const textViolation = validatePartnerDealSubmission({
      portalName: "GeM",
      bidNumber: "GEM-100",
      tenderTitle: "YD100 Desktop Unit Price ₹45,000",
      buyerName: "PWD",
      quantity: 20,
    });
    expect(textViolation.valid).toBe(false);

    const clean = validatePartnerDealSubmission({
      portalName: "GeM",
      bidNumber: "SAMPLE-MAF-01",
      tenderTitle: "[SAMPLE DATA] YD100 Desktop Lot",
      buyerName: "PWD Pune",
      quantity: 40,
    });
    expect(clean.valid).toBe(true);
  });

  it("generates strictly non-financial MAF letters with zero prices or discount advice", () => {
    const maf = generatePartnerMafDocument({
      partnerCompanyName: "[SAMPLE DATA] Sahyadri IT Integrators Pvt Ltd",
      portalName: "GeM",
      bidNumber: "SAMPLE-MAF-01",
      tenderTitle: "[SAMPLE DATA] Collectorate Desktop Lot",
      buyerName: "Pune Collectorate",
      modelCode: "YD100-TWR-INTEL",
      quantity: 65,
    });

    expect(maf).toContain("YURATECH GLOBAL PRIVATE LIMITED");
    expect(maf).toContain("YD100-TWR-INTEL");
    expect(maf).not.toMatch(/₹|INR|unit price|margin|discount/i);
  });

  it("enforces database-level isolation and zero pricing columns on si_deal_registrations", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250003_phase3_prepare_price.sql"),
      "utf8"
    );
    const dealTableBlock = sql.slice(
      sql.indexOf("create table if not exists public.si_deal_registrations"),
      sql.indexOf("create table if not exists public.pricing_desks")
    );
    expect(dealTableBlock.toLowerCase()).not.toContain("price");
    expect(dealTableBlock.toLowerCase()).not.toContain("margin");
    expect(dealTableBlock.toLowerCase()).not.toContain("discount");
    expect(sql).toContain("private.is_user_in_partner(partner_id)");
  });
});
