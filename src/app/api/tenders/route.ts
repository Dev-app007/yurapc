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

  const [{ data: tenders, error: tErr }, { data: runs, error: rErr }, { data: corrigenda }] =
    await Promise.all([
      admin
        .from("tenders")
        .select(
          "id, portal_name, bid_number, title, buyer_name, department_name, state_code, category, estimated_value_inr, emd_amount_inr, closing_at, stage, skip_reason, match_status, match_score, match_reasons, matched_products, corrigendum_count, is_sample_data, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(100),
      admin
        .from("intake_runs")
        .select(
          "id, run_date_ist, started_at, status, received_count, matched_count, duplicate_count, ignored_count, failed_count, error_summary, tender_sources(source_key, display_name)"
        )
        .order("started_at", { ascending: false })
        .limit(20),
      admin
        .from("tender_corrigenda")
        .select(
          "id, tender_id, corrigendum_number, issued_at, summary, before_snapshot, after_snapshot, changed_fields, reviewed_at, tenders(portal_name, bid_number, title)"
        )
        .order("issued_at", { ascending: false })
        .limit(30),
    ]);

  if (tErr || rErr) {
    return NextResponse.json(
      { error: tErr?.message || rErr?.message || "Failed to load tenders." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    tenders: tenders ?? [],
    intakeRuns: runs ?? [],
    corrigenda: corrigenda ?? [],
  });
}
