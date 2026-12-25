import crypto from "node:crypto";
import type { CertificateRecord, CompanyComplianceRecord, ProductRecord } from "./vault";

export type PacketMode = "two_packet" | "single_packet";
export type PacketType = "technical" | "financial";
export type PortalSubmissionStatus =
  | "PREPARING"
  | "READY_FOR_PACK"
  | "PACK_GENERATED"
  | "HANDED_OFF_FOR_MANUAL_PORTAL_SUBMISSION"
  | "SUBMITTED_MANUALLY";

export interface BidChecklistItem {
  id: string;
  title: string;
  packetType: PacketType;
  ownerRole: string;
  status: "PENDING" | "READY" | "APPROVED";
  attachmentName: string | null;
  documentText: string;
}

export interface BidApprovalsState {
  technicalApprovedBy: string | null;
  technicalApprovedAt: string | null;
  financeApprovedBy: string | null;
  financeApprovedAt: string | null;
  bidManagerApprovedBy: string | null;
  bidManagerApprovedAt: string | null;
}

export interface PriceLeakFinding {
  itemId: string;
  itemTitle: string;
  matchedPhrase: string;
  reason: string;
  lineSnippet: string;
}

export interface PriceLeakScanResult {
  passed: boolean;
  blocked: boolean;
  packetMode: PacketMode;
  findings: PriceLeakFinding[];
  summary: string;
}

export interface ZipFileEntry {
  name: string;
  content: string | Uint8Array;
}

const PRICE_LEAK_RULES: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /(?:₹|INR|Rs\.?)\s*[\d,]+(?:\.\d+)?/i,
    reason: "Contains currency rupee price/amount figure.",
  },
  {
    regex: /\b\d[\d,.]*\s*(?:lakh|lakhs|crore|crores)\b\s*(?:unit|per|total|bid|price|rate|offer)?/i,
    reason: "Contains numeric Lakh/Crore commercial amount.",
  },
  {
    regex: /\b(?:unit\s+price|quoted\s+rate|basic\s+price|total\s+(?:bid\s+)?value|landed\s+cost|margin\s+floor|boq\s+rate|ex[- ]?gst\s+price|incl\.?\s*gst\s+price|financial\s+bid|price\s+schedule|l1\s+price)\b/i,
    reason: "Contains explicit commercial/pricing terminology restricted to Financial Packet.",
  },
  {
    regex: /(?:price|financial|boq[-_ ]?rates|commercial[-_ ]?quote|costing)\.(?:pdf|xlsx|xls|csv)/i,
    reason: "Attachment filename appears to be a commercial/financial price file.",
  },
];

/**
 * Enforce Phase 3 Two-Packet Safety Rule:
 * Any currency quote, unit price, margin, landed cost, or financial schedule inside
 * Technical Packet items STRICTLY blocks ZIP generation/export.
 */
export function scanTechnicalPackForPriceLeaks(params: {
  packetMode: PacketMode;
  items: BidChecklistItem[];
  annexures?: Array<{ fileName: string; content: string }>;
}): PriceLeakScanResult {
  if (params.packetMode === "single_packet") {
    return {
      passed: true,
      blocked: false,
      packetMode: params.packetMode,
      findings: [],
      summary: "Single-packet bid: combined technical + financial schedule permitted.",
    };
  }

  const findings: PriceLeakFinding[] = [];
  const technicalItems = params.items.filter((item) => item.packetType === "technical");

  for (const item of technicalItems) {
    const candidates = [
      { label: "Document Text", text: item.documentText || "" },
      { label: "Attachment File Name", text: item.attachmentName || "" },
      { label: "Checklist Title", text: item.title || "" },
    ];

    for (const candidate of candidates) {
      if (!candidate.text.trim()) continue;
      const lines = candidate.text.split(/\r?\n/);
      for (const line of lines) {
        for (const rule of PRICE_LEAK_RULES) {
          const m = line.match(rule.regex);
          if (m) {
            findings.push({
              itemId: item.id,
              itemTitle: item.title,
              matchedPhrase: m[0],
              reason: `${rule.reason} (${candidate.label})`,
              lineSnippet: line.trim().slice(0, 220),
            });
          }
        }
      }
    }
  }

  for (const annex of params.annexures ?? []) {
    const lines = annex.content.split(/\r?\n/);
    for (const line of lines) {
      for (const rule of PRICE_LEAK_RULES) {
        const m = line.match(rule.regex);
        if (m) {
          findings.push({
            itemId: annex.fileName,
            itemTitle: annex.fileName,
            matchedPhrase: m[0],
            reason: `${rule.reason} (Auto-Filled Annexure)`,
            lineSnippet: line.trim().slice(0, 220),
          });
        }
      }
    }
  }

  const blocked = findings.length > 0;
  return {
    passed: !blocked,
    blocked,
    packetMode: params.packetMode,
    findings,
    summary: blocked
      ? `BLOCKED: Found ${findings.length} pricing/commercial reference(s) inside Two-Packet Technical documents. Move or redact before exporting.`
      : "Clean Two-Packet Scan: Zero commercial prices found in Technical Packet.",
  };
}

