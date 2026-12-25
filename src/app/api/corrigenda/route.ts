import { NextResponse } from "next/server";
import { z } from "zod";
import { computeCorrigendumDiff, type TenderSnapshot } from "@/lib/corrigenda";
import { parseInrAmount, parseIstDateTimeToIso } from "@/lib/ingestion";
import { evaluateTenderMatch } from "@/lib/matching";
import { loadMatchingProfile } from "@/lib/matching-store";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CreateCorrigendumSchema = z.object({
  tenderId: z.number().int().positive(),
  corrigendumNumber: z.string().min(1),
  summary: z.string().min(3),
  newClosingIst: z.string().optional(),
  newEstimatedValue: z.string().optional(),
  newEmdAmount: z.string().optional(),
  newTitle: z.string().optional(),
  newCategory: z.string().optional(),
  newStateCode: z.string().optional(),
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

  const { data, error } = await admin
    .from("tender_corrigenda")
    .select(
      "id, tender_id, corrigendum_number, issued_at, summary, before_snapshot, after_snapshot, changed_fields, reviewed_at, tenders(portal_name, bid_number, title)"
    )
    .order("issued_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ corrigenda: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = CreateCorrigendumSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Tender, corrigendum number, and summary are required." },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: tender, error: tenderErr } = await admin
    .from("tenders")
    .select("*")
    .eq("id", parsed.data.tenderId)
    .maybeSingle();

  if (tenderErr || !tender) {
    return NextResponse.json({ error: "Target tender not found." }, { status: 404 });
  }

  const beforeSnapshot: TenderSnapshot = {
    title: tender.title,
    buyer_name: tender.buyer_name,
    department_name: tender.department_name,
    state_code: tender.state_code,
    category: tender.category,
    estimated_value_inr:
      tender.estimated_value_inr !== null ? Number(tender.estimated_value_inr) : null,
    emd_amount_inr: tender.emd_amount_inr !== null ? Number(tender.emd_amount_inr) : null,
    closing_at: tender.closing_at,
  };

  let nextClosing = beforeSnapshot.closing_at;
  if (parsed.data.newClosingIst?.trim()) {
    const parsedClosing = parseIstDateTimeToIso(parsed.data.newClosingIst.trim());
    if (!parsedClosing) {
      return NextResponse.json(
        { error: "New IST closing date could not be parsed (use YYYY-MM-DD HH:mm or DD-MM-YYYY HH:mm)." },
        { status: 400 }
      );
    }
    nextClosing = parsedClosing;
  }

  const parsedValue = parsed.data.newEstimatedValue?.trim()
    ? parseInrAmount(parsed.data.newEstimatedValue)
    : beforeSnapshot.estimated_value_inr;
  const parsedEmd = parsed.data.newEmdAmount?.trim()
    ? parseInrAmount(parsed.data.newEmdAmount)
    : beforeSnapshot.emd_amount_inr;

  const afterSnapshot: TenderSnapshot = {
    title: parsed.data.newTitle?.trim() || beforeSnapshot.title,
    buyer_name: beforeSnapshot.buyer_name,
    department_name: beforeSnapshot.department_name,
    state_code: parsed.data.newStateCode?.trim().toUpperCase() || beforeSnapshot.state_code,
    category: parsed.data.newCategory?.trim() || beforeSnapshot.category,
    estimated_value_inr: parsedValue,
    emd_amount_inr: parsedEmd,
    closing_at: nextClosing,
  };

  const { changedFields, diffs } = computeCorrigendumDiff(beforeSnapshot, afterSnapshot);
  if (changedFields.length === 0) {
    return NextResponse.json(
      { error: "No field values changed compared to the current tender snapshot." },
      { status: 400 }
    );
  }

  const { data: insertedCorr, error: corrErr } = await admin
    .from("tender_corrigenda")
    .insert({
      tender_id: tender.id,
      corrigendum_number: parsed.data.corrigendumNumber.trim(),
      summary: parsed.data.summary.trim(),
      before_snapshot: beforeSnapshot,
      after_snapshot: afterSnapshot,
      changed_fields: changedFields,
    })
    .select("*")
    .single();

  if (corrErr) {
    return NextResponse.json({ error: corrErr.message }, { status: 400 });
  }

  const matchingProfile = await loadMatchingProfile(admin);
  const reEvaluated = evaluateTenderMatch(
    {
      title: afterSnapshot.title,
      category: afterSnapshot.category,
      stateCode: afterSnapshot.state_code,
      buyerName: afterSnapshot.buyer_name,
      departmentName: afterSnapshot.department_name,
    },
    matchingProfile
  );

  await admin
    .from("tenders")
    .update({
      title: afterSnapshot.title,
      category: afterSnapshot.category,
      state_code: afterSnapshot.state_code,
      estimated_value_inr: afterSnapshot.estimated_value_inr,
      emd_amount_inr: afterSnapshot.emd_amount_inr,
      closing_at: afterSnapshot.closing_at,
      match_status: reEvaluated.matchStatus,
      match_score: reEvaluated.matchScore,
      match_reasons: reEvaluated.reasons,
      matched_products: reEvaluated.matchedProducts,
      corrigendum_count: Number(tender.corrigendum_count ?? 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("id", tender.id);

  await admin.from("tender_alerts").insert({
    tender_id: tender.id,
    alert_type: "corrigendum",
    severity: "warning",
    title: `Corrigendum ${parsed.data.corrigendumNumber.trim()} on ${tender.bid_number}`,
    detail: `${parsed.data.summary.trim()} (Changed: ${changedFields.join(", ")})`,
    due_at: afterSnapshot.closing_at,
  });

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "CORRIGENDUM_RECORDED",
    entity_type: "tender_corrigenda",
    entity_id: String(insertedCorr.id),
    summary: `Recorded corrigendum ${parsed.data.corrigendumNumber.trim()} on ${tender.portal_name} ${tender.bid_number} (${changedFields.join(", ")}).`,
    before_data: beforeSnapshot,
    after_data: afterSnapshot,
  });

  return NextResponse.json({ corrigendum: insertedCorr, diffs });
}
