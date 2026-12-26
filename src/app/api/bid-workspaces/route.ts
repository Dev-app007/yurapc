import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildInitialBidChecklist,
  generateAutoFilledAnnexures,
  scanTechnicalPackForPriceLeaks,
  validateManualPortalHandoff,
  type BidApprovalsState,
  type BidChecklistItem,
  type PacketMode,
} from "@/lib/bid-pack";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
  type CertificateRecord,
  type CompanyComplianceRecord,
  type ProductRecord,
} from "@/lib/vault";

const SaveWorkspaceSchema = z.object({
  action: z.enum(["save", "approve", "manual_handoff"]).default("save"),
  tenderId: z.number().int().positive().nullable().optional(),
  tenderTitle: z.string().optional(),
  portalName: z.string().optional(),
  bidNumber: z.string().optional(),
  buyerName: z.string().optional(),
  packetMode: z.enum(["two_packet", "single_packet"]).default("two_packet"),
  matchedModelCode: z.string().default("YD100-TWR-INTEL"),
  checklist: z.array(z.any()).optional(),
  approvalRole: z.enum(["technical", "finance", "bid_manager"]).optional(),
  submittedByName: z.string().optional(),
  portalReference: z.string().optional(),
});

async function loadVaultAndCatalogue(admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>) {
  const [{ data: companyRow, error: cErr }, { data: certRows, error: certErr }, { data: prodRows, error: pErr }] =
    await Promise.all([
      admin.from("company_compliance_profile").select("*").eq("profile_key", "yurapc_default").maybeSingle(),
      admin.from("certificates").select("*").order("id"),
      admin.from("products").select("*").order("id"),
    ]);

  const missingPhase2 = [cErr, certErr, pErr].some(
    (e) => e && (e.message.includes("schema cache") || e.message.includes("does not exist"))
  );

  const companyProfile: CompanyComplianceRecord =
    !missingPhase2 && companyRow ? (companyRow as CompanyComplianceRecord) : INITIAL_COMPANY_PROFILE;
  const certificates: CertificateRecord[] =
    !missingPhase2 && certRows && certRows.length > 0
      ? (certRows as CertificateRecord[])
      : INITIAL_YURAPC_CERTIFICATES;
  const products: ProductRecord[] =
    !missingPhase2 && prodRows && prodRows.length > 0
      ? (prodRows as ProductRecord[])
      : INITIAL_YURAPC_PRODUCTS;

  return { companyProfile, certificates, products };
}

