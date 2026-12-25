import { NextResponse } from "next/server";
import { z } from "zod";
import { parseInrAmount, parseIstDateTimeToIso } from "@/lib/ingestion";
import {
  INITIAL_SAMPLE_POST_AWARD_CONTRACTS,
  summarizePostAwardPortfolio,
  validateEmdRefundUpdate,
  type PostAwardContractRecord,
} from "@/lib/post-award-rejections";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ALLOWED_POST_AWARD_ROLES = [
  "admin",
  "leadership",
  "bid_manager",
  "bid_executive",
  "finance",
] as const;

const PostAwardActionSchema = z.object({
  action: z.enum(["create", "update"]).default("update"),
  contractId: z.number().int().positive().optional(),
  contractRef: z.string().optional(),
  buyerName: z.string().optional(),
  contractValueInr: z.union([z.number(), z.string()]).optional(),
  epbgNumber: z.string().nullable().optional(),
  epbgAmountInr: z.union([z.number(), z.string()]).optional(),
  epbgExpiresAt: z.string().nullable().optional(),
  epbgStatus: z.enum(["PENDING", "SUBMITTED", "RELEASED"]).optional(),
  deliveryDueAt: z.string().nullable().optional(),
  deliveryStatus: z.enum(["SCHEDULED", "PARTIAL", "DELIVERED", "DELAYED"]).optional(),
  penaltyDeductedInr: z.union([z.number(), z.string()]).optional(),
  invoiceTotalInr: z.union([z.number(), z.string()]).optional(),
  paymentReceivedInr: z.union([z.number(), z.string()]).optional(),
  emdAmountInr: z.union([z.number(), z.string()]).optional(),
  emdStatus: z.enum(["NOT_APPLICABLE", "HELD", "REFUND_REQUESTED", "REFUNDED"]).optional(),
  emdRefundRef: z.string().nullable().optional(),
});

function toInr(val: unknown, fallback = 0): number {
  if (typeof val === "number" && Number.isFinite(val)) return Math.max(0, val);
  const parsed = parseInrAmount(String(val ?? ""));
  return parsed ?? fallback;
}

