import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatInrExact,
  formatInrLakhCrore,
  formatIstDateTime,
  getClosingUrgency,
  sanitizeCsvCell,
} from "../src/lib/formatters";
import {
  canAccessPricingDesk,
  canManageSourcesAndAi,
  canViewAuditLog,
  getNavigationItemsForRole,
  isInternalRole,
  type UserRole,
} from "../src/lib/roles";
import {
  validateAndApplySourceToggle,
  validateStageTransition,
  type TenderSourceRecord,
} from "../src/lib/sources";
import { INITIAL_SAMPLE_SOURCES } from "../src/lib/sample-data";

describe("IST Date/Time & INR Lakh/Crore Formatters (Rule #7)", () => {
  it("converts UTC timestamps strictly to IST (Asia/Kolkata)", () => {
    const formatted = formatIstDateTime("2026-12-25T12:00:00Z");
    expect(formatted).toContain("25 Dec 2026");
    expect(formatted).toContain("17:30");
    expect(formatted.endsWith("IST")).toBe(true);
  });

  it("classifies 24h, 3d, 7d, upcoming, and closed urgency buckets", () => {
    const now = new Date("2026-12-25T06:00:00Z");
    expect(getClosingUrgency("2026-12-25T05:00:00Z", now).bucket).toBe("expired");
    expect(getClosingUrgency("2026-12-25T18:00:00Z", now).bucket).toBe("under_24h");
    expect(getClosingUrgency("2026-12-27T12:00:00Z", now).bucket).toBe("under_3d");
    expect(getClosingUrgency("2026-12-31T06:00:00Z", now).bucket).toBe("under_7d");
    expect(getClosingUrgency("2027-01-10T06:00:00Z", now).bucket).toBe("upcoming");
  });

  it("formats INR in Lakh, Crore, and exact Indian comma grouping", () => {
    expect(formatInrLakhCrore(4_850_000)).toBe("₹48.50 L");
    expect(formatInrLakhCrore(16_500_000)).toBe("₹1.65 Cr");
    expect(formatInrLakhCrore(95_000)).toBe("₹95,000");
    expect(formatInrExact(1_250_000)).toBe("₹12,50,000");
    expect(formatInrLakhCrore(null)).toBe("Not stated");
  });

  it("neutralizes spreadsheet formula injection in CSV exports", () => {
    expect(sanitizeCsvCell("=1+1")).toBe("'=1+1");
    expect(sanitizeCsvCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell("@cmd")).toBe("'@cmd");
    expect(sanitizeCsvCell("Normal, Text")).toBe('"Normal, Text"');
  });
});

describe("Role Access & SI Partner Isolation Rules (Rule #5)", () => {
  const allRoles: UserRole[] = [
    "admin",
    "leadership",
    "bid_manager",
    "bid_executive",
    "product_presales",
    "finance",
    "si_partner",
  ];

  it("grants Pricing Desk access ONLY to leadership and finance", () => {
    for (const role of allRoles) {
      const expected = role === "leadership" || role === "finance";
      expect(canAccessPricingDesk(role)).toBe(expected);
      const navIds = getNavigationItemsForRole(role).map((item) => item.id);
      expect(navIds.includes("pricing-desk")).toBe(expected);
    }
  });

  it("isolates si_partner strictly to Partner Portal only", () => {
    expect(isInternalRole("si_partner")).toBe(false);
    const partnerNav = getNavigationItemsForRole("si_partner");
    expect(partnerNav.map((n) => n.id)).toEqual(["partner-portal"]);
  });

  it("restricts Source Plug-in & AI config management strictly to Admin", () => {
    for (const role of allRoles) {
      expect(canManageSourcesAndAi(role)).toBe(role === "admin");
    }
    expect(canViewAuditLog("admin")).toBe(true);
    expect(canViewAuditLog("leadership")).toBe(true);
    expect(canViewAuditLog("bid_manager")).toBe(true);
    expect(canViewAuditLog("si_partner")).toBe(false);
    expect(canViewAuditLog("product_presales")).toBe(false);
  });
});

describe("Source Plug-in Legal Approval & Skip Reason Rules (Rule #2 & Phase 1)", () => {
  const publicSource: TenderSourceRecord = INITIAL_SAMPLE_SOURCES.find(
    (s) => s.sourceKey === "approved_public_page"
  )!;

  it("blocks turning ON public web page source without lawyer approval", () => {
    const resNoApproval = validateAndApplySourceToggle(publicSource, true);
    expect(resNoApproval.allowed).toBe(false);
    expect(resNoApproval.reason).toContain("lawyer");

    const resBlank = validateAndApplySourceToggle(publicSource, true, {
      approvedBy: "   ",
      approvedAt: "2026-12-25",
    });
    expect(resBlank.allowed).toBe(false);
  });

  it("allows turning ON public web page source once lawyer name and valid date are saved", () => {
    const res = validateAndApplySourceToggle(publicSource, true, {
      approvedBy: "Adv. R. Sharma",
      approvedAt: "2026-12-25",
      notes: "Approved public notice index only",
    });
    expect(res.allowed).toBe(true);
    expect(res.updatedSource?.isEnabled).toBe(true);
    expect(res.updatedSource?.legalApprovedBy).toBe("Adv. R. Sharma");
  });

  it("requires a meaningful reason when moving a tender to Skipped", () => {
    expect(validateStageTransition("Skipped", "").valid).toBe(false);
    expect(validateStageTransition("Skipped", "no").valid).toBe(false);
    expect(validateStageTransition("Skipped", "Minimum turnover exceeds limit").valid).toBe(true);
    expect(validateStageTransition("Go", null).valid).toBe(true);
  });
});

describe("Phase 1 SQL Migration & Seed Security Checks", () => {
  const migrationSql = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/202612250001_phase1_foundation.sql"),
    "utf8"
  );
  const seedSql = fs.readFileSync(
    path.resolve(__dirname, "../supabase/seed_sample.sql"),
    "utf8"
  );

  it("enables RLS on every public table in the migration", () => {
    const createdTables = [
      ...migrationSql.matchAll(/create table if not exists public\.([a-z0-9_]+)/g),
    ].map((m) => m[1]);

    expect(createdTables.length).toBeGreaterThanOrEqual(10);
    for (const table of createdTables) {
      expect(migrationSql).toContain(`alter table public.${table} enable row level security;`);
    }
  });

  it("contains zero portal password, OTP, or DSC certificate storage columns", () => {
    const lower = migrationSql.toLowerCase();
    expect(lower).not.toContain("portal_password");
    expect(lower).not.toContain("dsc_");
    expect(lower).not.toContain("digital_signature");
    expect(lower).not.toContain("otp_secret");
  });

  it("enforces public-page legal check, skip reason, dedup index, and security_invoker view", () => {
    expect(migrationSql).toContain("tender_sources_public_page_requires_legal_approval");
    expect(migrationSql).toContain("tenders_skip_reason_required");
    expect(migrationSql).toContain("tenders_portal_bid_uniq_idx");
    expect(migrationSql).toContain("with (security_invoker = true)");
    expect(migrationSql).not.toMatch(/create policy audit_logs_(update|delete)/i);
  });

  it("keeps public web source and paid AI engines OFF by default in seed SQL", () => {
    expect(seedSql).toContain("'approved_public_page'");
    expect(seedSql).toContain("'anthropic_paid', 'Anthropic Claude (Paid Best-Result)', 'llm', 'paid', false");
  });
});