export function buildInitialBidChecklist(tender: {
  portalName: string;
  bidNumber: string;
  title: string;
  matchedModelCode?: string | null;
}): BidChecklistItem[] {
  const model = tender.matchedModelCode || "YD100-TWR-INTEL";
  return [
    {
      id: "chk-cover-oem",
      title: "Signed Bid Covering Letter & Non-Blacklisting Undertaking",
      packetType: "technical",
      ownerRole: "Bid Executive",
      status: "READY",
      attachmentName: "Annexure-1-OEM-Undertaking.txt",
      documentText: `OEM Bid Submission for ${tender.portalName} ${tender.bidNumber}. Offered YURAPC model family: ${model}. Zero commercial figures included.`,
    },
    {
      id: "chk-tech-compliance",
      title: `Technical Specification Compliance Sheet (${model})`,
      packetType: "technical",
      ownerRole: "Product / Pre-sales",
      status: "READY",
      attachmentName: `${model}-Tech-Compliance.txt`,
      documentText: `Hardware compliance matrix for YURAPC ${model} matching Tender "${tender.title}". Verified mechanical, CPU, memory, and storage norms only.`,
    },
    {
      id: "chk-mii-decl",
      title: "Make in India (MII) Self-Declaration",
      packetType: "technical",
      ownerRole: "Product / Pre-sales",
      status: "PENDING",
      attachmentName: "Annexure-2-MII-Declaration.txt",
      documentText: `DPIIT Class I/II Make in India undertaking for ${model}. Confirm verified percentage before signing.`,
    },
    {
      id: "chk-certs",
      title: "ISO / BIS / CE / RoHS / BEE Certificate Bundle (From Vault)",
      packetType: "technical",
      ownerRole: "Admin / Bid Manager",
      status: "PENDING",
      attachmentName: "Compliance-Certificates-Summary.txt",
      documentText: "Attach only VERIFIED unexpired certificates from Compliance Vault.",
    },
    {
      id: "chk-boq-financial",
      title: "Priced BOQ & Commercial Offer Sheet (Financial Packet ONLY)",
      packetType: "financial",
      ownerRole: "Finance / Leadership",
      status: "PENDING",
      attachmentName: "Financial-BOQ-Locked.xlsx",
      documentText: "Reserved strictly for Financial Envelope (Packet 2). Unit Price & GST breakdown prepared in Pricing Desk.",
    },
  ];
}

/**
 * Generate non-financial auto-filled bid annexure files grounded strictly in Vault truth.
 */
