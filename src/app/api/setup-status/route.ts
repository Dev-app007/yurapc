import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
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

  const workerUrl = (process.env.PYTHON_WORKER_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
  const checkWorker = async (): Promise<boolean> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${workerUrl}/health`, { signal: controller.signal, cache: "no-store" });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  };

  const [
    p1Tenders,
    p1Sources,
    p2Products,
    p2Certs,
    p3Workspaces,
    p3Pricing,
    p4Results,
    p4PostAward,
    bucketListRes,
    pythonWorkerOnline,
  ] = await Promise.all([
    checkTableState(admin, "tenders"),
    checkTableState(admin, "tender_sources"),
    checkTableState(admin, "products"),
    checkTableState(admin, "certificates"),
    checkTableState(admin, "bid_workspaces"),
    checkTableState(admin, "pricing_desks"),
    checkTableState(admin, "published_bid_results"),
    checkTableState(admin, "post_award_contracts"),
    admin.storage.listBuckets(),
    checkWorker(),
  ]);

  const bucketNames = new Set((bucketListRes.data ?? []).map((b) => b.name));
  const diagnostics = {
    pythonWorkerOnline,
    storageReady: {
      tenderDocuments: bucketNames.has("tender-documents"),
      complianceVault: bucketNames.has("compliance-vault"),
    },
    aiKeysConfigured: {
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      groq: Boolean(process.env.GROQ_API_KEY?.trim()),
      openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      ollama: Boolean(process.env.OLLAMA_BASE_URL?.trim()),
    },
  };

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
    diagnostics,
    ...(sqlBundle !== null ? { sqlBundle } : {}),
  });
}
