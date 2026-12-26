import type { EligibilityRuleCategory } from "./qualification";

export type RejectionApprovalStatus = "PENDING_REVIEW" | "HUMAN_APPROVED" | "DISMISSED";
export type EpbgStatus = "PENDING" | "SUBMITTED" | "RELEASED";
export type DeliveryStatus = "SCHEDULED" | "PARTIAL" | "DELIVERED" | "DELAYED";
export type EmdRefundStatus = "NOT_APPLICABLE" | "HELD" | "REFUND_REQUESTED" | "REFUNDED";

export interface RejectionLibraryRecord {
  id: number;
  portal_name: string;
  bid_number: string;
  bidder_name: string;
  rule_category: EligibilityRuleCategory;
  rejection_reason: string;
  proposed_rule_key: string | null;
  proposed_rule_patch: Record<string, unknown>;
  approval_status: RejectionApprovalStatus;
  approved_by?: string | null;
  approved_at?: string | null;
  is_sample_data: boolean;
  created_at?: string;
}

export interface PostAwardContractRecord {
  id: number;
  tender_id?: number | null;
  contract_ref: string;
  buyer_name: string;
  contract_value_inr: number;
  epbg_number: string | null;
  epbg_amount_inr: number;
  epbg_expires_at: string | null;
  epbg_status: EpbgStatus;
  delivery_due_at: string | null;
  delivery_completed_at: string | null;
  delivery_status: DeliveryStatus;
  penalty_deducted_inr: number;
  invoice_total_inr: number;
  payment_received_inr: number;
  emd_amount_inr: number;
  emd_status: EmdRefundStatus;
  emd_refund_ref: string | null;
  emd_refunded_at: string | null;
  is_sample_data: boolean;
}

export interface PostAwardPortfolioSummary {
  totalContracts: number;
  totalContractValueInr: number;
  activeEpbgExposureInr: number;
  totalInvoicedInr: number;
  totalReceivedInr: number;
  totalPenaltiesInr: number;
  balanceReceivableInr: number;
  pendingEmdRefundsInr: number;
  refundedEmdInr: number;
}

/**
 * Infer eligibility rule category and target rule key from a published disqualification reason.
 */
export function inferRuleProposalFromRejection(reason: string): {
  category: EligibilityRuleCategory;
  ruleKey: string;
} {
  const lower = reason.toLowerCase();
  if (/(?:\b(?:mii|udin)\b|make in india|local content)/i.test(lower)) {
    return { category: "mii", ruleKey: "rule_mii_local_content" };
  }
  if (/\b(?:msme|udyam|mse)\b/i.test(lower)) {
    return { category: "msme", ruleKey: "rule_msme_preference" };
  }
  if (/(?:\bmaf\b|oem author)/i.test(lower)) {
    return { category: "oem_auth", ruleKey: "rule_oem_authorisation" };
  }
  if (/(?:turnover|balance sheet|ca certificate)/i.test(lower)) {
    return { category: "turnover", ruleKey: "rule_annual_turnover" };
  }
  if (/(?:\bemd\b|earnest)/i.test(lower)) {
    return { category: "emd", ruleKey: "rule_emd_exemption" };
  }
  if (/(?:\b(?:bis|iso|ce|rohs|ul|bee)\b|cert|registration|expired)/i.test(lower)) {
    return { category: "certification", ruleKey: "rule_certificates_verified" };
  }
  return { category: "experience", ruleKey: "rule_past_performance" };
}

/**
 * Guardrail: Rejection Library items NEVER update eligibility rules automatically.
 * Rule patches can only apply after explicit human approval, and Rule #4 (`FIX`) cannot be weakened.
 */
export function validateRejectionRuleApproval(params: {
  currentStatus: RejectionApprovalStatus;
  nextStatus: RejectionApprovalStatus;
  reviewerUserId?: string | null;
  proposedPatch?: Record<string, unknown>;
}): { valid: boolean; error?: string; sanitizedPatch?: Record<string, unknown> } {
  if (params.nextStatus === "HUMAN_APPROVED") {
    if (!params.reviewerUserId?.trim()) {
      return {
        valid: false,
        error: "Human Approval Required: A signed-in authorised reviewer must approve rule updates.",
      };
    }
    const patch = { ...(params.proposedPatch ?? {}) };
    if (
      patch.missing_data_outcome !== undefined &&
      patch.missing_data_outcome !== "FIX"
    ) {
      return {
        valid: false,
        error:
          "Rule #4 Violation: A rejection rule patch CANNOT change missing_data_outcome away from FIX.",
      };
    }
    delete patch.missing_data_outcome;
    return { valid: true, sanitizedPatch: patch };
  }

  return { valid: true, sanitizedPatch: {} };
}