export function generateAutoFilledAnnexures(params: {
  portalName: string;
  bidNumber: string;
  tenderTitle: string;
  buyerName: string;
  matchedModelCode: string;
  companyProfile: CompanyComplianceRecord;
  certificates: CertificateRecord[];
  products: ProductRecord[];
}): Array<{ fileName: string; title: string; content: string }> {
  const matchedProduct = params.products.find((p) => p.model_code === params.matchedModelCode);
  const verifiedCerts = params.certificates.filter((c) => c.verification_status === "VERIFIED");
  const unverifiedCerts = params.certificates.filter((c) => c.verification_status !== "VERIFIED");

  const annex1 = [
    `ANNEXURE I — TECHNICAL BID COVERING LETTER & OEM SELF-DECLARATION`,
    `================================================================`,
    `Tender Reference : ${params.portalName} | ${params.bidNumber}`,
    `Project Title    : ${params.tenderTitle}`,
    `Buyer            : ${params.buyerName}`,
    ``,
    `OEM Manufacturer : ${params.companyProfile.company_name} (Brand: ${params.companyProfile.brand_name})`,
    `Offered Model    : ${params.matchedModelCode}`,
    `MSME / Udyam     : ${
      params.companyProfile.msme_verified && params.companyProfile.udyam_number
        ? `${params.companyProfile.msme_category} (${params.companyProfile.udyam_number})`
        : "[PENDING VAULT VERIFICATION — Confirm MSME/Udyam before upload]"
    }`,
    ``,
    `Verified Certificates Attached (${verifiedCerts.length}):`,
    ...(verifiedCerts.length > 0
      ? verifiedCerts.map(
          (c) => `  - ${c.cert_name}: No. ${c.certificate_number} (Valid till ${c.expires_at})`
        )
      : ["  - None currently VERIFIED in Vault (confirm and attach proof PDFs prior to portal upload)."]),
    ``,
    `Unverified / Pending Certificates (${unverifiedCerts.length}):`,
    ...unverifiedCerts.map((c) => `  - ${c.cert_code}: [UNVERIFIED — DO NOT CLAIM WITHOUT UPLOAD]`),
    ``,
    `Declaration: Yuratech Global Private Limited has NOT been blacklisted by any Central/State Govt/PSU.`,
    `Submission Note (Rule #1): Final DSC signature and portal upload MUST be performed manually by an authorised YURAPC signatory.`,
  ].join("\n");

  const miiStatusText = matchedProduct
    ? matchedProduct.make_in_india_claimed
      ? matchedProduct.local_content_verified && matchedProduct.local_content_percent !== null
        ? `Verified Local Content: ${matchedProduct.local_content_percent}%`
        : "Make in India claimed on yurapc.com — [PENDING CA/COST SHEET LOCAL CONTENT % VERIFICATION]"
      : "NOT ELIGIBLE — Product does NOT claim Make in India on yurapc.com (YT100 Tablet)."
    : "[PENDING PRODUCT SELECTION]";

  const annex2 = [
    `ANNEXURE II — MAKE IN INDIA (DPIIT) LOCAL CONTENT UNDERTAKING`,
    `=============================================================`,
    `Tender Reference : ${params.portalName} | ${params.bidNumber}`,
    `Bidder / OEM     : ${params.companyProfile.company_name} (${params.companyProfile.brand_name})`,
    `Offered Model    : ${params.matchedModelCode}`,
    `MII Status       : ${miiStatusText}`,
    ``,
    `Note: Zero commercial pricing figures appear in this technical undertaking.`,
  ].join("\n");

  const annex3 = [
    `ANNEXURE III — NON-FINANCIAL TECHNICAL COMPLIANCE DECLARATION`,
    `=============================================================`,
    `Model            : ${params.matchedModelCode}`,
    `Datasheet Status : ${matchedProduct?.spec_status ?? "DRAFT"}`,
    `Specs Summary    : ${JSON.stringify(matchedProduct?.specs_json ?? {})}`,
    ``,
    `Strictly Technical Packet Document — Technical Specifications & Compliance Only (Envelope 1).`,
  ].join("\n");

  return [
    { fileName: "01-Annexure-I-OEM-Covering-Letter.txt", title: "Annexure I — OEM Covering Letter", content: annex1 },
    { fileName: "02-Annexure-II-Make-In-India.txt", title: "Annexure II — Make in India Undertaking", content: annex2 },
    { fileName: "03-Annexure-III-Technical-Compliance.txt", title: "Annexure III — Technical Compliance", content: annex3 },
  ];
}

export function validateManualPortalHandoff(input: {
  submittedByName: string;
  portalReference: string;
}): { valid: boolean; error?: string } {
  if (input.submittedByName.trim().length < 3) {
    return { valid: false, error: "Enter the full name of the authorised person who signed & uploaded on the portal." };
  }
  if (input.portalReference.trim().length < 3) {
    return { valid: false, error: "Enter the portal acknowledgement / submission ID." };
  }
  return { valid: true };
}

// ---------------------------------------------------------------------------
// Standard PKZIP Builder (Pure TypeScript, Zero External Dependencies)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Assemble a standards-compliant `.zip` archive in memory and compute its SHA-256 digest.
 */
export function buildZipArchive(entries: ZipFileEntry[]): {
  bytes: Uint8Array;
  sha256: string;
} {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes =
      typeof entry.content === "string" ? encoder.encode(entry.content) : entry.content;
    const crc = crc32(dataBytes);
    const len = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression = Store (0)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, len, true);
    lv.setUint32(22, len, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field len
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, len, true);
    cv.setUint32(24, len, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.length;
  }

  const sha256 = crypto.createHash("sha256").update(archive).digest("hex");
  return { bytes: archive, sha256 };
}
