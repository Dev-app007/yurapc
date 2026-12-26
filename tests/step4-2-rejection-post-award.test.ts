import { describe, expect, it } from "vitest";
import {
  evaluatePostAwardContractHealth,
  inferRuleProposalFromRejection,
  summarizePostAwardPortfolio,
  validateEmdRefundUpdate,
  validateRejectionRuleApproval,
} from "../src/lib/post-award-rejections";
import { TEST_POST_AWARD_CONTRACTS } from "./fixtures/synthetic";

describe("Phase 4 Step 4.2 — Human-Gated Rejection Library & Post-Award/EMD Tracker", () => {
  it("blocks Rejection Library rule patches without a human reviewer or if weakening Rule #4 (FIX)", () => {
    const noReviewer = validateRejectionRuleApproval({
      currentStatus: "PENDING_REVIEW",
      nextStatus: "HUMAN_APPROVED",
      reviewerUserId: "",
      proposedPatch: { minValidityBufferDays: 45 },
    });
    expect(noReviewer.valid).toBe(false);

    const rule4Attack = validateRejectionRuleApproval({
      currentStatus: "PENDING_REVIEW",
      nextStatus: "HUMAN_APPROVED",
      reviewerUserId: "user-admin-1",
      proposedPatch: { missing_data_outcome: "GO" },
    });
    expect(rule4Attack.valid).toBe(false);
    expect(rule4Attack.error).toContain("FIX");

    const approved = validateRejectionRuleApproval({
      currentStatus: "PENDING_REVIEW",
      nextStatus: "HUMAN_APPROVED",
      reviewerUserId: "user-admin-1",
      proposedPatch: { minValidityBufferDays: 45 },
    });
    expect(approved.valid).toBe(true);
    expect(approved.sanitizedPatch).toEqual({ minValidityBufferDays: 45 });
  });

  it("requires a bank UTR / receipt reference before marking an EMD Refunded", () => {
    expect(
      validateEmdRefundUpdate({ nextEmdStatus: "REFUNDED", emdRefundRef: "   " }).valid
    ).toBe(false);
    expect(
      validateEmdRefundUpdate({ nextEmdStatus: "REFUND_REQUESTED", emdRefundRef: "" }).valid
    ).toBe(true);
    expect(
      validateEmdRefundUpdate({ nextEmdStatus: "REFUNDED", emdRefundRef: "UTR-HDFC-998811" }).valid
    ).toBe(true);
  });

  it("computes exact contract balances, ePBG expiry warnings, penalties, and portfolio totals", () => {
    const portfolio = summarizePostAwardPortfolio(TEST_POST_AWARD_CONTRACTS);
    expect(portfolio.totalContracts).toBe(2);
    expect(portfolio.totalContractValueInr).toBe(9250000);
    expect(portfolio.activeEpbgExposureInr).toBe(462500);
    expect(portfolio.totalPenaltiesInr).toBe(14000);
    // Contract 1: 40L - 0 - 25L = 15L receivable; Contract 2: 28L - 14k - 27.86L = 0
    expect(portfolio.balanceReceivableInr).toBe(1500000);
    expect(portfolio.pendingEmdRefundsInr).toBe(185000);

    const expiringHealth = evaluatePostAwardContractHealth(
      {
        ...TEST_POST_AWARD_CONTRACTS[0],
        epbg_expires_at: "2027-01-10T18:29:59Z",
      },
      new Date("2026-12-25T12:00:00Z")
    );
    expect(expiringHealth.epbgExpiringSoon).toBe(true);
    expect(expiringHealth.pendingEmdInr).toBe(125000);
  });

  it("maps published technical rejection strings to the right eligibility rule categories", () => {
    expect(inferRuleProposalFromRejection("Missing BIS CRS certificate")).toEqual({
      category: "certification",
      ruleKey: "rule_certificates_verified",
    });
    expect(inferRuleProposalFromRejection("MII Class-I CA UDIN missing")).toEqual({
      category: "mii",
      ruleKey: "rule_mii_local_content",
    });
    expect(inferRuleProposalFromRejection("OEM MAF format incomplete")).toEqual({
      category: "oem_auth",
      ruleKey: "rule_oem_authorisation",
    });
  });
});
