import { NextResponse } from "next/server";
import { z } from "zod";
import { ExtractedCitationSchema, type ExtractedCitation } from "@/lib/extraction";
import {
  canTransitionRepresentationStatus,
  scanAndDraftRestrictiveClauses,
  type RepresentationReviewStatus,
} from "@/lib/representations-clarifications";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const RepActionSchema = z.object({
  action: z.enum(["scan", "update"]).default("scan"),
  tenderId: z.number().int().positive().nullable().optional(),
  tenderTitle: z.string().optional(),
  portalName: z.string().optional(),
  bidNumber: z.string().optional(),
  additionalText: z.string().optional(),
  previewExtractions: z.array(ExtractedCitationSchema).optional(),
  repId: z.number().int().positive().optional(),
  nextStatus: z.enum(["DRAFT", "HUMAN_APPROVED", "SUBMITTED", "DISMISSED"]).optional(),
  draftRepresentationText: z.string().optional(),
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

  let query = admin
    .from("restrictive_clauses_and_representations")
    .select("*")
    .order("created_at", { ascending: false });

  if (tenderId && Number.isFinite(tenderId)) {
    query = query.eq("tender_id", tenderId);
  }

  const { data, error } = await query;
  const needsPhase2Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (needsPhase2Sql) {
    return NextResponse.json({ needsPhase2Sql: true, representations: [] });
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    needsPhase2Sql: false,
    representations: data ?? [],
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
  const parsed = RepActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid representation request." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  if (parsed.data.action === "update") {
    if (!parsed.data.repId) {
      return NextResponse.json({ error: "repId is required for updates." }, { status: 400 });
    }

    const { data: existing, error: fetchErr } = await admin
      .from("restrictive_clauses_and_representations")
      .select("*")
      .eq("id", parsed.data.repId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json(
        { error: fetchErr?.message || "Representation record not found." },
        { status: fetchErr ? 500 : 404 }
      );
    }

    if (parsed.data.nextStatus) {
      const check = canTransitionRepresentationStatus(
        existing.review_status as RepresentationReviewStatus,
        parsed.data.nextStatus
      );
      if (!check.valid) {
        return NextResponse.json({ error: check.reason }, { status: 400 });
      }
    }

    const nextStatus = parsed.data.nextStatus ?? (existing.review_status as RepresentationReviewStatus);
    const updates: Record<string, unknown> = {
      review_status: nextStatus,
    };
    if (parsed.data.draftRepresentationText !== undefined) {
      updates.draft_representation_text = parsed.data.draftRepresentationText;
    }
    if (nextStatus === "HUMAN_APPROVED" || nextStatus === "SUBMITTED" || nextStatus === "DISMISSED") {
      updates.reviewed_by = auth.profile.userId;
      updates.reviewed_at = new Date().toISOString();
    }

    const { data: updated, error: updErr } = await admin
      .from("restrictive_clauses_and_representations")
      .update(updates)
      .eq("id", existing.id)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: `REPRESENTATION_${nextStatus}`,
      entity_type: "restrictive_clauses_and_representations",
      entity_id: String(existing.id),
      summary: `Updated representation (${existing.clause_category}) to status "${nextStatus}".`,
    });

    return NextResponse.json({ ok: true, representation: updated });
  }

  // Action = "scan"
  const tenderId = parsed.data.tenderId ?? null;
  let tenderTitle = parsed.data.tenderTitle ?? "[SAMPLE DATA] YURAPC Tender Notice";
  let portalName = parsed.data.portalName ?? "";
  let bidNumber = parsed.data.bidNumber ?? "";
  let extractions: ExtractedCitation[] = parsed.data.previewExtractions ?? [];

  if (tenderId) {
    const { data: tenderRow } = await admin
      .from("tenders")
      .select("title, portal_name, bid_number")
      .eq("id", tenderId)
      .maybeSingle();

    if (tenderRow) {
      tenderTitle = String(tenderRow.title);
      portalName = String(tenderRow.portal_name);
      bidNumber = String(tenderRow.bid_number);
    }

    if (extractions.length === 0) {
      const { data: dbExtracts, error: extErr } = await admin
        .from("tender_extractions")
        .select("*")
        .eq("tender_id", tenderId)
        .order("page_number", { ascending: true });

      if (!extErr && dbExtracts && dbExtracts.length > 0) {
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

  const detected = scanAndDraftRestrictiveClauses({
    tenderTitle,
    portalName,
    bidNumber,
    extractions,
    additionalText: parsed.data.additionalText,
  });

  if (detected.length === 0) {
    return NextResponse.json({
      ok: true,
      savedToDatabase: false,
      needsPhase2Sql: false,
      representations: [],
      message: "No restrictive local-office, state-registration, or brand-lock clauses flagged.",
    });
  }

  let savedToDatabase = false;
  let needsPhase2Sql = false;
  let savedRows: Array<Record<string, unknown>> = [];

  if (tenderId) {
    const insertRows = detected.map((item) => ({
      tender_id: tenderId,
      clause_category: item.clauseCategory,
      clause_quote: item.clauseQuote,
      risk_reason: item.riskReason,
      draft_representation_text: item.draftRepresentationText,
      review_status: "DRAFT",
    }));

    const { data: inserted, error: insertErr } = await admin
      .from("restrictive_clauses_and_representations")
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
    action: "RESTRICTIVE_CLAUSES_SCANNED",
    entity_type: "restrictive_clauses_and_representations",
    entity_id: tenderId ? `tender:${tenderId}` : "preview",
    summary: `Flagged ${detected.length} potentially restrictive clause(s) and created DRAFT representations awaiting human review.`,
  });

  return NextResponse.json({
    ok: true,
    savedToDatabase,
    needsPhase2Sql,
    representations: savedToDatabase
      ? savedRows
      : detected.map((d, idx) => ({
          id: -(idx + 1),
          tender_id: tenderId ?? 0,
          clause_category: d.clauseCategory,
          clause_quote: d.clauseQuote,
          risk_reason: d.riskReason,
          draft_representation_text: d.draftRepresentationText,
          review_status: "DRAFT",
          created_at: new Date().toISOString(),
        })),
  });
}
