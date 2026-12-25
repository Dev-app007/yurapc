import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DEFAULT_ELIGIBILITY_RULES,
  validateEligibilityRuleUpdate,
} from "@/lib/qualification";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const UpdateRuleSchema = z.object({
  ruleKey: z.string().min(1),
  description: z.string().optional(),
  isActive: z.boolean().optional(),
  ruleConfig: z.record(z.string(), z.unknown()).optional(),
  missingDataOutcome: z.string().optional(),
});

export async function GET() {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data, error } = await admin.from("eligibility_rules").select("*").order("id");
  const needsPhase2Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (needsPhase2Sql) {
    return NextResponse.json({
      needsPhase2Sql: true,
      rules: DEFAULT_ELIGIBILITY_RULES,
    });
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    needsPhase2Sql: false,
    rules: data && data.length > 0 ? data : DEFAULT_ELIGIBILITY_RULES,
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "bid_manager", "leadership"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = UpdateRuleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid eligibility rule payload." }, { status: 400 });
  }

  const check = validateEligibilityRuleUpdate(parsed.data);
  if (!check.valid) {
    return NextResponse.json({ error: check.error }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: existing, error: fetchErr } = await admin
    .from("eligibility_rules")
    .select("*")
    .eq("rule_key", parsed.data.ruleKey)
    .maybeSingle();

  const needsPhase2Sql = Boolean(
    fetchErr &&
      (fetchErr.message.includes("schema cache") || fetchErr.message.includes("does not exist"))
  );

  if (needsPhase2Sql) {
    return NextResponse.json(
      {
        error:
          "Phase 2 SQL not executed in Supabase yet. Run 202612250002_phase2_qualify.sql & seed_phase2_catalogue.sql to persist rule edits.",
      },
      { status: 400 }
    );
  }

  if (fetchErr || !existing) {
    return NextResponse.json({ error: "Eligibility rule not found." }, { status: 404 });
  }

  const nextVersion = Number(existing.version_number ?? 1) + 1;
  const nextConfig =
    parsed.data.ruleConfig !== undefined
      ? { ...(existing.rule_config ?? {}), ...parsed.data.ruleConfig }
      : existing.rule_config;

  const { data: updated, error: updErr } = await admin
    .from("eligibility_rules")
    .update({
      description: parsed.data.description ?? existing.description,
      is_active: parsed.data.isActive ?? existing.is_active,
      rule_config: nextConfig,
      missing_data_outcome: "FIX", // Permanently locked under Rule #4
      version_number: nextVersion,
      approved_by: auth.profile.userId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id)
    .select("*")
    .single();

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 500 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "ELIGIBILITY_RULE_UPDATED",
    entity_type: "eligibility_rules",
    entity_id: existing.rule_key,
    summary: `Updated "${existing.rule_name}" to v${nextVersion} (Active: ${updated.is_active}). Missing data remains locked to FIX.`,
    before_data: {
      is_active: existing.is_active,
      version_number: existing.version_number,
      rule_config: existing.rule_config,
    },
    after_data: {
      is_active: updated.is_active,
      version_number: updated.version_number,
      rule_config: updated.rule_config,
    },
  });

  return NextResponse.json({ ok: true, rule: updated });
}