export async function GET() {
  const auth = await requireRole([...ALLOWED_POST_AWARD_ROLES]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: rows, error } = await admin
    .from("post_award_contracts")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  const needsPhase4Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (error && !needsPhase4Sql) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const contracts: PostAwardContractRecord[] =
    !needsPhase4Sql && rows && rows.length > 0
      ? (rows as PostAwardContractRecord[])
      : INITIAL_SAMPLE_POST_AWARD_CONTRACTS;

  return NextResponse.json({
    needsPhase4Sql,
    contracts,
    summary: summarizePostAwardPortfolio(contracts),
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "finance"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = PostAwardActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid post-award contract payload." }, { status: 400 });
  }

  const data = parsed.data;
  if (data.emdStatus) {
    const emdCheck = validateEmdRefundUpdate({
      nextEmdStatus: data.emdStatus,
      emdRefundRef: data.emdRefundRef,
    });
    if (!emdCheck.valid) {
      return NextResponse.json({ error: emdCheck.error }, { status: 400 });
    }
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const nowIso = new Date().toISOString();

  if (data.action === "create") {
    const contractRef = (data.contractRef ?? "").trim();
    const buyerName = (data.buyerName ?? "").trim();
    if (!contractRef || !buyerName) {
      return NextResponse.json(
        { error: "Contract Reference and Buyer Name are required." },
        { status: 400 }
      );
    }

    const rowPayload = {
      contract_ref: contractRef,
      buyer_name: buyerName,
      contract_value_inr: toInr(data.contractValueInr, 0),
      epbg_number: data.epbgNumber?.trim() || null,
      epbg_amount_inr: toInr(data.epbgAmountInr, 0),
      epbg_expires_at: data.epbgExpiresAt
        ? parseIstDateTimeToIso(data.epbgExpiresAt) ?? data.epbgExpiresAt
        : null,
      epbg_status: data.epbgStatus ?? "PENDING",
      delivery_due_at: data.deliveryDueAt
        ? parseIstDateTimeToIso(data.deliveryDueAt) ?? data.deliveryDueAt
        : null,
      delivery_status: data.deliveryStatus ?? "SCHEDULED",
      penalty_deducted_inr: toInr(data.penaltyDeductedInr, 0),
      invoice_total_inr: toInr(data.invoiceTotalInr, 0),
      payment_received_inr: toInr(data.paymentReceivedInr, 0),
      emd_amount_inr: toInr(data.emdAmountInr, 0),
      emd_status: data.emdStatus ?? "HELD",
      emd_refund_ref: data.emdRefundRef?.trim() || null,
      is_sample_data:
        contractRef.toUpperCase().startsWith("SAMPLE-") ||
        buyerName.includes("[SAMPLE DATA]"),
      updated_by: auth.profile.userId,
      updated_at: nowIso,
    };

    const { data: inserted, error: insErr } = await admin
      .from("post_award_contracts")
      .insert(rowPayload)
      .select("*")
      .single();

    if (insErr) {
      if (
        insErr.message.includes("schema cache") ||
        insErr.message.includes("does not exist")
      ) {
        return NextResponse.json({
          ok: true,
          needsPhase4Sql: true,
          contract: { id: -Date.now(), delivery_completed_at: null, emd_refunded_at: null, ...rowPayload },
        });
      }
      return NextResponse.json({ error: insErr.message }, { status: 400 });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "POST_AWARD_CONTRACT_CREATED",
      entity_type: "post_award_contracts",
      entity_id: String(inserted.id),
      summary: `Added won contract ${contractRef} (${buyerName}) to Post-Award & EMD Tracker.`,
    });

    return NextResponse.json({ ok: true, contract: inserted });
  }

  // Action = "update"
  if (!data.contractId) {
    return NextResponse.json({ error: "contractId is required to update." }, { status: 400 });
  }

  const updates: Record<string, unknown> = {
    updated_by: auth.profile.userId,
    updated_at: nowIso,
  };
  if (data.epbgStatus) updates.epbg_status = data.epbgStatus;
  if (data.deliveryStatus) {
    updates.delivery_status = data.deliveryStatus;
    if (data.deliveryStatus === "DELIVERED") updates.delivery_completed_at = nowIso;
  }
  if (data.penaltyDeductedInr !== undefined) {
    updates.penalty_deducted_inr = toInr(data.penaltyDeductedInr, 0);
  }
  if (data.invoiceTotalInr !== undefined) {
    updates.invoice_total_inr = toInr(data.invoiceTotalInr, 0);
  }
  if (data.paymentReceivedInr !== undefined) {
    updates.payment_received_inr = toInr(data.paymentReceivedInr, 0);
  }
  if (data.emdStatus) {
    updates.emd_status = data.emdStatus;
    if (data.emdStatus === "REFUNDED") updates.emd_refunded_at = nowIso;
  }
  if (data.emdRefundRef !== undefined) updates.emd_refund_ref = data.emdRefundRef;

  const { data: updated, error: updErr } = await admin
    .from("post_award_contracts")
    .update(updates)
    .eq("id", data.contractId)
    .select("*")
    .maybeSingle();

  if (updErr || !updated) {
    return NextResponse.json(
      { error: updErr?.message || "Post-award contract not found." },
      { status: updErr ? 500 : 404 }
    );
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "POST_AWARD_UPDATED",
    entity_type: "post_award_contracts",
    entity_id: String(updated.id),
    summary: `Updated contract ${updated.contract_ref} (Delivery=${updated.delivery_status}, ePBG=${updated.epbg_status}, EMD=${updated.emd_status}).`,
  });

  return NextResponse.json({ ok: true, contract: updated });
}
