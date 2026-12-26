import { NextResponse } from "next/server";
import { z } from "zod";
import {
  EMPTY_PRICING_SHEET,
  computePricingBreakdown,
  validatePricingInputs,
  type L1BenchmarkRecord,
} from "@/lib/pricing-desk";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { INITIAL_YURAPC_PRODUCTS } from "@/lib/vault";

const SavePricingSchema = z.object({
  action: z.enum(["save", "approve_finance", "approve_leadership"]).default("save"),
  tenderId: z.number().int().positive().nullable().optional(),
  modelCode: z.string().min(1),
  quantity: z.number().int().min(1),
  baseBomCostInr: z.number().min(0),
  freightLogisticsInr: z.number().min(0),
  installationSupportInr: z.number().min(0),
  otherOverheadsInr: z.number().min(0),
  gstPercent: z.number().min(0).max(28),
  targetMarginPercent: z.number().min(0).max(79.9),
  minMarginFloorPercent: z.number().min(0).max(79.9),
  raDecrementPercent: z.number().min(0.1).max(10),
  manualQuotedExGstUnitInr: z.number().min(0).nullable().optional(),
  leadershipOverrideBelowFloor: z.boolean().optional(),
  notes: z.string().optional(),
});

export async function GET(request: Request) {
  // Strictly Leadership and Finance ONLY
  const auth = await requireRole(["leadership", "finance"]);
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

  const [
    { data: tenders, error: tErr },
    { data: benchmarks, error: bErr },
    { data: publishedRows, error: pubErr },
  ] = await Promise.all([
    admin
      .from("tenders")
      .select("id, portal_name, bid_number, title, buyer_name, state_code, stage, closing_at, matched_products, is_sample_data")
      .order("closing_at", { ascending: true })
      .limit(50),
    admin
      .from("historical_l1_benchmarks")
      .select("*")
      .order("awarded_date", { ascending: false })
      .limit(50),
    admin
      .from("published_bid_results")
      .select("id, portal_name, bid_number, buyer_name, state_code, model_family, bidder_name, rank_position, won_contract, unit_price_incl_gst_inr, l1_unit_price_incl_gst_inr, result_date, is_sample_data")
      .order("result_date", { ascending: false })
      .limit(1000),
  ]);

  if (tErr) {
    return NextResponse.json({ error: tErr.message }, { status: 500 });
  }

  let needsPhase3Sql = Boolean(
    bErr && (bErr.message.includes("schema cache") || bErr.message.includes("does not exist"))
  );

  const targetTender =
    (tenderId ? (tenders ?? []).find((t) => t.id === tenderId) : null) ?? tenders?.[0] ?? null;

  let savedSheet: Record<string, unknown> | null = null;
  if (targetTender && !needsPhase3Sql) {
    const { data: sheet, error: sErr } = await admin
      .from("pricing_desks")
      .select("*")
      .eq("tender_id", targetTender.id)
      .maybeSingle();

    if (
      sErr &&
      (sErr.message.includes("schema cache") || sErr.message.includes("does not exist"))
    ) {
      needsPhase3Sql = true;
    } else if (sheet) {
      savedSheet = sheet;
    }
  } else if (!needsPhase3Sql) {
    const { error: checkErr } = await admin.from("pricing_desks").select("id").limit(1);
    if (
      checkErr &&
      (checkErr.message.includes("schema cache") || checkErr.message.includes("does not exist"))
    ) {
      needsPhase3Sql = true;
    }
  }

  const initialInput = savedSheet
    ? {
        modelCode: String(savedSheet.model_code),
        quantity: Number(savedSheet.quantity),
        baseBomCostInr: Number(savedSheet.base_bom_cost_inr),
        freightLogisticsInr: Number(savedSheet.freight_logistics_inr),
        installationSupportInr: Number(savedSheet.installation_support_inr),
        otherOverheadsInr: Number(savedSheet.other_overheads_inr),
        gstPercent: Number(savedSheet.gst_percent),
        targetMarginPercent: Number(savedSheet.target_margin_percent),
        minMarginFloorPercent: Number(savedSheet.min_margin_floor_percent),
        raDecrementPercent: Number(savedSheet.ra_decrement_percent),
        notes: String(savedSheet.notes ?? ""),
        approvedByFinance: Boolean(savedSheet.approved_by_finance),
        approvedByLeadership: Boolean(savedSheet.approved_by_leadership),
      }
    : {
        ...EMPTY_PRICING_SHEET,
        quantity: 1,
        approvedByFinance: false,
        approvedByLeadership: false,
      };

  const breakdown = computePricingBreakdown(initialInput);

  const manualBenchmarks: L1BenchmarkRecord[] =
    !needsPhase3Sql && benchmarks ? (benchmarks as L1BenchmarkRecord[]) : [];
  const seenRefs = new Set(
    manualBenchmarks.map((b) => `${b.portal_name}::${b.bid_reference}`.toLowerCase())
  );

  const bestPubByBid = new Map<
    string,
    {
      id: number;
      portal_name: string;
      bid_number: string;
      buyer_name: string;
      state_code: string | null;
      model_family: string | null;
      bidder_name: string;
      rank_position: number | null;
      won_contract: boolean;
      unit_price_incl_gst_inr: number | null;
      l1_unit_price_incl_gst_inr: number | null;
      result_date: string | null;
      is_sample_data: boolean;
    }
  >();

  if (!pubErr && publishedRows) {
    for (const row of publishedRows) {
      const l1Price = Number(
        row.l1_unit_price_incl_gst_inr ??
          (row.rank_position === 1 || row.won_contract ? row.unit_price_incl_gst_inr : 0) ??
          0
      );
      if (!Number.isFinite(l1Price) || l1Price <= 0) continue;
      const key = `${row.portal_name}::${row.bid_number}`.toLowerCase();
      if (seenRefs.has(key)) continue;
      const prev = bestPubByBid.get(key);
      const isWinnerRow = row.won_contract || row.rank_position === 1;
      const prevWinner = prev ? prev.won_contract || prev.rank_position === 1 : false;
      if (!prev || (isWinnerRow && !prevWinner)) {
        bestPubByBid.set(key, row);
      }
    }
  }

  const derivedBenchmarks: L1BenchmarkRecord[] = Array.from(bestPubByBid.values()).map((row) => {
    const l1Price = Number(
      row.l1_unit_price_incl_gst_inr ?? row.unit_price_incl_gst_inr ?? 0
    );
    const isWinnerRow = row.won_contract || row.rank_position === 1;
    return {
      id: -Number(row.id),
      portal_name: row.portal_name,
      bid_reference: row.bid_number,
      buyer_name: row.buyer_name,
      state_code: row.state_code,
      model_family: row.model_family ?? "Desktop / Hardware",
      l1_unit_price_incl_gst_inr: l1Price,
      l1_winner_name: isWinnerRow ? row.bidder_name : "L1 Awarded (Published Result)",
      quantity: null,
      awarded_date: row.result_date,
      is_sample_data: Boolean(row.is_sample_data),
      source_note: "Published GeM / Portal Result",
    };
  });

  return NextResponse.json({
    needsPhase3Sql,
    callerRole: auth.profile.role,
    tenders: tenders ?? [],
    models: INITIAL_YURAPC_PRODUCTS.map((p) => ({
      model_code: p.model_code,
      family_name: p.family_name,
    })),
    activeTenderId: targetTender?.id ?? null,
    pricingSheet: initialInput,
    breakdown,
    benchmarks: [...manualBenchmarks, ...derivedBenchmarks].slice(0, 60),
  });
}

