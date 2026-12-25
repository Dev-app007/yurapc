import { NextResponse } from "next/server";
import { parseIstDateTimeToIso } from "@/lib/ingestion";
import {
  filterAndSanitizeDealsForCaller,
  generatePartnerMafDocument,
  validatePartnerDealSubmission,
  type SiDealRegistrationRecord,
  type SiPartnerRecord,
} from "@/lib/partner-portal";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { INITIAL_YURAPC_PRODUCTS } from "@/lib/vault";

const ALLOWED_PARTNER_PORTAL_ROLES = [
  "admin",
  "leadership",
  "bid_manager",
  "bid_executive",
  "product_presales",
  "si_partner",
] as const;

async function resolveCallerPartnerId(params: {
  admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>;
  userId: string;
  devDirectAccess: boolean;
  needsPhase3Sql: boolean;
}): Promise<number | null> {
  if (params.needsPhase3Sql) {
    return params.devDirectAccess ? 1 : null;
  }

  const { data: mapping } = await params.admin
    .from("partner_users")
    .select("partner_id")
    .eq("user_id", params.userId)
    .limit(1)
    .maybeSingle();

  if (mapping?.partner_id) {
    return Number(mapping.partner_id);
  }

  if (params.devDirectAccess) {
    const { data: firstPartner } = await params.admin
      .from("si_partners")
      .select("id")
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    return firstPartner?.id ? Number(firstPartner.id) : 1;
  }

  return null;
}

export async function GET() {
  const auth = await requireRole([...ALLOWED_PARTNER_PORTAL_ROLES]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: partnerRows, error: pErr } = await admin
    .from("si_partners")
    .select("*")
    .order("id");

  const { data: rawDeals, error: dErr } = await admin
    .from("si_deal_registrations")
    .select("*")
    .order("closing_at", { ascending: true });

  const needsPhase3Sql = Boolean(
    [pErr, dErr].some(
      (e) => e && (e.message.includes("schema cache") || e.message.includes("does not exist"))
    )
  );

  const callerRole = auth.profile.role;
  const callerPartnerId =
    callerRole === "si_partner"
      ? await resolveCallerPartnerId({
          admin,
          userId: auth.profile.userId,
          devDirectAccess: auth.profile.devDirectAccess,
          needsPhase3Sql,
        })
      : null;

  const partnersList: SiPartnerRecord[] =
    !needsPhase3Sql && partnerRows ? (partnerRows as SiPartnerRecord[]) : [];

  const partnerMap = new Map(partnersList.map((p) => [p.id, p.company_name]));

  const baseDeals: SiDealRegistrationRecord[] = needsPhase3Sql
    ? []
    : (rawDeals ?? []).map((row) => ({
        id: Number(row.id),
        partner_id: Number(row.partner_id),
        partner_name: partnerMap.get(Number(row.partner_id)) ?? `Partner #${row.partner_id}`,
        portal_name: String(row.portal_name),
        bid_number: String(row.bid_number),
        tender_title: String(row.tender_title),
        buyer_name: String(row.buyer_name),
        state_code: row.state_code ? String(row.state_code) : null,
        model_code: String(row.model_code),
        quantity: Number(row.quantity),
        closing_at: String(row.closing_at),
        deal_status: row.deal_status as SiDealRegistrationRecord["deal_status"],
        maf_sla_due_at: row.maf_sla_due_at ? String(row.maf_sla_due_at) : null,
        maf_document_text: row.maf_document_text ? String(row.maf_document_text) : null,
        internal_reviewer_notes: row.internal_reviewer_notes
          ? String(row.internal_reviewer_notes)
          : null,
        is_sample_data: Boolean(row.is_sample_data),
        created_at: row.created_at ? String(row.created_at) : undefined,
      }));

  // Defense-in-depth strict Rule #5 isolation
  const scopedDeals = filterAndSanitizeDealsForCaller({
    deals: baseDeals,
    callerRole,
    callerPartnerId,
  });

  // Never send other partners' company directory to an external SI Partner
  const visiblePartners =
    callerRole === "si_partner"
      ? partnersList.filter((p) => p.id === callerPartnerId)
      : partnersList;

  return NextResponse.json({
    needsPhase3Sql,
    callerRole,
    scopedPartnerId: callerPartnerId,
    partners: visiblePartners,
    deals: scopedDeals,
    models: INITIAL_YURAPC_PRODUCTS.map((p) => ({
      model_code: p.model_code,
      family_name: p.family_name,
    })),
  });
}

