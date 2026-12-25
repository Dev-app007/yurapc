import { z } from "zod";

export interface OcrPageChunk {
  page_number: number;
  text: string;
  language_hint: "en" | "hi" | "hi+en" | "unknown";
}

export const ExtractedCitationSchema = z.object({
  field_key: z.string().trim().min(2),
  field_label: z.string().trim().min(2),
  extracted_value_text: z.string().trim().nullable().optional(),
  extracted_payload: z.record(z.string(), z.unknown()).default({}),
  source_file_name: z
    .string()
    .trim()
    .min(1, "Rule #3 violation: source_file_name is required."),
  page_number: z
    .number()
    .int()
    .min(1, "Rule #3 violation: page_number must be at least 1."),
  source_snippet: z
    .string()
    .trim()
    .min(1, "Rule #3 violation: non-empty source_snippet quote is required."),
  confidence_score: z
    .number()
    .min(0)
    .max(100, "Confidence score must be between 0 and 100."),
});

export type ExtractedCitation = z.infer<typeof ExtractedCitationSchema>;

export const ExtractionResponseSchema = z.object({
  extractions: z.array(ExtractedCitationSchema).min(1),
});

export const REQUIRED_EXTRACTION_FIELDS = [
  { key: "specifications", label: "Technical Specifications & Hardware Norms" },
  { key: "quantity", label: "Required Quantity" },
  { key: "turnover", label: "Minimum Annual Turnover" },
  { key: "past_performance", label: "Past Performance / Experience" },
  { key: "emd_exemption", label: "EMD & MSE/NSIC Exemption" },
  { key: "epbg", label: "ePBG / Performance Security" },
  { key: "mii_local_content", label: "Make in India (MII) Class & Local Content" },
  { key: "mse_preference", label: "MSE Purchase Preference" },
  { key: "oem_authorisation", label: "OEM Authorisation (MAF)" },
  { key: "required_documents", label: "Mandatory Certificates & Documents" },
  { key: "delivery_days", label: "Delivery Period (Days)" },
  { key: "closing_date", label: "Bid Closing Date & Time (IST)" },
  { key: "clarification_time", label: "Clarification / Pre-Bid Window" },
  { key: "reverse_auction", label: "Reverse Auction (RA) Rule" },
  { key: "buyer_added_terms", label: "Buyer-Added Terms & Potential Restrictions" },
] as const;

export function detectLanguageHint(text: string): OcrPageChunk["language_hint"] {
  const hasHindi = /[\u0900-\u097F]/.test(text);
  const hasEnglish = /[A-Za-z]/.test(text);
  if (hasHindi && hasEnglish) return "hi+en";
  if (hasHindi) return "hi";
  if (hasEnglish) return "en";
  return "unknown";
}

/**
 * Redact confidential internal pricing/margin fields before sending tender text to cloud LLMs.
 */
export function sanitizeTextForCloudAi(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !/(landed_cost|margin_floor|ra_floor|internal_cost)/i.test(line))
    .join("\n");
}

/**
 * Lightweight digital PDF text-page reader for uncompressed digital PDFs in Next.js runtime
 * when the standalone Python OCR worker is offline.
 */
export function extractDigitalPdfTextPages(bytes: Uint8Array): OcrPageChunk[] {
  const raw = new TextDecoder("latin1").decode(bytes);
  const pageChunks: OcrPageChunk[] = [];
  const streamMatches = raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g);

  const extractOperators = (content: string): string => {
    const pieces: string[] = [];
    const litMatches = content.matchAll(/\((?:\\.|[^\\)])*\)\s*(?:Tj|'|")/g);
    for (const m of litMatches) {
      const token = m[0];
      const inner = token.slice(token.indexOf("(") + 1, token.lastIndexOf(")"));
      const cleaned = inner
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "")
        .replace(/\\([()\\])/g, "$1")
        .trim();
      if (cleaned) pieces.push(cleaned);
    }
    return pieces.join("\n");
  };

  let pageIndex = 1;
  for (const match of streamMatches) {
    const extracted = extractOperators(match[1]);
    if (extracted.trim().length >= 10) {
      pageChunks.push({
        page_number: pageIndex,
        text: extracted,
        language_hint: detectLanguageHint(extracted),
      });
      pageIndex += 1;
    }
  }

  if (pageChunks.length === 0) {
    const direct = extractOperators(raw);
    if (direct.trim().length >= 10) {
      pageChunks.push({
        page_number: 1,
        text: direct,
        language_hint: detectLanguageHint(direct),
      });
    }
  }

  return pageChunks;
}