export async function POST(request: Request) {
  // Strictly Leadership and Finance ONLY
  const auth = await requireRole(["leadership", "finance"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = SavePricingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid pricing inputs." }, { status: 400 });
  }

  const data = parsed.data;
  const check = validatePricingInputs(data);
  if (!check.valid) {
    return NextResponse.json({ error: check.error }, { status: 400 });
  }

  const breakdown = computePricingBreakdown(data);

  if (data.action === "approve_finance" && breakdown.belowMarginFloor) {
    return NextResponse.json(
      {
        error: `Blocked: Realized margin (${breakdown.realizedMarginPercent}%) is below minimum floor (${data.minMarginFloorPercent}%). Only Leadership can override a margin floor breach.`,
      },
      { status: 400 }
    );
  }

  if (
    data.action === "approve_leadership" &&
    breakdown.belowMarginFloor &&
    (!data.leadershipOverrideBelowFloor || auth.profile.role !== "leadership")
  ) {
    return NextResponse.json(
      {
        error:
          "Margin is below floor — check Leadership Exception Override confirmation before approving.",
      },
      { status: 400 }
    );
  }

  if (data.action === "approve_leadership" && auth.profile.role !== "leadership") {
    return NextResponse.json(
      { error: "Only Leadership role can sign Leadership approval." },
      { status: 403 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  let savedToDatabase = false;
  let needsPhase3Sql = false;

  if (data.tenderId) {
    const upsertPayload: Record<string, unknown> = {
      tender_id: data.tenderId,
      model_code: data.modelCode,
      quantity: data.quantity,
      base_bom_cost_inr: data.baseBomCostInr,
      freight_logistics_inr: data.freightLogisticsInr,
      installation_support_inr: data.installationSupportInr,
      other_overheads_inr: data.otherOverheadsInr,
      landed_cost_per_unit_inr: breakdown.landedCostPerUnitInr,
      gst_percent: data.gstPercent,
      target_margin_percent: data.targetMarginPercent,
      min_margin_floor_percent: data.minMarginFloorPercent,
      quoted_ex_gst_unit_inr: breakdown.quotedExGstUnitInr,
      quoted_incl_gst_total_inr: breakdown.totalQuotedInclGstInr,
      ra_walkaway_floor_unit_inr: breakdown.raWalkawayFloorExGstUnitInr,
      ra_decrement_percent: data.raDecrementPercent,
      notes: data.notes ?? null,
      updated_by: auth.profile.userId,
      updated_at: new Date().toISOString(),
    };

    if (data.action === "approve_finance") {
      upsertPayload.approved_by_finance = auth.profile.userId;
    }
    if (data.action === "approve_leadership") {
      upsertPayload.approved_by_leadership = auth.profile.userId;
    }

    const { error: upsertErr } = await admin
      .from("pricing_desks")
      .upsert(upsertPayload, { onConflict: "tender_id" });

    if (
      upsertErr &&
      (upsertErr.message.includes("schema cache") || upsertErr.message.includes("does not exist"))
    ) {
      needsPhase3Sql = true;
    } else if (upsertErr) {
      return NextResponse.json({ error: upsertErr.message }, { status: 500 });
    } else {
      savedToDatabase = true;
    }
  }

  // Write non-confidential audit trail (NEVER expose rupee costs or margins into Admin audit summary)
  await admin.from("audit_logs").insert({
    actor_user_id: auth.profile.userId,
    actor_role: auth.profile.role,
    action:
      data.action === "approve_leadership"
        ? "PRICING_LEADERSHIP_APPROVED"
        : data.action === "approve_finance"
        ? "PRICING_FINANCE_APPROVED"
        : "PRICING_SHEET_UPDATED",
    entity_type: "pricing_desks",
    entity_id: data.tenderId ? `tender:${data.tenderId}` : "preview",
    summary: `Confidential pricing action by ${auth.profile.role} (${
      breakdown.belowMarginFloor ? "BELOW MARGIN FLOOR — FLAGGED" : "Margin Floor Met"
    }). Specific rupee figures kept confidential inside Pricing Desk.`,
  });

  return NextResponse.json({
    ok: true,
    savedToDatabase,
    needsPhase3Sql,
    breakdown,
  });
}
