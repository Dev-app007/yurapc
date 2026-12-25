import type { ExtractedCitation } from "./extraction";
import { parseInrAmount } from "./ingestion";
import { formatInrLakhCrore } from "./formatters";
import {
  evaluateCertificateStatus,
  evaluateMsmeEligibility,
  type CertificateRecord,
  type CompanyComplianceRecord,
  type EligibilityOutcome,
  type ProductRecord,
} from "./vault";

export type EligibilityRuleCategory =
  | "certification"
  | "msme"
  | "mii"
  | "turnover"
  | "experience"
  | "oem_auth"
  | "delivery"
  | "emd"
  | "restrictive";

export interface EligibilityRuleRecord {
  id: number;
  rule_key: string;
  rule_name: string;
  rule_category: EligibilityRuleCategory;
  description: string;
  rule_config: Record<string, unknown>;
  missing_data_outcome: "FIX";
  is_active: boolean;
  version_number: number;
  updated_at?: string;
}

export interface SpecShortfallItem {
  attribute: string;
  bidRequirement: string;
  productValue: string;
  status: EligibilityOutcome;
  detail: string;
}

export interface ProductMatchCandidate {
  product: ProductRecord;
  score: number;
  matchReasons: string[];
  shortfalls: SpecShortfallItem[];
}

export interface QualificationMatrixRowInput {
  ruleKey: string;
  ruleCategory: EligibilityRuleCategory;
  clauseTitle: string;
  clauseText: string;
  outcome: EligibilityOutcome;
  outcomeReason: string;
  bestProductId: number | null;
  bestModelCode: string | null;
  specShortfalls: SpecShortfallItem[];
  ownerRoleHint: string;
  dueAt: string;
  sourceDoc: string | null;
  sourcePage: number | null;
  sourceQuote: string | null;
}

export interface QualificationEvaluationResult {
  overallVerdict: EligibilityOutcome;
  goCount: number;
  fixCount: number;
  noGoCount: number;
  bestMatch: ProductMatchCandidate | null;
  runnerUps: ProductMatchCandidate[];
  matrixRows: QualificationMatrixRowInput[];
}

