import { describe, expect, it } from "vitest";
import {
  buildTenderDedupKey,
  deduplicateTenderBatch,
  extractDigitalPdfHints,
  parseAlertEmail,
  parseInrAmount,
  parseIstDateTimeToIso,
  parseTenderCsv,
} from "../src/lib/ingestion";
import { testLicensedFeedAdapter } from "./fixtures/synthetic";
import { computeBufferSha256, runTenderIntakeBatch } from "../src/lib/intake-service";
import { isDevDirectAccessEnabled, resolveEffectiveDevRole } from "../src/lib/dev-auth";
import type { AuthenticatedProfile } from "../src/lib/server-auth";

describe("CSV, Email, PDF & Feed Parsers (Phase 1, Step 1.2)", () => {
  it("parses INR amounts in rupees, Lakhs, and Crores accurately", () => {
    expect(parseInrAmount("48,50,000")).toBe(4_850_000);
    expect(parseInrAmount("₹48.50 L")).toBe(4_850_000);
    expect(parseInrAmount("1.65 Cr")).toBe(16_500_000);
    expect(parseInrAmount("")).toBeNull();
  });

  it("parses IST date strings accurately to UTC ISO", () => {
    // 30 Dec 2026 17:00 IST == 30 Dec 2026 11:30 UTC
    expect(parseIstDateTimeToIso("30-12-2026 17:00")).toBe("2026-12-30T11:30:00.000Z");
    expect(parseIstDateTimeToIso("2026-12-30 17:00")).toBe("2026-12-30T11:30:00.000Z");
    expect(parseIstDateTimeToIso("30 Dec 2026 17:00 IST")).toBe("2026-12-30T11:30:00.000Z");
    expect(parseIstDateTimeToIso("31-02-2026 17:00")).toBeNull();
    expect(parseIstDateTimeToIso("TBD")).toBeNull();
    expect(parseIstDateTimeToIso("invalid-date")).toBeNull();
  });

  it("parses quoted CSV rows and reports invalid rows cleanly", () => {
    const csv = [
      "portal_name,bid_number,title,buyer_name,state,estimated_value,closing_date,is_sample",
      'Sample GeM,SAMPLE-GEM-101,"[SAMPLE DATA] Desktops, Tower (YD100)",Dept of IT,MH,48.50 L,30-12-2026 17:00,true',
      "Sample CPPP,,Missing Bid Number Row,Buyer X,KA,10 L,30-12-2026 17:00,true",
    ].join("\n");

    const parsed = parseTenderCsv(csv);
    expect(parsed.validRows).toHaveLength(1);
    expect(parsed.validRows[0].title).toBe("[SAMPLE DATA] Desktops, Tower (YD100)");
    expect(parsed.validRows[0].estimatedValueInr).toBe(4_850_000);
    expect(parsed.validRows[0].isSampleData).toBe(true);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0].rowNumber).toBe(3);
  });

  it("extracts portal, bid number, value, and IST closing from forwarded alert emails", () => {
    const parsed = parseAlertEmail(
      "[SAMPLE DATA] New GeM Alert",
      `Portal: GeM
Bid Number: SAMPLE-EMAIL-2026-01
Title: [SAMPLE DATA] YD100 Desktop Procurement
Buyer: State Technical Board
State: MH
Estimated Value: 25.00 L
Closing Date: 31-12-2026 17:30`
    );

    expect(parsed.portalName).toBe("GeM");
    expect(parsed.bidNumber).toBe("SAMPLE-EMAIL-2026-01");
    expect(parsed.estimatedValueInr).toBe(2_500_000);
    expect(parsed.closingAt).toBe("2026-12-31T12:00:00.000Z");
  });

  it("extracts digital PDF hints and deterministic SHA-256 fingerprint", () => {
    const hints = extractDigitalPdfHints(
      "Government e Marketplace GeM\nBid Number: GEM/2026/B/9876540\nOrganisation Name: Directorate of Technical Education\nState Name: Maharashtra\nEstimated Value: ₹48.50 L\nBid End Date: 30-12-2026 17:00"
    );
    expect(hints.detectedPortal).toBe("GeM");
    expect(hints.detectedBidNumber).toBe("GEM/2026/B/9876540");
    expect(hints.detectedBuyer).toBe("Directorate of Technical Education");
    expect(hints.detectedStateCode).toBe("MH");
    expect(hints.detectedValueInr).toBe(4_850_000);
    expect(hints.detectedClosingIso).toBe("2026-12-30T11:30:00.000Z");
    expect(hints.detectedClosingIst).toBe("2026-12-30 17:00");

    const cpppHints = extractDigitalPdfHints(
      "eProcure CPPP Tender ID: 2026_NIC_778899_1 Department: PWD Telangana State Name: Telangana"
    );
    expect(cpppHints.detectedPortal).toBe("CPPP");
    expect(cpppHints.detectedBidNumber).toBe("2026_NIC_778899_1");
    expect(cpppHints.detectedBuyer).toBe("PWD Telangana");
    expect(cpppHints.detectedStateCode).toBe("TG");

    const hashA = computeBufferSha256(new Uint8Array([1, 2, 3, 4]));
    const hashB = computeBufferSha256(new Uint8Array([1, 2, 3, 4]));
    expect(hashA).toBe(hashB);
    expect(hashA).toHaveLength(64);
  });
});

