import { NextResponse } from "next/server";
import { z } from "zod";
import { PIPELINE_STAGES, validateStageTransition } from "@/lib/sources";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const StageUpdateSchema = z.object({
  stage: z.enum(PIPELINE_STAGES),
  skipReason: z.string().nullable().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole([
    "admin",
    "leadership",
    "bid_manager",
    "bid_executive",
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const tenderId = Number(id);
  if (!Number.isInteger(tenderId) || tenderId <= 0) {
    return NextResponse.json({ error: "Invalid tender ID." }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = StageUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid pipeline stage payload." }, { status: 400 });
  }

  const validation = validateStageTransition(
    parsed.data.stage,
    parsed.data.skipReason
  );
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: existing, error: findErr } = await admin
    .from("tenders")
    .select(
      "id, portal_name, bid_number, title, buyer_name, estimated_value_inr, emd_amount_inr, stage, skip_reason, is_sample_data"
    )
    .eq("id", tenderId)
    .maybeSingle();

  if (findErr || !existing) {
    return NextResponse.json({ error: "Tender not found." }, { status: 404 });
  }

  const nextSkipReason =
    parsed.data.stage === "Skipped"
      ? (parsed.data.skipReason ?? "").trim()
      : null;

  const { data: updated, error: updateErr } = await admin
    .from("tenders")
    .update({
      stage: parsed.data.stage,
      skip_reason: nextSkipReason,
      updated_at: new Date().toISOString(),
    })
    .eq("id", tenderId)
    .select("id, stage, skip_reason")
    .single();

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "TENDER_STAGE_CHANGED",
    entity_type: "tenders",
    entity_id: String(tenderId),
    summary: `Moved ${existing.portal_name} ${existing.bid_number} from "${existing.stage}" to "${parsed.data.stage}"${
      nextSkipReason ? ` (Reason: ${nextSkipReason})` : ""
    }.`,
    before_data: { stage: existing.stage, skip_reason: existing.skip_reason },
    after_data: { stage: parsed.data.stage, skip_reason: nextSkipReason },
  });

  let postAwardContractCreated = false;
  if (parsed.data.stage === "Won") {
    const contractRef = `${existing.portal_name}-${existing.bid_number}`;
    const { data: existingContract, error: checkErr } = await admin
      .from("post_award_contracts")
      .select("id")
      .eq("contract_ref", contractRef)
      .maybeSingle();

    const missingPostAwardTable = Boolean(
      checkErr && (checkErr.message.includes("schema cache") || checkErr.message.includes("does not exist"))
    );

    if (!missingPostAwardTable && !checkErr && !existingContract) {
      const estValue = Number(existing.estimated_value_inr ?? 0);
      const emdValue = Number(existing.emd_amount_inr ?? 0);
      const { data: insertedContract, error: insContractErr } = await admin
        .from("post_award_contracts")
        .insert({
          tender_id: tenderId,
          contract_ref: contractRef,
          buyer_name: existing.buyer_name,
          contract_value_inr: estValue > 0 ? estValue : 0,
          epbg_amount_inr: estValue > 0 ? Math.round(estValue * 0.05) : 0,
          epbg_status: "PENDING",
          delivery_status: "SCHEDULED",
          emd_amount_inr: emdValue > 0 ? emdValue : 0,
          emd_status: emdValue > 0 ? "HELD" : "NOT_APPLICABLE",
          is_sample_data: Boolean(existing.is_sample_data),
          updated_by: auth.profile.userId,
          updated_at: new Date().toISOString(),
        })
        .select("id")
        .maybeSingle();

      if (!insContractErr && insertedContract) {
        postAwardContractCreated = true;
        await admin.from("audit_logs").insert({
          actor_user_id: auth.profile.userId,
          actor_role: auth.profile.role,
          action: "POST_AWARD_AUTO_CREATED",
          entity_type: "post_award_contracts",
          entity_id: String(insertedContract.id),
          summary: `Auto-created Post-Award tracker record ${contractRef} (${existing.buyer_name}) when tender moved to Won.`,
        });
      }
    }
  }

  return NextResponse.json({ tender: updated, postAwardContractCreated });
}
