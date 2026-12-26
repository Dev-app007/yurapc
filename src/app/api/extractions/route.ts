import { NextResponse } from "next/server";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

async function checkPythonWorkerHealth(): Promise<{ status: "online" | "offline"; url: string }> {
  const workerUrl = (process.env.PYTHON_WORKER_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 700);
    const res = await fetch(`${workerUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return { status: res.ok ? "online" : "offline", url: workerUrl };
  } catch {
    return { status: "offline", url: workerUrl };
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

  const { searchParams } = new URL(request.url);
  const tenderIdParam = searchParams.get("tenderId");
  const tenderId = tenderIdParam ? Number(tenderIdParam) : null;

  const [
    { data: tenders, error: tendersErr },
    { data: engines, error: enginesErr },
    { data: logs, error: logsErr },
    workerHealth,
  ] = await Promise.all([
    admin
      .from("tenders")
      .select(
        "id, portal_name, bid_number, title, buyer_name, category, state_code, stage, closing_at, is_sample_data"
      )
      .order("closing_at", { ascending: true })
      .limit(50),
    admin.from("ai_provider_configs").select("*").order("priority_order"),
    admin
      .from("ai_execution_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(20),
    checkPythonWorkerHealth(),
  ]);

  if (tendersErr || enginesErr || logsErr) {
    return NextResponse.json(
      {
        error:
          tendersErr?.message ||
          enginesErr?.message ||
          logsErr?.message ||
          "Failed to load qualification data.",
      },
      { status: 500 }
    );
  }

  let extractionQuery = admin
    .from("tender_extractions")
    .select("*")
    .order("page_number", { ascending: true })
    .order("id", { ascending: true })
    .limit(100);

  if (tenderId && Number.isFinite(tenderId)) {
    extractionQuery = extractionQuery.eq("tender_id", tenderId);
  }

  const { data: extractions, error: extErr } = await extractionQuery;
  const needsPhase2Sql = Boolean(
    extErr &&
      (extErr.message.includes("schema cache") || extErr.message.includes("does not exist"))
  );

  if (extErr && !needsPhase2Sql) {
    return NextResponse.json({ error: extErr.message }, { status: 500 });
  }

  let docQuery = admin
    .from("tender_documents")
    .select("id, tender_id, doc_kind, file_name, storage_path, page_count, created_at")
    .order("created_at", { ascending: false })
    .limit(25);

  if (tenderId && Number.isFinite(tenderId)) {
    docQuery = docQuery.eq("tender_id", tenderId);
  }
  const { data: storedDocs } = await docQuery;

  return NextResponse.json({
    needsPhase2Sql,
    tenders: tenders ?? [],
    documents: storedDocs ?? [],
    extractions: needsPhase2Sql ? [] : (extractions ?? []),
    aiLogs: logs ?? [],
    aiEngines: (engines ?? []).map((row) => ({
      ...row,
      secretConfigured: Boolean(
        row.secret_env_var_name && process.env[row.secret_env_var_name]?.trim()
      ),
    })),
    pythonWorker: workerHealth,
  });
}
