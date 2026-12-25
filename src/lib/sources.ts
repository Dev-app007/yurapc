export type SourceType =
  | "licensed_feed"
  | "alert_email"
  | "csv_upload"
  | "pdf_upload"
  | "approved_public_page";

export type SourceHealthStatus = "healthy" | "failed" | "idle" | "disabled";

export interface TenderSourceRecord {
  id: number;
  sourceKey: string;
  displayName: string;
  sourceType: SourceType;
  isEnabled: boolean;
  description: string;
  legalApprovedBy: string | null;
  legalApprovedAt: string | null;
  legalNotes: string | null;
  lastRunAt: string | null;
  lastHealthStatus: SourceHealthStatus;
  lastErrorMessage: string | null;
}

export interface LegalApprovalInput {
  approvedBy: string;
  approvedAt: string;
  notes?: string;
}

export interface ToggleResult {
  allowed: boolean;
  reason?: string;
  updatedSource?: TenderSourceRecord;
}

/**
 * Validate whether a tender source plug-in can be toggled On or Off.
 * Enforces Non-Negotiable Rule #2:
 * Public web pages CANNOT be enabled without documented lawyer approval.
 */
export function validateAndApplySourceToggle(
  source: TenderSourceRecord,
  nextEnabled: boolean,
  legalApproval?: LegalApprovalInput
): ToggleResult {
  if (!nextEnabled) {
    return {
      allowed: true,
      updatedSource: {
        ...source,
        isEnabled: false,
        lastHealthStatus: "disabled",
      },
    };
  }

  if (source.sourceType === "approved_public_page") {
    const approvedBy = (legalApproval?.approvedBy ?? source.legalApprovedBy ?? "").trim();
    const approvedAt = (legalApproval?.approvedAt ?? source.legalApprovedAt ?? "").trim();
    const notes = (legalApproval?.notes ?? source.legalNotes ?? "").trim();

    if (!approvedBy || !approvedAt) {
      return {
        allowed: false,
        reason:
          "Blocked: Public web sources cannot be turned On until a lawyer's name and approval date are recorded.",
      };
    }

    const parsedDate = new Date(approvedAt);
    if (Number.isNaN(parsedDate.getTime())) {
      return {
        allowed: false,
        reason: "Blocked: Lawyer approval date must be a valid date.",
      };
    }

    return {
      allowed: true,
      updatedSource: {
        ...source,
        isEnabled: true,
        legalApprovedBy: approvedBy,
        legalApprovedAt: parsedDate.toISOString(),
        legalNotes: notes || null,
        lastHealthStatus: "idle",
      },
    };
  }

  return {
    allowed: true,
    updatedSource: {
      ...source,
      isEnabled: true,
      lastHealthStatus: source.lastHealthStatus === "disabled" ? "idle" : source.lastHealthStatus,
    },
  };
}

export const PIPELINE_STAGES = [
  "New",
  "Reviewing",
  "Go",
  "Preparing",
  "Submitted",
  "Technical",
  "Financial",
  "Won",
  "Lost",
  "Skipped",
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

/**
 * Validate pipeline stage transitions.
 * Enforces Phase 1 Rule: Moving a tender to `Skipped` strictly requires a written reason.
 */
export function validateStageTransition(
  nextStage: PipelineStage,
  skipReason?: string | null
): { valid: boolean; error?: string } {
  if (nextStage === "Skipped") {
    const trimmed = (skipReason ?? "").trim();
    if (trimmed.length < 5) {
      return {
        valid: false,
        error: "Please enter a clear reason (at least 5 characters) before marking a tender Skipped.",
      };
    }
  }
  return { valid: true };
}
