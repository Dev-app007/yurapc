export type MatchStatus = "matched" | "ignored" | "needs_review";

export interface MatchingProfileConfig {
  targetCategories: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  preferredStates: string[];
  excludedStates: string[];
}

export interface MatchReason {
  kind: "product" | "category" | "keyword" | "state" | "exclusion";
  impact: "+" | "-" | "block";
  points: number;
  message: string;
}

export interface MatchEvaluationResult {
  matchStatus: MatchStatus;
  matchScore: number;
  matchedProducts: string[];
  reasons: MatchReason[];
}

export interface MatchableTenderFields {
  title: string;
  category?: string | null;
  stateCode?: string | null;
  buyerName?: string | null;
  departmentName?: string | null;
}

export const DEFAULT_MATCHING_PROFILE: MatchingProfileConfig = {
  targetCategories: [
    "Desktop Computers",
    "All-in-One PC",
    "Workstations",
    "Monitors",
    "Tablets",
  ],
  includeKeywords: [
    "desktop",
    "all-in-one",
    "aio",
    "workstation",
    "monitor",
    "tablet",
    "computer",
    "mini pc",
    "tiny",
    "sff",
    "tower pc",
    "yurapc",
  ],
  excludeKeywords: [
    "toner",
    "cartridge",
    "printer repair",
    "furniture",
    "ups battery",
    "air conditioner",
    "stationery",
    "antivirus renewal",
    "cctv camera only",
  ],
  preferredStates: ["MH", "KA", "DL", "GJ", "TN", "UP", "RJ", "TS"],
  excludedStates: [],
};

const YURAPC_PRODUCT_SIGNATURES: Array<{
  productName: string;
  keywords: string[];
}> = [
  {
    productName: "YD100 Desktop",
    keywords: ["yd100", "desktop", "tower", "sff", "tiny", "mini pc", "computer"],
  },
  {
    productName: "YA100 All-in-One",
    keywords: ["ya100", "all-in-one", "all in one", "aio"],
  },
  {
    productName: "YW100 Workstation",
    keywords: ["yw100", "workstation", "cad workstation", "xeon"],
  },
  {
    productName: "YM100 Monitor",
    keywords: ["ym100", "monitor", "display unit", "led monitor"],
  },
  {
    productName: "YT100 Tablet",
    keywords: ["yt100", "tablet", "android tablet"],
  },
];

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

function containsWholePhrase(haystackLower: string, termLower: string): boolean {
  if (!termLower) return false;
  const escaped = termLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rx = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
  return rx.test(haystackLower);
}

/**
 * Evaluate how well a tender matches YURAPC's product lines, keywords, exclusions, and state rules.
 * Always explains WHY the tender matched or was ignored.
 */
export function evaluateTenderMatch(
  tender: MatchableTenderFields,
  profile: MatchingProfileConfig = DEFAULT_MATCHING_PROFILE
): MatchEvaluationResult {
  const reasons: MatchReason[] = [];
  const matchedProducts: string[] = [];

  const searchableText = [
    tender.title,
    tender.category ?? "",
    tender.buyerName ?? "",
    tender.departmentName ?? "",
  ]
    .join(" ")
    .toLowerCase();

  const stateCode = (tender.stateCode ?? "").trim().toUpperCase();
  const excludedStatesSet = new Set(profile.excludedStates.map((s) => s.trim().toUpperCase()));
  const preferredStatesSet = new Set(profile.preferredStates.map((s) => s.trim().toUpperCase()));

  // 1. State Exclusion Check (Hard Ignore)
  if (stateCode && excludedStatesSet.has(stateCode)) {
    reasons.push({
      kind: "exclusion",
      impact: "block",
      points: 0,
      message: `Ignored: State "${stateCode}" is in your excluded states list.`,
    });
    return {
      matchStatus: "ignored",
      matchScore: 0,
      matchedProducts: [],
      reasons,
    };
  }

  // 2. Exclusion Keywords Check (Hard Ignore)
  const hitExclusions = profile.excludeKeywords
    .map(normalizeToken)
    .filter((kw) => kw.length > 0 && containsWholePhrase(searchableText, kw));

  if (hitExclusions.length > 0) {
    reasons.push({
      kind: "exclusion",
      impact: "block",
      points: 0,
      message: `Ignored: Matched exclusion keyword(s): ${hitExclusions.join(", ")}.`,
    });
    return {
      matchStatus: "ignored",
      matchScore: 0,
      matchedProducts: [],
      reasons,
    };
  }

  let score = 0;

  // 3. YURAPC Product Line Match
  for (const sig of YURAPC_PRODUCT_SIGNATURES) {
    const matchedTerms = sig.keywords.filter((kw) => containsWholePhrase(searchableText, kw));
    if (matchedTerms.length > 0) {
      matchedProducts.push(sig.productName);
      score += 30;
      reasons.push({
        kind: "product",
        impact: "+",
        points: 30,
        message: `Matches ${sig.productName} via term(s): ${matchedTerms.slice(0, 3).join(", ")}.`,
      });
    }
  }

  // 4. Category Match
  const tenderCategoryLower = (tender.category ?? "").trim().toLowerCase();
  if (tenderCategoryLower) {
    const matchedCategory = profile.targetCategories.find(
      (c) => c.trim().toLowerCase() === tenderCategoryLower || tenderCategoryLower.includes(c.trim().toLowerCase())
    );
    if (matchedCategory) {
      score += 30;
      reasons.push({
        kind: "category",
        impact: "+",
        points: 30,
        message: `Target product category matched: "${matchedCategory}".`,
      });
    }
  }

  // 5. Additional Include Keywords Match
  const hitIncludes = profile.includeKeywords
    .map(normalizeToken)
    .filter((kw) => kw.length > 0 && containsWholePhrase(searchableText, kw));
  if (hitIncludes.length > 0) {
    const kwPoints = Math.min(25, hitIncludes.length * 10);
    score += kwPoints;
    reasons.push({
      kind: "keyword",
      impact: "+",
      points: kwPoints,
      message: `Matched include keyword(s): ${hitIncludes.slice(0, 5).join(", ")}.`,
    });
  }

  // 6. State Priority Match
  if (stateCode && preferredStatesSet.has(stateCode)) {
    score += 15;
    reasons.push({
      kind: "state",
      impact: "+",
      points: 15,
      message: `Priority state matched: ${stateCode}.`,
    });
  } else if (stateCode) {
    reasons.push({
      kind: "state",
      impact: "+",
      points: 5,
      message: `All-India state eligible: ${stateCode} (non-priority boost).`,
    });
    score += 5;
  }

  const clampedScore = Math.min(100, score);

  if (matchedProducts.length > 0 || clampedScore >= 40) {
    return {
      matchStatus: "matched",
      matchScore: clampedScore,
      matchedProducts,
      reasons,
    };
  }

  if (clampedScore > 0) {
    reasons.push({
      kind: "keyword",
      impact: "-",
      points: 0,
      message: "Low signal — no clear YURAPC model or target category detected; marked Needs Review.",
    });
    return {
      matchStatus: "needs_review",
      matchScore: clampedScore,
      matchedProducts,
      reasons,
    };
  }

  reasons.push({
    kind: "keyword",
    impact: "-",
    points: 0,
    message: "No matching YURAPC product category or keywords found; marked Ignored.",
  });
  return {
    matchStatus: "ignored",
    matchScore: 0,
    matchedProducts: [],
    reasons,
  };
}

/** Parse comma-separated input strings cleanly into trimmed arrays. */
export function parseCommaList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    )
  );
}
