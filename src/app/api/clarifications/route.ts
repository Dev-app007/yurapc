import { NextResponse } from "next/server";
import { z } from "zod";
import { parseIstDateTimeToIso } from "@/lib/ingestion";
import { evaluateClarificationUrgency } from "@/lib/representations-clarifications";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ClarificationSchema = z.object({
  action: z.enum(["create", "update_status"]).default("create"),
  tenderId: z.number().int().positive().nullable().optional(),
  questionSummary: z.string().trim().min(5).optional(),
  requestDetail: z.string().trim().min(5).optional(),
  responseDueAt: z.string().optional(),
  urgency: z.enum(["normal", "urgent", "critical"]).optional(),
  clarificationId: z.number().int().positive().optional(),
  nextStatus: z.enum(["OPEN", "DRAFTED", "SUBMITTED", "CLOSED"]).optional(),
  responseText: z.string().optional(),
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
    .from("buyer_clarifications")
    .select("*")
    .order("response_due_at", { ascending: true });

  if (tenderId && Number.isFinite(tenderId)) {
    query = query.eq("tender_id", tenderId);
  }

  const { data, error } = await query;
  const needsPhase2Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (needsPhase2Sql) {
    return NextResponse.json({ needsPhase2Sql: true, clarifications: [] });
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    needsPhase2Sql: false,
    clarifications: data ?? [],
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
  const parsed = ClarificationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid buyer clarification request." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  if (parsed.data.action === "update_status") {
    if (!parsed.data.clarificationId) {
      return NextResponse.json({ error: "clarificationId is required." }, { status: 400 });
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.nextStatus) updates.status = parsed.data.nextStatus;
    if (parsed.data.responseText !== undefined) updates.response_text = parsed.data.responseText;

    const { data: updated, error: updErr } = await admin
      .from("buyer_clarifications")
      .update(updates)
      .eq("id", parsed.data.clarificationId)
      .select("*")
      .maybeSingle();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: updErr?.message || "Clarification record not found." },
        { status: updErr ? 500 : 404 }
      );
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "CLARIFICATION_UPDATED",
      entity_type: "buyer_clarifications",
      entity_id: String(updated.id),
      summary: `Updated buyer clarification "${updated.question_summary}" to status ${updated.status}.`,
    });

    return NextResponse.json({ ok: true, clarification: updated });
  }

  // Action = "create"
  if (!parsed.data.questionSummary || !parsed.data.requestDetail || !parsed.data.responseDueAt) {
    return NextResponse.json(
      { error: "Question summary, request detail, and IST deadline are required." },
      { status: 400 }
    );
  }

  const isoDue =
    parseIstDateTimeToIso(parsed.data.responseDueAt) ??
    new Date(parsed.data.responseDueAt).toISOString();

  const urgencyEval = evaluateClarificationUrgency(isoDue, parsed.data.urgency);
  if (!urgencyEval.valid) {
    return NextResponse.json({ error: urgencyEval.error }, { status: 400 });
  }

  const tenderId = parsed.data.tenderId ?? null;
  let savedToDatabase = false;
  let needsPhase2Sql = false;
  let createdRow: Record<string, unknown> | null = null;

  if (tenderId) {
    const { data: inserted, error: insertErr } = await admin
      .from("buyer_clarifications")
      .insert({
        tender_id: tenderId,
        question_summary: parsed.data.questionSummary,
        request_detail: parsed.data.requestDetail,
        urgency: urgencyEval.effectiveUrgency,
        response_due_at: isoDue,
        status: "OPEN",
        owner_id: auth.profile.userId,
      })
      .select("*")
      .single();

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
      createdRow = inserted;
    }
  }

  // Raise urgent clarification alert on Home Action Center immediately
  let alertCreated = false;
  if (urgencyEval.effectiveUrgency === "urgent" || urgencyEval.effectiveUrgency === "critical") {
    const { error: alertErr } = await admin.from("tender_alerts").insert({
      tender_id: tenderId,
      alert_type: "clarification_urgent",
      severity: urgencyEval.alertSeverity,
      title: `URGENT Buyer Clarification: ${parsed.data.questionSummary}`,
      detail: `${parsed.data.requestDetail} (Due within ~${Math.max(0, urgencyEval.hoursRemaining)}h — review and submit before portal deadline.)`,
      due_at: isoDue,
      assigned_to: auth.profile.userId,
      escalated_to: urgencyEval.effectiveUrgency === "critical" ? auth.profile.userId : null,
      escalated_at: urgencyEval.effectiveUrgency === "critical" ? new Date().toISOString() : null,
    });
    if (!alertErr) alertCreated = true;
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "CLARIFICATION_LOGGED",
    entity_type: "buyer_clarifications",
    entity_id: createdRow ? String(createdRow.id) : tenderId ? `tender:${tenderId}` : "preview",
    summary: `Logged ${urgencyEval.effectiveUrgency.toUpperCase()} buyer clarification "${parsed.data.questionSummary}" (Home alert raised: ${alertCreated}).`,
  });

  return NextResponse.json({
    ok: true,
    savedToDatabase,
    needsPhase2Sql,
    alertCreated,
    urgency: urgencyEval.effectiveUrgency,
    clarification: createdRow ?? {
      id: -Date.now(),
      tender_id: tenderId ?? 0,
      question_summary: parsed.data.questionSummary,
      request_detail: parsed.data.requestDetail,
      urgency: urgencyEval.effectiveUrgency,
      response_due_at: isoDue,
      status: "OPEN",
      response_text: null,
      created_at: new Date().toISOString(),
    },
  });
}
