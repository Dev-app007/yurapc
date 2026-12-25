import { NextResponse } from "next/server";
import { z } from "zod";
import { parseInrAmount } from "@/lib/ingestion";
import {
  INITIAL_SAMPLE_PUBLISHED_RESULTS,
  aggregateRivalProfiles,
  computeGapToL1Percent,
  parsePublishedResultsCsv,
  type PublishedResultRecord,
} from "@/lib/rivals";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const SingleResultSchema = z.object({
  mode: z.enum(["single", "csv"]).default("single"),
  csvText: z.string().optional(),
  portalName: z.string().optional(),
  bidNumber: z.string().optional(),
  tenderTitle: z.string().optional(),
  buyerName: z.string().optional(),
  stateCode: z.string().optional(),
  modelFamily: z.string().optional(),
  bidderName: z.string().optional(),
  technicalQualified: z.boolean().optional(),
  rankPosition: z.number().int().positive().nullable().optional(),
  unitPriceInr: z.union([z.number(), z.string()]).nullable().optional(),
  l1PriceInr: z.union([z.number(), z.string()]).nullable().optional(),
  wonContract: z.boolean().optional(),
  rejectionReason: z.string().optional(),
  resultDate: z.string().optional(),
});

function inferRuleProposalFromRejection(reason: string): {
  category:
    | "certification"
    | "msme"
    | "mii"
    | "turnover"
    | "experience"
    | "oem_auth"
    | "delivery"
    | "emd"
    | "restrictive";
  ruleKey: string;
} {
  const lower = reason.toLowerCase();
  if (/(bis|iso|ce|rohs|ul|bee|cert|registration|expired)/i.test(lower)) {
    return { category: "certification", ruleKey: "rule_certificates_verified" };
  }
  if (/(mii|make in india|local content|udin)/i.test(lower)) {
    return { category: "mii", ruleKey: "rule_mii_local_content" };
  }
  if (/(msme|udyam|mse)/i.test(lower)) {
    return { category: "msme", ruleKey: "rule_msme_preference" };
  }
  if (/(turnover|balance sheet|ca certificate)/i.test(lower)) {
    return { category: "turnover", ruleKey: "rule_annual_turnover" };
  }
  if (/(maf|oem author)/i.test(lower)) {
    return { category: "oem_auth", ruleKey: "rule_oem_authorisation" };
  }
  if (/(emd|earnest)/i.test(lower)) {
    return { category: "emd", ruleKey: "rule_emd_exemption" };
  }
  return { category: "experience", ruleKey: "rule_past_performance" };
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

  const { data: rows, error } = await admin
    .from("published_bid_results")
    .select("*")
    .order("result_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(250);

  const needsPhase4Sql = Boolean(
    error && (error.message.includes("schema cache") || error.message.includes("does not exist"))
  );

  if (error && !needsPhase4Sql) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const results: PublishedResultRecord[] =
    !needsPhase4Sql && rows && rows.length > 0
      ? (rows as PublishedResultRecord[])
      : INITIAL_SAMPLE_PUBLISHED_RESULTS;

  return NextResponse.json({
    needsPhase4Sql,
    results,
    rivalProfiles: aggregateRivalProfiles(results),
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = SingleResultSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid published result payload." }, { status: 400 });
  }

  const data = parsed.data;
  let rowsToInsert: Array<Omit<PublishedResultRecord, "id">> = [];
  let parseErrors: Array<{ rowNumber: number; reason: string }> = [];

  if (data.mode === "csv") {
    const csvRes = parsePublishedResultsCsv(data.csvText ?? "");
    rowsToInsert = csvRes.validRows;
    parseErrors = csvRes.errors;
    if (rowsToInsert.length === 0) {
      return NextResponse.json(
        { error: parseErrors[0]?.reason ?? "No valid rows found in CSV.", errors: parseErrors },
        { status: 400 }
      );
    }
  } else {
    const portalName = (data.portalName ?? "").trim();
    const bidNumber = (data.bidNumber ?? "").trim();
    const bidderName = (data.bidderName ?? "").trim();
    if (!portalName || !bidNumber || !bidderName) {
      return NextResponse.json(
        { error: "Portal, Bid Number, and Bidder Name are required." },
        { status: 400 }
      );
    }

    const unitPrice =
      typeof data.unitPriceInr === "number"
        ? data.unitPriceInr
        : parseInrAmount(String(data.unitPriceInr ?? ""));
    const l1Price =
      typeof data.l1PriceInr === "number"
        ? data.l1PriceInr
        : parseInrAmount(String(data.l1PriceInr ?? ""));
    const title = (data.tenderTitle ?? "").trim() || `${portalName} ${bidNumber}`;
    const isSample =
      title.includes("[SAMPLE DATA]") ||
      bidderName.includes("[SAMPLE DATA]") ||
      bidNumber.toUpperCase().startsWith("SAMPLE-");

    rowsToInsert = [
      {
        portal_name: portalName,
        bid_number: bidNumber,
        tender_title: title,
        buyer_name: (data.buyerName ?? "").trim() || "Government Buyer",
        state_code: data.stateCode ? data.stateCode.trim().toUpperCase() : null,
        model_family: data.modelFamily?.trim() || null,
        bidder_name: bidderName,
        technical_qualified: Boolean(data.technicalQualified ?? true),
        rank_position: data.rankPosition ?? null,
        unit_price_incl_gst_inr: unitPrice,
        l1_unit_price_incl_gst_inr: l1Price,
        gap_to_l1_percent: computeGapToL1Percent(unitPrice, l1Price),
        won_contract: Boolean(data.wonContract ?? (data.rankPosition === 1)),
        rejection_reason: data.rejectionReason?.trim() || null,
        result_date: data.resultDate?.trim() || null,
        is_sample_data: isSample,
      },
    ];
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: inserted, error: insErr } = await admin
    .from("published_bid_results")
    .upsert(
      rowsToInsert.map((r) => ({ ...r, created_by: auth.profile.userId })),
      { onConflict: "portal_name,bid_number,bidder_name" }
    )
    .select("*");

  const needsPhase4Sql = Boolean(
    insErr && (insErr.message.includes("schema cache") || insErr.message.includes("does not exist"))
  );

  if (insErr && !needsPhase4Sql) {
    return NextResponse.json({ error: insErr.message }, { status: 500 });
  }

  // Flag any technical rejections into `rejection_library` as `PENDING_REVIEW` (never auto-edit rules!)
  if (!needsPhase4Sql && inserted && inserted.length > 0) {
    const rejectionsToPropose = inserted
      .filter((r) => !r.technical_qualified && r.rejection_reason)
      .map((r) => {
        const inferred = inferRuleProposalFromRejection(String(r.rejection_reason));
        return {
          result_id: r.id,
          portal_name: r.portal_name,
          bid_number: r.bid_number,
          bidder_name: r.bidder_name,
          rule_category: inferred.category,
          rejection_reason: r.rejection_reason,
          proposed_rule_key: inferred.ruleKey,
          proposed_rule_patch: {
            note: `Review from ${r.portal_name} ${r.bid_number} disqualification`,
          },
          approval_status: "PENDING_REVIEW",
          is_sample_data: r.is_sample_data,
        };
      });

    if (rejectionsToPropose.length > 0) {
      await admin.from("rejection_library").insert(rejectionsToPropose);
    }
  }

  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action: "PUBLISHED_RESULTS_IMPORTED",
    entity_type: "published_bid_results",
    entity_id: data.mode,
    summary: `Imported ${rowsToInsert.length} published bid result row(s) (${parseErrors.length} CSV error(s) skipped).`,
  });

  return NextResponse.json({
    ok: true,
    needsPhase4Sql,
    importedCount: rowsToInsert.length,
    parseErrors,
    insertedRows: needsPhase4Sql
      ? rowsToInsert.map((r, idx) => ({ id: -(Date.now() + idx), ...r }))
      : (inserted ?? []),
  });
}
