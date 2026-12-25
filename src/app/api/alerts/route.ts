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

  const [{ data: alerts, error: aErr }, { data: closingSoon }, { data: failedSources }] =
    await Promise.all([
      admin
        .from("tender_alerts")
        .select("*")
        .order("acknowledged_at", { ascending: true, nullsFirst: true })
        .order("created_at", { ascending: false })
        .limit(50),
      admin
        .from("tenders")
        .select(
          "id, portal_name, bid_number, title, buyer_name, state_code, stage, estimated_value_inr, closing_at, match_status, match_score, matched_products, corrigendum_count, is_sample_data"
        )
        .not("stage", "in", '("Won","Lost","Skipped")')
        .order("closing_at", { ascending: true })
        .limit(20),
      admin
        .from("tender_sources")
        .select("id, source_key, display_name, last_error_message, last_run_at")
        .eq("is_enabled", true)
        .eq("last_health_status", "failed"),
    ]);

  if (aErr) {
    return NextResponse.json({ error: aErr.message }, { status: 500 });
  }

  const unacknowledgedCount = (alerts ?? []).filter((a) => !a.acknowledged_at).length;

  return NextResponse.json({
    alerts: alerts ?? [],
    unacknowledgedCount,
    closingSoon: closingSoon ?? [],
    failedSources: failedSources ?? [],
  });
}
