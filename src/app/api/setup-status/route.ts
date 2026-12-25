import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

async function checkTableState(
  admin: SupabaseClient,
  table: string
): Promise<{ ready: boolean; count: number }> {
  const { count, error } = await admin
    .from(table)
    .select("id", { count: "exact" })
    .limit(1);

  if (error) {
    return { ready: false, count: 0 };
  }
  return { ready: true, count: count ?? 0 };
}

function deriveSupabaseSqlEditorUrl(): string | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!rawUrl) return null;
  try {
    const host = new URL(rawUrl).hostname;
    const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    if (!match) return null;
    return `https://supabase.com/dashboard/project/${match[1]}/sql/new`;
  } catch {
    return null;
  }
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

  const [p1Tenders, p1Sources, p2Products, p2Certs, p3Workspaces, p3Pricing, p4Results, p4PostAward] =
    await Promise.all([
      checkTableState(admin, "tenders"),
      checkTableState(admin, "tender_sources"),
      checkTableState(admin, "products"),
      checkTableState(admin, "certificates"),
      checkTableState(admin, "bid_workspaces"),
      checkTableState(admin, "pricing_desks"),
      checkTableState(admin, "published_bid_results"),
      checkTableState(admin, "post_award_contracts"),
    ]);

  const url = new URL(request.url);
  const includeSql = url.searchParams.get("includeSql") === "1";
  let sqlBundle: string | null = null;
  if (includeSql && ["admin", "leadership", "bid_manager"].includes(auth.profile.role)) {
    const sqlPath = path.join(process.cwd(), "supabase", "setup_phases_2_to_4.sql");
    sqlBundle = await fs.readFile(sqlPath, "utf8").catch(() => null);
  }

  const phases = {
    phase1: { ready: p1Tenders.ready && p1Sources.ready, rowCount: p1Tenders.count },
    phase2: { ready: p2Products.ready && p2Certs.ready, rowCount: p2Products.count },
    phase3: { ready: p3Workspaces.ready && p3Pricing.ready, rowCount: p3Workspaces.count },
    phase4: { ready: p4Results.ready && p4PostAward.ready, rowCount: p4Results.count },
  };

  return NextResponse.json({
    supabaseSqlEditorUrl: deriveSupabaseSqlEditorUrl(),
    phases,
    allPhasesReady:
      phases.phase1.ready &&
      phases.phase2.ready &&
      phases.phase3.ready &&
      phases.phase4.ready,
    ...(sqlBundle !== null ? { sqlBundle } : {}),
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const body = (await request.json().catch(() => ({}))) as { action?: string };
  if (body.action !== "seed_sample_tenders") {
    return NextResponse.json({ error: "Unsupported setup action." }, { status: 400 });
  }

  const nowMs = Date.now();
  const sampleCandidates = [
    {
      portalName: "GeM",
      bidNumber: "SAMPLE-GEM-2026-YD100-01",
      title: "[SAMPLE DATA] Supply of 120 Nos YD100 Tower Desktop Computers (Make in India Class-I)",
      buyerName: "[SAMPLE DATA] Maharashtra Directorate of Technical Education",
      stateCode: "MH",
      category: "Desktop Computers",
      estimatedValueInr: 5850000,
      closingAt: new Date(nowMs + 22 * 60 * 60 * 1000).toISOString(),
      isSampleData: true,
    },
    {
      portalName: "CPPP",
      bidNumber: "SAMPLE-CPPP-2026-YW100-02",
      title: "[SAMPLE DATA] Procurement of 25 Nos YW100 Engineering Workstations for CAD Lab",
      buyerName: "[SAMPLE DATA] Central Polytechnic Research Institute",
      stateCode: "DL",
      category: "Workstations",
      estimatedValueInr: 3250000,
      closingAt: new Date(nowMs + 64 * 60 * 60 * 1000).toISOString(),
      isSampleData: true,
    },
    {
      portalName: "GeM",
      bidNumber: "SAMPLE-GEM-2026-YA100-03",
      title: "[SAMPLE DATA] Rate Contract for 80 Nos YA100 All-in-One Desktop PCs & YM100 Monitors",
      buyerName: "[SAMPLE DATA] Gujarat State Health Informatics Mission",
      stateCode: "GJ",
      category: "All-in-One PC",
      estimatedValueInr: 4120000,
      closingAt: new Date(nowMs + 6 * 24 * 60 * 60 * 1000).toISOString(),
      isSampleData: true,
    },
    {
      portalName: "State PSU",
      bidNumber: "SAMPLE-PSU-2026-YM100-04",
      title: "[SAMPLE DATA] Supply & Installation of 150 Nos YM100 24-inch IPS Monitors",
      buyerName: "[SAMPLE DATA] Karnataka Power Utility IT Wing",
      stateCode: "KA",
      category: "Monitors",
      estimatedValueInr: 1650000,
      closingAt: new Date(nowMs + 12 * 24 * 60 * 60 * 1000).toISOString(),
      isSampleData: true,
    },
  ];

  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "csv_upload",
    candidates: sampleCandidates,
  });

  return NextResponse.json(summary, { status: summary.ok ? 200 : summary.status });
}