export function validateEmdRefundUpdate(params: {
  nextEmdStatus: EmdRefundStatus;
  emdRefundRef?: string | null;
}): { valid: boolean; error?: string } {
  if (params.nextEmdStatus === "REFUNDED" && !(params.emdRefundRef ?? "").trim()) {
    return {
      valid: false,
      error: "Please enter the bank UTR or refund acknowledgement reference before marking EMD Refunded.",
    };
  }
  return { valid: true };
}

export function evaluatePostAwardContractHealth(
  contract: PostAwardContractRecord,
  now: Date = new Date()
): {
  balanceReceivableInr: number;
  epbgExpiringSoon: boolean;
  deliveryOverdue: boolean;
  pendingEmdInr: number;
} {
  const balanceReceivableInr = Math.max(
    0,
    Math.round(
      (contract.invoice_total_inr - contract.penalty_deducted_inr - contract.payment_received_inr) *
        100
    ) / 100
  );

  let epbgExpiringSoon = false;
  if (contract.epbg_status === "SUBMITTED" && contract.epbg_expires_at) {
    const expMs = new Date(contract.epbg_expires_at).getTime();
    if (!Number.isNaN(expMs)) {
      const daysLeft = (expMs - now.getTime()) / (1000 * 60 * 60 * 24);
      epbgExpiringSoon = daysLeft <= 60;
    }
  }

  let deliveryOverdue = contract.delivery_status === "DELAYED";
  if (
    !deliveryOverdue &&
    contract.delivery_status !== "DELIVERED" &&
    contract.delivery_due_at
  ) {
    const dueMs = new Date(contract.delivery_due_at).getTime();
    if (!Number.isNaN(dueMs) && dueMs < now.getTime()) {
      deliveryOverdue = true;
    }
  }

  const pendingEmdInr =
    contract.emd_status === "HELD" || contract.emd_status === "REFUND_REQUESTED"
      ? contract.emd_amount_inr
      : 0;

  return {
    balanceReceivableInr,
    epbgExpiringSoon,
    deliveryOverdue,
    pendingEmdInr,
  };
}

export function summarizePostAwardPortfolio(
  contracts: PostAwardContractRecord[]
): PostAwardPortfolioSummary {
  let totalContractValueInr = 0;
  let activeEpbgExposureInr = 0;
  let totalInvoicedInr = 0;
  let totalReceivedInr = 0;
  let totalPenaltiesInr = 0;
  let balanceReceivableInr = 0;
  let pendingEmdRefundsInr = 0;
  let refundedEmdInr = 0;

  for (const c of contracts) {
    totalContractValueInr += Number(c.contract_value_inr || 0);
    if (c.epbg_status !== "RELEASED") {
      activeEpbgExposureInr += Number(c.epbg_amount_inr || 0);
    }
    totalInvoicedInr += Number(c.invoice_total_inr || 0);
    totalReceivedInr += Number(c.payment_received_inr || 0);
    totalPenaltiesInr += Number(c.penalty_deducted_inr || 0);
    balanceReceivableInr += Math.max(
      0,
      Number(c.invoice_total_inr || 0) -
        Number(c.penalty_deducted_inr || 0) -
        Number(c.payment_received_inr || 0)
    );
    if (c.emd_status === "HELD" || c.emd_status === "REFUND_REQUESTED") {
      pendingEmdRefundsInr += Number(c.emd_amount_inr || 0);
    } else if (c.emd_status === "REFUNDED") {
      refundedEmdInr += Number(c.emd_amount_inr || 0);
    }
  }

  return {
    totalContracts: contracts.length,
    totalContractValueInr: Math.round(totalContractValueInr * 100) / 100,
    activeEpbgExposureInr: Math.round(activeEpbgExposureInr * 100) / 100,
    totalInvoicedInr: Math.round(totalInvoicedInr * 100) / 100,
    totalReceivedInr: Math.round(totalReceivedInr * 100) / 100,
    totalPenaltiesInr: Math.round(totalPenaltiesInr * 100) / 100,
    balanceReceivableInr: Math.round(balanceReceivableInr * 100) / 100,
    pendingEmdRefundsInr: Math.round(pendingEmdRefundsInr * 100) / 100,
    refundedEmdInr: Math.round(refundedEmdInr * 100) / 100,
  };
}
