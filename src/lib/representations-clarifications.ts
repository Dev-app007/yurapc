import type { ExtractedCitation } from "./extraction";

export type RestrictiveClauseCategory =
  | "state_registration"
  | "local_office"
  | "brand_specific"
  | "tailored_spec"
  | "unfair_turnover"
  | "other";

export type RepresentationReviewStatus =
  | "DRAFT"
  | "HUMAN_APPROVED"
  | "SUBMITTED"
  | "DISMISSED";

export type ClarificationUrgency = "normal" | "urgent" | "critical";
export type ClarificationStatus = "OPEN" | "DRAFTED" | "SUBMITTED" | "CLOSED";

export interface DetectedRestrictiveClause {
  clauseCategory: RestrictiveClauseCategory;
  categoryLabel: string;
  clauseQuote: string;
  sourceDoc: string;
  sourcePage: number;
  riskReason: string;
  draftRepresentationText: string;
  reviewStatus: "DRAFT";
}

interface ClausePatternRule {
  category: RestrictiveClauseCategory;
  label: string;
  regex: RegExp;
  riskReason: string;
  recommendation: string;
}

const RESTRICTIVE_RULES: ClausePatternRule[] = [
  {
    category: "local_office",
    label: "Mandatory Local Office / Service Centre Before Bid",
    regex:
      /(?:local\s+office|service\s+cent(?:er|re)|office\s+registered\s+in|स्थानीय\s+कार्यालय|जिले\s+में\s+कार्यालय)[^\n।]{0,180}/i,
    riskReason:
      "Requiring an existing local office or service centre BEFORE bid opening restricts pan-India OEM participation.",
    recommendation:
      "Request buyer to allow a written undertaking to establish/appoint an authorised service centre within 30 days of contract award, in line with fair competition norms.",
  },
  {
    category: "state_registration",
    label: "State-Specific Registration / Domicile Barrier",
    regex:
      /(?:state\s+registration|domicile|registered\s+within\s+(?:the\s+)?state|राज्य\s+पंजीकरण|स्थानीय\s+पंजीकरण)[^\n।]{0,180}/i,
    riskReason:
      "Restricting bidders to state-domicile or state-only registration narrows competition on national portals (GeM/CPPP).",
    recommendation:
      "Request removal or acceptance of pan-India MCA/GST/Udyam/GeM registration so all Make in India OEMs can compete on merit.",
  },
  {
    category: "brand_specific",
    label: "Brand-Specific or Single-OEM Reference",
    regex:
      /(?:specific\s+brand|only\s+(?:hp|dell|lenovo|acer|asus)|no\s+equivalent|only\s+one\s+brand)[^\n।]{0,180}/i,
    riskReason:
      "Naming specific brands without 'or equivalent' violates public procurement rules and risks bid cancellation or unfair rejection.",
    recommendation:
      "Request replacing brand names with generic performance specifications and 'or equivalent DPIIT Make in India OEM' wording.",
  },
  {
    category: "tailored_spec",
    label: "Custom / Over-Specific Hardware Parameter",
    regex:
      /(?:exact\s+dimension|proprietary\s+bios|non[- ]standard\s+chassis|custom\s+motherboard\s+logo)[^\n।]{0,180}/i,
    riskReason:
      "Overly narrow non-functional specs can disqualify standard ISO/BIS certified desktop or workstation models.",
    recommendation:
      "Request widening the tolerance band to standard industry specifications verified across multiple OEMs.",
  },
  {
    category: "unfair_turnover",
    label: "Disproportionate Turnover / Past Order Cap",
    regex:
      /(?:turnover\s+of\s+(?:10|20|50|100)\s*cr|strictly\s+no\s+mse\s+exemption|no\s+startup\s+relaxation)[^\n।]{0,180}/i,
    riskReason:
      "Excessive turnover thresholds or blanket refusal of MSE relaxation disproportionately exclude domestic Micro & Small OEMs.",
    recommendation:
      "Request applying standard GeM/GFR turnover ratios and MSE purchase preference / prior-turnover relaxation where applicable.",
  },
];

/**
 * Scan extracted tender citations & optional extra ATC lines for potentially restrictive clauses,
 * drafting formal representations strictly initialized as `DRAFT` for human review.
 */