export async function GET(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const tenderIdParam = searchParams.get("tenderId");
  const tenderId = tenderIdParam ? Number(tenderIdParam) : null;

  const [{ data: tenders, error: tErr }, vaultData] = await Promise.all([
    admin
      .from("tenders")
      .select("id, portal_name, bid_number, title, buyer_name, state_code, stage, closing_at, matched_products, is_sample_data")
      .order("closing_at", { ascending: true })
      .limit(50),
    loadVaultAndCatalogue(admin),
  ]);

  if (tErr) {
    return NextResponse.json({ error: tErr.message }, { status: 500 });
  }

  const targetTender =
    (tenderId ? (tenders ?? []).find((t) => t.id === tenderId) : null) ?? tenders?.[0] ?? null;

  let workspaceRow: Record<string, unknown> | null = null;
  let exportLogs: Array<Record<string, unknown>> = [];
  let matrixRows: Array<{ outcome: string }> = [];
  let needsPhase3Sql = false;

  if (targetTender) {
    const [{ data: ws, error: wsErr }, { data: exps, error: expErr }, { data: mxRows }] =
      await Promise.all([
        admin.from("bid_workspaces").select("*").eq("tender_id", targetTender.id).maybeSingle(),
        admin
          .from("bid_pack_exports")
          .select("*")
          .eq("tender_id", targetTender.id)
          .order("created_at", { ascending: false })
          .limit(10),
        admin
          .from("qualification_matrix_items")
          .select("outcome")
          .eq("tender_id", targetTender.id),
      ]);
    matrixRows = (mxRows ?? []) as Array<{ outcome: string }>;

    needsPhase3Sql = Boolean(
      [wsErr, expErr].some(
        (e) => e && (e.message.includes("schema cache") || e.message.includes("does not exist"))
      )
    );
    if (!needsPhase3Sql) {
      workspaceRow = ws ?? null;
      exportLogs = exps ?? [];
    }
  } else {
    const { error: checkErr } = await admin.from("bid_workspaces").select("id").limit(1);
    needsPhase3Sql = Boolean(
      checkErr &&
        (checkErr.message.includes("schema cache") || checkErr.message.includes("does not exist"))
    );
  }

  const matchedModelCode =
    String(workspaceRow?.matched_model_code ?? "") ||
    (Array.isArray(targetTender?.matched_products) && targetTender.matched_products[0]
      ? String(targetTender.matched_products[0])
      : "YD100-TWR-INTEL");

  const checklist: BidChecklistItem[] = Array.isArray(workspaceRow?.checklist_json)
    ? (workspaceRow.checklist_json as BidChecklistItem[])
    : targetTender
    ? buildInitialBidChecklist({
        portalName: String(targetTender.portal_name),
        bidNumber: String(targetTender.bid_number),
        title: String(targetTender.title),
        matchedModelCode,
      })
    : [];

  const approvals: BidApprovalsState = (workspaceRow?.approvals_json as BidApprovalsState) ?? {
    technicalApprovedBy: null,
    technicalApprovedAt: null,
    financeApprovedBy: null,
    financeApprovedAt: null,
    bidManagerApprovedBy: null,
    bidManagerApprovedAt: null,
  };

  const packetMode: PacketMode =
    workspaceRow?.packet_mode === "single_packet" ? "single_packet" : "two_packet";

  const annexures = targetTender
    ? generateAutoFilledAnnexures({
        portalName: String(targetTender.portal_name),
        bidNumber: String(targetTender.bid_number),
        tenderTitle: String(targetTender.title),
        buyerName: String(targetTender.buyer_name),
        matchedModelCode,
        companyProfile: vaultData.companyProfile,
        certificates: vaultData.certificates,
        products: vaultData.products,
      })
    : [];

  const priceLeakScan = scanTechnicalPackForPriceLeaks({
    packetMode,
    items: checklist,
    annexures: annexures.map((a) => ({ fileName: a.fileName, content: a.content })),
  });

  const verifiedCertCount = vaultData.certificates.filter(
    (c) => c.verification_status === "VERIFIED"
  ).length;

  return NextResponse.json({
    needsPhase3Sql,
    tenders: tenders ?? [],
    products: vaultData.products,
    qualificationSummary: {
      total: matrixRows.length,
      goCount: matrixRows.filter((m) => m.outcome === "GO").length,
      fixCount: matrixRows.filter((m) => m.outcome === "FIX").length,
      nogoCount: matrixRows.filter((m) => m.outcome === "NO_GO").length,
    },
    vaultReadiness: {
      verifiedCertCount,
      totalCertCount: vaultData.certificates.length,
      msmeCategory: vaultData.companyProfile.msme_category,
    },
    workspace: {
      tenderId: targetTender?.id ?? null,
      packetMode,
      matchedModelCode,
      portalSubmissionStatus: String(workspaceRow?.portal_submission_status ?? "PREPARING"),
      checklist,
      approvals,
      lastPackSha256: workspaceRow?.last_pack_sha256 ?? null,
      manualSubmittedByName: workspaceRow?.manual_submitted_by_name ?? null,
      manualSubmittedAt: workspaceRow?.manual_submitted_at ?? null,
      portalAcknowledgementRef: workspaceRow?.portal_acknowledgement_ref ?? null,
    },
    annexures,
    priceLeakScan,
    exportLogs,
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = SaveWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid bid workspace request." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const data = parsed.data;
  const vaultData = await loadVaultAndCatalogue(admin);
  const nowIso = new Date().toISOString();

  if (data.action === "manual_handoff") {
    const check = validateManualPortalHandoff({
      submittedByName: data.submittedByName ?? "",
      portalReference: data.portalReference ?? "",
    });
    if (!check.valid) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
  }

  let existingApprovals: BidApprovalsState = {
    technicalApprovedBy: null,
    technicalApprovedAt: null,
    financeApprovedBy: null,
    financeApprovedAt: null,
    bidManagerApprovedBy: null,
    bidManagerApprovedAt: null,
  };
  let existingChecklist: BidChecklistItem[] = [];
  let needsPhase3Sql = false;

  if (data.tenderId) {
    const { data: existing, error: exErr } = await admin
      .from("bid_workspaces")
      .select("*")
      .eq("tender_id", data.tenderId)
      .maybeSingle();

    if (
      exErr &&
      (exErr.message.includes("schema cache") || exErr.message.includes("does not exist"))
    ) {
      needsPhase3Sql = true;
    } else if (existing) {
      existingApprovals = (existing.approvals_json as BidApprovalsState) ?? existingApprovals;
      existingChecklist = (existing.checklist_json as BidChecklistItem[]) ?? [];
    }
  }

  const checklist =
    Array.isArray(data.checklist) && data.checklist.length > 0
      ? (data.checklist as BidChecklistItem[])
      : existingChecklist.length > 0
      ? existingChecklist
      : buildInitialBidChecklist({
          portalName: data.portalName ?? "GeM",
          bidNumber: data.bidNumber ?? "UNSPECIFIED-BID",
          title: data.tenderTitle ?? "YURAPC Bid Submission",
          matchedModelCode: data.matchedModelCode,
        });

  const nextApprovals = { ...existingApprovals };
  if (data.action === "approve" && data.approvalRole) {
    if (data.approvalRole === "finance" && !["finance", "leadership", "admin"].includes(auth.profile.role)) {
      return NextResponse.json(
        { error: "Finance approval must be signed off by Finance, Leadership, or Admin." },
        { status: 403 }
      );
    }
    if (data.approvalRole === "technical") {
      nextApprovals.technicalApprovedBy = auth.profile.fullName;
      nextApprovals.technicalApprovedAt = nowIso;
    } else if (data.approvalRole === "finance") {
      nextApprovals.financeApprovedBy = auth.profile.fullName;
      nextApprovals.financeApprovedAt = nowIso;
    } else if (data.approvalRole === "bid_manager") {
      nextApprovals.bidManagerApprovedBy = auth.profile.fullName;
      nextApprovals.bidManagerApprovedAt = nowIso;
    }
  }

  const annexures = generateAutoFilledAnnexures({
    portalName: data.portalName ?? "GeM",
    bidNumber: data.bidNumber ?? "UNSPECIFIED-BID",
    tenderTitle: data.tenderTitle ?? "YURAPC Bid Submission",
    buyerName: data.buyerName ?? "Government Buyer",
    matchedModelCode: data.matchedModelCode,
    companyProfile: vaultData.companyProfile,
    certificates: vaultData.certificates,
    products: vaultData.products,
  });

  const scan = scanTechnicalPackForPriceLeaks({
    packetMode: data.packetMode,
    items: checklist,
    annexures: annexures.map((a) => ({ fileName: a.fileName, content: a.content })),
  });

  const nextStatus =
    data.action === "manual_handoff"
      ? "SUBMITTED_MANUALLY"
      : scan.passed && nextApprovals.technicalApprovedBy && nextApprovals.bidManagerApprovedBy
      ? "READY_FOR_PACK"
      : "PREPARING";

  if (!needsPhase3Sql && data.tenderId) {
    const payload: Record<string, unknown> = {
      tender_id: data.tenderId,
      packet_mode: data.packetMode,
      matched_model_code: data.matchedModelCode,
      portal_submission_status: nextStatus,
      checklist_json: checklist,
      approvals_json: nextApprovals,
      last_price_leak_blocked: scan.blocked,
      updated_by: auth.profile.userId,
      updated_at: nowIso,
    };
    if (data.action === "manual_handoff") {
      payload.manual_submitted_by_name = data.submittedByName?.trim();
      payload.manual_submitted_at = nowIso;
      payload.portal_acknowledgement_ref = data.portalReference?.trim();
    }

    const { error: upsertErr } = await admin
      .from("bid_workspaces")
      .upsert(payload, { onConflict: "tender_id" });

    if (
      upsertErr &&
      (upsertErr.message.includes("schema cache") || upsertErr.message.includes("does not exist"))
    ) {
      needsPhase3Sql = true;
    } else if (upsertErr) {
      return NextResponse.json({ error: upsertErr.message }, { status: 500 });
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action:
      data.action === "manual_handoff"
        ? "BID_PORTAL_MANUAL_SUBMITTED"
        : data.action === "approve"
        ? `BID_APPROVAL_${(data.approvalRole ?? "").toUpperCase()}`
        : "BID_WORKSPACE_SAVED",
    entity_type: "bid_workspaces",
    entity_id: data.tenderId ? `tender:${data.tenderId}` : "preview",
    summary:
      data.action === "manual_handoff"
        ? `Recorded manual portal submission by ${data.submittedByName} (Ref: ${data.portalReference}).`
        : data.action === "approve"
        ? `Signed ${data.approvalRole} approval for Bid Pack.`
        : `Updated Bid Prep checklist (${checklist.length} items, leakBlocked=${scan.blocked}).`,
  });

  return NextResponse.json({
    ok: true,
    needsPhase3Sql,
    workspace: {
      tenderId: data.tenderId ?? null,
      packetMode: data.packetMode,
      matchedModelCode: data.matchedModelCode,
      portalSubmissionStatus: nextStatus,
      checklist,
      approvals: nextApprovals,
      manualSubmittedByName: data.action === "manual_handoff" ? data.submittedByName?.trim() : null,
      manualSubmittedAt: data.action === "manual_handoff" ? nowIso : null,
      portalAcknowledgementRef: data.action === "manual_handoff" ? data.portalReference?.trim() : null,
    },
    annexures,
    priceLeakScan: scan,
  });
}