const BILINGUAL_RULES: Array<{
  key: string;
  label: string;
  patterns: RegExp[];
  confidence: number;
}> = [
  {
    key: "specifications",
    label: "Technical Specifications & Hardware Norms",
    patterns: [
      /(?:processor|cpu|ram|ssd|display|workstation|desktop|all[- ]in[- ]one|monitor|प्रोसेसर|रैम|डेस्कटॉप)[^\n।.]{0,180}/i,
    ],
    confidence: 84,
  },
  {
    key: "quantity",
    label: "Required Quantity",
    patterns: [
      /(?:total\s+quantity|quantity|qty|कुल\s+मात्रा|संख्या)\s*[:\-]?\s*(\d[\d,]*\s*(?:nos?|units?|sets?|नग)?[^\n।.]{0,80})/i,
    ],
    confidence: 91,
  },
  {
    key: "turnover",
    label: "Minimum Annual Turnover",
    patterns: [
      /(?:annual\s+turnover|minimum\s+average\s+annual\s+turnover|वार्षिक\s+टर्नओवर)[^\n।.]{0,180}/i,
    ],
    confidence: 89,
  },
  {
    key: "past_performance",
    label: "Past Performance / Experience",
    patterns: [
      /(?:past\s+performance|experience\s+criteria|पूर्व\s+प्रदर्शन|अनुभव)[^\n।.]{0,180}/i,
    ],
    confidence: 85,
  },
  {
    key: "emd_exemption",
    label: "EMD & MSE/NSIC Exemption",
    patterns: [
      /(?:\bemd\b|earnest\s+money|बयाना\s+राशि|धरोहर\s+राशि)[^\n।.]{0,180}/i,
    ],
    confidence: 90,
  },
  {
    key: "epbg",
    label: "ePBG / Performance Security",
    patterns: [
      /(?:\bepbg\b|performance\s+security|प्रदर्शन\s+प्रतिभूति)[^\n।.]{0,180}/i,
    ],
    confidence: 88,
  },
  {
    key: "mii_local_content",
    label: "Make in India (MII) Class & Local Content",
    patterns: [
      /(?:\bmake\s+in\s+india\b|\bmii\b|class\s*[-\s]*(?:i|ii|1|2)\b|local\s+content|स्थानीय\s+सामग्री)[^\n।.]{0,180}/i,
    ],
    confidence: 92,
  },
  {
    key: "mse_preference",
    label: "MSE Purchase Preference",
    patterns: [
      /(?:\bmse\s+(?:purchase\s+)?preference|micro\s+and\s+small|सूक्ष्म\s+एवं\s+लघु\s+उद्यम)[^\n।.]{0,180}/i,
    ],
    confidence: 88,
  },
  {
    key: "oem_authorisation",
    label: "OEM Authorisation (MAF)",
    patterns: [
      /(?:oem\s+authori[sz]ation|\bmaf\b|manufacturer\s+authori[sz]ation|निर्माता\s+प्राधिकरण)[^\n।.]{0,180}/i,
    ],
    confidence: 89,
  },
  {
    key: "required_documents",
    label: "Mandatory Certificates & Documents",
    patterns: [
      /(?:\b(?:iso\s*9001|iso\s*14001|iso\s*20000-1|iso\s*27001|iso\s*45001|bis|ce|rohs|bee|ul)\b|प्रमाण\s*पत्र|दस्तावेज)[^\n।.]{0,180}/i,
    ],
    confidence: 86,
  },
  {
    key: "delivery_days",
    label: "Delivery Period (Days)",
    patterns: [
      /(?:delivery\s+(?:period|days)|आपूर्ति\s+अवधि)[^\n।.]{0,160}/i,
    ],
    confidence: 90,
  },
  {
    key: "closing_date",
    label: "Bid Closing Date & Time (IST)",
    patterns: [
      /(?:bid\s+end\s+date|closing\s+date|last\s+date|अंतिम\s+तिथि)[^\n।.]{0,160}/i,
    ],
    confidence: 91,
  },
  {
    key: "clarification_time",
    label: "Clarification / Pre-Bid Window",
    patterns: [/(?:clarification|pre[- ]bid|स्पष्टीकरण)[^\n।.]{0,160}/i],
    confidence: 82,
  },
  {
    key: "reverse_auction",
    label: "Reverse Auction (RA) Rule",
    patterns: [
      /(?:reverse\s+auction|\bra\s+enabled|\bra\s+rule|रिवर्स\s+नीलामी)[^\n।.]{0,160}/i,
    ],
    confidence: 87,
  },
  {
    key: "buyer_added_terms",
    label: "Buyer-Added Terms & Potential Restrictions",
    patterns: [
      /(?:\batc\b|buyer\s+added|local\s+office|service\s+cent(?:er|re)|state\s+registration|स्थानीय\s+कार्यालय|पंजीकरण)[^\n।.]{0,200}/i,
    ],
    confidence: 83,
  },
];

