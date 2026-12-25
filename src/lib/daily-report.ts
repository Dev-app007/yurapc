import { formatIstDateTime, sanitizeCsvCell } from "./formatters";

export interface IntakeRunInput {
  id: number;
  source_id: number;
  started_at: string;
  run_date_ist?: string | null;
  status: "running" | "succeeded" | "failed";
  received_count: number;
  matched_count: number;
  duplicate_count: number;
  ignored_count: number;
  failed_count: number;
  error_summary?: string | null;
  source_key?: string;
  source_name?: string;
}

export interface SourceHealthInput {
  id: number;
  source_key: string;
  display_name: string;
  is_enabled: boolean;
  last_health_status: "healthy" | "failed" | "idle" | "disabled";
  last_error_message?: string | null;
  last_run_at?: string | null;
}

export interface DailyHealthReport {
  dateIst: string;
  totalReceived: number;
  totalMatched: number;
  totalDuplicates: number;
  totalIgnored: number;
  totalFailedItems: number;
  failedRunsCount: number;
  failedSources: SourceHealthInput[];
  hasRedAlert: boolean;
  runs: IntakeRunInput[];
}

const istDateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Convert any timestamp into an IST YYYY-MM-DD calendar date key (`Asia/Kolkata`). */
export function toIstDateKey(input: Date | string = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return istDateKeyFormatter.format(new Date());
  }
  return istDateKeyFormatter.format(date);
}

/**
 * Aggregate daily tender intake stats for a specific IST date,
 * raising `hasRedAlert = true` whenever any source is currently failing or a run failed.
 */
export function aggregateDailyIntakeReport(params: {
  dateIst: string;
  runs: IntakeRunInput[];
  sources: SourceHealthInput[];
}): DailyHealthReport {
  const { dateIst, runs, sources } = params;

  const dayRuns = runs.filter((run) => {
    const runIst = run.run_date_ist || toIstDateKey(run.started_at);
    return runIst === dateIst;
  });

  let totalReceived = 0;
  let totalMatched = 0;
  let totalDuplicates = 0;
  let totalIgnored = 0;
  let totalFailedItems = 0;
  let failedRunsCount = 0;

  for (const run of dayRuns) {
    totalReceived += Number(run.received_count ?? 0);
    totalMatched += Number(run.matched_count ?? 0);
    totalDuplicates += Number(run.duplicate_count ?? 0);
    totalIgnored += Number(run.ignored_count ?? 0);
    totalFailedItems += Number(run.failed_count ?? 0);
    if (run.status === "failed") {
      failedRunsCount += 1;
    }
  }

  const failedSources = sources.filter(
    (s) => s.is_enabled && s.last_health_status === "failed"
  );

  return {
    dateIst,
    totalReceived,
    totalMatched,
    totalDuplicates,
    totalIgnored,
    totalFailedItems,
    failedRunsCount,
    failedSources,
    hasRedAlert: failedSources.length > 0 || failedRunsCount > 0,
    runs: dayRuns,
  };
}

/** Export Daily Intake Health runs safely to CSV. */
export function buildDailyHealthCsv(report: DailyHealthReport): string {
  const header = [
    "IST Date",
    "Run Time (IST)",
    "Source",
    "Status",
    "Received",
    "Matched",
    "Duplicates Blocked",
    "Ignored",
    "Failed Count",
    "Error Summary",
  ];

  const rows = report.runs.map((r) => [
    sanitizeCsvCell(report.dateIst),
    sanitizeCsvCell(formatIstDateTime(r.started_at)),
    sanitizeCsvCell(r.source_name ?? r.source_key ?? `Source #${r.source_id}`),
    sanitizeCsvCell(r.status),
    sanitizeCsvCell(r.received_count),
    sanitizeCsvCell(r.matched_count),
    sanitizeCsvCell(r.duplicate_count),
    sanitizeCsvCell(r.ignored_count),
    sanitizeCsvCell(r.failed_count),
    sanitizeCsvCell(r.error_summary ?? ""),
  ]);

  return [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
}
