import type { UserRole } from "./roles";

export type DealStatus =
  | "REGISTERED"
  | "MAF_REQUESTED"
  | "MAF_APPROVED"
  | "DECLINED"
  | "EXPIRED";

export interface SiPartnerRecord {
  id: number;
  company_name: string;
  gstin: string | null;
  city: string | null;
  state_code: string | null;
  status: "active" | "suspended" | "pending";
}

export interface SiDealRegistrationRecord {
  id: number;
  partner_id: number;
  partner_name?: string;
  portal_name: string;
  bid_number: string;
  tender_title: string;
  buyer_name: string;
  state_code: string | null;
  model_code: string;
  quantity: number;
  closing_at: string;
  deal_status: DealStatus;
  maf_sla_due_at: string | null;
  maf_document_text: string | null;
  internal_reviewer_notes?: string | null;
  is_sample_data: boolean;
  created_at?: string;
}

const PRICE_TEXT_REGEX = /(?:₹|INR|Rs\.?)\s*[\d,]+|\b(?:unit\s+price|margin|discount\s*%|l1\s+price|quoted\s+rate|landed\s+cost)\b/i;

const FORBIDDEN_PRICE_KEYS = [
  "price",
  "unit_price",
  "margin",
  "discount",
  "rate",
  "quoted_amount",
  "bid_price",
  "l1_price",
  "cost",
  "competitor_quote",
];

/**
 * Enforce Non-Negotiable Rule #5:
 * Strictly forbid passing, storing, or coordinating any prices/discounts between SI partners.
 */
export function validatePartnerDealSubmission(rawInput: Record<string, unknown>): {
  valid: boolean;
  error?: string;
} {
  for (const key of Object.keys(rawInput)) {
    const lowerKey = key.toLowerCase();
    if (FORBIDDEN_PRICE_KEYS.some((forbidden) => lowerKey.includes(forbidden))) {
      return {
        valid: false,
        error: `Rule #5 Violation: Field "${key}" is blocked. BidCommand NEVER stores or coordinates prices in the Partner Portal.`,
      };
    }
  }

  for (const fieldName of ["tenderTitle", "bidNumber", "buyerName", "portalName"]) {
    const val = String(rawInput[fieldName] ?? "");
    if (PRICE_TEXT_REGEX.test(val)) {
      return {
        valid: false,
        error:
          "Rule #5 Violation: Do not enter prices, discounts, or commercial quotes inside SI Partner deal registrations.",
      };
    }
  }

  const qty = Number(rawInput.quantity ?? 0);
  if (!Number.isInteger(qty) || qty < 1) {
    return { valid: false, error: "Quantity must be at least 1 unit." };
  }

  return { valid: true };
}

/**
 * Enforce strict SI Partner data scoping & remove internal reviewer notes / competitor context.
 * Even if queried alongside other rows in memory, an SI Partner can NEVER receive another partner's row.
 */
export function filterAndSanitizeDealsForCaller(params: {
  deals: SiDealRegistrationRecord[];
  callerRole: UserRole;
  callerPartnerId: number | null;
}): SiDealRegistrationRecord[] {
  if (params.callerRole === "si_partner") {
    if (!params.callerPartnerId) return [];
    return params.deals
      .filter((deal) => deal.partner_id === params.callerPartnerId)
      .map((deal) => ({
        ...deal,
        internal_reviewer_notes: undefined,
      }));
  }

  if (params.callerRole === "finance") {
    // Partner Portal is strictly outside Finance's navigation scope; Pricing Desk stays Finance+Leadership
    return [];
  }

  return params.deals;
}

/**
 * Generate a formal, non-financial YURAPC Manufacturer Authorisation Form (MAF) letter.
 */
export function generatePartnerMafDocument(params: {
  partnerCompanyName: string;
  portalName: string;
  bidNumber: string;
  tenderTitle: string;
  buyerName: string;
  modelCode: string;
  quantity: number;
}): string {
  return [
    `YURATECH GLOBAL PRIVATE LIMITED (BRAND: YURAPC) — OEM AUTHORISATION (MAF)`,
    `==========================================================================`,
    `To: ${params.buyerName}`,
    `Ref: ${params.portalName} Tender No. ${params.bidNumber} — ${params.tenderTitle}`,
    ``,
    `Dear Sir/Madam,`,
    ``,
    `We, Yuratech Global Private Limited (Brand: YURAPC, Mumbai), OEM manufacturer of YURAPC IT hardware,`,
    `hereby authorise our SI Partner "${params.partnerCompanyName}" to submit a bid, negotiate technical`,
    `compliance, and execute supply/service obligations for ${params.quantity} unit(s) of YURAPC ${params.modelCode}`,
    `against the above-referenced tender.`,
    ``,
    `Note (Rule #5 & Rule #1): This OEM Authorisation certifies technical & warranty backing ONLY.`,
    `Final commercial bidding decisions remain solely with the authorised partner bidder.`,
  ].join("\n");
}

export const INITIAL_SAMPLE_PARTNERS: SiPartnerRecord[] = [
  {
    id: 1,
    company_name: "[SAMPLE DATA] Sahyadri IT Integrators Pvt Ltd",
    gstin: "27AABCS0000A1Z5",
    city: "Pune",
    state_code: "MH",
    status: "active",
  },
  {
    id: 2,
    company_name: "[SAMPLE DATA] Deccan Micro Systems",
    gstin: "36AABCD0000B1Z2",
    city: "Hyderabad",
    state_code: "TG",
    status: "active",
  },
];

export const INITIAL_SAMPLE_SI_DEALS: SiDealRegistrationRecord[] = [
  {
    id: 101,
    partner_id: 1,
    partner_name: "[SAMPLE DATA] Sahyadri IT Integrators Pvt Ltd",
    portal_name: "GeM",
    bid_number: "SAMPLE-MAF-MH-2026-01",
    tender_title: "[SAMPLE DATA] District Collectorate YD100 Desktop Lot",
    buyer_name: "[SAMPLE DATA] Collectorate Office, Pune",
    state_code: "MH",
    model_code: "YD100-TWR-INTEL",
    quantity: 65,
    closing_at: "2026-12-28T11:30:00Z",
    deal_status: "MAF_REQUESTED",
    maf_sla_due_at: "2026-12-26T12:30:00Z",
    maf_document_text: null,
    internal_reviewer_notes: "[INTERNAL ONLY] Check regional service SLA capacity before approving MAF.",
    is_sample_data: true,
  },
  {
    id: 102,
    partner_id: 2,
    partner_name: "[SAMPLE DATA] Deccan Micro Systems",
    portal_name: "CPPP",
    bid_number: "SAMPLE-MAF-TG-2026-09",
    tender_title: "[SAMPLE DATA] State Polytechnics YW100 CAD Lab",
    buyer_name: "[SAMPLE DATA] Telangana Technical Education",
    state_code: "TG",
    model_code: "YW100",
    quantity: 30,
    closing_at: "2026-12-29T10:30:00Z",
    deal_status: "REGISTERED",
    maf_sla_due_at: "2026-12-27T10:30:00Z",
    maf_document_text: null,
    internal_reviewer_notes: "[INTERNAL ONLY] Competitor partner B record — NEVER visible to Partner 1.",
    is_sample_data: true,
  },
];
