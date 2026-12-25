import { NextResponse } from "next/server";
import { z } from "zod";
import { evaluateTenderMatch, type MatchingProfileConfig } from "@/lib/matching";
import { loadMatchingProfile, saveMatchingProfile } from "@/lib/matching-store";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const MatchingProfileSchema = z.object({
  targetCategories: z.array(z.string().min(1)),
  includeKeywords: z.array(z.string().min(1)),
  excludeKeywords: z.array(z.string().min(1)),
  preferredStates: z.array(z.string().min(1)),
  excludedStates: z.array(z.string().min(1)),
  rescoreExisting: z.boolean().optional(),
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

  const config = await loadMatchingProfile(admin);
  return NextResponse.json({ config });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = MatchingProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid matching profile format." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const nextConfig: MatchingProfileConfig = {
    targetCategories: parsed.data.targetCategories.map((s) => s.trim()),
    includeKeywords: parsed.data.includeKeywords.map((s) => s.trim()),
    excludeKeywords: parsed.data.excludeKeywords.map((s) => s.trim()),
    preferredStates: parsed.data.preferredStates.map((s) => s.trim().toUpperCase()),
    excludedStates: parsed.data.excludedStates.map((s) => s.trim().toUpperCase()),
  };

  const saved = await saveMatchingProfile(admin, auth.profile.userId, nextConfig);
  if (!saved.ok) {
    return NextResponse.json({ error: saved.error }, { status: 500 });
  }

  let rescoredCount = 0;
  if (parsed.data.rescoreExisting !== false) {
    const { data: tenders } = await admin
      .from("tenders")
      .select("id, title, category, state_code, buyer_name, department_name");

    for (const t of tenders ?? []) {
      const match = evaluateTenderMatch(
        {
          title: t.title,
          category: t.category,
          stateCode: t.state_code,
          buyerName: t.buyer_name,
          departmentName: t.department_name,
        },
        nextConfig
      );
      await admin
        .from("tenders")
        .update({
          match_status: match.matchStatus,
          match_score: match.matchScore,
          match_reasons: match.reasons,
          matched_products: match.matchedProducts,
          updated_at: new Date().toISOString(),
        })
        .eq("id", t.id);
      rescoredCount += 1;
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "MATCHING_RULES_UPDATED",
    entity_type: "saved_views",
    entity_id: "matching_profile",
    summary: `Updated tender matching rules and re-scored ${rescoredCount} tender(s).`,
    after_data: nextConfig,
  });

  return NextResponse.json({ ok: true, config: nextConfig, rescoredCount });
}
