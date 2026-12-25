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
    .select("id, portal_name, bid_number, stage, skip_reason")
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

  return NextResponse.json({ tender: updated });
}
