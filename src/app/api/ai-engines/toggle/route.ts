import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ToggleAiSchema = z.object({
  engineKey: z.string().min(1).optional(),
  nextEnabled: z.boolean().optional(),
  usageMode: z.enum(["free_relay", "smart_hybrid", "best_result_everywhere"]).optional(),
});

export async function POST(request: Request) {
  const auth = await requireRole(["admin"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = ToggleAiSchema.safeParse(body);
  if (!parsed.success || (!parsed.data.engineKey && !parsed.data.usageMode)) {
    return NextResponse.json({ error: "Provide engineKey or usageMode to update." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const nowIso = new Date().toISOString();

  if (parsed.data.usageMode) {
    const { error: modeErr } = await admin
      .from("ai_provider_configs")
      .update({
        usage_mode: parsed.data.usageMode,
        updated_by: auth.profile.userId,
        updated_at: nowIso,
      })
      .neq("id", 0);

    if (modeErr) {
      return NextResponse.json({ error: modeErr.message }, { status: 500 });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "AI_USAGE_MODE_UPDATED",
      entity_type: "ai_provider_configs",
      entity_id: "global_mode",
      summary: `Switched AI router mode to "${parsed.data.usageMode}".`,
      after_data: { usage_mode: parsed.data.usageMode },
    });
  }

  if (parsed.data.engineKey && typeof parsed.data.nextEnabled === "boolean") {
    const { data: row, error: fetchErr } = await admin
      .from("ai_provider_configs")
      .select("*")
      .eq("engine_key", parsed.data.engineKey)
      .maybeSingle();

    if (fetchErr || !row) {
      return NextResponse.json({ error: "AI/OCR engine not found." }, { status: 404 });
    }

    const { error: updErr } = await admin
      .from("ai_provider_configs")
      .update({
        is_enabled: parsed.data.nextEnabled,
        updated_by: auth.profile.userId,
        updated_at: nowIso,
      })
      .eq("id", row.id);

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: parsed.data.nextEnabled ? "AI_ENGINE_ENABLED" : "AI_ENGINE_DISABLED",
      entity_type: "ai_provider_configs",
      entity_id: row.engine_key,
      summary: `${parsed.data.nextEnabled ? "Enabled" : "Disabled"} ${row.display_name} (${row.cost_tier.toUpperCase()} ${row.engine_category.toUpperCase()}).`,
      before_data: { is_enabled: row.is_enabled },
      after_data: { is_enabled: parsed.data.nextEnabled },
    });
  }

  const { data: updatedConfigs } = await admin
    .from("ai_provider_configs")
    .select("*")
    .order("priority_order");

  return NextResponse.json({
    ok: true,
    aiEngines: (updatedConfigs ?? []).map((row) => ({
      ...row,
      secretConfigured: Boolean(
        row.secret_env_var_name && process.env[row.secret_env_var_name]?.trim()
      ),
    })),
  });
}
