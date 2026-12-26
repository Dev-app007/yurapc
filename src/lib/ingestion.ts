import { formatIstInputDateTime } from "./formatters";
import type { SourceType } from "./sources";

export interface NormalizedTenderInput {
  portalName: string;
  bidNumber: string;
  title: string;
  buyerName: string;
  departmentName?: string | null;
  stateCode?: string | null;
  category?: string | null;
  estimatedValueInr?: number | null;
  emdAmountInr?: number | null;
  publishedAt?: string | null;
  closingAt: string;
  isSampleData?: boolean;
}

export interface CsvParseError {
  rowNumber: number;
  rawLine: string;
  reason: string;
}

export interface CsvParseResult {
  validRows: NormalizedTenderInput[];
  errors: CsvParseError[];
}

export interface DeduplicationResult {
  uniqueToInsert: NormalizedTenderInput[];
  duplicatesSkipped: Array<{
    portalName: string;
    bidNumber: string;
    title: string;
    reason: string;
  }>;
}

export interface EmailParseResult {
  portalName: string;
  bidNumber: string;
  title: string;
  buyerName: string;
  stateCode: string | null;
  category: string | null;
  estimatedValueInr: number | null;
  emdAmountInr: number | null;
  closingAt: string | null;
  extractionNotes: string[];
}

export interface LicensedFeedAdapter {
  readonly adapterKey: string;
  readonly displayName: string;
  readonly requiresApiKey: boolean;
  fetchTenders(params: {
    sinceIso?: string;
    apiKey?: string | null;
  }): Promise<NormalizedTenderInput[]>;
}

/** Build the canonical deduplication key matching Postgres unique index: lower(trim(portal)) + lower(trim(bid_number)). */
export function buildTenderDedupKey(portalName: string, bidNumber: string): string {
  return `${portalName.trim().toLowerCase()}::${bidNumber.trim().toLowerCase()}`;
}

/**
 * Parse Indian currency text into exact INR numeric rupees.
 * Supports plain numbers (`4850000`), Indian commas (`48,50,000`), Lakhs (`48.5 L`), and Crores (`1.65 Cr`).
 */
export function parseInrAmount(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/₹|INR|Rs\.?/gi, "").trim();
  if (!cleaned) return null;

  const croreMatch = cleaned.match(/^([\d,]+(?:\.\d+)?)\s*(cr|crore|crores)$/i);
  if (croreMatch) {
    const num = Number(croreMatch[1].replace(/,/g, ""));
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 10_000_000 * 100) / 100 : null;
  }

  const lakhMatch = cleaned.match(/^([\d,]+(?:\.\d+)?)\s*(l|lac|lacs|lakh|lakhs)$/i);
  if (lakhMatch) {
    const num = Number(lakhMatch[1].replace(/,/g, ""));
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100_000 * 100) / 100 : null;
  }

  const numeric = Number(cleaned.replace(/,/g, ""));
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return Math.round(numeric * 100) / 100;
}

const MONTH_NAMES: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function buildValidatedIstIso(
  yearStr: string,
  monthStr: string,
  dayStr: string,
  hourNum: number,
  minuteStr: string,
  secondStr: string
): string | null {
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const minute = Number(minuteStr);
  const second = Number(secondStr);

  if (
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hourNum < 0 ||
    hourNum > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  // Verify calendar rollover did not occur (e.g. 31 Feb)
  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    return null;
  }

  const candidate = new Date(
    `${yearStr.padStart(4, "0")}-${monthStr.padStart(2, "0")}-${dayStr.padStart(
      2,
      "0"
    )}T${String(hourNum).padStart(2, "0")}:${minuteStr.padStart(2, "0")}:${secondStr.padStart(
      2,
      "0"
    )}+05:30`
  );
  return Number.isNaN(candidate.getTime()) ? null : candidate.toISOString();
}

/**
 * Parse date/time strings assuming IST (`+05:30`) when no timezone offset is specified.
 * Supports ISO timestamps, `YYYY-MM-DD HH:mm`, `DD-MM-YYYY HH:mm`, `DD/MM/YYYY HH:mm AM/PM`,
 * and `DD Mon YYYY HH:mm IST`.
 */
