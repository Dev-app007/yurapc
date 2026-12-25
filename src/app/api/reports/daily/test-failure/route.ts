import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const TestFailureSchema = z.object({
  action: z.enum(["simulate", "clear"]),
});

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = TestFailureSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: src } = await admin
    .from("tender_sources")
    .select("id, display_name")
    .eq("source_key", "alert_email")
    .single();

  if (!src) {
    return NextResponse.json({ error: "Source alert_email not found." }, { status: 404 });
  }

  const nowIso = new Date().toISOString();

  if (parsed.data.action === "simulate") {
    await admin
      .from("tender_sources")
      .update({
        is_enabled: true,
        last_health_status: "failed",
        last_run_at: nowIso,
        last_error_message:
          "[SAMPLE TEST] Forwarded Alert Email parser timed out — check mailbox sync.",
      })
      .eq("id", src.id);

    await admin.from("intake_runs").insert({
      source_id: src.id,
      finished_at: nowIso,
      status: "failed",
      received_count: 0,
      matched_count: 0,
      duplicate_count: 0,
      ignored_count: 0,
      failed_count: 1,
      error_summary: "[SAMPLE TEST] Simulated source sync failure for alert verification.",
      triggered_by: auth.profile.userId,
    });

    await admin.from("tender_alerts").insert({
      source_id: src.id,
      alert_type: "source_failed",
      severity: "critical",
      title: `RED ALERT: Source Failed — ${src.display_name}`,
      detail: "[SAMPLE TEST] Simulated source sync failure. Click Clear Test Alert once verified.",
      escalated_to: auth.profile.userId,
      escalated_at: nowIso,
    });

    return NextResponse.json({ ok: true, simulated: true });
  }

  await admin
    .from("tender_sources")
    .update({
      last_health_status: "healthy",
      last_error_message: null,
      updated_at: nowIso,
    })
    .eq("id", src.id);

  await admin
    .from("tender_alerts")
    .update({
      acknowledged_by: auth.profile.userId,
      acknowledged_at: nowIso,
    })
    .eq("alert_type", "source_failed")
    .is("acknowledged_at", null);

  return NextResponse.json({ ok: true, cleared: true });
}
