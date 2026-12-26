import { NextResponse } from "next/server";
import { z } from "zod";
import {
  extractDigitalPdfHints,
  parseAlertEmail,
  parseInrAmount,
  parseIstDateTimeToIso,
} from "@/lib/ingestion";
import { runTenderIntakeBatch } from "@/lib/intake-service";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/server-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const PublicNoticeSchema = z.object({
  noticeUrl: z.string().url("Provide a valid public http:// or https:// tender notice URL."),
  portalName: z.string().optional(),
  bidNumber: z.string().optional(),
  title: z.string().optional(),
  buyerName: z.string().optional(),
  stateCode: z.string().optional(),
  category: z.string().optional(),
  estimatedValue: z.string().optional(),
  closingAt: z.string().optional(),
});

function isSafePublicHttpUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Invalid notice URL." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only public http:// or https:// pages are allowed." };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "::1" ||
    host.endsWith(".local") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return { ok: false, error: "Private network / localhost URLs are blocked." };
  }
  return { ok: true, url: parsed };
}

function htmlToCleanLines(htmlOrText: string): string {
  const withoutScripts = htmlOrText
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "\n")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "\n");
  const withoutTags = withoutScripts
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#8377;|&rupee;/gi, "₹");
  return withoutTags
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 120_000);
}

export async function GET() {
  const auth = await requireRole(ALL_INTERNAL_ROLES);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  const { data: source } = await admin
    .from("tender_sources")
    .select("source_key, display_name, is_enabled, legal_approved_by, legal_approved_at, legal_notes")
    .eq("source_key", "approved_public_page")
    .maybeSingle();

  return NextResponse.json({
    source: source ?? null,
    canRun: Boolean(
      source?.is_enabled && source?.legal_approved_by?.trim() && source?.legal_approved_at
    ),
  });
}

export async function POST(request: Request) {
  const auth = await requireRole(["admin", "leadership", "bid_manager", "bid_executive"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => null);
  const parsed = PublicNoticeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid public notice request." },
      { status: 400 }
    );
  }

  const urlCheck = isSafePublicHttpUrl(parsed.data.noticeUrl.trim());
  if (!urlCheck.ok) {
    return NextResponse.json({ error: urlCheck.error }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin client unavailable." }, { status: 500 });
  }

  // Strictly verify Rule #2 lawyer approval + enabled switch BEFORE touching any external URL
  const { data: source } = await admin
    .from("tender_sources")
    .select("id, is_enabled, legal_approved_by, legal_approved_at")
    .eq("source_key", "approved_public_page")
    .maybeSingle();

  if (!source?.is_enabled || !source.legal_approved_by?.trim() || !source.legal_approved_at) {
    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "PUBLIC_NOTICE_BLOCKED_RULE2",
      entity_type: "tender_sources",
      entity_id: "approved_public_page",
      summary: `Blocked fetch of ${urlCheck.url.hostname}: Lawyer Sign-Off or Enable toggle missing.`,
    });

    return NextResponse.json(
      {
        error:
          "Rule #2 Lock: Enable 'Lawyer-Approved Public Notice Pages' and save Lawyer Sign-Off in Admin before fetching public pages.",
      },
      { status: 403 }
    );
  }

  let pageText = "";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(urlCheck.url.toString(), {
      method: "GET",
      headers: {
        "User-Agent": "BidCommand-ComplianceFetcher/1.0 (No-Login Public Notice)",
        Accept: "text/html,application/xhtml+xml,text/plain,application/json",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return NextResponse.json(
        { error: `Public notice URL returned HTTP ${res.status}.` },
        { status: 422 }
      );
    }
    const rawHtml = (await res.text()).slice(0, 1_000_000);
    if (/(captcha|cloudflare|verify you are human|login required|sign in to continue)/i.test(rawHtml)) {
      return NextResponse.json(
        {
          error:
            "Rule #1 Guard: Target page appears login-gated or bot-protected. Download the PDF manually instead.",
        },
        { status: 422 }
      );
    }
    pageText = htmlToCleanLines(rawHtml);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Failed to fetch public notice URL: ${err.message}`
            : "Failed to fetch public notice URL.",
      },
      { status: 422 }
    );
  }

  const pdfHints = extractDigitalPdfHints(pageText);
  const emailExtracted = parseAlertEmail(parsed.data.title ?? urlCheck.url.hostname, pageText);

  const portalName =
    parsed.data.portalName?.trim() ||
    pdfHints.detectedPortal ||
    emailExtracted.portalName ||
    urlCheck.url.hostname;
  const bidNumber =
    parsed.data.bidNumber?.trim() ||
    pdfHints.detectedBidNumber ||
    emailExtracted.bidNumber ||
    "";
  const title = parsed.data.title?.trim() || emailExtracted.title || `Public Notice ${bidNumber}`;
  const buyerName = parsed.data.buyerName?.trim() || emailExtracted.buyerName || "";
  const stateCode = parsed.data.stateCode?.trim().toUpperCase() || emailExtracted.stateCode || null;
  const category = parsed.data.category?.trim() || emailExtracted.category || null;
  const estimatedValueInr =
    (parsed.data.estimatedValue ? parseInrAmount(parsed.data.estimatedValue) : null) ??
    emailExtracted.estimatedValueInr;
  const closingAt =
    (parsed.data.closingAt ? parseIstDateTimeToIso(parsed.data.closingAt) : null) ||
    pdfHints.detectedClosingIso ||
    emailExtracted.closingAt;

  if (!bidNumber || !buyerName || !closingAt) {
    return NextResponse.json(
      {
        error:
          "Public notice fetched, but Bid Number, Buyer Name, or IST Closing Date could not all be auto-detected. Fill the missing fields below and retry.",
        detected: {
          portalName,
          bidNumber,
          title,
          buyerName,
          stateCode,
          category,
          estimatedValueInr,
          closingAt,
        },
      },
      { status: 422 }
    );
  }

  const summary = await runTenderIntakeBatch({
    admin,
    profile: auth.profile,
    sourceKey: "approved_public_page",
    candidates: [
      {
        portalName,
        bidNumber,
        title,
        buyerName,
        stateCode,
        category,
        estimatedValueInr,
        closingAt,
        isSampleData: false,
      },
    ],
  });

  if (summary.ok) {
    await admin.from("audit_logs").insert({
      actor_user_id: auth.profile.userId,
      actor_role: auth.profile.role,
      action: "PUBLIC_NOTICE_IMPORTED",
      entity_type: "tender_sources",
      entity_id: "approved_public_page",
      summary: `Imported public notice from ${urlCheck.url.toString()} (approved by ${source.legal_approved_by}).`,
    });
  }

  return NextResponse.json(summary, { status: summary.status });
}