export function parseIstDateTimeToIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Already includes Z or explicit offset (+05:30 / -04:00)
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  // YYYY-MM-DD[ T]HH:mm(:ss)?
  const isoLocal = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*IST)?$/i
  );
  if (isoLocal) {
    const [, y, m, d, hh = "17", mm = "00", ss = "00"] = isoLocal;
    return buildValidatedIstIso(y, m, d, Number(hh), mm, ss);
  }

  // DD-MM-YYYY or DD/MM/YYYY with optional time and AM/PM
  const dmy = trimmed.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?(?:\s*IST)?$/i
  );
  if (dmy) {
    const [, day, month, year, rawHour = "17", mm = "00", ss = "00", ampm] = dmy;
    let hour = Number(rawHour);
    if (ampm) {
      const upper = ampm.toUpperCase();
      if (upper === "PM" && hour < 12) hour += 12;
      if (upper === "AM" && hour === 12) hour = 0;
    }
    return buildValidatedIstIso(year, month, day, hour, mm, ss);
  }

  // DD Mon YYYY [HH:mm] [AM/PM] [IST], e.g. "30 Dec 2026 17:30 IST"
  const textDate = trimmed.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?(?:\s*IST)?$/i
  );
  if (textDate) {
    const [, day, monthWord, year, rawHour = "17", mm = "00", ss = "00", ampm] = textDate;
    const monthNum = MONTH_NAMES[monthWord.slice(0, 3).toLowerCase()];
    if (!monthNum) return null;
    let hour = Number(rawHour);
    if (ampm) {
      const upper = ampm.toUpperCase();
      if (upper === "PM" && hour < 12) hour += 12;
      if (upper === "AM" && hour === 12) hour = 0;
    }
    return buildValidatedIstIso(year, monthNum, day, hour, mm, ss);
  }

  return null;
}

/** RFC-4180 compliant CSV row splitter supporting quoted fields and escaped quotes. */
function splitCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell.trim());
      currentCell = "";
    } else if (ch === "\r" && next === "\n") {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  portal: "portalName",
  portal_name: "portalName",
  "portal name": "portalName",
  bid_no: "bidNumber",
  "bid no": "bidNumber",
  bid_number: "bidNumber",
  "bid number": "bidNumber",
  tender_id: "bidNumber",
  "tender id": "bidNumber",
  title: "title",
  "tender title": "title",
  item_description: "title",
  buyer: "buyerName",
  buyer_name: "buyerName",
  "buyer name": "buyerName",
  organisation: "buyerName",
  organization: "buyerName",
  department: "departmentName",
  department_name: "departmentName",
  state: "stateCode",
  state_code: "stateCode",
  category: "category",
  estimated_value: "estimatedValueInr",
  estimated_value_inr: "estimatedValueInr",
  "estimated value": "estimatedValueInr",
  value_inr: "estimatedValueInr",
  emd: "emdAmountInr",
  emd_amount_inr: "emdAmountInr",
  "emd amount": "emdAmountInr",
  closing_at: "closingAt",
  closing_date: "closingAt",
  "closing date": "closingAt",
  end_date: "closingAt",
  is_sample: "isSampleData",
  is_sample_data: "isSampleData",
};