/**
 * Deterministic bilingual English + Hindi extractor guaranteeing Rule #3 citations even
 * when all cloud LLM APIs are exhausted or unconfigured.
 */
export function extractBilingualRequirementsFallback(
  sourceFileName: string,
  pages: OcrPageChunk[]
): ExtractedCitation[] {
  const results: ExtractedCitation[] = [];

  for (const rule of BILINGUAL_RULES) {
    let found: ExtractedCitation | null = null;
    for (const page of pages) {
      for (const regex of rule.patterns) {
        const match = page.text.match(regex);
        if (match) {
          const snippet = match[0].replace(/\s+/g, " ").trim().slice(0, 360);
          const valueText = (match[1] ?? snippet).replace(/\s+/g, " ").trim().slice(0, 240);
          const payload: Record<string, unknown> = { language: page.language_hint };

          if (rule.key === "quantity") {
            const num = valueText.match(/(\d[\d,]*)/);
            if (num) payload.quantity_units = Number(num[1].replace(/,/g, ""));
          } else if (rule.key === "delivery_days") {
            const days = snippet.match(/(\d+)\s*(?:days|दिन)/i);
            if (days) payload.delivery_days = Number(days[1]);
          } else if (rule.key === "required_documents") {
            const certs = snippet.match(
              /\b(ISO\s*9001|ISO\s*14001|ISO\s*20000-1|ISO\s*27001|ISO\s*45001|BIS|CE|RoHS|UL|BEE)\b/gi
            );
            if (certs) {
              payload.certificates_mentioned = Array.from(
                new Set(certs.map((c) => c.toUpperCase().replace(/\s+/g, " ")))
              );
            }
          }

          found = ExtractedCitationSchema.parse({
            field_key: rule.key,
            field_label: rule.label,
            extracted_value_text: valueText,
            extracted_payload: payload,
            source_file_name: sourceFileName,
            page_number: page.page_number,
            source_snippet: snippet,
            confidence_score: rule.confidence,
          });
          break;
        }
      }
      if (found) break;
    }

    if (found) {
      results.push(found);
    }
  }

  return results;
}

export const SAMPLE_BILINGUAL_TENDER_DOCUMENT = {
  sourceFileName: "[SAMPLE DATA] GEM-2026-B-001-YD100-Bilingual-Bid.pdf",
  pages: [
    {
      page_number: 1,
      language_hint: "hi+en" as const,
      text: [
        "[SAMPLE DATA] Government e-Marketplace (GeM) — Technical Bid Document",
        "Bid End Date / अंतिम तिथि: 30-12-2026 17:00 IST",
        "Clarification / Pre-Bid Window / स्पष्टीकरण समय: Up to 27-12-2026 14:00 IST (3 days prior to closing).",
        "Total Quantity / कुल मात्रा: 120 Nos Desktop Computer (Intel Core i5 13th Gen / 16GB RAM / 512GB NVMe SSD / 21.5 inch Monitor).",
      ].join("\n"),
    },
    {
      page_number: 2,
      language_hint: "hi+en" as const,
      text: [
        "Minimum Average Annual Turnover / न्यूनतम वार्षिक टर्नओवर: ₹1.50 Crore for last 3 financial years.",
        "Past Performance / पूर्व प्रदर्शन: 50% of bid quantity supplied to Central/State Govt or PSU in last 3 years.",
        "EMD / बयाना राशि: ₹1,20,000 (Exempt for registered Micro & Small Enterprises / MSE).",
        "ePBG / प्रदर्शन प्रतिभूति: 5% of contract value valid for 60 days beyond warranty.",
        "Make in India (MII) Class-I Local Supplier required with minimum 50% Local Content.",
        "MSE Purchase Preference: 25% allocation within L1+15% band for verified MSE.",
      ].join("\n"),
    },
    {
      page_number: 3,
      language_hint: "hi+en" as const,
      text: [
        "OEM Authorisation / निर्माता प्राधिकरण (MAF): Mandatory tender-specific MAF on OEM letterhead.",
        "Mandatory Certificates: Valid ISO 9001, ISO 14001, ISO 27001, BIS CRS, CE, RoHS, BEE Star Rating.",
        "Delivery Period / आपूर्ति अवधि: 45 Days from GeM Contract Issue Date.",
        "Reverse Auction (RA) Enabled: Yes — H1 elimination rule applicable post technical opening.",
        "Buyer Added ATC / स्थानीय कार्यालय शर्त: Bidder must maintain a local service centre and office registered in Maharashtra prior to bid opening.",
      ].join("\n"),
    },
  ],
};
