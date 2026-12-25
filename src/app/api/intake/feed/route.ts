import { NextResponse } from "next/server";
import { sampleLicensedFeedAdapter } from "@/lib/ingestion";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => ({}));
  const dryRunSample = Boolean(body?.dryRunSample);

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  if (!dryRunSample && !process.env.LICENSED_FEED_API_KEY?.trim()) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "No live commercial tender feed API key is configured yet. Use Sample Dry-Run to test the adapter or add LICENSED_FEED_API_KEY in .env.local.",
      },
      { status: 400 }
    );
  }

  const candidates = await sampleLicensedFeedAdapter.fetchTenders({});
  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "licensed_feed",
    candidates,
  });

  return NextResponse.json(summary, { status: summary.status });
}