/** Parse CSV spreadsheet content into normalized tenders + per-row validation errors. */
export function parseTenderCsv(csvText: string): CsvParseResult {
  const rows = splitCsvRows(csvText);
  if (rows.length < 2) {
    return {
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          rawLine: csvText.slice(0, 80),
          reason: "CSV must include a header row and at least one tender row.",
        },
      ],
    };
  }

  const headers = rows[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? h.trim());
  const validRows: NormalizedTenderInput[] = [];
  const errors: CsvParseError[] = [];

  for (let idx = 1; idx < rows.length; idx += 1) {
    const cells = rows[idx];
    const rowNum = idx + 1;
    const record: Record<string, string> = {};
    headers.forEach((key, colIdx) => {
      record[key] = cells[colIdx] ?? "";
    });

    const portalName = (record.portalName ?? "").trim();
    const bidNumber = (record.bidNumber ?? "").trim();
    const title = (record.title ?? "").trim();
    const buyerName = (record.buyerName ?? "").trim();
    const closingIso = parseIstDateTimeToIso(record.closingAt);

    if (!portalName || !bidNumber || !title || !buyerName) {
      errors.push({
        rowNumber: rowNum,
        rawLine: cells.join(", ").slice(0, 120),
        reason: "Missing required column (portal_name, bid_number, title, or buyer_name).",
      });
      continue;
    }

    if (!closingIso) {
      errors.push({
        rowNumber: rowNum,
        rawLine: cells.join(", ").slice(0, 120),
        reason: `Invalid or missing IST closing date ("${record.closingAt ?? ""}").`,
      });
      continue;
    }

    const isSample =
      record.isSampleData?.toLowerCase() === "true" ||
      title.includes("[SAMPLE DATA]") ||
      bidNumber.toUpperCase().startsWith("SAMPLE-");

    validRows.push({
      portalName,
      bidNumber,
      title,
      buyerName,
      departmentName: record.departmentName?.trim() || null,
      stateCode: record.stateCode?.trim().toUpperCase() || null,
      category: record.category?.trim() || null,
      estimatedValueInr: parseInrAmount(record.estimatedValueInr),
      emdAmountInr: parseInrAmount(record.emdAmountInr),
      closingAt: closingIso,
      isSampleData: isSample,
    });
  }

  return { validRows, errors };
}

/**
 * Remove duplicate tenders within the incoming batch and against already-stored keys.
 */
export function deduplicateTenderBatch(
  incoming: NormalizedTenderInput[],
  existingDedupKeys: Set<string>
): DeduplicationResult {
  const seen = new Set(existingDedupKeys);
  const uniqueToInsert: NormalizedTenderInput[] = [];
  const duplicatesSkipped: DeduplicationResult["duplicatesSkipped"] = [];

  for (const item of incoming) {
    const key = buildTenderDedupKey(item.portalName, item.bidNumber);
    if (seen.has(key)) {
      duplicatesSkipped.push({
        portalName: item.portalName,
        bidNumber: item.bidNumber,
        title: item.title,
        reason: `Duplicate skipped: (${item.portalName.trim()} + ${item.bidNumber.trim()}) already exists.`,
      });
      continue;
    }
    seen.add(key);
    uniqueToInsert.push(item);
  }

  return { uniqueToInsert, duplicatesSkipped };
}

const INDIAN_STATE_NAME_TO_CODE: Record<string, string> = {
  maharashtra: "MH",
  delhi: "DL",
  "new delhi": "DL",
  karnataka: "KA",
  telangana: "TG",
  "tamil nadu": "TN",
  gujarat: "GJ",
  "uttar pradesh": "UP",
  assam: "AS",
  "west bengal": "WB",
  rajasthan: "RJ",
  "madhya pradesh": "MP",
  kerala: "KL",
  odisha: "OD",
  punjab: "PB",
  haryana: "HR",
  bihar: "BR",
  jharkhand: "JH",
  chhattisgarh: "CG",
  uttarakhand: "UK",
  "andhra pradesh": "AP",
  "himachal pradesh": "HP",
  goa: "GA",
  chandigarh: "CH",
};

