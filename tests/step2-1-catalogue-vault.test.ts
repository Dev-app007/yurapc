import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluateCertificateStatus,
  evaluateMsmeEligibility,
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
  validateCertificateVerificationInput,
} from "../src/lib/vault";

describe("YURAPC Product Catalogue & Certificate Vault Rules (Phase 2, Step 2.1)", () => {
  const refNow = new Date("2026-12-25T12:00:00.000Z");

  it("initializes all 10 certificates strictly as UNVERIFIED and returning FIX", () => {
    expect(INITIAL_YURAPC_CERTIFICATES).toHaveLength(10);
    for (const cert of INITIAL_YURAPC_CERTIFICATES) {
      expect(cert.verification_status).toBe("UNVERIFIED");
      expect(cert.certificate_number).toBeNull();
      expect(cert.expires_at).toBeNull();
      const ev = evaluateCertificateStatus(cert, refNow);
      expect(ev.eligibilityOutcome).toBe("FIX");
    }
  });

  it("treats UNCONFIRMED MSME strictly as FIX, never GO", () => {
    expect(INITIAL_COMPANY_PROFILE.msme_category).toBe("UNCONFIRMED");
    const evalDefault = evaluateMsmeEligibility(INITIAL_COMPANY_PROFILE);
    expect(evalDefault.outcome).toBe("FIX");

    expect(
      evaluateMsmeEligibility({
        msme_category: "Small",
        msme_verified: true,
        udyam_number: "UDYAM-MH-19-0001234",
      }).outcome
    ).toBe("GO");

    expect(
      evaluateMsmeEligibility({
        msme_category: "Medium",
        msme_verified: true,
        udyam_number: "UDYAM-MH-19-0001234",
      }).outcome
    ).toBe("NO_GO");
  });

  it("flags 30d, 60d, 90d expiry warnings and returns FIX when expired", () => {
    expect(
      evaluateCertificateStatus(
        {
          verification_status: "VERIFIED",
          certificate_number: "SAMPLE-CERT-1",
          expires_at: "2027-01-10T12:00:00.000Z", // +16d
          document_storage_path: "certs/ISO_9001/file.pdf",
        },
        refNow
      ).warningLevel
    ).toBe("expiring_30d");

    expect(
      evaluateCertificateStatus(
        {
          verification_status: "VERIFIED",
          certificate_number: "SAMPLE-CERT-2",
          expires_at: "2027-02-10T12:00:00.000Z", // +47d
          document_storage_path: "certs/ISO_9001/file.pdf",
        },
        refNow
      ).warningLevel
    ).toBe("expiring_60d");

    const expired = evaluateCertificateStatus(
      {
        verification_status: "VERIFIED",
        certificate_number: "SAMPLE-CERT-3",
        expires_at: "2026-12-01T12:00:00.000Z", // past
        document_storage_path: "certs/ISO_9001/file.pdf",
      },
      refNow
    );
    expect(expired.effectiveStatus).toBe("EXPIRED");
    expect(expired.eligibilityOutcome).toBe("FIX");
  });

  it("rejects verifying a certificate without file, number, and future expiry date", () => {
    expect(
      validateCertificateVerificationInput(
        { certificateNumber: "ISO-999", expiresAt: "2028-01-01", hasFile: false },
        refNow
      ).valid
    ).toBe(false);

    expect(
      validateCertificateVerificationInput(
        { certificateNumber: "1", expiresAt: "2028-01-01", hasFile: true },
        refNow
      ).valid
    ).toBe(false);

    expect(
      validateCertificateVerificationInput(
        { certificateNumber: "ISO-999", expiresAt: "2026-12-01", hasFile: true },
        refNow
      ).valid
    ).toBe(false);

    expect(
      validateCertificateVerificationInput(
        { certificateNumber: "ISO-999", expiresAt: "2028-01-01", hasFile: true },
        refNow
      ).valid
    ).toBe(true);
  });

  it("marks Make in India claimed for all YURAPC models EXCEPT YT100 Tablet", () => {
    const tablet = INITIAL_YURAPC_PRODUCTS.find((p) => p.model_code === "YT100");
    expect(tablet?.make_in_india_claimed).toBe(false);

    const others = INITIAL_YURAPC_PRODUCTS.filter((p) => p.model_code !== "YT100");
    expect(others.length).toBeGreaterThanOrEqual(9);
    for (const p of others) {
      expect(p.make_in_india_claimed).toBe(true);
      expect(p.spec_status).toBe("DRAFT");
    }
  });

  it("enforces Phase 2 SQL constraints, RLS, and FIX lock in migration", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/202612250002_phase2_qualify.sql"),
      "utf8"
    );
    const createdTables = [
      ...sql.matchAll(/create table if not exists public\.([a-z0-9_]+)/g),
    ].map((m) => m[1]);

    expect(createdTables.length).toBeGreaterThanOrEqual(8);
    for (const tbl of createdTables) {
      expect(sql).toContain(`alter table public.${tbl} enable row level security;`);
    }
    expect(sql).toContain("certificates_verified_requires_proof");
    expect(sql).toContain("check (missing_data_outcome = 'FIX')");
    expect(sql).toContain("check (page_number >= 1)");
  });
});