export async function POST(request: Request) {
  const auth = await requireRole([...ALLOWED_PARTNER_PORTAL_ROLES]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid request JSON." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const action = String(body.action ?? "register_deal");

  if (action === "create_partner") {
    if (!["admin", "bid_manager", "leadership"].includes(auth.profile.role)) {
      return NextResponse.json(
        { error: "Access Blocked: Only YURAPC Admin, Bid Manager, or Leadership can onboard SI Partners." },
        { status: 403 }
      );
    }
    const companyName = String(body.companyName ?? "").trim();
    const gstin = String(body.gstin ?? "").trim().toUpperCase() || null;
    const city = String(body.city ?? "").trim() || null;
    const stateCode = String(body.stateCode ?? "").trim().toUpperCase() || null;
    if (companyName.length < 3) {
      return NextResponse.json(
        { error: "SI Partner company name is required (at least 3 characters)." },
        { status: 400 }
      );
    }
    const { data: createdPartner, error: pErr } = await admin
      .from("si_partners")
      .insert({
        company_name: companyName,
        gstin,
        city,
        state_code: stateCode,
        status: "active",
      })
      .select("*")
      .single();

    if (pErr) {
      return NextResponse.json({ error: pErr.message }, { status: 400 });
    }
    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "SI_PARTNER_ONBOARDED",
      entity_type: "si_partners",
      entity_id: String(createdPartner.id),
      summary: `Onboarded SI Partner "${companyName}" (${stateCode ?? "IN"}).`,
    });
    return NextResponse.json({ ok: true, partner: createdPartner });
  }

  if (action === "review_maf") {
    if (!["admin", "bid_manager", "leadership"].includes(auth.profile.role)) {
      return NextResponse.json(
        { error: "Access Blocked: Only YURAPC Admin, Bid Manager, or Leadership can approve/decline MAFs." },
        { status: 403 }
      );
    }

    const dealId = Number(body.dealId);
    const decision = body.decision === "MAF_APPROVED" ? "MAF_APPROVED" : "DECLINED";
    const reviewerNotes = String(body.reviewerNotes ?? "").trim();

    if (!Number.isFinite(dealId) || dealId <= 0) {
      return NextResponse.json({ error: "Valid dealId is required." }, { status: 400 });
    }

    const { data: dealRow, error: fetchErr } = await admin
      .from("si_deal_registrations")
      .select("*")
      .eq("id", dealId)
      .maybeSingle();

    if (fetchErr || !dealRow) {
      return NextResponse.json(
        { error: fetchErr?.message || "Partner deal registration not found." },
        { status: fetchErr ? 500 : 404 }
      );
    }

    const { data: partnerRow } = await admin
      .from("si_partners")
      .select("company_name")
      .eq("id", dealRow.partner_id)
      .maybeSingle();

    const mafText =
      decision === "MAF_APPROVED"
        ? generatePartnerMafDocument({
            partnerCompanyName: String(partnerRow?.company_name ?? `SI Partner #${dealRow.partner_id}`),
            portalName: String(dealRow.portal_name),
            bidNumber: String(dealRow.bid_number),
            tenderTitle: String(dealRow.tender_title),
            buyerName: String(dealRow.buyer_name),
            modelCode: String(dealRow.model_code),
            quantity: Number(dealRow.quantity),
          })
        : null;

    const { data: updated, error: updErr } = await admin
      .from("si_deal_registrations")
      .update({
        deal_status: decision,
        maf_document_text: mafText,
        internal_reviewer_notes: reviewerNotes || null,
        reviewed_by: auth.profile.userId,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", dealId)
      .select("*")
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: `PARTNER_${decision}`,
      entity_type: "si_deal_registrations",
      entity_id: String(dealId),
      summary: `${decision === "MAF_APPROVED" ? "Approved & issued MAF" : "Declined MAF"} for partner #${dealRow.partner_id} (${dealRow.portal_name} ${dealRow.bid_number}).`,
    });

    return NextResponse.json({ ok: true, deal: updated });
  }

  // Action = "register_deal"
  const ruleCheck = validatePartnerDealSubmission(body);
  if (!ruleCheck.valid) {
    return NextResponse.json({ error: ruleCheck.error }, { status: 400 });
  }

  const portalName = String(body.portalName ?? "").trim();
  const bidNumber = String(body.bidNumber ?? "").trim();
  const tenderTitle = String(body.tenderTitle ?? "").trim();
  const buyerName = String(body.buyerName ?? "").trim();
  const stateCode = String(body.stateCode ?? "").trim().toUpperCase() || null;
  const modelCode = String(body.modelCode ?? "YD100-TWR-INTEL").trim();
  const quantity = Number(body.quantity);
  const requestMaf = Boolean(body.requestMaf ?? true);
  const closingIso = parseIstDateTimeToIso(String(body.closingAt ?? ""));

  if (!portalName || !bidNumber || !tenderTitle || !buyerName || !closingIso) {
    return NextResponse.json(
      { error: "Portal, Bid Number, Title, Buyer Name, and valid IST Closing Date are required." },
      { status: 400 }
    );
  }

  const { error: schemaCheckErr } = await admin
    .from("si_deal_registrations")
    .select("id")
    .limit(1);
  const needsPhase3Sql = Boolean(
    schemaCheckErr &&
      (schemaCheckErr.message.includes("schema cache") ||
        schemaCheckErr.message.includes("does not exist"))
  );

  // Enforce partner scoping: an si_partner can NEVER spoof another partner's ID
  let targetPartnerId: number | null = null;
  if (auth.profile.role === "si_partner") {
    targetPartnerId = await resolveCallerPartnerId({
      admin,
      userId: auth.profile.userId,
      devDirectAccess: auth.profile.devDirectAccess,
      needsPhase3Sql,
    });
    if (!targetPartnerId) {
      return NextResponse.json(
        { error: "Your user account is not mapped to an active SI Partner record." },
        { status: 403 }
      );
    }
  } else {
    const requestedPid = Number(body.partnerId);
    targetPartnerId = Number.isFinite(requestedPid) && requestedPid > 0 ? requestedPid : 1;
  }

  const closeMs = new Date(closingIso).getTime();
  const slaMs = Math.min(closeMs - 24 * 3600 * 1000, Date.now() + 24 * 3600 * 1000);
  const mafSlaIso = new Date(Math.max(Date.now() + 3600 * 1000, slaMs)).toISOString();
  const isSample =
    tenderTitle.includes("[SAMPLE DATA]") || bidNumber.toUpperCase().startsWith("SAMPLE-");

  if (needsPhase3Sql) {
    return NextResponse.json(
      { error: "Complete the Supabase SQL setup on Admin before registering SI deals." },
      { status: 400 }
    );
  }
  if (!targetPartnerId || targetPartnerId <= 0) {
    return NextResponse.json(
      { error: "Please onboard and select an active SI Partner first." },
      { status: 400 }
    );
  }

  const { data: inserted, error: insErr } = await admin
    .from("si_deal_registrations")
    .insert({
      partner_id: targetPartnerId,
      created_by: auth.profile.userId,
      portal_name: portalName,
      bid_number: bidNumber,
      tender_title: tenderTitle,
      buyer_name: buyerName,
      state_code: stateCode,
      model_code: modelCode,
      quantity,
      closing_at: closingIso,
      deal_status: requestMaf ? "MAF_REQUESTED" : "REGISTERED",
      maf_sla_due_at: requestMaf ? mafSlaIso : null,
      is_sample_data: isSample,
    })
    .select("*")
    .single();

  if (insErr) {
    return NextResponse.json({ error: insErr.message }, { status: 400 });
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "PARTNER_DEAL_REGISTERED",
    entity_type: "si_deal_registrations",
    entity_id: String(inserted.id),
    summary: `Registered SI deal for Partner #${targetPartnerId}: ${portalName} ${bidNumber} (${modelCode} x ${quantity}).`,
  });

  return NextResponse.json({
    ok: true,
    needsPhase3Sql: false,
    savedToDatabase: true,
    deal: inserted,
  });
}
