import { NextResponse } from "next/server";
import { z } from "zod";
import { ExtractedCitationSchema, type ExtractedCitation } from "@/lib/extraction";
import {
  DEFAULT_ELIGIBILITY_RULES,
  evaluateQualificationMatrix,
  type EligibilityRuleRecord,
} from "@/lib/qualification";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
  type CertificateRecord,
  type CompanyComplianceRecord,
  type ProductRecord,
} from "@/lib/vault";

const EvaluateMatrixSchema = z.object({
  action: z.enum(["evaluate", "update_row"]).default("evaluate"),
  tenderId: z.number().int().positive().nullable().optional(),
  tenderTitle: z.string().optional(),
  tenderCategory: z.string().nullable().optional(),
  closingAt: z.string().nullable().optional(),
  previewExtractions: z.array(ExtractedCitationSchema).optional(),
  rowId: z.number().int().positive().optional(),
  resolutionNotes: z.string().optional(),
  dueAt: z.string().optional(),
});

export async function GET(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const tenderIdParam = searchParams.get("tenderId");
  const tenderId = tenderIdParam ? Number(tenderIdParam) : null;

  let query = admin.from("qualification_matrix_items").select("*").order("id", { ascending: true });
  if (tenderId && Number.isFinite(tenderId)) {
    query = query.eq("tender_id", tenderId);
  }

  const { data, error } = await query;
  const needsPhase2Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (needsPhase2Sql) {
    return NextResponse.json({ needsPhase2Sql: true, matrixItems: [] });
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const rows = data ?? [];
  let evaluation: Record<string, unknown> | null = null;
  if (tenderId && rows.length > 0) {
    const goCount = rows.filter((r) => r.outcome === "GO").length;
    const fixCount = rows.filter((r) => r.outcome === "FIX").length;
    const noGoCount = rows.filter((r) => r.outcome === "NO_GO").length;
    const overallVerdict = noGoCount > 0 ? "NO_GO" : fixCount > 0 ? "FIX" : "GO";
    const firstProdId = rows.find((r) => r.best_product_id)?.best_product_id as number | undefined;
    let bestProduct: ProductRecord | null = null;
    if (firstProdId) {
      const { data: prod } = await admin.from("products").select("*").eq("id", firstProdId).maybeSingle();
      if (prod) bestProduct = prod as ProductRecord;
    }

    evaluation = {
      overallVerdict,
      goCount,
      fixCount,
      noGoCount,
      bestMatch: bestProduct
        ? {
            product: bestProduct,
            fitScore: Math.round(((goCount + fixCount * 0.5) / Math.max(1, rows.length)) * 100),
            shortfalls: Array.isArray(rows.find((r) => Array.isArray(r.spec_shortfalls) && r.spec_shortfalls.length > 0)?.spec_shortfalls)
              ? (rows.find((r) => Array.isArray(r.spec_shortfalls) && r.spec_shortfalls.length > 0)?.spec_shortfalls ?? [])
              : [],
          }
        : null,
      runnerUps: [],
      matrixRows: rows.map((r) => ({
        clauseKey: `saved-${r.id}`,
        clauseTitle: String(r.clause_title),
        clauseText: String(r.clause_text),
        outcome: String(r.outcome),
        outcomeReason: String(r.outcome_reason),
        bestProductId: r.best_product_id ?? null,
        bestModelCode: bestProduct?.model_code ?? null,
        specShortfalls: Array.isArray(r.spec_shortfalls) ? r.spec_shortfalls : [],
        ownerRoleHint: "bid_manager",
        dueAt: r.due_at ? String(r.due_at) : new Date().toISOString(),
        sourceDoc: null,
        sourcePage: null,
        sourceQuote: null,
      })),
    };
  }

  return NextResponse.json({
    needsPhase2Sql: false,
    matrixItems: rows,
    evaluation,
  });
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

  const body = await request.json().catch(() => null);
  const parsed = EvaluateMatrixSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid qualification matrix request." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  if (parsed.data.action === "update_row") {
    if (!parsed.data.rowId) {
      return NextResponse.json({ error: "rowId is required to update resolution notes." }, { status: 400 });
    }
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.resolutionNotes !== undefined) {
      updates.resolution_notes = parsed.data.resolutionNotes;
    }
    if (parsed.data.dueAt) {
      updates.due_at = parsed.data.dueAt;
    }

    const { data: updated, error: updErr } = await admin
      .from("qualification_matrix_items")
      .update(updates)
      .eq("id", parsed.data.rowId)
      .select("*")
      .maybeSingle();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: updErr?.message || "Matrix row not found." },
        { status: updErr ? 500 : 404 }
      );
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "QUALIFICATION_ROW_UPDATED",
      entity_type: "qualification_matrix_items",
      entity_id: String(updated.id),
      summary: `Updated notes/due date on matrix item "${updated.clause_title}".`,
    });

    return NextResponse.json({ ok: true, row: updated });
  }

  // Load Vault + Product Catalogue + Rules + Tender Metadata + Extractions
  const tenderId = parsed.data.tenderId ?? null;
  const [
    { data: companyRow, error: compErr },
    { data: certRows, error: certErr },
    { data: prodRows, error: prodErr },
    { data: ruleRows, error: ruleErr },
  ] = await Promise.all([
    admin.from("company_compliance_profile").select("*").eq("profile_key", "yurapc_default").maybeSingle(),
    admin.from("certificates").select("*").order("id"),
    admin.from("products").select("*").order("id"),
    admin.from("eligibility_rules").select("*").order("id"),
  ]);

  const needsPhase2Sql = Boolean(
    [compErr, certErr, prodErr, ruleErr].some(
      (e) => e && (e.message.includes("schema cache") || e.message.includes("does not exist"))
    )
  );

  const companyProfile: CompanyComplianceRecord =
    !needsPhase2Sql && companyRow ? (companyRow as CompanyComplianceRecord) : INITIAL_COMPANY_PROFILE;
  const certificates: CertificateRecord[] =
    !needsPhase2Sql && certRows && certRows.length > 0
      ? (certRows as CertificateRecord[])
      : INITIAL_YURAPC_CERTIFICATES;
  const products: ProductRecord[] =
    !needsPhase2Sql && prodRows && prodRows.length > 0
      ? (prodRows as ProductRecord[])
      : INITIAL_YURAPC_PRODUCTS;
  const rules: EligibilityRuleRecord[] =
    !needsPhase2Sql && ruleRows && ruleRows.length > 0
      ? (ruleRows as EligibilityRuleRecord[])
      : DEFAULT_ELIGIBILITY_RULES;

  let tenderTitle = parsed.data.tenderTitle ?? "Tender Qualification";
  let tenderCategory = parsed.data.tenderCategory ?? null;
  let closingAt = parsed.data.closingAt ?? null;
  let extractions: ExtractedCitation[] = parsed.data.previewExtractions ?? [];

  if (tenderId) {
    const { data: tenderRow } = await admin
      .from("tenders")
      .select("title, category, closing_at")
      .eq("id", tenderId)
      .maybeSingle();

    if (tenderRow) {
      tenderTitle = String(tenderRow.title);
      tenderCategory = tenderRow.category ? String(tenderRow.category) : tenderCategory;
      closingAt = tenderRow.closing_at ? String(tenderRow.closing_at) : closingAt;
    }

    if (!needsPhase2Sql && extractions.length === 0) {
      const { data: dbExtracts } = await admin
        .from("tender_extractions")
        .select("*")
        .eq("tender_id", tenderId)
        .order("page_number", { ascending: true });

      if (dbExtracts && dbExtracts.length > 0) {
        extractions = dbExtracts.map((row) => ({
          field_key: String(row.field_key),
          field_label: String(row.field_label),
          extracted_value_text: row.extracted_value_text ? String(row.extracted_value_text) : null,
          extracted_payload: (row.extracted_payload as Record<string, unknown>) ?? {},
          source_file_name: String(row.source_file_name),
          page_number: Number(row.page_number),
          source_snippet: String(row.source_snippet),
          confidence_score: Number(row.confidence_score),
        }));
      }
    }
  }

  const evaluation = evaluateQualificationMatrix({
    tenderTitle,
    tenderCategory,
    closingAt,
    extractions,
    companyProfile,
    certificates,
    products,
    rules,
  });

  let savedToDatabase = false;
  let savedRows: Array<Record<string, unknown>> = [];

  if (!needsPhase2Sql && tenderId) {
    await admin.from("qualification_matrix_items").delete().eq("tender_id", tenderId);

    const insertPayload = evaluation.matrixRows.map((row) => ({
      tender_id: tenderId,
      clause_title: row.clauseTitle,
      clause_text: row.clauseText,
      outcome: row.outcome,
      outcome_reason: row.outcomeReason,
      best_product_id: row.bestProductId,
      spec_shortfalls: row.specShortfalls,
      owner_id: auth.profile.userId,
      due_at: row.dueAt,
      resolution_notes: `Owner: ${row.ownerRoleHint}${
        row.sourceDoc ? ` • Source: ${row.sourceDoc} (p.${row.sourcePage})` : ""
      }`,
    }));

    const { data: inserted, error: insertErr } = await admin
      .from("qualification_matrix_items")
      .insert(insertPayload)
      .select("*");

    if (!insertErr && inserted) {
      savedToDatabase = true;
      savedRows = inserted;
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "QUALIFICATION_MATRIX_EVALUATED",
    entity_type: "qualification_matrix_items",
    entity_id: tenderId ? `tender:${tenderId}` : "preview",
    summary: `Evaluated GO/FIX/NO-GO Matrix (${evaluation.goCount} GO, ${evaluation.fixCount} FIX, ${evaluation.noGoCount} NO_GO). Best model: ${
      evaluation.bestMatch?.product.model_code ?? "None"
    }.`,
  });

  return NextResponse.json({
    ok: true,
    needsPhase2Sql,
    savedToDatabase,
    evaluation,
    matrixItems: savedToDatabase ? savedRows : [],
  });
}
