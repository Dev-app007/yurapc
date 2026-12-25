import { NextResponse } from "next/server";
import { parseTenderCsv, licensedFeedAdapter, type NormalizedTenderInput } from "@/lib/ingestion";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = (await request.json().catch(() => ({}))) as {
    tenders?: NormalizedTenderInput[];
    csvPayload?: string;
    apiKey?: string;
  };

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  let candidates: NormalizedTenderInput[] = [];
  if (Array.isArray(body.tenders) && body.tenders.length > 0) {
    candidates = body.tenders;
  } else if (body.csvPayload?.trim()) {
    candidates = parseTenderCsv(body.csvPayload).validRows;
  } else {
    try {
      candidates = await licensedFeedAdapter.fetchTenders({ apiKey: body.apiKey });
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : "Licensed feed endpoint and API key are not configured yet.",
        },
        { status: 400 }
      );
    }
  }

  if (candidates.length === 0) {
    return NextResponse.json(
      { ok: false, error: "Feed returned zero tender records." },
      { status: 400 }
    );
  }

  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "licensed_feed",
    candidates,
  });

  return NextResponse.json(summary, { status: summary.status });
}