describe("Deduplication & Source Lock Enforcement (Rule #2 & Phase 1)", () => {
  it("deduplicates by portal + bid_number case-insensitively across existing and batch rows", () => {
    const existing = new Set<string>([buildTenderDedupKey("Sample GeM", "SAMPLE-GEM-101")]);
    const incoming = [
      {
        portalName: "  sample gem ",
        bidNumber: "sample-gem-101",
        title: "[SAMPLE DATA] Existing Duplicate",
        buyerName: "Buyer",
        closingAt: "2026-12-30T11:30:00.000Z",
      },
      {
        portalName: "Sample CPPP",
        bidNumber: "SAMPLE-CPPP-202",
        title: "[SAMPLE DATA] New Row",
        buyerName: "Buyer 2",
        closingAt: "2026-12-30T11:30:00.000Z",
      },
      {
        portalName: "Sample CPPP",
        bidNumber: "SAMPLE-CPPP-202",
        title: "[SAMPLE DATA] Intra-Batch Duplicate",
        buyerName: "Buyer 2",
        closingAt: "2026-12-30T11:30:00.000Z",
      },
    ];

    const result = deduplicateTenderBatch(incoming, existing);
    expect(result.uniqueToInsert).toHaveLength(1);
    expect(result.uniqueToInsert[0].bidNumber).toBe("SAMPLE-CPPP-202");
    expect(result.duplicatesSkipped).toHaveLength(2);
  });

  it("blocks intake and writes an audit entry when source plug-in is OFF", async () => {
    const insertedAudit: Array<Record<string, unknown>> = [];
    const fakeAdmin = {
      from(table: string) {
        if (table === "tender_sources") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 4,
                    source_key: "licensed_feed",
                    display_name: "Licensed Tender Feed Connector",
                    source_type: "licensed_feed",
                    is_enabled: false,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "audit_logs") {
          return {
            insert: async (row: Record<string, unknown>) => {
              insertedAudit.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const profile: AuthenticatedProfile = {
      authenticated: true,
      devDirectAccess: false,
      userId: "user-1",
      email: "demo5@arthafinai.com",
      fullName: "YURAPC Admin",
      role: "admin",
      databaseRole: "admin",
    };

    const candidates = await testLicensedFeedAdapter.fetchTenders({});
    const summary = await runTenderIntakeBatch({
      admin: fakeAdmin as never,
      profile,
      sourceKey: "licensed_feed",
      candidates,
    });

    expect(summary.ok).toBe(false);
    expect(summary.status).toBe(403);
    expect(insertedAudit).toHaveLength(1);
    expect(insertedAudit[0].action).toBe("INTAKE_BLOCKED_SOURCE_DISABLED");
  });

  it("imports unique tenders, skips duplicates, and logs intake run when source is ON", async () => {
    const storedTenders: Array<Record<string, unknown>> = [
      { id: 1, portal_name: "Test GeM", bid_number: "TEST-FEED-101" },
    ];
    const storedRuns: Array<Record<string, unknown>> = [];
    const storedAudit: Array<Record<string, unknown>> = [];

    const fakeAdmin = {
      from(table: string) {
        if (table === "tender_sources") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 1,
                    source_key: "csv_upload",
                    display_name: "Manual CSV Upload",
                    source_type: "csv_upload",
                    is_enabled: true,
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({
              eq: async () => ({ error: null }),
            }),
          };
        }
        if (table === "tenders") {
          return {
            select: async () => ({ data: storedTenders, error: null }),
            insert: (rows: Array<Record<string, unknown>>) => ({
              select: async () => ({
                data: rows.map((r, i) => ({
                  id: 10 + i,
                  portal_name: r.portal_name,
                  bid_number: r.bid_number,
                  title: r.title,
                  closing_at: r.closing_at,
                  is_sample_data: r.is_sample_data,
                })),
                error: null,
              }),
            }),
          };
        }
        if (table === "intake_runs") {
          return {
            insert: (row: Record<string, unknown>) => {
              storedRuns.push(row);
              return {
                select: () => ({
                  maybeSingle: async () => ({ data: { id: 99 }, error: null }),
                }),
              };
            },
          };
        }
        if (table === "audit_logs") {
          return {
            insert: async (row: Record<string, unknown>) => {
              storedAudit.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const profile: AuthenticatedProfile = {
      authenticated: true,
      devDirectAccess: false,
      userId: "user-1",
      email: "demo5@arthafinai.com",
      fullName: "YURAPC Admin",
      role: "admin",
      databaseRole: "admin",
    };

    const candidates = await testLicensedFeedAdapter.fetchTenders({});
    const summary = await runTenderIntakeBatch({
      admin: fakeAdmin as never,
      profile,
      sourceKey: "csv_upload",
      candidates,
    });

    expect(summary.ok).toBe(true);
    expect(summary.insertedCount).toBe(1);
    expect(summary.duplicateCount).toBe(1);
    expect(storedRuns[0].matched_count).toBe(1);
    expect(storedRuns[0].duplicate_count).toBe(1);
    expect(storedAudit[0].action).toBe("INTAKE_CSV_UPLOAD");
  });
});

describe("Local Direct-Access Safety Guardrails", () => {
  it("NEVER enables dev direct access in production even if flag is true", () => {
    expect(
      isDevDirectAccessEnabled({
        NODE_ENV: "production",
        BIDCOMMAND_DEV_DIRECT_ACCESS: "true",
      })
    ).toBe(false);

    expect(
      isDevDirectAccessEnabled({
        NODE_ENV: "development",
        BIDCOMMAND_DEV_DIRECT_ACCESS: "true",
      })
    ).toBe(true);

    expect(
      isDevDirectAccessEnabled({
        NODE_ENV: "development",
        BIDCOMMAND_DEV_DIRECT_ACCESS: "false",
      })
    ).toBe(false);
  });

  it("respects preview roles in dev mode so restricted screens remain testable", () => {
    expect(resolveEffectiveDevRole("si_partner", "admin")).toBe("si_partner");
    expect(resolveEffectiveDevRole("finance", "admin")).toBe("finance");
    expect(resolveEffectiveDevRole("invalid_role", "admin")).toBe("admin");
  });
});
