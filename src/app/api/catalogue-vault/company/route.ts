import { NextResponse } from "next/server";
import { z } from "zod";
import { parseInrAmount } from "@/lib/ingestion";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CompanyUpdateSchema = z.object({
  msmeCategory: z.enum(["UNCONFIRMED", "Micro", "Small", "Medium", "Not Applicable"]),
  udyamNumber: z.string().nullable().optional(),
  msmeVerified: z.boolean(),
  turnoverFy1: z.string().nullable().optional(),
  turnoverFy2: z.string().nullable().optional(),
  turnoverFy3: z.string().nullable().optional(),
  turnoverVerified: z.boolean(),
  miiDeclarationVerified: z.boolean(),
});

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "finance", "bid_manager"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = CompanyUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid company compliance update." }, { status: 400 });
  }

  if (
    parsed.data.msmeVerified &&
    (parsed.data.msmeCategory === "Micro" ||
      parsed.data.msmeCategory === "Small" ||
      parsed.data.msmeCategory === "Medium") &&
    !(parsed.data.udyamNumber ?? "").trim()
  ) {
    return NextResponse.json(
      { error: "Please enter the Udyam Registration Number to mark MSME verified." },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error } = await admin
    .from("company_compliance_profile")
    .upsert(
      {
        profile_key: "yurapc_default",
        msme_category: parsed.data.msmeCategory,
        udyam_number: parsed.data.udyamNumber?.trim() || null,
        msme_verified:
          parsed.data.msmeCategory === "UNCONFIRMED" ? false : parsed.data.msmeVerified,
        annual_turnover_fy1_inr: parseInrAmount(parsed.data.turnoverFy1),
        annual_turnover_fy2_inr: parseInrAmount(parsed.data.turnoverFy2),
        annual_turnover_fy3_inr: parseInrAmount(parsed.data.turnoverFy3),
        turnover_verified: parsed.data.turnoverVerified,
        mii_declaration_verified: parsed.data.miiDeclarationVerified,
        updated_by: auth.profile.userId,
        updated_at: nowIso,
      },
      { onConflict: "profile_key" }
    )
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "COMPANY_COMPLIANCE_UPDATED",
    entity_type: "company_compliance_profile",
    entity_id: "yurapc_default",
    summary: `Updated MSME category to "${updated.msme_category}" (verified=${updated.msme_verified}, turnover_verified=${updated.turnover_verified}).`,
  });

  return NextResponse.json({ companyProfile: updated });
}
