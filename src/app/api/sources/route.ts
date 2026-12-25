import { NextResponse } from "next/server";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const [{ data: sources, error: sErr }, { data: engines, error: eErr }, { data: logs }] =
    await Promise.all([
      admin.from("tender_sources").select("*").order("id"),
      admin.from("ai_provider_configs").select("*").order("priority_order"),
      admin
        .from("audit_logs")
        .select("id, actor_role, action, entity_type, entity_id, summary, created_at")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

  if (sErr || eErr) {
    return NextResponse.json(
      { error: sErr?.message || eErr?.message || "Failed to load admin configuration." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    sources: sources ?? [],
    aiEngines: (engines ?? []).map((row) => ({
      ...row,
      secretConfigured: Boolean(
        row.secret_env_var_name && process.env[row.secret_env_var_name]?.trim()
      ),
    })),
    auditLogs: logs ?? [],
  });
}
