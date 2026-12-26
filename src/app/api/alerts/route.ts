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

  const nowIso = new Date().toISOString();
  const plus30DaysIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const [
    { data: alerts, error: aErr },
    { data: closingSoon },
    { data: failedSources },
    { data: unverifiedCerts },
    { data: expiringCerts },
    { data: companyRow },
    { data: fixMatrixRows },
    { data: openClarifications },
    { data: expiringEpbgs },
    { data: pendingMafDeals },
    { count: marketResultsCount },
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
      .from("certificates")
      .select("cert_code, cert_name, expires_at")
      .eq("verification_status", "VERIFIED")
      .not("expires_at", "is", null)
      .lte("expires_at", plus30DaysIso)
      .limit(10),
    admin
      .from("company_compliance_profile")
      .select("msme_category")
      .eq("profile_key", "yurapc_default")
      .maybeSingle(),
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
    admin
      .from("post_award_contracts")
      .select("id, contract_ref, buyer_name, epbg_expires_at")
      .eq("epbg_status", "SUBMITTED")
      .not("epbg_expires_at", "is", null)
      .lte("epbg_expires_at", plus30DaysIso)
      .gte("epbg_expires_at", nowIso)
      .limit(5),
    admin
      .from("si_deal_registrations")
      .select("id, portal_name, bid_number, buyer_name, model_code, maf_sla_due_at")
      .eq("deal_status", "MAF_REQUESTED")
      .order("maf_sla_due_at", { ascending: true, nullsFirst: false })
      .limit(5),
    admin.from("published_bid_results").select("id", { count: "exact", head: true }),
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

  if (Array.isArray(expiringCerts) && expiringCerts.length > 0) {
    blockedItems.push({
      id: "vault-expiring",
      title: `${expiringCerts.length} Verified Certificate(s) Expiring Within 30 Days`,
      statusLabel: "Renewal Warning",
      detail: expiringCerts.map((c) => `${c.cert_name} (${String(c.expires_at).slice(0, 10)})`).join(", "),
      href: "/workspace/catalogue-vault",
    });
  }

  if (companyRow?.msme_category === "UNCONFIRMED") {
    blockedItems.push({
      id: "msme-unconfirmed",
      title: "MSME Category is UNCONFIRMED",
      statusLabel: "FIX — Udyam Check",
      detail: "Confirm Micro / Small / Medium status in Vault so MSE preference & EMD waivers evaluate accurately.",
      href: "/workspace/catalogue-vault",
    });
  }

  if (Array.isArray(expiringEpbgs) && expiringEpbgs.length > 0) {
    for (const ep of expiringEpbgs) {
      blockedItems.push({
        id: `epbg-${ep.id}`,
        title: `ePBG Renewal/Release Due: ${ep.contract_ref}`,
        statusLabel: "ePBG < 30 Days",
        detail: `${ep.buyer_name} — expires ${String(ep.epbg_expires_at).slice(0, 10)}`,
        href: "/workspace/post-award",
      });
    }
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

  if (Array.isArray(pendingMafDeals) && pendingMafDeals.length > 0) {
    for (const deal of pendingMafDeals) {
      const dueStr = deal.maf_sla_due_at ? String(deal.maf_sla_due_at).slice(0, 10) : "SLA Unset";
      blockedItems.push({
        id: `maf-${deal.id}`,
        title: `Partner MAF Pending: ${deal.bid_number} (${deal.model_code})`,
        statusLabel: "MAF SLA Action",
        detail: `${deal.buyer_name} (${deal.portal_name}) — due ${dueStr}`,
        href: "/workspace/partner-portal",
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
    marketResultsCount: marketResultsCount ?? 0,
  });
}
