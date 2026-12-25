import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const VerifySchema = z.object({
  humanVerified: z.boolean().default(true),
  editedValueText: z.string().trim().optional(),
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
    "product_presales",
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const extractionId = Number(id);
  if (!Number.isFinite(extractionId) || extractionId <= 0) {
    return NextResponse.json(
      { error: "Save Phase 2 SQL in Supabase first before verifying persistent rows." },
      { status: 400 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const parsed = VerifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid verification payload." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const updateFields: Record<string, unknown> = {
    human_verified: parsed.data.humanVerified,
    verified_by: parsed.data.humanVerified ? auth.profile.userId : null,
  };
  if (parsed.data.editedValueText !== undefined) {
    updateFields.extracted_value_text = parsed.data.editedValueText;
  }

  const { data: updated, error } = await admin
    .from("tender_extractions")
    .update(updateFields)
    .eq("id", extractionId)
    .select("*")
    .maybeSingle();

  if (error || !updated) {
    return NextResponse.json(
      { error: error?.message || "Extraction row not found." },
      { status: error ? 500 : 404 }
    );
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "EXTRACTION_HUMAN_VERIFIED",
    entity_type: "tender_extractions",
    entity_id: String(extractionId),
    summary: `Marked "${updated.field_label}" (Page ${updated.page_number}) as ${
      parsed.data.humanVerified ? "Human Verified" : "Unverified"
    }.`,
  });

  return NextResponse.json({ ok: true, extraction: updated });
}
