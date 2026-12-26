import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildTenderDedupKey,
  deduplicateTenderBatch,
  type NormalizedTenderInput,
} from "./ingestion";
import { DEFAULT_MATCHING_PROFILE, evaluateTenderMatch } from "./matching";
import { loadMatchingProfile } from "./matching-store";
import type { AuthenticatedProfile } from "./server-auth";

export interface SourceRow {
  id: number;
  source_key: string;
  display_name: string;
  source_type: string;
  is_enabled: boolean;
}

export interface IntakeExecutionSummary {
  ok: boolean;
  status: number;
  sourceKey: string;
  runId?: number;
  receivedCount: number;
  insertedCount: number;
  duplicateCount: number;
  ignoredCount: number;
  insertedTenders: Array<{
    id: number;
    portal_name: string;
    bid_number: string;
    title: string;
    closing_at: string;
    is_sample_data: boolean;
  }>;
  duplicatesSkipped: Array<{
    portalName: string;
    bidNumber: string;
    title: string;
    reason: string;
  }>;
  error?: string;
}

const PRIVATE_BUCKET = "tender-documents";

/** Compute deterministic SHA-256 hex digest of an uploaded document buffer. */
export function computeBufferSha256(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/** Ensure the private Supabase Storage bucket exists for bid PDFs and documents. */
export async function ensurePrivateTenderBucket(admin: SupabaseClient): Promise<void> {
  const { data: buckets } = await admin.storage.listBuckets();
  const exists = (buckets ?? []).some((b) => b.name === PRIVATE_BUCKET);
  if (!exists) {
    await admin.storage.createBucket(PRIVATE_BUCKET, {
      public: false,
      fileSizeLimit: 25 * 1024 * 1024, // 25 MB safe cap inside Free 50MB limit
    });
  }
}

/**
 * Execute an audited, source-gated, deduplicated tender intake batch against Supabase.
 */
export async function runTenderIntakeBatch(params: {
  admin: SupabaseClient;
  profile: AuthenticatedProfile;
  sourceKey:
    | "csv_upload"
    | "pdf_upload"
    | "alert_email"
    | "licensed_feed"
    | "approved_public_page";
  candidates: NormalizedTenderInput[];
  invalidCount?: number;
  pdfAttachment?: {
    fileName: string;
    bytes: Uint8Array;
    contentType: string;
  };
}): Promise<IntakeExecutionSummary> {
  const { admin, profile, sourceKey, candidates, invalidCount = 0, pdfAttachment } = params;

  // 1. Verify source plug-in is switched ON (and lawyer-approved for public pages)
  const { data: source, error: sourceErr } = await admin
    .from("tender_sources")
    .select("id, source_key, display_name, source_type, is_enabled, legal_approved_by, legal_approved_at")
    .eq("source_key", sourceKey)
    .maybeSingle();

  if (sourceErr || !source) {
    return {
      ok: false,
      status: 404,
      sourceKey,
      receivedCount: candidates.length,
      insertedCount: 0,
      duplicateCount: 0,
      ignoredCount: invalidCount,
      insertedTenders: [],
      duplicatesSkipped: [],
      error: `Tender source "${sourceKey}" was not found in Supabase.`,
    };
  }

  if (!source.is_enabled) {
    await admin.from("audit_logs").insert({
      actor_user_id: profile.userId,
      actor_role: profile.role,
      action: "INTAKE_BLOCKED_SOURCE_DISABLED",
      entity_type: "tender_sources",
      entity_id: sourceKey,
      summary: `Blocked ${sourceKey} intake because source plug-in is turned OFF in Admin.`,
    });

    return {
      ok: false,
      status: 403,
      sourceKey,
      receivedCount: candidates.length,
      insertedCount: 0,
      duplicateCount: 0,
      ignoredCount: invalidCount,
      insertedTenders: [],
      duplicatesSkipped: [],
      error: `${source.display_name} is currently turned OFF in Admin. Switch it ON first to import from this source.`,
    };
  }

  if (
    sourceKey === "approved_public_page" &&
    (!String(source.legal_approved_by ?? "").trim() || !source.legal_approved_at)
  ) {
    await admin.from("audit_logs").insert({
      actor_user_id: profile.userId,
      actor_role: profile.role,
      action: "INTAKE_BLOCKED_LEGAL_APPROVAL_MISSING",
      entity_type: "tender_sources",
      entity_id: sourceKey,
      summary: "Blocked approved_public_page intake because lawyer sign-off is missing.",
    });

    return {
      ok: false,
      status: 403,
      sourceKey,
      receivedCount: candidates.length,
      insertedCount: 0,
      duplicateCount: 0,
      ignoredCount: invalidCount,
      insertedTenders: [],
      duplicatesSkipped: [],
      error:
        "Rule #2 Block: Approved Public Notice Pages require Lawyer Sign-Off name and date in Admin before running.",
    };
  }

  // 2. Fetch existing deduplication keys
  const { data: existingRows, error: existingErr } = await admin
    .from("tenders")
    .select("id, portal_name, bid_number");

  if (existingErr) {
    return {
      ok: false,
      status: 500,
      sourceKey,
      receivedCount: candidates.length,
      insertedCount: 0,
      duplicateCount: 0,
      ignoredCount: invalidCount,
      insertedTenders: [],
      duplicatesSkipped: [],
      error: existingErr.message,
    };
  }

  const existingMap = new Map<string, number>();
  for (const row of existingRows ?? []) {
    existingMap.set(buildTenderDedupKey(row.portal_name, row.bid_number), row.id);
  }

  const { uniqueToInsert, duplicatesSkipped } = deduplicateTenderBatch(
    candidates,
    new Set(existingMap.keys())
  );

  // 3. Evaluate explainable match rules & insert unique new tenders
  let matchingProfile = DEFAULT_MATCHING_PROFILE;
  try {
    matchingProfile = await loadMatchingProfile(admin);
  } catch {
    matchingProfile = DEFAULT_MATCHING_PROFILE;
  }

  let matchedNewCount = 0;
  let ignoredNewCount = 0;
  let insertedTenders: IntakeExecutionSummary["insertedTenders"] = [];
  if (uniqueToInsert.length > 0) {
    const insertPayload = uniqueToInsert.map((item) => {
      const match = evaluateTenderMatch(
        {
          title: item.title,
          category: item.category,
          stateCode: item.stateCode,
          buyerName: item.buyerName,
          departmentName: item.departmentName,
        },
        matchingProfile
      );
      if (match.matchStatus === "ignored") {
        ignoredNewCount += 1;
      } else {
        matchedNewCount += 1;
      }

      return {
        portal_name: item.portalName.trim(),
        bid_number: item.bidNumber.trim(),
        title: item.title.trim(),
        buyer_name: item.buyerName.trim(),
        department_name: item.departmentName ?? null,
        state_code: item.stateCode ?? null,
        category: item.category ?? null,
        estimated_value_inr: item.estimatedValueInr ?? null,
        emd_amount_inr: item.emdAmountInr ?? null,
        published_at: item.publishedAt ?? null,
        closing_at: item.closingAt,
        stage: "New",
        match_status: match.matchStatus,
        match_score: match.matchScore,
        match_reasons: match.reasons,
        matched_products: match.matchedProducts,
        source_id: source.id,
        owner_id: profile.userId,
        is_sample_data: Boolean(item.isSampleData),
      };
    });

    const { data: inserted, error: insertErr } = await admin
      .from("tenders")
      .insert(insertPayload)
      .select("id, portal_name, bid_number, title, closing_at, is_sample_data");

    if (insertErr) {
      await admin.from("intake_runs").insert({
        source_id: source.id,
        finished_at: new Date().toISOString(),
        status: "failed",
        received_count: candidates.length + invalidCount,
        matched_count: 0,
        duplicate_count: duplicatesSkipped.length,
        ignored_count: invalidCount,
        failed_count: uniqueToInsert.length,
        error_summary: insertErr.message,
        triggered_by: profile.userId,
      });

      return {
        ok: false,
        status: 500,
        sourceKey,
        receivedCount: candidates.length + invalidCount,
        insertedCount: 0,
        duplicateCount: duplicatesSkipped.length,
        ignoredCount: invalidCount,
        insertedTenders: [],
        duplicatesSkipped,
        error: insertErr.message,
      };
    }

    insertedTenders = inserted ?? [];
    for (const t of insertedTenders) {
      existingMap.set(buildTenderDedupKey(t.portal_name, t.bid_number), t.id);
    }
  }

  // 4. If PDF file bytes were uploaded, store privately in Supabase Storage & link tender_documents
  if (pdfAttachment && candidates.length > 0) {
    const firstCandidate = candidates[0];
    const targetTenderId = existingMap.get(
      buildTenderDedupKey(firstCandidate.portalName, firstCandidate.bidNumber)
    );
    if (targetTenderId) {
      await ensurePrivateTenderBucket(admin);
      const sha256 = computeBufferSha256(pdfAttachment.bytes);
      const safeName = pdfAttachment.fileName.replace(/[^A-Za-z0-9._-]/g, "_");
      const storagePath = `tender-${targetTenderId}/${sha256.slice(0, 12)}-${safeName}`;

      await admin.storage.from(PRIVATE_BUCKET).upload(storagePath, pdfAttachment.bytes, {
        contentType: pdfAttachment.contentType || "application/pdf",
        upsert: true,
      });

      await admin.from("tender_documents").insert({
        tender_id: targetTenderId,
        doc_kind: "bid_pdf",
        file_name: pdfAttachment.fileName,
        storage_path: storagePath,
        file_sha256: sha256,
        uploaded_by: profile.userId,
      });
    }
  }

  // 5. Record intake_run, source health, and immutable audit_log
  const nowIso = new Date().toISOString();
  const { data: runRow } = await admin
    .from("intake_runs")
    .insert({
      source_id: source.id,
      finished_at: nowIso,
      status: "succeeded",
      received_count: candidates.length + invalidCount,
      matched_count: matchedNewCount,
      duplicate_count: duplicatesSkipped.length,
      ignored_count: invalidCount + ignoredNewCount,
      failed_count: 0,
      triggered_by: profile.userId,
    })
    .select("id")
    .maybeSingle();

  await admin
    .from("tender_sources")
    .update({
      last_run_at: nowIso,
      last_health_status: "healthy",
      last_error_message: null,
      updated_at: nowIso,
    })
    .eq("id", source.id);

  await admin.from("audit_logs").insert({
    actor_user_id: profile.userId,
    actor_role: profile.role,
    action: `INTAKE_${sourceKey.toUpperCase()}`,
    entity_type: "intake_runs",
    entity_id: String(runRow?.id ?? sourceKey),
    summary: `Imported ${insertedTenders.length} new tender(s) via ${source.display_name}; skipped ${duplicatesSkipped.length} duplicate(s) and ${invalidCount} invalid row(s).`,
    after_data: {
      insertedCount: insertedTenders.length,
      duplicateCount: duplicatesSkipped.length,
      ignoredCount: invalidCount,
    },
  });

  return {
    ok: true,
    status: 200,
    sourceKey,
    runId: runRow?.id,
    receivedCount: candidates.length + invalidCount,
    insertedCount: insertedTenders.length,
    duplicateCount: duplicatesSkipped.length,
    ignoredCount: invalidCount + ignoredNewCount,
    insertedTenders,
    duplicatesSkipped,
  };
}
