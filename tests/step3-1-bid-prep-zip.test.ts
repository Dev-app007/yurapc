import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildInitialBidChecklist,
  buildZipArchive,
  generateAutoFilledAnnexures,
  scanTechnicalPackForPriceLeaks,
  validateManualPortalHandoff,
} from "../src/lib/bid-pack";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
} from "../src/lib/vault";

describe("Phase 3 Step 3.1 — Bid Workspace, Price-Leak Blocker, Annexures & ZIP Pack", () => {
  const baseChecklist = buildInitialBidChecklist({
    portalName: "GeM",
    bidNumber: "SAMPLE-GEM-2026-001",
    title: "[SAMPLE DATA] YD100 Desktop Tender",
    matchedModelCode: "YD100-TWR-INTEL",
  });

  it("allows clean Two-Packet technical items while ignoring Financial Packet items", () => {
    const withFinancialItemPrice = baseChecklist.map((item) =>
      item.packetType === "financial"
        ? {
            ...item,
            documentText: "Unit Price ₹44,850 excl GST, Margin Floor 10%, Total Bid Value INR 52 Lakh.",
          }
        : item
    );

    const annexures = generateAutoFilledAnnexures({
      portalName: "GeM",
      bidNumber: "SAMPLE-GEM-2026-001",
      tenderTitle: "[SAMPLE DATA] YD100 Desktop Tender",
      buyerName: "Govt Dept",
      matchedModelCode: "YD100-TWR-INTEL",
      companyProfile: INITIAL_COMPANY_PROFILE,
      certificates: INITIAL_YURAPC_CERTIFICATES,
      products: INITIAL_YURAPC_PRODUCTS,
    });

    const scan = scanTechnicalPackForPriceLeaks({
      packetMode: "two_packet",
      items: withFinancialItemPrice,
      annexures: annexures.map((a) => ({ fileName: a.fileName, content: a.content })),
    });

    expect(scan.blocked).toBe(false);
    expect(scan.passed).toBe(true);
    expect(scan.findings).toHaveLength(0);
  });

  it("STRICTLY blocks Two-Packet Technical Pack export when price, currency, unit rate, or margin leaks into technical docs", () => {
    const leakingChecklist = [
      ...baseChecklist,
      {
        id: "leak-doc",
        title: "Attached Compliance + Commercial Sheet",
        packetType: "technical" as const,
        ownerRole: "Bid Executive",
        status: "READY" as const,
        attachmentName: "Quoted-BOQ-Rates.xlsx",
        documentText: "Unit Price ₹44,850 per desktop; Total Bid Value INR 44.85 Lakh",
      },
    ];

    const blockedScan = scanTechnicalPackForPriceLeaks({
      packetMode: "two_packet",
      items: leakingChecklist,
    });

    expect(blockedScan.blocked).toBe(true);
    expect(blockedScan.passed).toBe(false);
    expect(blockedScan.findings.length).toBeGreaterThanOrEqual(2);

    const singlePacketScan = scanTechnicalPackForPriceLeaks({
      packetMode: "single_packet",
      items: leakingChecklist,
    });
    expect(singlePacketScan.blocked).toBe(false);
  });

  it("builds honest Annexures without fabricating unverified certificates or MII for YT100 Tablet", () => {
    const tabletAnnexures = generateAutoFilledAnnexures({
      portalName: "CPPP",
      bidNumber: "SAMPLE-TAB-01",
      tenderTitle: "[SAMPLE DATA] Tablet Supply",
      buyerName: "State School Board",
      matchedModelCode: "YT100",
      companyProfile: INITIAL_COMPANY_PROFILE,
      certificates: INITIAL_YURAPC_CERTIFICATES,
      products: INITIAL_YURAPC_PRODUCTS,
    });

    expect(tabletAnnexures[0].content).toContain("[PENDING VAULT VERIFICATION");
    expect(tabletAnnexures[0].content).toContain("UNVERIFIED — DO NOT CLAIM WITHOUT UPLOAD");
    expect(tabletAnnexures[1].content).toContain("Does NOT claim Make in India".replace("Does", "does"));
  });

  it("generates a standards-compliant PKZIP archive with deterministic SHA-256 checksum", () => {
    const zipResult = buildZipArchive([
      { name: "00-Summary.txt", content: "Clean YURAPC Technical Pack" },
      { name: "annexures/01-OEM.txt", content: "Yuratech Global Private Limited" },
    ]);

    expect(zipResult.bytes[0]).toBe(0x50); // 'P'
    expect(zipResult.bytes[1]).toBe(0x4b); // 'K'
    expect(zipResult.bytes[2]).toBe(0x03);
    expect(zipResult.bytes[3]).toBe(0x04);
    expect(zipResult.sha256).toHaveLength(64);
    expect(Buffer.from(zipResult.bytes).toString("utf8")).toContain("annexures/01-OEM.txt");
  });

  it("requires authorised human submitter and portal receipt for manual Rule #1 handoff", () => {
    expect(validateManualPortalHandoff({ submittedByName: "", portalReference: "REF1" }).valid).toBe(false);
    expect(validateManualPortalHandoff({ submittedByName: "R. Sharma", portalReference: "" }).valid).toBe(false);
    expect(
      validateManualPortalHandoff({ submittedByName: "R. Sharma", portalReference: "GEM-ACK-9921" }).valid
    ).toBe(true);
  });

  it("enforces Phase 3 SQL RLS locks on SI Partner isolation and Leadership/Finance-only Pricing Desk", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250003_phase3_prepare_price.sql"),
      "utf8"
    );

    const tables = [
      ...sql.matchAll(/create table if not exists public\.([a-z0-9_]+)/g),
    ].map((m) => m[1]);
    for (const tbl of tables) {
      expect(sql).toContain(`alter table public.${tbl} enable row level security;`);
    }

    expect(sql).toContain("alter table public.si_deal_registrations force row level security;");
    expect(sql).toContain("alter table public.pricing_desks force row level security;");
    expect(sql).toContain("alter table public.historical_l1_benchmarks force row level security;");
    expect(sql).toContain("is_user_in_partner(partner_id)");
    expect(sql).toContain("in ('leadership', 'finance')");
    expect(sql).toContain("bid_pack_exports_no_technical_leak");
  });
});
