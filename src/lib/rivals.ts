import { parseInrAmount } from "./ingestion";

export interface PublishedResultRecord {
  id: number;
  portal_name: string;
  bid_number: string;
  tender_title: string;
  buyer_name: string;
  state_code: string | null;
  model_family: string | null;
  bidder_name: string;
  technical_qualified: boolean;
  rank_position: number | null;
  quoted_total_inr?: number | null;
  unit_price_incl_gst_inr: number | null;
  l1_unit_price_incl_gst_inr: number | null;
  gap_to_l1_percent: number | null;
  won_contract: boolean;
  rejection_reason: string | null;
  result_date: string | null;
  is_sample_data: boolean;
}

export interface RivalProfileSummary {
  bidderName: string;
  totalBids: number;
  technicalPasses: number;
  technicalPassRatePct: number | null;
  technicalPassDisplay: string;
  wins: number;
  winRatePct: number | null;
  winRateDisplay: string;
  avgGapToL1Pct: number | null;
  gapSampleSize: number;
  avgGapDisplay: string;
  buyers: string[];
  states: string[];
  models: string[];
  rejectionReasons: string[];
  isSampleOnly: boolean;
}

/**
 * Format any percentage with mandatory sample size `n = X` beside it (Phase 4 rule).
 */
export function formatRateWithSampleSize(
  ratePct: number | null,
  sampleSize: number,
  signedPrefix = false
): string {
  if (ratePct === null || !Number.isFinite(ratePct) || sampleSize <= 0) {
    return `N/A (n = ${Math.max(0, sampleSize)})`;
  }
  const rounded = Math.round(ratePct * 10) / 10;
  const prefix = signedPrefix && rounded > 0 ? "+" : "";
  return `${prefix}${rounded.toFixed(1)}% (n = ${sampleSize})`;
}

/**
 * Compute % gap to L1 cleanly: `(unitPrice - l1Price) / l1Price * 100`.
 */
export function computeGapToL1Percent(
  unitPriceInr: number | null,
  l1PriceInr: number | null
): number | null {
  if (
    unitPriceInr === null ||
    l1PriceInr === null ||
    !Number.isFinite(unitPriceInr) ||
    !Number.isFinite(l1PriceInr) ||
    l1PriceInr <= 0
  ) {
    return null;
  }
  return Math.round(((unitPriceInr - l1PriceInr) / l1PriceInr) * 10000) / 100;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseBoolToken(val: string | undefined): boolean {
  const norm = (val ?? "").trim().toLowerCase();
  return ["true", "yes", "y", "1", "pass", "passed", "qualified"].includes(norm);
}

/**
 * Parse a published bid results CSV into normalized rows ready for Supabase & Rival Profiles.
 * Expected columns: portal_name, bid_number, tender_title, buyer_name, state_code, model_family,
 * bidder_name, technical_qualified, rank_position, unit_price, l1_price, won_contract, rejection_reason, result_date
 */
export function parsePublishedResultsCsv(csvText: string): {
  validRows: Array<Omit<PublishedResultRecord, "id">>;
  errors: Array<{ rowNumber: number; reason: string }>;
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, reason: "CSV must have a header row and at least one result row." }],
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, "_"));
  const colIdx = (aliases: string[]): number =>
    headers.findIndex((h) => aliases.includes(h));

  const iPortal = colIdx(["portal_name", "portal"]);
  const iBid = colIdx(["bid_number", "bid_no", "tender_ref"]);
  const iTitle = colIdx(["tender_title", "title"]);
  const iBuyer = colIdx(["buyer_name", "buyer"]);
  const iState = colIdx(["state_code", "state"]);
  const iModel = colIdx(["model_family", "model", "product"]);
  const iBidder = colIdx(["bidder_name", "bidder", "rival"]);
  const iTech = colIdx(["technical_qualified", "tech_qualified", "qualified"]);
  const iRank = colIdx(["rank_position", "rank"]);
  const iUnitPrice = colIdx(["unit_price_incl_gst_inr", "unit_price", "quoted_unit_price"]);
  const iL1Price = colIdx(["l1_unit_price_incl_gst_inr", "l1_price", "l1_unit_price"]);
  const iWon = colIdx(["won_contract", "won", "winner"]);
  const iReject = colIdx(["rejection_reason", "disqualification_reason"]);
  const iDate = colIdx(["result_date", "award_date"]);

  if (iPortal === -1 || iBid === -1 || iBidder === -1) {
    return {
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          reason: "CSV header must contain at least `portal_name`, `bid_number`, and `bidder_name`.",
        },
      ],
    };
  }

  const validRows: Array<Omit<PublishedResultRecord, "id">> = [];
  const errors: Array<{ rowNumber: number; reason: string }> = [];

  for (let r = 1; r < lines.length; r += 1) {
    const cells = splitCsvLine(lines[r]);
    const portalName = cells[iPortal] ?? "";
    const bidNumber = cells[iBid] ?? "";
    const bidderName = cells[iBidder] ?? "";
    if (!portalName || !bidNumber || !bidderName) {
      errors.push({
        rowNumber: r + 1,
        reason: "Missing required portal_name, bid_number, or bidder_name.",
      });
      continue;
    }

    const techQualified = iTech !== -1 ? parseBoolToken(cells[iTech]) : true;
    const rankNum =
      iRank !== -1 && cells[iRank] && Number.isFinite(Number(cells[iRank]))
        ? Number(cells[iRank])
        : null;
    const unitPrice = iUnitPrice !== -1 ? parseInrAmount(cells[iUnitPrice]) : null;
    const l1Price = iL1Price !== -1 ? parseInrAmount(cells[iL1Price]) : null;
    const gapPct = computeGapToL1Percent(unitPrice, l1Price);
    const wonContract =
      iWon !== -1 ? parseBoolToken(cells[iWon]) : rankNum === 1 && techQualified;
    const title = (iTitle !== -1 && cells[iTitle]) || `${portalName} ${bidNumber}`;
    const buyer = (iBuyer !== -1 && cells[iBuyer]) || "Public Buyer";
    const rejReason = iReject !== -1 && cells[iReject] ? cells[iReject] : null;
    const isSample =
      title.includes("[SAMPLE DATA]") ||
      bidderName.includes("[SAMPLE DATA]") ||
      bidNumber.toUpperCase().startsWith("SAMPLE-");

    validRows.push({
      portal_name: portalName,
      bid_number: bidNumber,
      tender_title: title,
      buyer_name: buyer,
      state_code: iState !== -1 && cells[iState] ? cells[iState].toUpperCase() : null,
      model_family: iModel !== -1 && cells[iModel] ? cells[iModel] : null,
      bidder_name: bidderName,
      technical_qualified: techQualified,
      rank_position: rankNum,
      unit_price_incl_gst_inr: unitPrice,
      l1_unit_price_incl_gst_inr: l1Price,
      gap_to_l1_percent: gapPct,
      won_contract: wonContract,
      rejection_reason: rejReason,
      result_date: iDate !== -1 && cells[iDate] ? cells[iDate] : null,
      is_sample_data: isSample,
    });
  }

  return { validRows, errors };
}

