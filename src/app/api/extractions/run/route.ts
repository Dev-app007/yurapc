import { NextResponse } from "next/server";
import {
  detectLanguageHint,
  extractDigitalPdfTextPages,
  ExtractedCitationSchema,
  type OcrPageChunk,
} from "@/lib/extraction";
import {
  runAiExtractionWithFailover,
  type AiAttemptTrace,
  type AiEngineConfigRow,
  type AiUsageMode,
} from "@/lib/ai-router";
import { computeBufferSha256, ensurePrivateTenderBucket } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

function splitRawTextIntoPages(rawText: string): OcrPageChunk[] {
  const blocks = rawText
    .split(/\n\s*---+\s*PAGE\s+\d+[^\n]*---+\s*\n/i)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0 && rawText.trim()) {
    return [
      {
        page_number: 1,
        text: rawText.trim(),
        language_hint: detectLanguageHint(rawText),
      },
    ];
  }

  return blocks.map((text, idx) => ({
    page_number: idx + 1,
    text,
    language_hint: detectLanguageHint(text),
  }));
}

async function tryPythonWorkerExtract(params: {
  sourceFileName: string;
  pdfBase64?: string;
  pages?: OcrPageChunk[];
  llmProviders: Array<{ engine_key: string; cost_tier: string; is_enabled: boolean }>;
}): Promise<{
  ocr_tool_used: string;
  llm_provider_used: string;
  extractions: unknown[];
  attempts: AiAttemptTrace[];
} | null> {
  const workerUrl = (process.env.PYTHON_WORKER_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    const res = await fetch(`${workerUrl}/extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        source_file_name: params.sourceFileName,
        pdf_base64: params.pdfBase64,
        pages: params.pages?.map((p) => ({ page_number: p.page_number, text: p.text })),
        llm_providers: params.llmProviders,
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ocr_tool_used?: string;
      llm_provider_used?: string;
      extractions?: unknown[];
      attempts?: Array<Record<string, unknown>>;
    };
    if (!Array.isArray(data.extractions)) return null;
    return {
      ocr_tool_used: String(data.ocr_tool_used ?? "python_worker_ocr"),
      llm_provider_used: String(data.llm_provider_used ?? "bilingual_rule_parser"),
      extractions: data.extractions,
      attempts: (data.attempts ?? []).map((a) => ({
        engine_key: String(a.engine_key ?? "unknown"),
        engine_category: "llm",
        cost_tier: a.cost_tier === "paid" ? "paid" : "free",
        outcome: (a.outcome as AiAttemptTrace["outcome"]) ?? "succeeded",
        failover_to_engine: a.failover_to_engine ? String(a.failover_to_engine) : null,
        latency_ms: Number(a.latency_ms ?? 0),
        estimated_cost_inr: Number(a.estimated_cost_inr ?? 0),
        detail: String(a.detail ?? ""),
      })),
    };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const auth = await requireRole([
    "admin",
    "leadership",
    "bid_manager",
    "bid_executive",
    "product_presales",
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const contentType = request.headers.get("content-type") || "";
  let tenderId: number | null = null;
  let sourceFileName = "bid-document.pdf";
  let rawText = "";
  let usageModeOverride: AiUsageMode | null = null;
  let pdfBytes: Uint8Array | null = null;
  let mode: "stored_document" | "pdf" | "raw_text" = "raw_text";

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Invalid multipart form upload." }, { status: 400 });
    }
    const rawTenderId = Number(formData.get("tenderId"));
    if (Number.isFinite(rawTenderId) && rawTenderId > 0) tenderId = rawTenderId;
    const rawMode = String(formData.get("usageMode") ?? "").trim();
    if (
      rawMode === "free_relay" ||
      rawMode === "smart_hybrid" ||
      rawMode === "best_result_everywhere"
    ) {
      usageModeOverride = rawMode;
    }

    const file = formData.get("file");
    if (file instanceof File && file.size > 0) {
      pdfBytes = new Uint8Array(await file.arrayBuffer());
      sourceFileName = file.name;
      mode = "pdf";
    }
    rawText = String(formData.get("rawText") ?? "").trim();
  } else {
    const body = (await request.json().catch(() => null)) as {
      tenderId?: number | null;
      sourceFileName?: string;
      rawText?: string;
      mode?: "stored_document" | "raw_text";
      usageMode?: AiUsageMode;
    } | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }
    if (typeof body.tenderId === "number" && body.tenderId > 0) tenderId = body.tenderId;
    if (body.sourceFileName?.trim()) sourceFileName = body.sourceFileName.trim();
    if (body.usageMode) usageModeOverride = body.usageMode;
    if (body.mode === "stored_document") {
      mode = "stored_document";
    } else {
      rawText = (body.rawText ?? "").trim();
    }
  }

  // Load AI router configs from DB
  const { data: configRows } = await admin
    .from("ai_provider_configs")
    .select("*")
    .order("priority_order");

  const configs: AiEngineConfigRow[] = (configRows ?? []).map((r) => ({
    engine_key: String(r.engine_key),
    display_name: String(r.display_name),
    engine_category: r.engine_category as "llm" | "ocr",
    cost_tier: r.cost_tier as "free" | "paid",
    is_enabled: Boolean(r.is_enabled),
    priority_order: Number(r.priority_order),
    usage_mode: (r.usage_mode as AiUsageMode) ?? "free_relay",
    secret_env_var_name: r.secret_env_var_name ? String(r.secret_env_var_name) : null,
  }));

  const effectiveMode: AiUsageMode =
    usageModeOverride ?? configs[0]?.usage_mode ?? "free_relay";

  // Store private PDF attachment in Supabase Storage if tenderId + file supplied
  let sourceDocumentId: number | null = null;
  if (pdfBytes && tenderId) {
    await ensurePrivateTenderBucket(admin);
    const sha256 = computeBufferSha256(pdfBytes);
    const safeName = sourceFileName.replace(/[^A-Za-z0-9._-]/g, "_");
    const storagePath = `tender-${tenderId}/${sha256.slice(0, 12)}-${safeName}`;
    await admin.storage.from("tender-documents").upload(storagePath, pdfBytes, {
      contentType: "application/pdf",
      upsert: true,
    });
    const { data: docRow } = await admin
      .from("tender_documents")
      .insert({
        tender_id: tenderId,
        doc_kind: "bid_pdf",
        file_name: sourceFileName,
        storage_path: storagePath,
        file_sha256: sha256,
        uploaded_by: auth.profile.userId,
      })
      .select("id")
      .maybeSingle();
    sourceDocumentId = docRow?.id ?? null;
  }

  let pages: OcrPageChunk[] = [];
  let ocrToolUsed = "provided_text";

  if (mode === "stored_document") {
    if (!tenderId) {
      return NextResponse.json(
        { error: "Select a tender with an uploaded bid PDF or upload a PDF file directly." },
        { status: 400 }
      );
    }
    const { data: latestDoc } = await admin
      .from("tender_documents")
      .select("id, file_name, storage_path")
      .eq("tender_id", tenderId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestDoc?.storage_path) {
      return NextResponse.json(
        { error: "No stored PDF found for this tender yet. Upload the tender PDF file directly." },
        { status: 400 }
      );
    }

    const { data: downloadedBlob, error: dlErr } = await admin.storage
      .from("tender-documents")
      .download(String(latestDoc.storage_path));

    if (dlErr || !downloadedBlob) {
      return NextResponse.json(
        { error: dlErr?.message || "Failed to read stored tender PDF from Supabase Storage." },
        { status: 500 }
      );
    }

    pdfBytes = new Uint8Array(await downloadedBlob.arrayBuffer());
    sourceFileName = String(latestDoc.file_name);
    sourceDocumentId = Number(latestDoc.id);
    pages = extractDigitalPdfTextPages(pdfBytes);
    ocrToolUsed = pages.length > 0 ? "pymupdf_local" : "scan_ocr_needed";
  } else if (pdfBytes) {
    pages = extractDigitalPdfTextPages(pdfBytes);
    ocrToolUsed = pages.length > 0 ? "pymupdf_local" : "scan_ocr_needed";
  } else if (rawText) {
    pages = splitRawTextIntoPages(rawText);
    ocrToolUsed = "bilingual_text_input";
  }

  // Try Python FastAPI OCR + AI worker first if available
  const llmProvidersForWorker = configs
    .filter(
      (c) =>
        c.engine_category === "llm" &&
        c.is_enabled &&
        !(effectiveMode === "free_relay" && c.cost_tier === "paid")
    )
    .map((c) => ({
      engine_key: c.engine_key,
      cost_tier: c.cost_tier,
      is_enabled: c.is_enabled,
    }));

  const workerResult = await tryPythonWorkerExtract({
    sourceFileName,
    pdfBase64: pdfBytes ? Buffer.from(pdfBytes).toString("base64") : undefined,
    pages: pdfBytes ? undefined : pages,
    llmProviders: llmProvidersForWorker,
  });

  let finalOcrTool = ocrToolUsed;
  let finalLlmProvider = "bilingual_rule_parser";
  let validatedExtractions = [] as ReturnType<typeof ExtractedCitationSchema.parse>[];
  let attempts: AiAttemptTrace[] = [];

  if (workerResult && workerResult.extractions.length > 0) {
    const checked = workerResult.extractions
      .map((item) => ExtractedCitationSchema.safeParse(item))
      .filter((r) => r.success)
      .map((r) => r.data);

    if (checked.length > 0) {
      finalOcrTool = workerResult.ocr_tool_used;
      finalLlmProvider = workerResult.llm_provider_used;
      validatedExtractions = checked;
      attempts = workerResult.attempts;
    }
  }

  if (validatedExtractions.length === 0) {
    if (pages.length === 0) {
      return NextResponse.json(
        {
          error:
            "This PDF appears scanned/image-only and the Python OCR worker (Docling/PaddleOCR/Tesseract) is not running. Start the Python worker (`uvicorn worker.app:app --port 8001`) or paste extracted Hindi/English text.",
        },
        { status: 422 }
      );
    }

    const relayResult = await runAiExtractionWithFailover({
      sourceFileName,
      pages,
      ocrToolUsed,
      configs,
      usageMode: effectiveMode,
    });
    finalOcrTool = relayResult.ocrToolUsed;
    finalLlmProvider = relayResult.llmProviderUsed;
    validatedExtractions = relayResult.extractions;
    attempts = relayResult.attempts;
  }

  // Persist AI execution attempt logs
  if (attempts.length > 0) {
    await admin.from("ai_execution_logs").insert(
      attempts.map((a) => ({
        tender_id: tenderId,
        engine_key: a.engine_key,
        engine_category: a.engine_category,
        cost_tier: a.cost_tier,
        outcome: a.outcome,
        failover_to_engine: a.failover_to_engine,
        estimated_cost_inr: a.estimated_cost_inr,
        latency_ms: a.latency_ms,
        pages_processed: pages.length,
      }))
    );
  }

  // Save extractions to tender_extractions when tenderId is provided & Phase 2 SQL exists
  let savedToDatabase = false;
  let needsPhase2Sql = false;
  let savedRows: Array<Record<string, unknown>> = [];

  if (tenderId && validatedExtractions.length > 0) {
    const insertRows = validatedExtractions.map((item) => ({
      tender_id: tenderId,
      source_document_id: sourceDocumentId,
      source_file_name: item.source_file_name,
      field_key: item.field_key,
      field_label: item.field_label,
      extracted_value_text: item.extracted_value_text ?? null,
      extracted_payload: item.extracted_payload,
      page_number: item.page_number,
      source_snippet: item.source_snippet,
      confidence_score: item.confidence_score,
      ocr_tool_used: finalOcrTool,
      llm_provider_used: finalLlmProvider,
      human_verified: false,
    }));

    const { data: inserted, error: insertErr } = await admin
      .from("tender_extractions")
      .insert(insertRows)
      .select("*");

    if (insertErr) {
      if (
        insertErr.message.includes("schema cache") ||
        insertErr.message.includes("does not exist")
      ) {
        needsPhase2Sql = true;
      } else {
        return NextResponse.json({ error: insertErr.message }, { status: 500 });
      }
    } else {
      savedToDatabase = true;
      savedRows = inserted ?? [];
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "EXTRACTION_RUN",
    entity_type: "tender_extractions",
    entity_id: tenderId ? `tender:${tenderId}` : sourceFileName,
    summary: `Extracted ${validatedExtractions.length} cited requirement(s) from "${sourceFileName}" using OCR=${finalOcrTool}, AI=${finalLlmProvider}.`,
    after_data: {
      tenderId,
      ocrToolUsed: finalOcrTool,
      llmProviderUsed: finalLlmProvider,
      count: validatedExtractions.length,
    },
  });

  return NextResponse.json({
    ok: true,
    savedToDatabase,
    needsPhase2Sql,
    usedPythonWorker: Boolean(workerResult),
    sourceFileName,
    ocrToolUsed: finalOcrTool,
    llmProviderUsed: finalLlmProvider,
    attempts,
    extractions: savedToDatabase
      ? savedRows
      : validatedExtractions.map((item, idx) => ({
          id: -(idx + 1),
          tender_id: tenderId ?? 0,
          source_document_id: sourceDocumentId,
          ...item,
          ocr_tool_used: finalOcrTool,
          llm_provider_used: finalLlmProvider,
          human_verified: false,
        })),
  });
}
