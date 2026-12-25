import { NextResponse } from "next/server";
import { z } from "zod";
import { parseTenderCsv } from "@/lib/ingestion";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const CsvIntakeSchema = z.object({
  csvText: z.string().min(1),
});

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = CsvIntakeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please provide CSV content." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const csvResult = parseTenderCsv(parsed.data.csvText);
  if (csvResult.validRows.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "No valid tender rows found in CSV.",
        rowErrors: csvResult.errors,
      },
      { status: 400 }
    );
  }

  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "csv_upload",
    candidates: csvResult.validRows,
    invalidCount: csvResult.errors.length,
  });

  return NextResponse.json(
    {
      ...summary,
      rowErrors: csvResult.errors,
    },
    { status: summary.status }
  );
}