/**
 * Aggregate per-rival intelligence strictly preserving exact sample size `(n = X)` beside every rate.
 */
export function aggregateRivalProfiles(
  results: PublishedResultRecord[]
): RivalProfileSummary[] {
  const byBidder = new Map<string, PublishedResultRecord[]>();
  for (const row of results) {
    const key = row.bidder_name.trim();
    const list = byBidder.get(key) ?? [];
    list.push(row);
    byBidder.set(key, list);
  }

  const summaries: RivalProfileSummary[] = [];
  for (const [bidderName, rows] of byBidder.entries()) {
    const totalBids = rows.length;
    const technicalPasses = rows.filter((r) => r.technical_qualified).length;
    const wins = rows.filter((r) => r.won_contract).length;

    const passRatePct = totalBids > 0 ? (technicalPasses / totalBids) * 100 : null;
    const winRatePct = totalBids > 0 ? (wins / totalBids) * 100 : null;

    const gapValues = rows
      .map((r) => r.gap_to_l1_percent)
      .filter((g): g is number => typeof g === "number" && Number.isFinite(g));
    const gapSampleSize = gapValues.length;
    const avgGapToL1Pct =
      gapSampleSize > 0
        ? gapValues.reduce((acc, v) => acc + v, 0) / gapSampleSize
        : null;

    const buyers = Array.from(new Set(rows.map((r) => r.buyer_name).filter(Boolean)));
    const states = Array.from(
      new Set(rows.map((r) => r.state_code).filter((s): s is string => Boolean(s)))
    );
    const models = Array.from(
      new Set(rows.map((r) => r.model_family).filter((m): m is string => Boolean(m)))
    );
    const rejectionReasons = Array.from(
      new Set(rows.map((r) => r.rejection_reason).filter((r): r is string => Boolean(r)))
    );

    summaries.push({
      bidderName,
      totalBids,
      technicalPasses,
      technicalPassRatePct: passRatePct !== null ? Math.round(passRatePct * 10) / 10 : null,
      technicalPassDisplay: formatRateWithSampleSize(passRatePct, totalBids),
      wins,
      winRatePct: winRatePct !== null ? Math.round(winRatePct * 10) / 10 : null,
      winRateDisplay: formatRateWithSampleSize(winRatePct, totalBids),
      avgGapToL1Pct:
        avgGapToL1Pct !== null ? Math.round(avgGapToL1Pct * 10) / 10 : null,
      gapSampleSize,
      avgGapDisplay: formatRateWithSampleSize(avgGapToL1Pct, gapSampleSize, true),
      buyers,
      states,
      models,
      rejectionReasons,
      isSampleOnly: rows.every((r) => r.is_sample_data),
    });
  }

  return summaries.sort((a, b) => b.wins - a.wins || b.totalBids - a.totalBids);
}

