import { NextResponse } from "next/server";
import {
  aggregateDailyIntakeReport,
  toIstDateKey,
  type IntakeRunInput,
  type SourceHealthInput,
} from "@/lib/daily-report";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const dateIst = searchParams.get("dateIst") || toIstDateKey(new Date());

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const [{ data: runs, error: rErr }, { data: sources, error: sErr }] = await Promise.all([
    admin
      .from("intake_runs")
      .select(
        "id, source_id, run_date_ist, started_at, status, received_count, matched_count, duplicate_count, ignored_count, failed_count, error_summary, tender_sources(source_key, display_name)"
      )
      .order("started_at", { ascending: false })
      .limit(100),
    admin
      .from("tender_sources")
      .select(
        "id, source_key, display_name, is_enabled, last_health_status, last_error_message, last_run_at"
      )
      .order("id"),
  ]);

  if (rErr || sErr) {
    return NextResponse.json(
      { error: rErr?.message || sErr?.message || "Failed to load daily health report." },
      { status: 500 }
    );
  }

  const normalizedRuns: IntakeRunInput[] = (runs ?? []).map((r) => {
    const joined = r.tender_sources as unknown as
      | { source_key: string; display_name: string }
      | Array<{ source_key: string; display_name: string }>
      | null;
    const srcObj = Array.isArray(joined) ? joined[0] : joined;
    return {
      id: r.id,
      source_id: r.source_id,
      run_date_ist: r.run_date_ist,
      started_at: r.started_at,
      status: r.status as IntakeRunInput["status"],
      received_count: r.received_count,
      matched_count: r.matched_count,
      duplicate_count: r.duplicate_count,
      ignored_count: r.ignored_count,
      failed_count: r.failed_count,
      error_summary: r.error_summary,
      source_key: srcObj?.source_key,
      source_name: srcObj?.display_name,
    };
  });

  const report = aggregateDailyIntakeReport({
    dateIst,
    runs: normalizedRuns,
    sources: (sources ?? []) as SourceHealthInput[],
  });

  return NextResponse.json({ report, sources: sources ?? [] });
}
