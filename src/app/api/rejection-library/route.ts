import { NextResponse } from "next/server";
import { z } from "zod";
import {
  INITIAL_SAMPLE_REJECTION_LIBRARY,
  validateRejectionRuleApproval,
  type RejectionApprovalStatus,
} from "@/lib/post-award-rejections";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const ReviewRejectionSchema = z.object({
  action: z.enum(["review", "create"]).default("review"),
  rejectionId: z.number().int().positive().optional(),
  nextStatus: z.enum(["HUMAN_APPROVED", "DISMISSED"]).optional(),
  portalName: z.string().optional(),
  bidNumber: z.string().optional(),
  bidderName: z.string().optional(),
  ruleCategory: z
    .enum([
      "certification",
      "msme",
      "mii",
      "turnover",
      "experience",
      "oem_auth",
      "delivery",
      "emd",
      "restrictive",
    ])
    .optional(),
  rejectionReason: z.string().optional(),
  proposedRuleKey: z.string().optional(),
  proposedRulePatch: z.record(z.string(), z.unknown()).optional(),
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

  const { data: rows, error } = await admin
    .from("rejection_library")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  const needsPhase4Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (error && !needsPhase4Sql) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    needsPhase4Sql,
    rejections:
      !needsPhase4Sql && rows && rows.length > 0 ? rows : INITIAL_SAMPLE_REJECTION_LIBRARY,
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = ReviewRejectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid rejection library request." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const data = parsed.data;
  if (data.action === "create") {
    if (!data.portalName || !data.bidNumber || !data.bidderName || !data.rejectionReason) {
      return NextResponse.json(
        { error: "Portal, Bid Number, Bidder Name, and Rejection Reason are required." },
        { status: 400 }
      );
    }

    const { data: inserted, error: insErr } = await admin
      .from("rejection_library")
      .insert({
        portal_name: data.portalName,
        bid_number: data.bidNumber,
        bidder_name: data.bidderName,
        rule_category: data.ruleCategory ?? "experience",
        rejection_reason: data.rejectionReason,
        proposed_rule_key: data.proposedRuleKey ?? null,
        proposed_rule_patch: data.proposedRulePatch ?? {},
        approval_status: "PENDING_REVIEW",
        is_sample_data: data.bidNumber.toUpperCase().startsWith("SAMPLE-"),
      })
      .select("*")
      .single();

    if (insErr) {
      return NextResponse.json({ error: insErr.message }, { status: 500 });
    }
    return NextResponse.json({ ok: true, rejection: inserted });
  }

  // Action = "review" (Approve & Apply Rule Patch OR Dismiss)
  if (!data.rejectionId || !data.nextStatus) {
    return NextResponse.json(
      { error: "rejectionId and nextStatus are required." },
      { status: 400 }
    );
  }

  const { data: existing, error: fetchErr } = await admin
    .from("rejection_library")
    .select("*")
    .eq("id", data.rejectionId)
    .maybeSingle();

  const needsPhase4Sql = Boolean(
    fetchErr &&
      (fetchErr.message.includes("schema cache") || fetchErr.message.includes("does not exist"))
  );

  if (needsPhase4Sql) {
    return NextResponse.json(
      {
        error:
          "Phase 4 SQL not executed yet. Run 202612250004_phase4_rivals_results.sql in Supabase SQL Editor first.",
      },
      { status: 400 }
    );
  }

  if (fetchErr || !existing) {
    return NextResponse.json({ error: "Rejection entry not found." }, { status: 404 });
  }

  const check = validateRejectionRuleApproval({
    currentStatus: existing.approval_status as RejectionApprovalStatus,
    nextStatus: data.nextStatus,
    reviewerUserId: auth.profile.userId,
    proposedPatch: (existing.proposed_rule_patch as Record<string, unknown>) ?? {},
  });

  if (!check.valid) {
    return NextResponse.json({ error: check.error }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await admin
    .from("rejection_library")
    .update({
      approval_status: data.nextStatus,
      approved_by: auth.profile.userId,
      approved_at: nowIso,
    })
    .eq("id", existing.id)
    .select("*")
    .single();

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 500 });
  }

  // Only when HUMAN_APPROVED AND a proposed_rule_key exists, merge patch cleanly into `eligibility_rules`
  let updatedRuleVersion: number | null = null;
  if (data.nextStatus === "HUMAN_APPROVED" && existing.proposed_rule_key) {
    const { data: targetRule } = await admin
      .from("eligibility_rules")
      .select("*")
      .eq("rule_key", existing.proposed_rule_key)
      .maybeSingle();

    if (targetRule) {
      const nextVersion = Number(targetRule.version_number ?? 1) + 1;
      const mergedConfig = {
        ...(targetRule.rule_config ?? {}),
        ...(check.sanitizedPatch ?? {}),
      };
      await admin
        .from("eligibility_rules")
        .update({
          rule_config: mergedConfig,
          missing_data_outcome: "FIX", // Rule #4 always preserved
          version_number: nextVersion,
          approved_by: auth.profile.userId,
          updated_at: nowIso,
        })
        .eq("id", targetRule.id);
      updatedRuleVersion = nextVersion;
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: `REJECTION_${data.nextStatus}`,
    entity_type: "rejection_library",
    entity_id: String(existing.id),
    summary:
      data.nextStatus === "HUMAN_APPROVED"
        ? `Human-approved rejection learning (${existing.bid_number}); updated rule "${existing.proposed_rule_key}"${
            updatedRuleVersion ? ` to v${updatedRuleVersion}` : ""
          }.`
        : `Dismissed rejection rule proposal (${existing.bid_number}).`,
  });

  return NextResponse.json({
    ok: true,
    rejection: updated,
    updatedRuleVersion,
  });
}