export const INITIAL_SAMPLE_PUBLISHED_RESULTS: PublishedResultRecord[] = [
  {
    id: 1,
    portal_name: "GeM",
    bid_number: "SAMPLE-RES-2026-01",
    tender_title: "[SAMPLE DATA] State PWD Desktop Batch (100 Nos)",
    buyer_name: "[SAMPLE DATA] Maharashtra PWD",
    state_code: "MH",
    model_family: "YD100 Desktop",
    bidder_name: "[SAMPLE DATA] Rival OEM Alpha",
    technical_qualified: true,
    rank_position: 1,
    unit_price_incl_gst_inr: 44850,
    l1_unit_price_incl_gst_inr: 44850,
    gap_to_l1_percent: 0,
    won_contract: true,
    rejection_reason: null,
    result_date: "2026-10-15",
    is_sample_data: true,
  },
  {
    id: 2,
    portal_name: "GeM",
    bid_number: "SAMPLE-RES-2026-01",
    tender_title: "[SAMPLE DATA] State PWD Desktop Batch (100 Nos)",
    buyer_name: "[SAMPLE DATA] Maharashtra PWD",
    state_code: "MH",
    model_family: "YD100 Desktop",
    bidder_name: "[SAMPLE DATA] Rival OEM Beta",
    technical_qualified: true,
    rank_position: 2,
    unit_price_incl_gst_inr: 47200,
    l1_unit_price_incl_gst_inr: 44850,
    gap_to_l1_percent: 5.24,
    won_contract: false,
    rejection_reason: null,
    result_date: "2026-10-15",
    is_sample_data: true,
  },
  {
    id: 3,
    portal_name: "GeM",
    bid_number: "SAMPLE-RES-2026-01",
    tender_title: "[SAMPLE DATA] State PWD Desktop Batch (100 Nos)",
    buyer_name: "[SAMPLE DATA] Maharashtra PWD",
    state_code: "MH",
    model_family: "YD100 Desktop",
    bidder_name: "[SAMPLE DATA] Rival OEM Gamma",
    technical_qualified: false,
    rank_position: null,
    unit_price_incl_gst_inr: null,
    l1_unit_price_incl_gst_inr: 44850,
    gap_to_l1_percent: null,
    won_contract: false,
    rejection_reason: "BIS CRS registration expired before closing date.",
    result_date: "2026-10-15",
    is_sample_data: true,
  },
  {
    id: 4,
    portal_name: "CPPP",
    bid_number: "SAMPLE-RES-2026-02",
    tender_title: "[SAMPLE DATA] Central University Workstation Lab (25 Nos)",
    buyer_name: "[SAMPLE DATA] NIT Lab Delhi",
    state_code: "DL",
    model_family: "YW100 Workstation",
    bidder_name: "[SAMPLE DATA] Rival OEM Beta",
    technical_qualified: true,
    rank_position: 1,
    unit_price_incl_gst_inr: 118500,
    l1_unit_price_incl_gst_inr: 118500,
    gap_to_l1_percent: 0,
    won_contract: true,
    rejection_reason: null,
    result_date: "2026-11-04",
    is_sample_data: true,
  },
  {
    id: 5,
    portal_name: "CPPP",
    bid_number: "SAMPLE-RES-2026-02",
    tender_title: "[SAMPLE DATA] Central University Workstation Lab (25 Nos)",
    buyer_name: "[SAMPLE DATA] NIT Lab Delhi",
    state_code: "DL",
    model_family: "YW100 Workstation",
    bidder_name: "[SAMPLE DATA] Rival OEM Alpha",
    technical_qualified: true,
    rank_position: 2,
    unit_price_incl_gst_inr: 123000,
    l1_unit_price_incl_gst_inr: 118500,
    gap_to_l1_percent: 3.8,
    won_contract: false,
    rejection_reason: null,
    result_date: "2026-11-04",
    is_sample_data: true,
  },
  {
    id: 6,
    portal_name: "GeM",
    bid_number: "SAMPLE-RES-2026-03",
    tender_title: "[SAMPLE DATA] Health Directorate AiO Supply (80 Nos)",
    buyer_name: "[SAMPLE DATA] Gujarat Health Dept",
    state_code: "GJ",
    model_family: "YA100 All-in-One",
    bidder_name: "[SAMPLE DATA] Rival OEM Gamma",
    technical_qualified: true,
    rank_position: 1,
    unit_price_incl_gst_inr: 51400,
    l1_unit_price_incl_gst_inr: 51400,
    gap_to_l1_percent: 0,
    won_contract: true,
    rejection_reason: null,
    result_date: "2026-11-22",
    is_sample_data: true,
  },
  {
    id: 7,
    portal_name: "GeM",
    bid_number: "SAMPLE-RES-2026-03",
    tender_title: "[SAMPLE DATA] Health Directorate AiO Supply (80 Nos)",
    buyer_name: "[SAMPLE DATA] Gujarat Health Dept",
    state_code: "GJ",
    model_family: "YA100 All-in-One",
    bidder_name: "YURAPC (Sample Self Record)",
    technical_qualified: false,
    rank_position: null,
    unit_price_incl_gst_inr: null,
    l1_unit_price_incl_gst_inr: 51400,
    gap_to_l1_percent: null,
    won_contract: false,
    rejection_reason: "MII local content CA certificate format lacked UDIN.",
    result_date: "2026-11-22",
    is_sample_data: true,
  },
];