export function scanAndDraftRestrictiveClauses(params: {
  tenderTitle: string;
  portalName?: string;
  bidNumber?: string;
  extractions: ExtractedCitation[];
  additionalText?: string;
}): DetectedRestrictiveClause[] {
  const candidates: Array<{ text: string; sourceDoc: string; page: number }> = params.extractions.map(
    (e) => ({
      text: `${e.extracted_value_text ?? ""} ${e.source_snippet}`,
      sourceDoc: e.source_file_name,
      page: e.page_number,
    })
  );

  if (params.additionalText?.trim()) {
    candidates.push({
      text: params.additionalText.trim(),
      sourceDoc: "Manual ATC Clause Check",
      page: 1,
    });
  }

  const found: DetectedRestrictiveClause[] = [];
  const seenKeys = new Set<string>();

  for (const cand of candidates) {
    for (const rule of RESTRICTIVE_RULES) {
      const m = cand.text.match(rule.regex);
      if (!m) continue;

      const quote = m[0].replace(/\s+/g, " ").trim().slice(0, 320);
      const dedupKey = `${rule.category}::${quote.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const bidRef = [params.portalName, params.bidNumber].filter(Boolean).join(" / ") || params.tenderTitle;
      const draftBody = [
        `Subject: Pre-Bid Representation — Request for Clarification / Amendment (${bidRef})`,
        ``,
        `Respected Sir/Madam,`,
        ``,
        `With reference to tender "${params.tenderTitle}" (Source: ${cand.sourceDoc}, Page ${cand.page}), we respectfully highlight the following clause:`,
        `Quoted Clause: "${quote}"`,
        ``,
        `Concern: ${rule.riskReason}`,
        `Suggested Amendment: ${rule.recommendation}`,
        ``,
        `As a domestic Indian OEM (Yuratech Global Private Limited — YURAPC), we request kind consideration so healthy competitive participation is preserved. (Draft for human review — do not auto-submit.)`,
      ].join("\n");

      found.push({
        clauseCategory: rule.category,
        categoryLabel: rule.label,
        clauseQuote: quote,
        sourceDoc: cand.sourceDoc,
        sourcePage: cand.page,
        riskReason: rule.riskReason,
        draftRepresentationText: draftBody,
        reviewStatus: "DRAFT",
      });
    }
  }

  return found;
}

/**
 * Validate state transition for representations (Human Approval gate).
 */
export function canTransitionRepresentationStatus(
  current: RepresentationReviewStatus,
  next: RepresentationReviewStatus
): { valid: boolean; reason?: string } {
  if (next === "SUBMITTED" && current !== "HUMAN_APPROVED") {
    return {
      valid: false,
      reason:
        "Safety Gate: A representation MUST be marked 'HUMAN_APPROVED' before being logged as Submitted on a portal.",
    };
  }
  return { valid: true };
}

/**
 * Compute urgency & alert metadata for a Buyer Clarification Request based on hours left before IST due date.
 */
export function evaluateClarificationUrgency(
  responseDueIso: string,
  requestedUrgency?: ClarificationUrgency,
  now: Date = new Date()
): {
  valid: boolean;
  error?: string;
  effectiveUrgency: ClarificationUrgency;
  alertSeverity: "info" | "warning" | "critical";
  hoursRemaining: number;
} {
  const dueDate = new Date(responseDueIso);
  if (Number.isNaN(dueDate.getTime())) {
    return {
      valid: false,
      error: "Please enter a valid IST response due date/time.",
      effectiveUrgency: "urgent",
      alertSeverity: "warning",
      hoursRemaining: 0,
    };
  }

  const hoursRemaining = Math.round(((dueDate.getTime() - now.getTime()) / 3600000) * 10) / 10;
  let effectiveUrgency: ClarificationUrgency = requestedUrgency ?? "urgent";
  if (hoursRemaining <= 24) {
    effectiveUrgency = "critical";
  } else if (hoursRemaining <= 48 && effectiveUrgency === "normal") {
    effectiveUrgency = "urgent";
  }

  const alertSeverity: "info" | "warning" | "critical" =
    effectiveUrgency === "critical"
      ? "critical"
      : effectiveUrgency === "urgent"
      ? "warning"
      : "info";

  return {
    valid: true,
    effectiveUrgency,
    alertSeverity,
    hoursRemaining,
  };
}