export function normalizeIndianStateCode(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const twoLetter = cleaned.match(/\b([A-Z]{2})\b/);
  if (twoLetter && Object.values(INDIAN_STATE_NAME_TO_CODE).includes(twoLetter[1])) {
    return twoLetter[1];
  }
  const lower = cleaned.toLowerCase();
  for (const [stateName, code] of Object.entries(INDIAN_STATE_NAME_TO_CODE)) {
    if (lower.includes(stateName)) {
      return code;
    }
  }
  if (/^[A-Za-z]{2}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return null;
}

function detectPortalAndBidHints(combined: string): {
  portalName: string | null;
  bidNumber: string | null;
  buyerName: string | null;
  stateCode: string | null;
  notes: string[];
} {
  const notes: string[] = [];
  let portalName: string | null = null;
  if (/\bGeM\b|gem\.gov\.in|government e[- ]marketplace/i.test(combined)) {
    portalName = "GeM";
    notes.push("Detected portal: GeM");
  } else if (/\bCPPP\b|eprocure\.gov\.in/i.test(combined)) {
    portalName = "CPPP";
    notes.push("Detected portal: CPPP");
  } else if (/mahatenders/i.test(combined)) {
    portalName = "Maharashtra eTenders";
    notes.push("Detected portal: Maharashtra eTenders");
  } else {
    const explicitPortal = combined.match(/Portal\s*:\s*([^\n\r]+)/i);
    if (explicitPortal?.[1]?.trim()) {
      portalName = explicitPortal[1].trim();
      notes.push(`Detected portal header: ${portalName}`);
    }
  }

  const bidPatterns = [
    /(?:Bid\s*(?:No\.?|Number)|Tender\s*(?:ID|Ref|No\.?))\s*[:#-]\s*([A-Za-z0-9/_-]{4,})/i,
    /(GEM\/\d{4}\/[A-Z]\/\d+)/i,
    /(SAMPLE-[A-Z0-9-]+)/i,
    /(\d{4}_[A-Z0-9_]{5,})/,
  ];
  let bidNumber: string | null = null;
  for (const rx of bidPatterns) {
    const match = combined.match(rx);
    if (match?.[1]) {
      bidNumber = match[1].trim();
      notes.push(`Extracted Bid Number: ${bidNumber}`);
      break;
    }
  }

  const buyerMatch = combined.match(
    /(?:Buyer|Organisation\s*Name|Organization\s*Name|Organisation|Organization|Department\s*Name|Department|Ministry)\s*[:\-]\s*([^\n\r]{3,140})/i
  );
  const rawBuyer = buyerMatch?.[1]?.trim() || null;
  const buyerName = rawBuyer
    ? rawBuyer
        .replace(
          /\s+(?:State(?:\s*Name)?|Ministry(?:\s*\/\s*State(?:\s*Name)?)?|Department(?:\s*Name)?|Estimated\s*Value|Bid\s*(?:End|Start|No\.?|Value)|Closing|EMD|Page|Category)\s*[:\-].*$/i,
          ""
        )
        .trim() || null
    : null;

  const stateLineMatch = combined.match(
    /(?:Ministry\s*\/\s*State\s*Name|State\s*Name|State)\s*[:\-]\s*([^\n\r]{2,40})/i
  );
  const stateCode =
    normalizeIndianStateCode(stateLineMatch?.[1]) ?? normalizeIndianStateCode(combined);

  return { portalName, bidNumber, buyerName, stateCode, notes };
}

/**
 * Extract structured tender fields from a forwarded alert email (subject + body).
 */
export function parseAlertEmail(subject: string, body: string): EmailParseResult {
  const combined = `${subject}\n${body}`;
  const baseHints = detectPortalAndBidHints(combined);
  const notes = [...baseHints.notes];
  const portalName = baseHints.portalName ?? "Email Alert";
  const bidNumber = baseHints.bidNumber ?? "";
  const buyerName = baseHints.buyerName ?? "Unspecified Buyer (Verify)";
  const stateMatch = combined.match(/State\s*:\s*([A-Za-z\s]{2,30})/i);
  const stateCode = baseHints.stateCode ?? (stateMatch?.[1]?.trim() || null);
  const categoryMatch = combined.match(/Category\s*:\s*([^\n\r]+)/i);
  const category = categoryMatch?.[1]?.trim() || null;

  // Value & EMD
  const valueMatch = combined.match(
    /(?:Estimated\s*Value|Bid\s*Value|Value)\s*:\s*([^\n\r]+)/i
  );
  const emdMatch = combined.match(/EMD(?:\s*Amount)?\s*:\s*([^\n\r]+)/i);
  const estimatedValueInr = parseInrAmount(valueMatch?.[1]);
  const emdAmountInr = parseInrAmount(emdMatch?.[1]);

  // Closing date
  const closingMatch = combined.match(
    /(?:Closing\s*(?:Date|Time)?|Bid\s*End\s*Date|Last\s*Date)\s*:\s*([^\n\r]+)/i
  );
  const closingAt = parseIstDateTimeToIso(closingMatch?.[1]);
  if (closingAt) {
    notes.push("Parsed closing date/time in IST");
  } else {
    notes.push("Closing date not auto-detected — please set IST closing time manually.");
  }

  const titleLine =
    combined.match(/(?:Title|Item|Subject)\s*:\s*([^\n\r]+)/i)?.[1]?.trim() ||
    subject.trim() ||
    "Untitled Alert Email Tender";

  return {
    portalName,
    bidNumber,
    title: titleLine,
    buyerName,
    stateCode,
    category,
    estimatedValueInr,
    emdAmountInr,
    closingAt,
    extractionNotes: notes,
  };
}

/**
 * Inspect digital text hints inside a PDF buffer (Phase 1 quick check before Phase 2 OCR).
 */
export function extractDigitalPdfHints(rawTextUtf8OrLatin1: string): {
  detectedBidNumber: string | null;
  detectedPortal: string | null;
  detectedBuyer: string | null;
  detectedStateCode: string | null;
  detectedValueInr: number | null;
  detectedClosingIso: string | null;
  detectedClosingIst: string | null;
} {
  const baseHints = detectPortalAndBidHints(rawTextUtf8OrLatin1);
  const dateMatch = rawTextUtf8OrLatin1.match(
    /(?:Bid\s*End\s*Date(?:\/Time)?|Closing\s*(?:Date|Time)?|Last\s*Date|अंतिम\s*तिथि)?\s*[:\-]?\s*(\d{2}[-/]\d{2}[-/]\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM))?|\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/i
  );
  const detectedClosingIso = dateMatch ? parseIstDateTimeToIso(dateMatch[1]) : null;
  const valueMatch = rawTextUtf8OrLatin1.match(
    /(?:estimated\s+value|bid\s+value|अनुमानित\s+मूल्य)\s*[:\-]?\s*([₹RsINR.\d,\s]+(?:lakh|lac|crore|cr|l)?)/i
  );

  return {
    detectedBidNumber: baseHints.bidNumber,
    detectedPortal: baseHints.portalName,
    detectedBuyer: baseHints.buyerName,
    detectedStateCode: baseHints.stateCode,
    detectedValueInr: valueMatch ? parseInrAmount(valueMatch[1]) : null,
    detectedClosingIso,
    detectedClosingIst: detectedClosingIso ? formatIstInputDateTime(detectedClosingIso) : null,
  };
}

/**
 * Commercial Licensed Feed Adapter contract (reads configured vendor endpoint when credentials exist).
 */
export const licensedFeedAdapter: LicensedFeedAdapter = {
  adapterKey: "licensed_feed",
  displayName: "Licensed Tender Feed Connector",
  requiresApiKey: true,
  async fetchTenders({ apiKey }) {
    const endpoint = process.env.LICENSED_FEED_ENDPOINT_URL?.trim();
    const resolvedKey = (apiKey ?? process.env.LICENSED_FEED_API_KEY ?? "").trim();
    if (!endpoint || !resolvedKey) {
      throw new Error(
        "Licensed tender feed credentials (LICENSED_FEED_ENDPOINT_URL and LICENSED_FEED_API_KEY) are not configured."
      );
    }
    const res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${resolvedKey}`, Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`Licensed feed returned HTTP ${res.status}.`);
    }
    const json = (await res.json()) as { tenders?: NormalizedTenderInput[] };
    return Array.isArray(json.tenders) ? json.tenders : [];
  },
};

export const SOURCE_TYPE_FOR_KEY: Record<string, SourceType> = {
  csv_upload: "csv_upload",
  pdf_upload: "pdf_upload",
  alert_email: "alert_email",
  licensed_feed: "licensed_feed",
  approved_public_page: "approved_public_page",
};
