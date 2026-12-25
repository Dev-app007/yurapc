import { NextResponse } from "next/server";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface LiveBlockedItem {
  id: string;
  title: string;
  statusLabel: string;
  detail: string;
  href: string;
}

export async function GET() {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const [
    { data: alerts, error: aErr },
    { data: closingSoon },
    { data: failedSources },
    { data: unverifiedCerts },
    { data: fixMatrixRows },
    { data: openClarifications },
  ] = await Promise.all([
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
    admin
      .from("certificates")
      .select("cert_code, cert_name, verification_status")
      .neq("verification_status", "VERIFIED")
      .limit(12),
    admin
      .from("qualification_matrix_items")
      .select("id, tender_id, clause_title, outcome, outcome_reason")
      .in("outcome", ["FIX", "NO_GO"])
      .order("updated_at", { ascending: false })
      .limit(6),
    admin
      .from("buyer_clarifications")
      .select("id, question_summary, urgency, response_due_at")
      .eq("status", "OPEN")
      .order("response_due_at", { ascending: true })
      .limit(4),
  ]);

  if (aErr) {
    return NextResponse.json({ error: aErr.message }, { status: 500 });
  }

  const blockedItems: LiveBlockedItem[] = [];
  if (Array.isArray(unverifiedCerts) && unverifiedCerts.length > 0) {
    blockedItems.push({
      id: "vault-unverified",
      title: `${unverifiedCerts.length} Vault Certificate(s) UNVERIFIED or Expired`,
      statusLabel: "FIX — Vault Proof Needed",
      detail: `${unverifiedCerts
        .slice(0, 4)
        .map((c) => c.cert_name)
        .join(", ")}${unverifiedCerts.length > 4 ? "..." : ""}`,
      href: "/workspace/catalogue-vault",
    });
  }

  if (Array.isArray(fixMatrixRows)) {
    for (const row of fixMatrixRows.slice(0, 3)) {
      blockedItems.push({
        id: `matrix-${row.id}`,
        title: row.clause_title,
        statusLabel: `${row.outcome} Required`,
        detail: row.outcome_reason,
        href: "/workspace/qualification",
      });
    }
  }

  if (Array.isArray(openClarifications)) {
    for (const clr of openClarifications.slice(0, 2)) {
      blockedItems.push({
        id: `clr-${clr.id}`,
        title: `Clarification (${clr.urgency.toUpperCase()}): ${clr.question_summary}`,
        statusLabel: "Urgent Buyer Reply",
        detail: `Due ${clr.response_due_at}`,
        href: "/workspace/qualification",
      });
    }
  }

  const unacknowledgedCount = (alerts ?? []).filter((a) => !a.acknowledged_at).length;

  return NextResponse.json({
    alerts: alerts ?? [],
    unacknowledgedCount,
    closingSoon: closingSoon ?? [],
    failedSources: failedSources ?? [],
    blockedItems,
  });
}