export const DEFAULT_ELIGIBILITY_RULES: EligibilityRuleRecord[] = [
  {
    id: 1,
    rule_key: "rule_certificates_verified",
    rule_name: "Mandatory Certificates Verified & Unexpired",
    rule_category: "certification",
    description:
      "Any certificate requested in the bid (ISO 9001/14001/20000-1/27001/45001, BIS, CE, RoHS, UL, BEE) must have a verified PDF copy, number, and expiry date beyond buffer days.",
    rule_config: { minValidityBufferDays: 30, missingOrUnverifiedOutcome: "FIX" },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 2,
    rule_key: "rule_msme_preference",
    rule_name: "MSME / Udyam Status Verification",
    rule_category: "msme",
    description:
      "MSE purchase preference or exemption claims require confirmed Micro/Small status with Udyam registration.",
    rule_config: { eligibleCategories: ["Micro", "Small"], requireUdyamNumber: true },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 3,
    rule_key: "rule_mii_local_content",
    rule_name: "Make in India (MII) Class & Local Content",
    rule_category: "mii",
    description:
      "Class-I (>=50% local content) or Class-II (>=20%) tenders must match a YURAPC MII-eligible model with verified declaration. YT100 Tablet does NOT claim Make in India.",
    rule_config: { defaultClassOneMinPercent: 50, defaultClassTwoMinPercent: 20 },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 4,
    rule_key: "rule_annual_turnover",
    rule_name: "Minimum Average Annual Turnover (3 FY)",
    rule_category: "turnover",
    description:
      "Checks bidder average annual turnover over 3 FY against tender threshold. Unverified financial turnover returns FIX.",
    rule_config: { allowMseRelaxationWhenEligible: true },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 5,
    rule_key: "rule_past_performance",
    rule_name: "Past Performance & Govt Supply Experience",
    rule_category: "experience",
    description:
      "Checks prior Government/PSU supply order copies or CRAC certificates matching tender percentage.",
    rule_config: { requireCracOrPoUpload: true },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 6,
    rule_key: "rule_emd_exemption",
    rule_name: "EMD Payment or MSE Exemption Readiness",
    rule_category: "emd",
    description:
      "Confirms whether Bid Security / EMD can be exempted via Udyam MSE or needs Finance payment clearance.",
    rule_config: { requireFinanceSignoffIfNonExempt: true },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 7,
    rule_key: "rule_oem_authorisation",
    rule_name: "OEM Authorisation (MAF) Check",
    rule_category: "oem_auth",
    description:
      "YURAPC is the direct OEM for YD100, YA100, YW100, YM100. Requires tender-specific MAF draft or OEM self-declaration.",
    rule_config: { selfDeclarationSupportedForOem: true },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 8,
    rule_key: "rule_delivery_days",
    rule_name: "Delivery Timeline Feasibility",
    rule_category: "delivery",
    description:
      "Flags unusually tight delivery windows below threshold days for Factory/Operations sign-off.",
    rule_config: { minComfortableDeliveryDays: 21 },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
  {
    id: 9,
    rule_key: "rule_restrictive_atc",
    rule_name: "State Registration / Local Office / Restrictive Clauses",
    rule_category: "restrictive",
    description:
      "Detects local service centre, state-specific registration, or brand-tailored ATC terms requiring Pre-Bid Representation.",
    rule_config: { autoFlagForRepresentation: true },
    missing_data_outcome: "FIX",
    is_active: true,
    version_number: 1,
  },
];

/**
 * Validate editable rule updates while strictly enforcing Non-Negotiable Rule #4:
 * `missing_data_outcome` is permanently locked to `'FIX'` and NEVER allowed to be `'GO'`.
 */
export function validateEligibilityRuleUpdate(input: {
  ruleKey: string;
  description?: string;
  isActive?: boolean;
  ruleConfig?: Record<string, unknown>;
  missingDataOutcome?: string;
}): { valid: boolean; error?: string } {
  if (input.missingDataOutcome && input.missingDataOutcome !== "FIX") {
    return {
      valid: false,
      error:
        "Rule #4 Violation: Missing or unclear data MUST always produce FIX (never GO or NO_GO).",
    };
  }
  if (!input.ruleKey.trim()) {
    return { valid: false, error: "Rule key is required." };
  }
  if (input.description !== undefined && input.description.trim().length < 10) {
    return {
      valid: false,
      error: "Plain-English rule description must be at least 10 characters.",
    };
  }
  return { valid: true };
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").toLowerCase();
}

function extractRequestedTokens(specText: string): {
  familyHints: string[];
  formFactor: "Tower" | "SFF" | "Tiny" | null;
  cpuPlatform: "Intel" | "AMD" | null;
  ramGb: number | null;
  ssdGb: number | null;
  displayInches: string | null;
  requiresMii: boolean;
} {
  const lower = specText.toLowerCase();
  const familyHints: string[] = [];
  if (/(workstation|ecc|quadro|rtx|xeon)/i.test(lower)) familyHints.push("YW100");
  if (/(all[- ]in[- ]one|\baio\b)/i.test(lower)) familyHints.push("YA100");
  if (/(monitor|display screen|led monitor|tft)/i.test(lower) && !/(desktop|all[- ]in[- ]one)/i.test(lower)) {
    familyHints.push("YM100");
  }
  if (/(tablet|android pad|tab pc)/i.test(lower)) familyHints.push("YT100");
  if (
    (/\b(desktop|डेस्कटॉप)\b/i.test(lower) ||
      (/\b(computer|pc)\b/i.test(lower) && !/tablet/i.test(lower))) ||
    familyHints.length === 0
  ) {
    familyHints.push("YD100");
  }

  let formFactor: "Tower" | "SFF" | "Tiny" | null = null;
  if (/\btower\b/i.test(lower)) formFactor = "Tower";
  else if (/\bsff\b|small form factor/i.test(lower)) formFactor = "SFF";
  else if (/\btiny\b|mini pc|1l chassis/i.test(lower)) formFactor = "Tiny";

  let cpuPlatform: "Intel" | "AMD" | null = null;
  if (/\bintel\b|\bcore i[3579]\b|\bxeon\b/i.test(lower)) cpuPlatform = "Intel";
  else if (/\bamd\b|\bryzen\b/i.test(lower)) cpuPlatform = "AMD";

  const ramMatch = lower.match(/(\d+)\s*gb\s*(?:ddr[45]?\s*)?ram/);
  const ssdMatch = lower.match(/(\d+)\s*(gb|tb)\s*(?:nvme\s*)?ssd/);
  const dispMatch = lower.match(/(\d{2}(?:\.\d+)?)\s*(?:inch|"|cm)/);

  return {
    familyHints,
    formFactor,
    cpuPlatform,
    ramGb: ramMatch ? Number(ramMatch[1]) : null,
    ssdGb: ssdMatch
      ? ssdMatch[2] === "tb"
        ? Number(ssdMatch[1]) * 1024
        : Number(ssdMatch[1])
      : null,
    displayInches: dispMatch ? `${dispMatch[1]}"` : null,
    requiresMii: /(make\s+in\s+india|\bmii\b|local\s+content|class\s*[-\s]*(?:i|1))/i.test(lower),
  };
}

/**
 * Match tender requirements against the YURAPC product catalogue (`YD100`, `YA100`, `YW100`, `YM100`, `YT100`)
 * and highlight every technical/compliance specification shortfall (NEVER guessing missing datasheet values).
 */
export function matchBestYurapcModel(params: {
  tenderTitle: string;
  tenderCategory?: string | null;
  specText: string;
  miiText?: string | null;
  products: ProductRecord[];
}): { bestMatch: ProductMatchCandidate | null; runnerUps: ProductMatchCandidate[] } {
  const combinedText = `${params.tenderTitle} ${params.tenderCategory ?? ""} ${params.specText} ${
    params.miiText ?? ""
  }`;
  const hints = extractRequestedTokens(combinedText);
  const activeProducts = params.products.filter((p) => p.is_active);
  if (activeProducts.length === 0) {
    return { bestMatch: null, runnerUps: [] };
  }

  const scored: ProductMatchCandidate[] = activeProducts.map((product) => {
    let score = 20;
    const reasons: string[] = [];
    const shortfalls: SpecShortfallItem[] = [];

    const familyCode = product.model_code.split("-")[0];
    if (hints.familyHints.includes(familyCode)) {
      score += 55;
      reasons.push(`Matches target product family (${product.family_name})`);
    }
    if (
      params.tenderCategory &&
      normalizeText(product.category).includes(normalizeText(params.tenderCategory))
    ) {
      score += 20;
      reasons.push(`Matches category "${product.category}"`);
    }

    if (hints.formFactor) {
      if (normalizeText(product.form_factor) === normalizeText(hints.formFactor)) {
        score += 15;
        reasons.push(`Exact chassis match: ${product.form_factor}`);
      } else if (familyCode === "YD100") {
        shortfalls.push({
          attribute: "Chassis Form Factor",
          bidRequirement: hints.formFactor,
          productValue: product.form_factor || "Unspecified",
          status: "FIX",
          detail: `Tender asks for ${hints.formFactor}; ${product.model_code} is ${product.form_factor}.`,
        });
      }
    }

    if (hints.cpuPlatform) {
      const cpu = product.cpu_platform ?? "";
      if (cpu.toLowerCase().includes(hints.cpuPlatform.toLowerCase())) {
        score += 15;
        reasons.push(`CPU platform matches ${hints.cpuPlatform}`);
      } else {
        shortfalls.push({
          attribute: "CPU Platform",
          bidRequirement: hints.cpuPlatform,
          productValue: cpu || "Unconfirmed",
          status: "FIX",
          detail: `Bid asks for ${hints.cpuPlatform}, while ${product.model_code} targets ${cpu}.`,
        });
      }
    }

    if (hints.requiresMii) {
      if (!product.make_in_india_claimed) {
        shortfalls.push({
          attribute: "Make in India (MII) Eligibility",
          bidRequirement: "Mandatory Make in India Class-I/II",
          productValue: "NOT claimed on yurapc.com",
          status: "NO_GO",
          detail: `${product.model_code} does not claim Make in India on yurapc.com.`,
        });
      } else {
        score += 5;
        if (!product.local_content_verified || product.local_content_percent === null) {
          shortfalls.push({
            attribute: "Verified Local Content %",
            bidRequirement: "MII Local Content % Certificate",
            productValue:
              product.local_content_percent !== null
                ? `${product.local_content_percent}% (Unverified)`
                : "Not recorded yet",
            status: "FIX",
            detail: `MII claimed for ${product.model_code}, but exact Local Content % CA/cost-sheet proof is still unverified.`,
          });
        }
      }
    }

    if (product.spec_status !== "VERIFIED") {
      shortfalls.push({
        attribute: "Product Datasheet Verification",
        bidRequirement: "Verified OEM Spec Sheet vs Bid Norms",
        productValue: "DRAFT (Unconfirmed)",
        status: "FIX",
        detail: `${product.model_code} technical specs are still DRAFT — Product/Pre-sales must confirm datasheet values against the bid.`,
      });
    } else {
      const specsStr = JSON.stringify(product.specs_json).toLowerCase();
      if (hints.ramGb && !specsStr.includes(`${hints.ramGb}`)) {
        shortfalls.push({
          attribute: "RAM Capacity",
          bidRequirement: `${hints.ramGb} GB RAM`,
          productValue: String(product.specs_json.ram ?? "Check max DIMM support"),
          status: "FIX",
          detail: `Confirm ${hints.ramGb} GB configuration in verified BOM for ${product.model_code}.`,
        });
      }
      if (hints.ssdGb && !specsStr.includes(`${hints.ssdGb}`) && !specsStr.includes("tb")) {
        shortfalls.push({
          attribute: "Storage / SSD",
          bidRequirement: `${hints.ssdGb} GB SSD`,
          productValue: String(product.specs_json.storage ?? "Check SSD capacity"),
          status: "FIX",
          detail: `Confirm ${hints.ssdGb} GB NVMe/SSD SKU inside ${product.model_code} spec sheet.`,
        });
      }
      if (hints.displayInches && !specsStr.includes(hints.displayInches.replace('"', ""))) {
        shortfalls.push({
          attribute: "Display Bundle / Panel Size",
          bidRequirement: hints.displayInches,
          productValue: String(product.specs_json.display ?? "Pair YM100 Monitor if needed"),
          status: "FIX",
          detail: `Confirm ${hints.displayInches} monitor pairing (YM100) or integrated screen spec.`,
        });
      }
    }

    return {
      product,
      score: Math.max(0, Math.min(100, score)),
      matchReasons: reasons,
      shortfalls,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.shortfalls.length - b.shortfalls.length);
  return {
    bestMatch: scored[0] ?? null,
    runnerUps: scored.slice(1, 4),
  };
}

function defaultDueIso(closingAt: string | null | undefined, hoursPrior: number): string {
  if (closingAt) {
    const closeMs = new Date(closingAt).getTime();
    if (!Number.isNaN(closeMs)) {
      return new Date(Math.max(Date.now(), closeMs - hoursPrior * 3600 * 1000)).toISOString();
    }
  }
  return new Date(Date.now() + 48 * 3600 * 1000).toISOString();
}

function parseRequiredTurnoverInr(text: string | null | undefined): number | null {
  if (!text) return null;
  const crore = text.match(/([\d,.]+)\s*(cr|crore|crores)/i);
  if (crore) return parseInrAmount(`${crore[1]} Cr`);
  const lakh = text.match(/([\d,.]+)\s*(l|lac|lacs|lakh|lakhs)/i);
  if (lakh) return parseInrAmount(`${lakh[1]} L`);
  return null;
}

/**
 * Evaluate the complete clause-by-clause GO / FIX / NO-GO Matrix under Rule #4:
 * missing, unverified, or ambiguous data NEVER returns GO (always FIX).
 */
export function evaluateQualificationMatrix(params: {
  tenderTitle: string;
  tenderCategory?: string | null;
  closingAt?: string | null;
  extractions: ExtractedCitation[];
  companyProfile: CompanyComplianceRecord;
  certificates: CertificateRecord[];
  products: ProductRecord[];
  rules?: EligibilityRuleRecord[];
  now?: Date;
}): QualificationEvaluationResult {
  const now = params.now ?? new Date();
  const activeRules = (params.rules ?? DEFAULT_ELIGIBILITY_RULES).filter((r) => r.is_active);
  const byField = new Map<string, ExtractedCitation>(
    params.extractions.map((item) => [item.field_key, item])
  );

  const specExtract = byField.get("specifications");
  const miiExtract = byField.get("mii_local_content");
  const { bestMatch, runnerUps } = matchBestYurapcModel({
    tenderTitle: params.tenderTitle,
    tenderCategory: params.tenderCategory,
    specText: specExtract?.source_snippet || specExtract?.extracted_value_text || "",
    miiText: miiExtract?.source_snippet || miiExtract?.extracted_value_text || "",
    products: params.products,
  });

  const rows: QualificationMatrixRowInput[] = [];
  const defaultProductId = bestMatch?.product.id ?? null;
  const defaultModelCode = bestMatch?.product.model_code ?? null;
  const closingIso = defaultDueIso(params.closingAt, 48);

  // 1. Technical Specification & Model Match row (always included)
  const specShortfalls = bestMatch?.shortfalls ?? [];
  const hasSpecNoGo = specShortfalls.some((s) => s.status === "NO_GO");
  const hasSpecFix = specShortfalls.length > 0;
  rows.push({
    ruleKey: "technical_model_match",
    ruleCategory: "mii",
    clauseTitle: `Product Fit & Technical Specs (${defaultModelCode ?? "No Model Match"})`,
    clauseText:
      specExtract?.source_snippet ||
      params.tenderTitle ||
      "Technical specification verification against YURAPC product sheet.",
    outcome: !bestMatch ? "FIX" : hasSpecNoGo ? "NO_GO" : hasSpecFix ? "FIX" : "GO",
    outcomeReason: !bestMatch
      ? "No active YURAPC product matched — verify hardware category (FIX)."
      : specShortfalls.length > 0
      ? `${specShortfalls.length} specification/compliance item(s) need attention for ${bestMatch.product.model_code}.`
      : `All verified specs match ${bestMatch.product.model_code} cleanly.`,
    bestProductId: defaultProductId,
    bestModelCode: defaultModelCode,
    specShortfalls,
    ownerRoleHint: "Product / Pre-sales",
    dueAt: defaultDueIso(params.closingAt, 72),
    sourceDoc: specExtract?.source_file_name ?? null,
    sourcePage: specExtract?.page_number ?? null,
    sourceQuote: specExtract?.source_snippet ?? null,
  });

  // 2. Evaluate each active explicit eligibility rule
  for (const rule of activeRules) {
    if (rule.rule_key === "rule_certificates_verified") {
      const reqExtract = byField.get("required_documents");
      const mentionedRaw = reqExtract?.extracted_payload?.certificates_mentioned;
      const mentionedList = Array.isArray(mentionedRaw)
        ? mentionedRaw.map((c) => String(c).toUpperCase().replace(/\s+/g, "_").replace("-", "_"))
        : [];
      const minBuffer = Number(rule.rule_config.minValidityBufferDays ?? 30);

      const relevantCerts =
        mentionedList.length > 0
          ? params.certificates.filter((c) =>
              mentionedList.some((m) => c.cert_code.toUpperCase().includes(m) || m.includes(c.cert_code.toUpperCase()))
            )
          : params.certificates;

      const blockedCerts: string[] = [];
      const soonExpiring: string[] = [];
      for (const cert of relevantCerts) {
        const evalRes = evaluateCertificateStatus(cert, now);
        if (evalRes.eligibilityOutcome !== "GO") {
          blockedCerts.push(`${cert.cert_code} (${evalRes.effectiveStatus})`);
        } else if (evalRes.daysRemaining !== null && evalRes.daysRemaining < minBuffer) {
          soonExpiring.push(`${cert.cert_code} (<${minBuffer}d remaining)`);
        }
      }

      const outcome: EligibilityOutcome =
        blockedCerts.length > 0 || soonExpiring.length > 0 ? "FIX" : "GO";

      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText:
          reqExtract?.source_snippet ??
          "ISO / BIS / CE / RoHS / UL / BEE certificate verification against Compliance Vault.",
        outcome,
        outcomeReason:
          blockedCerts.length > 0
            ? `Vault shows ${blockedCerts.length} unverified/expired required certificate(s): ${blockedCerts
                .slice(0, 4)
                .join(", ")}.`
            : soonExpiring.length > 0
            ? `Renew before closing: ${soonExpiring.join(", ")}.`
            : `All ${relevantCerts.length} checked certificate(s) verified & valid beyond ${minBuffer}d buffer.`,
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Admin / Bid Manager",
        dueAt: closingIso,
        sourceDoc: reqExtract?.source_file_name ?? null,
        sourcePage: reqExtract?.page_number ?? null,
        sourceQuote: reqExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_msme_preference") {
      const mseExtract = byField.get("mse_preference") ?? byField.get("emd_exemption");
      const msmeEval = evaluateMsmeEligibility(params.companyProfile);
      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText:
          mseExtract?.source_snippet ?? "MSE Purchase Preference / Udyam eligibility check.",
        outcome: msmeEval.outcome,
        outcomeReason: msmeEval.message,
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Finance / Admin",
        dueAt: closingIso,
        sourceDoc: mseExtract?.source_file_name ?? null,
        sourcePage: mseExtract?.page_number ?? null,
        sourceQuote: mseExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_mii_local_content") {
      const text = `${miiExtract?.source_snippet ?? ""} ${miiExtract?.extracted_value_text ?? ""}`;
      const minPctMatch = text.match(/(\d{1,3})\s*%/);
      const requiredPct = minPctMatch
        ? Number(minPctMatch[1])
        : /class\s*[-\s]*(?:i|1)\b/i.test(text)
        ? Number(rule.rule_config.defaultClassOneMinPercent ?? 50)
        : 20;

      let outcome: EligibilityOutcome = "FIX";
      let reason =
        "No MII requirement detected yet or self-declaration not verified (returns FIX).";

      if (bestMatch && !bestMatch.product.make_in_india_claimed && miiExtract) {
        outcome = "NO_GO";
        reason = `${bestMatch.product.model_code} does NOT claim Make in India while bid mandates ${requiredPct}% local content.`;
      } else if (!miiExtract) {
        outcome = "FIX";
        reason = "MII clause not yet extracted/verified from bid PDF — confirm manually (FIX).";
      } else if (
        bestMatch &&
        bestMatch.product.make_in_india_claimed &&
        bestMatch.product.local_content_verified &&
        (bestMatch.product.local_content_percent ?? 0) >= requiredPct &&
        params.companyProfile.mii_declaration_verified
      ) {
        outcome = "GO";
        reason = `${bestMatch.product.model_code} verified at ${bestMatch.product.local_content_percent}% local content (>= ${requiredPct}%).`;
      } else if (
        bestMatch &&
        bestMatch.product.local_content_verified &&
        bestMatch.product.local_content_percent !== null &&
        bestMatch.product.local_content_percent < requiredPct
      ) {
        outcome = "NO_GO";
        reason = `Verified local content (${bestMatch.product.local_content_percent}%) is below required ${requiredPct}%.`;
      } else {
        outcome = "FIX";
        reason = `Local content % (${bestMatch?.product.local_content_percent ?? "unknown"}) or MII declaration needs verification for ${requiredPct}% threshold.`;
      }

      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText:
          miiExtract?.source_snippet ??
          "DPIIT Make in India Class-I / Class-II local content check.",
        outcome,
        outcomeReason: reason,
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Product / Finance",
        dueAt: closingIso,
        sourceDoc: miiExtract?.source_file_name ?? null,
        sourcePage: miiExtract?.page_number ?? null,
        sourceQuote: miiExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_annual_turnover") {
      const turnExtract = byField.get("turnover");
      const reqInr = parseRequiredTurnoverInr(
        `${turnExtract?.extracted_value_text ?? ""} ${turnExtract?.source_snippet ?? ""}`
      );
      const fyValues = [
        params.companyProfile.annual_turnover_fy1_inr,
        params.companyProfile.annual_turnover_fy2_inr,
        params.companyProfile.annual_turnover_fy3_inr,
      ].filter((v): v is number => typeof v === "number" && v >= 0);

      const avgInr =
        fyValues.length > 0
          ? fyValues.reduce((acc, v) => acc + v, 0) / fyValues.length
          : null;

      let outcome: EligibilityOutcome = "FIX";
      let reason = "";
      if (!params.companyProfile.turnover_verified || avgInr === null) {
        outcome = "FIX";
        reason = `YURAPC 3-FY audited turnover is still unverified in Compliance Vault${
          reqInr ? ` (bid requires ${formatInrLakhCrore(reqInr)})` : ""
        }.`;
      } else if (!reqInr) {
        outcome = "FIX";
        reason = `Audited average turnover is ${formatInrLakhCrore(avgInr)}, but bid turnover threshold was not extracted cleanly (FIX).`;
      } else if (avgInr >= reqInr) {
        outcome = "GO";
        reason = `Audited average turnover (${formatInrLakhCrore(avgInr)}) meets ${formatInrLakhCrore(reqInr)} norm.`;
      } else if (
        Boolean(rule.rule_config.allowMseRelaxationWhenEligible) &&
        evaluateMsmeEligibility(params.companyProfile).outcome === "GO"
      ) {
        outcome = "FIX";
        reason = `Average turnover (${formatInrLakhCrore(avgInr)}) is below ${formatInrLakhCrore(reqInr)}, verify MSE relaxation applicability in bid PDF.`;
      } else {
        outcome = "NO_GO";
        reason = `Audited average turnover (${formatInrLakhCrore(avgInr)}) is below required ${formatInrLakhCrore(reqInr)}.`;
      }

      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText: turnExtract?.source_snippet ?? "Minimum Average Annual Turnover (3 FY).",
        outcome,
        outcomeReason: reason,
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Finance",
        dueAt: closingIso,
        sourceDoc: turnExtract?.source_file_name ?? null,
        sourcePage: turnExtract?.page_number ?? null,
        sourceQuote: turnExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_emd_exemption") {
      const emdExtract = byField.get("emd_exemption");
      const msmeEval = evaluateMsmeEligibility(params.companyProfile);
      const emdAllowsMse = /(exempt|mse|udyam|फ्री|छूट)/i.test(
        `${emdExtract?.source_snippet ?? ""} ${emdExtract?.extracted_value_text ?? ""}`
      );
      const outcome: EligibilityOutcome =
        emdExtract && emdAllowsMse && msmeEval.outcome === "GO" ? "GO" : "FIX";
      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText: emdExtract?.source_snippet ?? "EMD amount and MSE exemption status.",
        outcome,
        outcomeReason:
          outcome === "GO"
            ? "Bid allows MSE exemption and YURAPC Udyam status is verified."
            : emdExtract
            ? "Confirm Udyam exemption eligibility or allocate EMD funds via Finance before submission."
            : "EMD clause not yet extracted from bid document — Finance confirmation needed (FIX).",
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Finance",
        dueAt: defaultDueIso(params.closingAt, 72),
        sourceDoc: emdExtract?.source_file_name ?? null,
        sourcePage: emdExtract?.page_number ?? null,
        sourceQuote: emdExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_past_performance") {
      const expExtract = byField.get("past_performance");
      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText: expExtract?.source_snippet ?? "Past Government/PSU supply experience & CRAC proof.",
        outcome: "FIX",
        outcomeReason: expExtract
          ? "Attach matching past Govt/PSU PO & CRAC completion certificates in the Bid Pack (FIX)."
          : "Past experience clause not yet confirmed from bid document (FIX).",
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Bid Executive",
        dueAt: closingIso,
        sourceDoc: expExtract?.source_file_name ?? null,
        sourcePage: expExtract?.page_number ?? null,
        sourceQuote: expExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_oem_authorisation") {
      const oemExtract = byField.get("oem_authorisation");
      const isDirectOemEligible = Boolean(bestMatch && bestMatch.product.model_code !== "YT100");
      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText: oemExtract?.source_snippet ?? "OEM Manufacturer Authorisation Form (MAF).",
        outcome: !oemExtract ? "FIX" : isDirectOemEligible ? "FIX" : "FIX",
        outcomeReason: !oemExtract
          ? "Check whether buyer requires tender-specific MAF on YURAPC letterhead (FIX)."
          : "Prepare signed tender-specific YURAPC OEM Authorisation / Self-OEM Undertaking before submission.",
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Bid Manager",
        dueAt: closingIso,
        sourceDoc: oemExtract?.source_file_name ?? null,
        sourcePage: oemExtract?.page_number ?? null,
        sourceQuote: oemExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_delivery_days") {
      const delExtract = byField.get("delivery_days");
      const daysVal = Number(delExtract?.extracted_payload?.delivery_days ?? NaN);
      const minDays = Number(rule.rule_config.minComfortableDeliveryDays ?? 21);
      let outcome: EligibilityOutcome = "FIX";
      let reason = "Delivery period in days not confirmed yet (FIX).";

      if (Number.isFinite(daysVal) && daysVal > 0) {
        if (daysVal >= minDays) {
          outcome = "GO";
          reason = `${daysVal} days delivery window is within comfortable ${minDays}+ day threshold.`;
        } else {
          outcome = "FIX";
          reason = `Tight ${daysVal}-day delivery SLA (below ${minDays}-day rule) — confirm Factory readiness.`;
        }
      }

      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText: delExtract?.source_snippet ?? "Bid Delivery Schedule & Penalty Terms.",
        outcome,
        outcomeReason: reason,
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Product / Operations",
        dueAt: closingIso,
        sourceDoc: delExtract?.source_file_name ?? null,
        sourcePage: delExtract?.page_number ?? null,
        sourceQuote: delExtract?.source_snippet ?? null,
      });
    } else if (rule.rule_key === "rule_restrictive_atc") {
      const atcExtract = byField.get("buyer_added_terms");
      const text = `${atcExtract?.source_snippet ?? ""} ${atcExtract?.extracted_value_text ?? ""}`;
      const hasRestriction = /(local\s+office|service\s+cent(?:er|re)|state\s+registration|स्थानीय\s+कार्यालय|पंजीकरण)/i.test(
        text
      );
      rows.push({
        ruleKey: rule.rule_key,
        ruleCategory: rule.rule_category,
        clauseTitle: rule.rule_name,
        clauseText:
          atcExtract?.source_snippet ??
          "Scan Buyer-Added ATC for local office, state registration, or restrictive conditions.",
        outcome: hasRestriction || !atcExtract ? "FIX" : "GO",
        outcomeReason: hasRestriction
          ? "Potentially restrictive clause found (local office / state registration) — draft Pre-Bid Representation for human review (FIX)."
          : atcExtract
          ? "No local office or state-registration restriction detected in extracted ATC line."
          : "Buyer-Added ATC text not yet checked — verify ATC PDF before closing (FIX).",
        bestProductId: defaultProductId,
        bestModelCode: defaultModelCode,
        specShortfalls: [],
        ownerRoleHint: "Bid Manager / Leadership",
        dueAt: defaultDueIso(params.closingAt, 96),
        sourceDoc: atcExtract?.source_file_name ?? null,
        sourcePage: atcExtract?.page_number ?? null,
        sourceQuote: atcExtract?.source_snippet ?? null,
      });
    }
  }

  const goCount = rows.filter((r) => r.outcome === "GO").length;
  const fixCount = rows.filter((r) => r.outcome === "FIX").length;
  const noGoCount = rows.filter((r) => r.outcome === "NO_GO").length;
  const overallVerdict: EligibilityOutcome =
    noGoCount > 0 ? "NO_GO" : fixCount > 0 ? "FIX" : "GO";

  return {
    overallVerdict,
    goCount,
    fixCount,
    noGoCount,
    bestMatch,
    runnerUps,
    matrixRows: rows,
  };
}
