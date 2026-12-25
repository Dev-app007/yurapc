import { getClosingUrgency } from "./formatters";
import type { PipelineStage } from "./sources";

export type AlertType =
  | "closing_7d"
  | "closing_3d"
  | "closing_24h"
  | "source_failed"
  | "clarification_urgent"
  | "corrigendum";

export type AlertSeverity = "info" | "warning" | "critical";

export interface AlertCandidateTender {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  stage: PipelineStage;
  closing_at: string;
  owner_id?: string | null;
}

export interface PlannedDeadlineAlert {
  tender_id: number;
  alert_type: "closing_7d" | "closing_3d" | "closing_24h";
  severity: AlertSeverity;
  title: string;
  detail: string;
  due_at: string;
  escalate: boolean;
  escalationReason?: string;
}

const TERMINAL_STAGES: Set<PipelineStage> = new Set(["Won", "Lost", "Skipped"]);

/**
 * Evaluate active tenders against 7-day, 3-day, and 24-hour IST closing rules,
 * flagging escalation whenever <= 24h remain.
 */
export function evaluateDeadlineAlerts(
  tenders: AlertCandidateTender[],
  now: Date = new Date()
): PlannedDeadlineAlert[] {
  const alerts: PlannedDeadlineAlert[] = [];

  for (const tender of tenders) {
    if (TERMINAL_STAGES.has(tender.stage)) {
      continue;
    }

    const { bucket, label } = getClosingUrgency(tender.closing_at, now);
    if (bucket === "under_24h") {
      alerts.push({
        tender_id: tender.id,
        alert_type: "closing_24h",
        severity: "critical",
        title: `URGENT (<24h): ${tender.portal_name} ${tender.bid_number}`,
        detail: `${tender.title} closes in ${label}. Escalated to Bid Manager & Leadership.`,
        due_at: tender.closing_at,
        escalate: true,
        escalationReason: "Under 24 hours remaining before tender closing (IST).",
      });
    } else if (bucket === "under_3d") {
      alerts.push({
        tender_id: tender.id,
        alert_type: "closing_3d",
        severity: "warning",
        title: `Closing Soon (3d window): ${tender.portal_name} ${tender.bid_number}`,
        detail: `${tender.title} closes in ${label}. Verify checklist & sign-offs.`,
        due_at: tender.closing_at,
        escalate: false,
      });
    } else if (bucket === "under_7d") {
      alerts.push({
        tender_id: tender.id,
        alert_type: "closing_7d",
        severity: "info",
        title: `Upcoming (7d window): ${tender.portal_name} ${tender.bid_number}`,
        detail: `${tender.title} closes in ${label}.`,
        due_at: tender.closing_at,
        escalate: false,
      });
    }
  }

  return alerts;
}

/**
 * Deduplicate planned alerts against already-existing alerts for the same (tender_id, alert_type).
 */
export function filterNewDeadlineAlerts(
  planned: PlannedDeadlineAlert[],
  existing: Array<{ tender_id: number | null; alert_type: string }>
): PlannedDeadlineAlert[] {
  const existingKeys = new Set(
    existing
      .filter((e) => e.tender_id !== null)
      .map((e) => `${e.tender_id}::${e.alert_type}`)
  );

  return planned.filter(
    (p) => !existingKeys.has(`${p.tender_id}::${p.alert_type}`)
  );
}
