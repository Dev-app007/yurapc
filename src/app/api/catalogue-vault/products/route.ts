import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ProductUpdateSchema = z.object({
  id: z.number().int().positive(),
  makeInIndiaClaimed: z.boolean(),
  localContentPercent: z.number().min(0).max(100).nullable().optional(),
  localContentVerified: z.boolean(),
  specStatus: z.enum(["DRAFT", "VERIFIED"]),
  specsJson: z.record(z.string(), z.unknown()),
});

export async function POST(request: Request) {
  const auth = await requireRole([
    "admin",
    "product_presales",
    "bid_manager",
    "leadership",
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = ProductUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid product specification update." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error } = await admin
    .from("products")
    .update({
      make_in_india_claimed: parsed.data.makeInIndiaClaimed,
      local_content_percent: parsed.data.localContentPercent ?? null,
      local_content_verified: parsed.data.localContentVerified,
      spec_status: parsed.data.specStatus,
      specs_json: parsed.data.specsJson,
      updated_by: auth.profile.userId,
      updated_at: nowIso,
    })
    .eq("id", parsed.data.id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "PRODUCT_SPECS_UPDATED",
    entity_type: "products",
    entity_id: updated.model_code,
    summary: `Updated ${updated.model_code} specs (status=${updated.spec_status}, MII_claimed=${updated.make_in_india_claimed}).`,
  });

  return NextResponse.json({ product: updated });
}
