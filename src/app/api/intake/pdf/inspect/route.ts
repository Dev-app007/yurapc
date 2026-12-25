import { NextResponse } from "next/server";
import { extractDigitalPdfHints, parseInrAmount } from "@/lib/ingestion";
import { requireRole } from "@/lib/server-auth";

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Attach a non-empty PDF file to inspect." }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const workerUrl = (process.env.PYTHON_WORKER_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
  let previewText = "";
  let pageCount = 0;
  let detectedLanguages: string[] = [];

  try {
    const ocrForm = new FormData();
    ocrForm.append("file", new Blob([bytes], { type: file.type || "application/pdf" }), file.name);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${workerUrl}/ocr`, {
      method: "POST",
      body: ocrForm,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as {
        pages?: Array<{ text?: string }>;
        detected_languages?: string[];
      };
      const pages = json.pages ?? [];
      pageCount = pages.length;
      detectedLanguages = json.detected_languages ?? [];
      previewText = pages.map((p) => p.text ?? "").join("\n").slice(0, 200_000);
    }
  } catch {
    // Fallback below
  }

  if (!previewText.trim()) {
    previewText = new TextDecoder("latin1").decode(bytes.slice(0, 200_000));
  }

  const hints = extractDigitalPdfHints(previewText);
  const valueMatch = previewText.match(/(?:estimated\s+value|bid\s+value|अनुमानित\s+मूल्य)\s*[:\-]?\s*([₹RsINR.\d,\s]+(?:lakh|lac|crore|cr|l)?)/i);
  const detectedValueInr = valueMatch ? parseInrAmount(valueMatch[1]) : null;

  return NextResponse.json({
    ok: true,
    fileName: file.name,
    pageCount,
    detectedLanguages,
    detectedTitle: file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "),
    detectedValueInr,
    ...hints,
  });
}
