"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CalendarClock, Lock, ShieldCheck } from "lucide-react";
import { canAccessPricingDesk, NAVIGATION_ITEMS } from "@/lib/roles";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const SLUG_TO_META: Record<
  string,
  { title: string; phase: string; plainSummary: string }
> = {
  tenders: {
    title: "Tenders & 10-Stage Pipeline",
    phase: "Phase 1 — Step 1.4",
    plainSummary:
      "Full board & filterable table across New, Reviewing, Go, Preparing, Submitted, Technical, Financial, Won, Lost, and Skipped (with mandatory reason).",
  },
  intake: {
    title: "Tender Intake & Corrigenda Diff",
    phase: "Phase 1 — Steps 1.2 & 1.3",
    plainSummary:
      "CSV/PDF uploads, forwarded alert emails, licensed feed sync, automatic Portal + Bid Number deduplication, and side-by-side Before/After corrigendum comparison.",
  },
  "daily-health": {
    title: "Daily Intake Health Report",
    phase: "Phase 1 — Step 1.5",
    plainSummary:
      "Daily totals of received, matched, ignored, and failed sources in IST, with a red alert whenever any source plug-in fails.",
  },
  qualification: {
    title: "Qualification Matrix & Clarifications",
    phase: "Phase 2 — Steps 2.2 to 2.4",
    plainSummary:
      "Hindi/English OCR + AI extraction (source doc, page, quote, confidence), GO/FIX/NO-GO matrix, best YURAPC model match, restrictive-clause representation drafter, and urgent clarification workflow.",
  },
  "bid-prep": {
    title: "Bid Preparation Workspace & ZIP Pack",
    phase: "Phase 3 — Steps 3.1 & 3.2",
    plainSummary:
      "Document checklists, department approvals, auto-filled annexures, Two-Packet Price-Leak Blocker, ZIP builder, and manual portal handoff confirmation.",
  },
  "partner-portal": {
    title: "SI Partner Portal",
    phase: "Phase 3 — Step 3.3",
    plainSummary:
      "Deal registration and OEM Authorisation (MAF) requests with SLA deadlines. Database-enforced isolation ensures each SI Partner sees only their own rows and zero pricing.",
  },
  pricing: {
    title: "Restricted Pricing Desk",
    phase: "Phase 3 — Step 3.4",
    plainSummary:
      "Landed cost, GST, margin floor checks, public historical L1 benchmarks, and Reverse Auction floor — strictly accessible to Leadership and Finance only.",
  },
  "catalogue-vault": {
    title: "YURAPC Product Catalogue & Certificate Vault",
    phase: "Phase 2 — Step 2.1",
    plainSummary:
      "Manage YD100 (Tower/SFF/Tiny Intel & AMD), YA100, YW100, YM100, YT100 specs + Make in India flags, MSME status, and 10 compliance certificates (UNVERIFIED until uploaded with number & expiry).",
  },
  "rules-rejections": {
    title: "Editable Eligibility Rules & Rejection Library",
    phase: "Phase 2 & Phase 4",
    plainSummary:
      "Plain-English threshold rules (where missing data always returns FIX) and disqualification history proposing rule updates only after human approval.",
  },
  rivals: {
    title: "Rivals & Published Results Explorer",
    phase: "Phase 4 — Step 4.1",
    plainSummary:
      "Import published bid outcomes and review rival pass rates, wins, % gap to L1, buyers, states, and models — always showing sample size (n = X) beside every percentage.",
  },
  "post-award": {
    title: "Post-Award, Delivery & EMD Refunds",
    phase: "Phase 4 — Step 4.3",
    plainSummary:
      "Track ePBG/Performance Security, deliveries, penalties, invoice payments, and EMD refunds on won tenders.",
  },
  leadership: {
    title: "Leadership Executive Dashboard",
    phase: "Phase 4 — Step 4.4",
    plainSummary:
      "Executive totals in INR Lakh and Crore: pipeline value, technical pass rate, win rate, and loss reasons.",
  },
};

export default function WorkspacePhasePlaceholderPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";
  const { role } = useBidCommandShell();

  const meta = SLUG_TO_META[slug] ?? {
    title: "BidCommand Module",
    phase: "Scheduled Phase",
    plainSummary: "Module scheduled in the approved 4-phase build plan.",
  };

  // Enforce strict role isolation in UI preview as well as DB RLS
  if (slug === "pricing" && !canAccessPricingDesk(role)) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Strictly Restricted — Leadership &amp; Finance Only</span>
          </Badge>
          <h1 className="text-lg font-bold">Pricing Desk Access Denied</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Your current role (<strong>{role}</strong>) does not have access to YURAPC cost,
            margin floor, or reverse auction floor data. Database Row-Level Security blocks this
            table for all roles except <strong>Leadership</strong> and <strong>Finance</strong>.
          </p>
          <Link href="/">
            <Button variant="secondary" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Return Home
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (role === "si_partner" && slug !== "partner-portal") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active (Rule #5)</span>
          </Badge>
          <h1 className="text-lg font-bold">Internal Workspace Hidden for SI Partners</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            External SI Partners can access only their own Partner Portal records.
          </p>
          <Link href="/workspace/partner-portal">
            <Button size="sm">Open My Partner Portal</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const navMatch = NAVIGATION_ITEMS.find((n) => n.href.endsWith(`/${slug}`));

  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-blue)] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Home Action Center
      </Link>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{meta.title}</CardTitle>
            <Badge variant="brand">
              <CalendarClock className="h-3.5 w-3.5" />
              <span>{meta.phase}</span>
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            {meta.plainSummary}
          </p>
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-secondary)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand-blue)]" />
            <span>
              We are currently on <strong>Phase 1, Step 1.1</strong> (Foundation, Navigation, Source
              Plug-in Switches &amp; Audit Log).{" "}
              {navMatch ? `This screen unlocks in ${navMatch.phaseBadge}.` : ""}
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
