import { NextResponse } from "next/server";
import { evaluateDeadlineAlerts, filterNewDeadlineAlerts } from "@/lib/alerts";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST() {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const now = new Date();
  const [{ data: tenders }, { data: existingAlerts }, { data: failedSources }, { data: escalationTarget }] =
    await Promise.all([
      admin
        .from("tenders")
        .select("id, portal_name, bid_number, title, stage, closing_at, owner_id")
        .not("stage", "in", '("Won","Lost","Skipped")'),
      admin
        .from("tender_alerts")
        .select("tender_id, source_id, alert_type, acknowledged_at"),
      admin
        .from("tender_sources")
        .select("id, source_key, display_name, last_error_message")
        .eq("is_enabled", true)
        .eq("last_health_status", "failed"),
      admin
        .from("user_profiles")
        .select("id")
        .in("role", ["leadership", "bid_manager", "admin"])
        .eq("is_active", true)
        .limit(1)
        .maybeSingle(),
    ]);

  const planned = evaluateDeadlineAlerts(tenders ?? [], now);
  const toInsert = filterNewDeadlineAlerts(planned, existingAlerts ?? []);

  let createdDeadlineAlerts = 0;
  if (toInsert.length > 0) {
    const rows = toInsert.map((item) => ({
      tender_id: item.tender_id,
      alert_type: item.alert_type,
      severity: item.severity,
      title: item.title,
      detail: item.detail,
      due_at: item.due_at,
      assigned_to: auth.profile.userId,
      escalated_to: item.escalate ? escalationTarget?.id ?? auth.profile.userId : null,
      escalated_at: item.escalate ? now.toISOString() : null,
    }));
    const { error } = await admin.from("tender_alerts").insert(rows);
    if (!error) {
      createdDeadlineAlerts = rows.length;
    }
  }

  let createdSourceAlerts = 0;
  const openFailedSourceIds = new Set(
    (existingAlerts ?? [])
      .filter((a) => a.alert_type === "source_failed" && !a.acknowledged_at && a.source_id)
      .map((a) => a.source_id)
  );

  for (const src of failedSources ?? []) {
    if (openFailedSourceIds.has(src.id)) continue;
    const { error } = await admin.from("tender_alerts").insert({
      source_id: src.id,
      alert_type: "source_failed",
      severity: "critical",
      title: `RED ALERT: Source Failed — ${src.display_name}`,
      detail:
        src.last_error_message ||
        "Source sync failed. Inspect Daily Intake Health Report immediately.",
      assigned_to: auth.profile.userId,
      escalated_to: escalationTarget?.id ?? auth.profile.userId,
      escalated_at: now.toISOString(),
    });
    if (!error) {
      createdSourceAlerts += 1;
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "ALERTS_SYNC_RUN",
    entity_type: "tender_alerts",
    entity_id: "deadline_and_source_sweep",
    summary: `Checked active tenders (7d/3d/24h IST) and sources: generated ${createdDeadlineAlerts} deadline alert(s) and ${createdSourceAlerts} source failure alert(s).`,
  });

  return NextResponse.json({
    ok: true,
    createdDeadlineAlerts,
    createdSourceAlerts,
    evaluatedOpenTenders: (tenders ?? []).length,
  });
}
