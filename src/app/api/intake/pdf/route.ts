import { NextResponse } from "next/server";
import { extractDigitalPdfHints, parseInrAmount, parseIstDateTimeToIso } from "@/lib/ingestion";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: "Expected multipart PDF upload." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Please attach a PDF file." }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const rawPreviewText = new TextDecoder("latin1").decode(bytes.slice(0, 200_000));
  const hints = extractDigitalPdfHints(rawPreviewText);

  const portalName = String(formData.get("portalName") ?? hints.detectedPortal ?? "").trim();
  const bidNumber = String(formData.get("bidNumber") ?? hints.detectedBidNumber ?? "").trim();
  const title = String(formData.get("title") ?? "").trim() || file.name.replace(/\.pdf$/i, "");
  const buyerName = String(formData.get("buyerName") ?? "").trim();
  const stateCode = String(formData.get("stateCode") ?? "").trim() || null;
  const category = String(formData.get("category") ?? "").trim() || null;
  const estimatedValueInr = parseInrAmount(String(formData.get("estimatedValue") ?? ""));
  const closingInput = String(formData.get("closingAt") ?? "").trim();
  const closingAt = (closingInput ? parseIstDateTimeToIso(closingInput) : null) || hints.detectedClosingIso;

  if (!portalName || !bidNumber || !buyerName || !closingAt) {
    return NextResponse.json(
      {
        error: "Portal, Bid Number, Buyer Name, and IST Closing Date are required.",
        hints,
      },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const isSample =
    title.includes("[SAMPLE DATA]") || bidNumber.toUpperCase().startsWith("SAMPLE-");

  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "pdf_upload",
    candidates: [
      {
        portalName,
        bidNumber,
        title,
        buyerName,
        stateCode: stateCode ? stateCode.toUpperCase() : null,
        category,
        estimatedValueInr,
        closingAt,
        isSampleData: isSample,
      },
    ],
    pdfAttachment: {
      fileName: file.name,
      bytes,
      contentType: file.type || "application/pdf",
    },
  });

  return NextResponse.json({ ...summary, hints }, { status: summary.status });
}
