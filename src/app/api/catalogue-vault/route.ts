import { NextResponse } from "next/server";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
} from "@/lib/vault";

export async function GET() {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const [
    { data: company, error: cErr },
    { data: products, error: pErr },
    { data: certificates, error: certErr },
  ] = await Promise.all([
    admin.from("company_compliance_profile").select("*").eq("profile_key", "yurapc_default").maybeSingle(),
    admin.from("products").select("*").order("id"),
    admin.from("certificates").select("*").order("id"),
  ]);

  const missingSchema =
    cErr?.message.includes("schema cache") ||
    pErr?.message.includes("schema cache") ||
    certErr?.message.includes("schema cache") ||
    cErr?.message.includes("does not exist");

  if (missingSchema) {
    return NextResponse.json({
      needsPhase2Sql: true,
      companyProfile: INITIAL_COMPANY_PROFILE,
      products: INITIAL_YURAPC_PRODUCTS,
      certificates: INITIAL_YURAPC_CERTIFICATES,
    });
  }

  if (cErr || pErr || certErr) {
    return NextResponse.json(
      { error: cErr?.message || pErr?.message || certErr?.message || "Failed to load catalogue." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    needsPhase2Sql: false,
    companyProfile: company ?? INITIAL_COMPANY_PROFILE,
    products: (products && products.length > 0) ? products : INITIAL_YURAPC_PRODUCTS,
    certificates:
      (certificates && certificates.length > 0) ? certificates : INITIAL_YURAPC_CERTIFICATES,
  });
}
