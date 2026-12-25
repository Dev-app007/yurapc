import {
  formatInrLakhCrore,
  formatIstDateTime,
  getClosingUrgency,
  sanitizeCsvCell,
} from "./formatters";
import type { MatchReason, MatchStatus } from "./matching";
import { PIPELINE_STAGES, type PipelineStage } from "./sources";

export interface PipelineTenderRecord {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  buyer_name: string;
  department_name?: string | null;
  state_code: string | null;
  category: string | null;
  estimated_value_inr: number | null;
  emd_amount_inr?: number | null;
  closing_at: string;
  stage: PipelineStage;
  skip_reason?: string | null;
  match_status: MatchStatus;
  match_score: number;
  match_reasons: MatchReason[];
  matched_products: string[];
  corrigendum_count: number;
  is_sample_data: boolean;
  created_at: string;
}

export type ClosingWindowFilter =
  | "all"
  | "under_24h"
  | "under_3d"
  | "under_7d"
  | "expired";

export interface PipelineFilterState {
  search: string;
  stage: "all" | PipelineStage;
  matchStatus: "all" | MatchStatus;
  stateCode: string;
  portalName: string;
  closingWindow: ClosingWindowFilter;
}

export const DEFAULT_PIPELINE_FILTERS: PipelineFilterState = {
  search: "",
  stage: "all",
  matchStatus: "all",
  stateCode: "all",
  portalName: "all",
  closingWindow: "all",
};

/** Filter pipeline tenders consistently across Board, List, Saved Views, and CSV Export. */
export function filterPipelineTenders(
  tenders: PipelineTenderRecord[],
  filters: PipelineFilterState,
  now: Date = new Date()
): PipelineTenderRecord[] {
  const q = filters.search.trim().toLowerCase();

  return tenders.filter((t) => {
    if (filters.stage !== "all" && t.stage !== filters.stage) {
      return false;
    }
    if (filters.matchStatus !== "all" && t.match_status !== filters.matchStatus) {
      return false;
    }
    if (
      filters.stateCode !== "all" &&
      (t.state_code ?? "").toUpperCase() !== filters.stateCode.toUpperCase()
    ) {
      return false;
    }
    if (
      filters.portalName !== "all" &&
      t.portal_name.toLowerCase() !== filters.portalName.toLowerCase()
    ) {
      return false;
    }

    if (filters.closingWindow !== "all") {
      const { bucket } = getClosingUrgency(t.closing_at, now);
      if (filters.closingWindow === "under_24h" && bucket !== "under_24h") return false;
      if (
        filters.closingWindow === "under_3d" &&
        bucket !== "under_24h" &&
        bucket !== "under_3d"
      ) {
        return false;
      }
      if (
        filters.closingWindow === "under_7d" &&
        bucket !== "under_24h" &&
        bucket !== "under_3d" &&
        bucket !== "under_7d"
      ) {
        return false;
      }
      if (filters.closingWindow === "expired" && bucket !== "expired") return false;
    }

    if (q) {
      const haystack = [
        t.bid_number,
        t.title,
        t.buyer_name,
        t.portal_name,
        t.category ?? "",
        ...(t.matched_products ?? []),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

/** Summarize count and total INR value across every one of the 10 pipeline stages. */
export function summarizeByStage(
  tenders: PipelineTenderRecord[]
): Record<PipelineStage, { count: number; totalInr: number }> {
  const summary = {} as Record<PipelineStage, { count: number; totalInr: number }>;
  for (const stage of PIPELINE_STAGES) {
    summary[stage] = { count: 0, totalInr: 0 };
  }
  for (const t of tenders) {
    if (!summary[t.stage]) continue;
    summary[t.stage].count += 1;
    if (t.estimated_value_inr !== null && Number.isFinite(t.estimated_value_inr)) {
      summary[t.stage].totalInr += Number(t.estimated_value_inr);
    }
  }
  return summary;
}

/** Export filtered pipeline rows to a formula-safe CSV formatted in IST and INR Lakh/Crore. */
export function buildPipelineCsvExport(tenders: PipelineTenderRecord[]): string {
  const headers = [
    "Portal",
    "Bid Number",
    "Title",
    "Buyer",
    "State",
    "Stage",
    "Skip Reason",
    "Match Status",
    "Match Score",
    "Matched Models",
    "Estimated Value (INR)",
    "Estimated Value (Display)",
    "Closing (IST)",
    "Sample Flag",
  ];

  const rows = tenders.map((t) => [
    sanitizeCsvCell(t.portal_name),
    sanitizeCsvCell(t.bid_number),
    sanitizeCsvCell(t.title),
    sanitizeCsvCell(t.buyer_name),
    sanitizeCsvCell(t.state_code ?? ""),
    sanitizeCsvCell(t.stage),
    sanitizeCsvCell(t.skip_reason ?? ""),
    sanitizeCsvCell(t.match_status),
    sanitizeCsvCell(t.match_score),
    sanitizeCsvCell((t.matched_products ?? []).join("; ")),
    sanitizeCsvCell(t.estimated_value_inr ?? ""),
    sanitizeCsvCell(formatInrLakhCrore(t.estimated_value_inr)),
    sanitizeCsvCell(formatIstDateTime(t.closing_at)),
    sanitizeCsvCell(t.is_sample_data ? "[SAMPLE DATA]" : "REAL"),
  ]);

  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}
