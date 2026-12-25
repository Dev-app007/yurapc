import { NextResponse } from "next/server";
import { z } from "zod";
import { parseAlertEmail, parseIstDateTimeToIso } from "@/lib/ingestion";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const EmailIntakeSchema = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
  overridePortal: z.string().optional(),
  overrideBidNumber: z.string().optional(),
  overrideClosingIst: z.string().optional(),
  overrideBuyer: z.string().optional(),
});

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const payload = await request.json().catch(() => null);
  const parsedBody = EmailIntakeSchema.safeParse(payload);
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: "Please provide both email subject and email body." },
      { status: 400 }
    );
  }

  const extracted = parseAlertEmail(parsedBody.data.subject, parsedBody.data.body);
  const portalName = parsedBody.data.overridePortal?.trim() || extracted.portalName;
  const bidNumber = parsedBody.data.overrideBidNumber?.trim() || extracted.bidNumber;
  const buyerName = parsedBody.data.overrideBuyer?.trim() || extracted.buyerName;
  const closingAt =
    (parsedBody.data.overrideClosingIst
      ? parseIstDateTimeToIso(parsedBody.data.overrideClosingIst)
      : null) || extracted.closingAt;

  if (!bidNumber || !closingAt) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Could not auto-detect both Bid Number and IST Closing Date from this email. Please fill those fields before importing.",
        parsedPreview: extracted,
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const isSample =
    extracted.title.includes("[SAMPLE DATA]") || bidNumber.toUpperCase().startsWith("SAMPLE-");

  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "alert_email",
    candidates: [
      {
        portalName,
        bidNumber,
        title: extracted.title,
        buyerName,
        stateCode: extracted.stateCode,
        category: extracted.category,
        estimatedValueInr: extracted.estimatedValueInr,
        emdAmountInr: extracted.emdAmountInr,
        closingAt,
        isSampleData: isSample,
      },
    ],
  });

  return NextResponse.json({ ...summary, parsedPreview: extracted }, { status: summary.status });
}
