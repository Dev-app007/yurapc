import { NextResponse } from "next/server";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const corrId = Number(id);
  if (!Number.isInteger(corrId) || corrId <= 0) {
    return NextResponse.json({ error: "Invalid corrigendum id." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await admin
    .from("tender_corrigenda")
    .update({
      reviewed_by: auth.profile.userId,
      reviewed_at: nowIso,
    })
    .eq("id", corrId)
    .select("id, corrigendum_number, tender_id, reviewed_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "CORRIGENDUM_REVIEWED",
    entity_type: "tender_corrigenda",
    entity_id: String(corrId),
    summary: `Marked corrigendum ${data.corrigendum_number} as reviewed.`,
  });

  return NextResponse.json({ corrigendum: data });
}
