import { describe, expect, it } from "vitest";
import {
  evaluateDeadlineAlerts,
  filterNewDeadlineAlerts,
  type AlertCandidateTender,
} from "../src/lib/alerts";
import {
  aggregateDailyIntakeReport,
  buildDailyHealthCsv,
  toIstDateKey,
  type IntakeRunInput,
  type SourceHealthInput,
} from "../src/lib/daily-report";

describe("7d / 3d / 24h Deadline Alert & Escalation Engine (Phase 1, Step 1.5)", () => {
  const refNow = new Date("2026-12-25T10:00:00.000Z"); // 15:30 IST

  const tenders: AlertCandidateTender[] = [
    {
      id: 1,
      portal_name: "GeM",
      bid_number: "GEM-24H",
      title: "[SAMPLE DATA] 24h Tender",
      stage: "Reviewing",
      closing_at: "2026-12-26T04:00:00.000Z", // +18h -> 24h critical + escalate
    },
    {
      id: 2,
      portal_name: "CPPP",
      bid_number: "CPPP-3D",
      title: "[SAMPLE DATA] 3d Tender",
      stage: "Go",
      closing_at: "2026-12-27T18:00:00.000Z", // +56h -> 3d warning
    },
    {
      id: 3,
      portal_name: "GeM",
      bid_number: "GEM-7D",
      title: "[SAMPLE DATA] 7d Tender",
      stage: "New",
      closing_at: "2026-12-31T10:00:00.000Z", // +6d -> 7d info
    },
    {
      id: 4,
      portal_name: "GeM",
      bid_number: "GEM-SKIPPED",
      title: "[SAMPLE DATA] Skipped Tender",
      stage: "Skipped",
      closing_at: "2026-12-26T02:00:00.000Z", // terminal stage -> no alert
    },
  ];

  it("classifies 24h (with escalation), 3d, 7d and skips terminal stages", () => {
    const planned = evaluateDeadlineAlerts(tenders, refNow);
    expect(planned).toHaveLength(3);

    expect(planned[0].tender_id).toBe(1);
    expect(planned[0].alert_type).toBe("closing_24h");
    expect(planned[0].severity).toBe("critical");
    expect(planned[0].escalate).toBe(true);

    expect(planned[1].alert_type).toBe("closing_3d");
    expect(planned[1].severity).toBe("warning");
    expect(planned[1].escalate).toBe(false);

    expect(planned[2].alert_type).toBe("closing_7d");
    expect(planned[2].severity).toBe("info");
  });

  it("prevents creating duplicate alerts for the same (tender_id, alert_type)", () => {
    const planned = evaluateDeadlineAlerts(tenders, refNow);
    const filtered = filterNewDeadlineAlerts(planned, [
      { tender_id: 1, alert_type: "closing_24h" },
    ]);
    expect(filtered.map((a) => a.tender_id)).toEqual([2, 3]);
  });
});

describe("Daily Intake Health Report & IST Date Boundaries (Phase 1, Step 1.5)", () => {
  it("resolves UTC timestamps near midnight strictly into IST calendar dates", () => {
    // 2026-12-25 19:00 UTC == 2026-12-26 00:30 IST!
    expect(toIstDateKey("2026-12-25T19:00:00.000Z")).toBe("2026-12-26");
    // 2026-12-25 18:00 UTC == 2026-12-25 23:30 IST!
    expect(toIstDateKey("2026-12-25T18:00:00.000Z")).toBe("2026-12-25");
  });

  it("aggregates IST daily counts and raises red alert when a source fails", () => {
    const runs: IntakeRunInput[] = [
      {
        id: 1,
        source_id: 1,
        started_at: "2026-12-25T06:00:00.000Z", // 25 Dec IST
        status: "succeeded",
        received_count: 5,
        matched_count: 3,
        duplicate_count: 1,
        ignored_count: 1,
        failed_count: 0,
        source_name: "Manual CSV Upload",
      },
      {
        id: 2,
        source_id: 3,
        started_at: "2026-12-25T19:00:00.000Z", // 26 Dec IST (must NOT count on 25 Dec!)
        status: "succeeded",
        received_count: 99,
        matched_count: 99,
        duplicate_count: 0,
        ignored_count: 0,
        failed_count: 0,
      },
    ];

    const healthySources: SourceHealthInput[] = [
      {
        id: 1,
        source_key: "csv_upload",
        display_name: "Manual CSV Upload",
        is_enabled: true,
        last_health_status: "healthy",
      },
    ];

    const healthyReport = aggregateDailyIntakeReport({
      dateIst: "2026-12-25",
      runs,
      sources: healthySources,
    });
    expect(healthyReport.totalReceived).toBe(5);
    expect(healthyReport.totalMatched).toBe(3);
    expect(healthyReport.totalDuplicates).toBe(1);
    expect(healthyReport.totalIgnored).toBe(1);
    expect(healthyReport.hasRedAlert).toBe(false);

    const failingSources: SourceHealthInput[] = [
      {
        id: 3,
        source_key: "alert_email",
        display_name: "Forwarded Alert Emails",
        is_enabled: true,
        last_health_status: "failed",
        last_error_message: "=CMD|Simulated failure",
      },
    ];

    const redReport = aggregateDailyIntakeReport({
      dateIst: "2026-12-25",
      runs: [
        ...runs,
        {
          id: 3,
          source_id: 3,
          started_at: "2026-12-25T11:00:00.000Z",
          status: "failed",
          received_count: 0,
          matched_count: 0,
          duplicate_count: 0,
          ignored_count: 0,
          failed_count: 1,
          error_summary: "=ErrorFormula",
          source_name: "Forwarded Alert Emails",
        },
      ],
      sources: failingSources,
    });

    expect(redReport.hasRedAlert).toBe(true);
    expect(redReport.failedSources).toHaveLength(1);
    expect(redReport.failedRunsCount).toBe(1);

    const csv = buildDailyHealthCsv(redReport);
    expect(csv).toContain("'=ErrorFormula");
    expect(csv).not.toContain(",=ErrorFormula");
  });
});
