"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileDiff,
  FileSpreadsheet,
  FileText,
  Globe,
  Lock,
  Mail,
  Radio,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { computeCorrigendumDiff, type TenderSnapshot } from "@/lib/corrigenda";
import { downloadCsvFile } from "@/lib/csv-download";
import { parseAlertEmail, parseTenderCsv } from "@/lib/ingestion";
import {
  DEFAULT_MATCHING_PROFILE,
  parseCommaList,
  type MatchReason,
  type MatchingProfileConfig,
} from "@/lib/matching";
import { formatInrLakhCrore, formatIstDateTime } from "@/lib/formatters";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";
import { WorkspaceHero } from "@/components/ui/workspace-hero";

type IntakeTab = "csv" | "email" | "pdf" | "feed" | "public_notice" | "corrigenda" | "matching";

interface LiveTenderRow {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  buyer_name: string;
  department_name?: string | null;
  state_code: string | null;
  category: string | null;
  estimated_value_inr: number | null;
  emd_amount_inr?: number | null;
  closing_at: string;
  stage: string;
  match_status: "matched" | "ignored" | "needs_review";
  match_score: number;
  match_reasons: MatchReason[];
  matched_products: string[];
  corrigendum_count: number;
  is_sample_data: boolean;
  created_at: string;
}

interface LiveIntakeRunRow {
  id: number;
  started_at: string;
  status: string;
  received_count: number;
  matched_count: number;
  duplicate_count: number;
  ignored_count: number;
  failed_count: number;
  tender_sources?: { source_key: string; display_name: string } | null;
}

interface LiveCorrigendumRow {
  id: number;
  tender_id: number;
  corrigendum_number: string;
  issued_at: string;
  summary: string;
  before_snapshot: TenderSnapshot;
  after_snapshot: TenderSnapshot;
  changed_fields: string[];
  reviewed_at: string | null;
  tenders?: { portal_name: string; bid_number: string; title: string } | null;
}

export function IntakeCenter() {
  const { role, liveUser } = useBidCommandShell();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<IntakeTab>("pdf");

  const [csvText, setCsvText] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [emailBidOverride, setEmailBidOverride] = useState("");
  const [emailClosingOverride, setEmailClosingOverride] = useState("");

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfPortal, setPdfPortal] = useState("GeM");
  const [pdfBidNo, setPdfBidNo] = useState("");
  const [pdfTitle, setPdfTitle] = useState("");
  const [pdfBuyer, setPdfBuyer] = useState("");
  const [pdfState, setPdfState] = useState("");
  const [pdfValue, setPdfValue] = useState("");
  const [pdfClosing, setPdfClosing] = useState("");
  const [inspectingPdf, setInspectingPdf] = useState(false);
  const [pdfInspectSummary, setPdfInspectSummary] = useState<string | null>(null);

  // Lawyer-Approved Public Notice state
  const [publicNoticeGate, setPublicNoticeGate] = useState<{
    canRun: boolean;
    legalApprovedBy: string | null;
    isEnabled: boolean;
  }>({ canRun: false, legalApprovedBy: null, isEnabled: false });
  const [publicUrl, setPublicUrl] = useState("");
  const [publicPortal, setPublicPortal] = useState("");
  const [publicBidNo, setPublicBidNo] = useState("");
  const [publicTitle, setPublicTitle] = useState("");
  const [publicBuyer, setPublicBuyer] = useState("");
  const [publicValue, setPublicValue] = useState("");
  const [publicClosing, setPublicClosing] = useState("");

  // Corrigendum form state
  const [corrTenderId, setCorrTenderId] = useState<number | "">("");
  const [corrNumber, setCorrNumber] = useState("");
  const [corrSummary, setCorrSummary] = useState("");
  const [corrClosingIst, setCorrClosingIst] = useState("");
  const [corrValue, setCorrValue] = useState("");
  const [corrTitle, setCorrTitle] = useState("");

  // Editable matching profile state
  const [categoriesText, setCategoriesText] = useState(
    DEFAULT_MATCHING_PROFILE.targetCategories.join(", ")
  );
  const [includeText, setIncludeText] = useState(
    DEFAULT_MATCHING_PROFILE.includeKeywords.join(", ")
  );
  const [excludeText, setExcludeText] = useState(
    DEFAULT_MATCHING_PROFILE.excludeKeywords.join(", ")
  );
  const [preferredStatesText, setPreferredStatesText] = useState(
    DEFAULT_MATCHING_PROFILE.preferredStates.join(", ")
  );
  const [excludedStatesText, setExcludedStatesText] = useState(
    DEFAULT_MATCHING_PROFILE.excludedStates.join(", ")
  );

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "go" | "fix" | "nogo";
    title: string;
    details: string[];
    qualifyTenderId?: number | null;
  } | null>(null);

  const [tenders, setTenders] = useState<LiveTenderRow[]>([]);
  const [intakeRuns, setIntakeRuns] = useState<LiveIntakeRunRow[]>([]);
  const [corrigenda, setCorrigenda] = useState<LiveCorrigendumRow[]>([]);
  const [matchFilter, setMatchFilter] = useState<"all" | "matched" | "ignored" | "needs_review">("all");
  const [tenderSearch, setTenderSearch] = useState("");

  const loadLiveTenders = useCallback(() => {
    if (!liveUser) return;
    fetch("/api/tenders")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const rows: LiveTenderRow[] = data.tenders ?? [];
        setTenders(rows);
        setIntakeRuns(data.intakeRuns ?? []);
        setCorrigenda(data.corrigenda ?? []);
        setCorrTenderId((prev) => (prev === "" && rows.length > 0 ? rows[0].id : prev));
      })
      .catch(() => {
        // Silent fallback
      });

    fetch("/api/matching/rules")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const cfg = data?.config as MatchingProfileConfig | undefined;
        if (!cfg) return;
        setCategoriesText(cfg.targetCategories.join(", "));
        setIncludeText(cfg.includeKeywords.join(", "));
        setExcludeText(cfg.excludeKeywords.join(", "));
        setPreferredStatesText(cfg.preferredStates.join(", "));
        setExcludedStatesText(cfg.excludedStates.join(", "));
      })
      .catch(() => {
        // Silent fallback
      });

    fetch("/api/intake/public-notice")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setPublicNoticeGate({
          canRun: Boolean(data.canRun),
          legalApprovedBy: data.source?.legal_approved_by ?? null,
          isEnabled: Boolean(data.source?.is_enabled),
        });
      })
      .catch(() => {});
  }, [liveUser]);

  useEffect(() => {
    loadLiveTenders();
  }, [loadLiveTenders]);

  const csvPreview = useMemo(() => parseTenderCsv(csvText), [csvText]);
  const emailPreview = useMemo(
    () => parseAlertEmail(emailSubject, emailBody),
    [emailSubject, emailBody]
  );

  const filteredTenders = useMemo(() => {
    const q = tenderSearch.trim().toLowerCase();
    return tenders.filter((t) => {
      if (matchFilter !== "all" && t.match_status !== matchFilter) return false;
      if (!q) return true;
      return (
        t.bid_number.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.buyer_name.toLowerCase().includes(q) ||
        t.portal_name.toLowerCase().includes(q) ||
        (t.matched_products ?? []).some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [tenders, matchFilter, tenderSearch]);

  if (role === "si_partner") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            Tender intake, matching, and corrigenda tools are available only to YURAPC internal staff.
          </p>
        </CardContent>
      </Card>
    );
  }

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  };

  const runCsvImport = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvText }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "CSV import blocked",
        details: (data.rowErrors ?? []).map(
          (err: { rowNumber: number; reason: string }) => `Row ${err.rowNumber}: ${err.reason}`
        ),
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `CSV Imported: ${data.insertedCount} added, ${data.duplicateCount} duplicate(s) blocked`,
      details: (data.duplicatesSkipped ?? []).map((d: { reason: string }) => d.reason),
    });
    loadLiveTenders();
  };

  const runEmailImport = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: emailSubject,
        body: emailBody,
        overrideBidNumber: emailBidOverride || undefined,
        overrideClosingIst: emailClosingOverride || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Email alert import blocked",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: data.duplicateCount > 0 ? "fix" : "go",
      title:
        data.duplicateCount > 0
          ? "Duplicate blocked: this Portal + Bid Number already exists"
          : `Alert Email Imported (${data.insertedCount} new tender added)`,
      details: (data.duplicatesSkipped ?? []).map((d: { reason: string }) => d.reason),
    });
    loadLiveTenders();
  };

  const executePdfImport = async (autoQualify: boolean) => {
    if (!pdfFile) {
      setFeedback({
        tone: "nogo",
        title: "Please pick a PDF file from your Mac first.",
        details: [],
      });
      return;
    }
    setBusy(true);
    setFeedback(null);

    const formData = new FormData();
    formData.append("file", pdfFile);
    formData.append("portalName", pdfPortal);
    formData.append("bidNumber", pdfBidNo);
    formData.append("title", pdfTitle);
    formData.append("buyerName", pdfBuyer);
    formData.append("stateCode", pdfState);
    formData.append("estimatedValue", pdfValue);
    formData.append("closingAt", pdfClosing);

    const res = await fetch("/api/intake/pdf", {
      method: "POST",
      body: formData,
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      setBusy(false);
      setFeedback({
        tone: "nogo",
        title: data.error ?? "PDF upload failed",
        details: [],
      });
      return;
    }

    const createdTenderId = data.insertedTenders?.[0]?.id as number | undefined;
    if (autoQualify && createdTenderId) {
      const extRes = await fetch("/api/extractions/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenderId: createdTenderId,
          mode: "stored_document",
        }),
      });
      const extJson = await extRes.json().catch(() => ({}));

      if (extRes.ok && Array.isArray(extJson.extractions)) {
        await fetch("/api/qualification/matrix", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "evaluate",
            tenderId: createdTenderId,
            tenderTitle: pdfTitle || pdfBidNo,
            closingAt: pdfClosing || null,
            previewExtractions: extJson.extractions,
          }),
        }).catch(() => {});
      }
      setBusy(false);
      router.push(`/workspace/qualification?tenderId=${createdTenderId}`);
      return;
    }

    setBusy(false);
    setFeedback({
      tone: "go",
      title: `PDF saved to Private Storage & linked (${data.insertedCount} new, ${data.duplicateCount} already existed)`,
      details: [],
      qualifyTenderId: createdTenderId ?? null,
    });
    loadLiveTenders();
  };

  const runPdfImport = async (e: React.FormEvent) => {
    e.preventDefault();
    await executePdfImport(false);
  };

  const runPublicNoticeImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/public-notice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        noticeUrl: publicUrl,
        portalName: publicPortal || undefined,
        bidNumber: publicBidNo || undefined,
        title: publicTitle || undefined,
        buyerName: publicBuyer || undefined,
        estimatedValue: publicValue || undefined,
        closingAt: publicClosing || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      if (data.detected) {
        if (data.detected.portalName && !publicPortal) setPublicPortal(data.detected.portalName);
        if (data.detected.bidNumber && !publicBidNo) setPublicBidNo(data.detected.bidNumber);
        if (data.detected.title && !publicTitle) setPublicTitle(data.detected.title);
        if (data.detected.buyerName && !publicBuyer) setPublicBuyer(data.detected.buyerName);
        if (data.detected.estimatedValueInr && !publicValue) {
          setPublicValue(String(data.detected.estimatedValueInr));
        }
        if (data.detected.closingAt && !publicClosing) setPublicClosing(data.detected.closingAt);
      }
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Public notice import blocked",
        details: [],
      });
      return;
    }

    const createdId = data.insertedTenders?.[0]?.id as number | undefined;
    setFeedback({
      tone: "go",
      title: `Approved Public Notice Imported (${data.insertedCount} new, ${data.duplicateCount} duplicate(s) skipped)`,
      details: (data.duplicatesSkipped ?? []).map((d: { reason: string }) => d.reason),
      qualifyTenderId: createdId ?? null,
    });
    loadLiveTenders();
  };

  const handlePdfSelectAndInspect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setPdfFile(file);
    setPdfInspectSummary(null);
    if (!file) return;
    setInspectingPdf(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/intake/pdf/inspect", { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as {
        pageCount?: number;
        detectedLanguages?: string[];
        detectedPortal?: string | null;
        detectedBidNumber?: string | null;
        detectedTitle?: string | null;
        detectedBuyer?: string | null;
        detectedStateCode?: string | null;
        detectedClosingIso?: string | null;
        detectedClosingIst?: string | null;
        detectedValueInr?: number | null;
      } | null;
      if (res.ok && json) {
        if (json.detectedPortal) setPdfPortal(json.detectedPortal);
        if (json.detectedBidNumber) setPdfBidNo(json.detectedBidNumber);
        if (json.detectedTitle && !pdfTitle) setPdfTitle(json.detectedTitle);
        if (json.detectedBuyer && !pdfBuyer) setPdfBuyer(json.detectedBuyer);
        if (json.detectedStateCode && !pdfState) setPdfState(json.detectedStateCode);
        if (json.detectedValueInr && !pdfValue) setPdfValue(String(json.detectedValueInr));
        if (!pdfClosing && (json.detectedClosingIst || json.detectedClosingIso)) {
          setPdfClosing(json.detectedClosingIst || json.detectedClosingIso || "");
        }
        const langs =
          Array.isArray(json.detectedLanguages) && json.detectedLanguages.length > 0
            ? json.detectedLanguages.join(", ")
            : "auto";
        setPdfInspectSummary(
          `Scanned ${json.pageCount ?? 0} page(s) • Languages: ${langs}${
            json.detectedStateCode ? ` • State: ${json.detectedStateCode}` : ""
          }`
        );
      }
    } finally {
      setInspectingPdf(false);
    }
  };

  const runFeedSync = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Licensed feed blocked",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `Licensed Feed Synced: ${data.insertedCount} new, ${data.duplicateCount} duplicate(s) skipped`,
      details: (data.duplicatesSkipped ?? []).map((d: { reason: string }) => d.reason),
    });
    loadLiveTenders();
  };

  const handleRecordCorrigendum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrTenderId) {
      setFeedback({
        tone: "nogo",
        title: "Import at least one tender first before recording a corrigendum.",
        details: [],
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/corrigenda", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenderId: Number(corrTenderId),
        corrigendumNumber: corrNumber,
        summary: corrSummary,
        newClosingIst: corrClosingIst || undefined,
        newEstimatedValue: corrValue || undefined,
        newTitle: corrTitle || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Failed to record corrigendum",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `Corrigendum ${corrNumber} recorded with Before/After snapshot & alert created!`,
      details: [],
    });
    loadLiveTenders();
  };

  const handleReviewCorrigendum = async (id: number) => {
    setBusy(true);
    const res = await fetch(`/api/corrigenda/${id}/review`, { method: "POST" });
    setBusy(false);
    if (res.ok) {
      loadLiveTenders();
    }
  };

  const handleSaveMatchingRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/matching/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetCategories: parseCommaList(categoriesText),
        includeKeywords: parseCommaList(includeText),
        excludeKeywords: parseCommaList(excludeText),
        preferredStates: parseCommaList(preferredStatesText),
        excludedStates: parseCommaList(excludedStatesText),
        rescoreExisting: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Could not save matching rules",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `Matching Rules saved & ${data.rescoredCount ?? 0} tender(s) re-evaluated with updated explanations!`,
      details: [],
    });
    loadLiveTenders();
  };

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 1 • Compliant Multi-Channel Ingestion"
        title="Tender Intake,"
        accentTitle="Matching & Corrigenda"
        subtitle={
          <>
            Import tenders, block duplicates by <strong>Portal + Bid Number</strong>, inspect{" "}
            <strong>why each tender matched</strong>, and view{" "}
            <strong>Before/After Corrigendum diffs</strong>.
          </>
        }
        actions={
          <Badge variant="gold">
            <Radio className="h-3.5 w-3.5" />
            <span>Phase 1 • Live Intake</span>
          </Badge>
        }
      />

      {!liveUser && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] px-4 py-3 text-sm">
          <span>
            Connect or enable Direct Access to save imports, matching rules, and corrigenda into
            Supabase.
          </span>
          <Link href="/login">
            <Button size="sm">Check Login / Access</Button>
          </Link>
        </div>
      )}

      {feedback && (
        <div
          role="alert"
          className={`flex flex-col gap-1 rounded-xl border px-4 py-3 text-sm ${
            feedback.tone === "go"
              ? "border-[var(--status-go)]/40 bg-[var(--status-go-bg)] text-[var(--status-go)]"
              : feedback.tone === "fix"
              ? "border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] text-[var(--status-fix)]"
              : "border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] text-[var(--status-nogo)]"
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {feedback.tone === "go" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.title}</span>
          </div>
          {feedback.details.map((line, i) => (
            <p key={i} className="pl-6 text-xs">
              • {line}
            </p>
          ))}
          {feedback.qualifyTenderId && (
            <div className="pl-6 pt-1">
              <Link href={`/workspace/qualification?tenderId=${feedback.qualifyTenderId}`}>
                <Button size="sm" variant="secondary">
                  Open in AI Qualification →
                </Button>
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Multi-Function Tabs */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center gap-2 bg-[var(--bg-muted)]/45">
          <Button
            size="sm"
            variant={activeTab === "csv" ? "primary" : "secondary"}
            onClick={() => setActiveTab("csv")}
          >
            <FileSpreadsheet className="h-4 w-4" />
            CSV Spreadsheet
          </Button>
          <Button
            size="sm"
            variant={activeTab === "email" ? "primary" : "secondary"}
            onClick={() => setActiveTab("email")}
          >
            <Mail className="h-4 w-4" />
            Alert Email
          </Button>
          <Button
            size="sm"
            variant={activeTab === "pdf" ? "primary" : "secondary"}
            onClick={() => setActiveTab("pdf")}
          >
            <FileText className="h-4 w-4" />
            PDF Upload
          </Button>
          <Button
            size="sm"
            variant={activeTab === "feed" ? "primary" : "secondary"}
            onClick={() => setActiveTab("feed")}
          >
            <Radio className="h-4 w-4" />
            Licensed Feed
          </Button>
          <Button
            size="sm"
            variant={activeTab === "public_notice" ? "primary" : "secondary"}
            onClick={() => setActiveTab("public_notice")}
          >
            <Globe className="h-4 w-4" />
            Public Notice
          </Button>
          <Button
            size="sm"
            variant={activeTab === "corrigenda" ? "primary" : "secondary"}
            onClick={() => setActiveTab("corrigenda")}
          >
            <FileDiff className="h-4 w-4" />
            Corrigenda Diff ({corrigenda.length})
          </Button>
          <Button
            size="sm"
            variant={activeTab === "matching" ? "primary" : "secondary"}
            onClick={() => setActiveTab("matching")}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Matching Rules
          </Button>
        </CardHeader>

        <CardContent>
          {activeTab === "csv" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Choose .csv file from Mac</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvFileUpload}
                    className="hidden"
                  />
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    downloadCsvFile(
                      "bidcommand-tender-import-template.csv",
                      [
                        "portal_name",
                        "bid_number",
                        "title",
                        "buyer_name",
                        "state",
                        "category",
                        "estimated_value",
                        "emd_amount",
                        "closing_date",
                      ],
                      []
                    )
                  }
                >
                  Download Empty CSV Template
                </Button>
              </div>

              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="portal_name,bid_number,title,buyer_name,state,category,estimated_value,emd_amount,closing_date"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--bg-muted)]/60 p-3 text-xs">
                <span>
                  Live Preview: <strong>{csvPreview.validRows.length}</strong> valid row(s),{" "}
                  <strong>{csvPreview.errors.length}</strong> row error(s).
                </span>
                <Button size="sm" disabled={busy || !liveUser} onClick={runCsvImport}>
                  {busy ? "Importing..." : "Import CSV to Supabase"}
                </Button>
              </div>
            </div>
          )}

          {activeTab === "email" && (
            <div className="flex flex-col gap-4">
              <input
                type="text"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Forwarded email subject (e.g. GeM Bid Alert: GEM/2026/B/...)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <textarea
                rows={7}
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Paste forwarded tender alert email body..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs"
              />
              <div className="grid gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-semibold text-[var(--brand-blue)]">Auto-Extracted Fields</p>
                  <p className="mt-1">Portal: <strong>{emailPreview.portalName}</strong></p>
                  <p>Bid No: <strong>{emailPreview.bidNumber || "Not detected"}</strong></p>
                  <p>Value: <strong>{formatInrLakhCrore(emailPreview.estimatedValueInr)}</strong></p>
                  <p>
                    Closes:{" "}
                    <strong>
                      {emailPreview.closingAt
                        ? formatIstDateTime(emailPreview.closingAt)
                        : "Missing"}
                    </strong>
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <input
                    type="text"
                    value={emailBidOverride}
                    onChange={(e) => setEmailBidOverride(e.target.value)}
                    placeholder="Override Bid Number (if not auto-detected)"
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={emailClosingOverride}
                    onChange={(e) => setEmailClosingOverride(e.target.value)}
                    placeholder="Override IST Closing (e.g. 05-01-2027 17:30)"
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <Button size="sm" disabled={busy || !liveUser} onClick={runEmailImport}>
                    {busy ? "Importing..." : "Import Alert Email"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "pdf" && (
            <form onSubmit={runPdfImport} className="grid gap-3 sm:grid-cols-2">
              <label className="col-span-full flex flex-col gap-1 text-xs">
                <span className="font-semibold">
                  Attach Bid PDF (saved to Private Storage &amp; auto-scanned for portal/bid/date)
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handlePdfSelectAndInspect}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-xs"
                />
                {inspectingPdf && (
                  <span className="text-[var(--brand-blue)]">
                    Reading PDF headers via local pypdf worker...
                  </span>
                )}
                {!inspectingPdf && pdfInspectSummary && (
                  <span className="font-medium text-[var(--status-go)]">
                    {pdfInspectSummary}
                  </span>
                )}
              </label>
              <input
                type="text"
                required
                value={pdfPortal}
                onChange={(e) => setPdfPortal(e.target.value)}
                placeholder="Portal (e.g. GeM, CPPP)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfBidNo}
                onChange={(e) => setPdfBidNo(e.target.value)}
                placeholder="Bid Number"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfTitle}
                onChange={(e) => setPdfTitle(e.target.value)}
                placeholder="Tender Title"
                className="col-span-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfBuyer}
                onChange={(e) => setPdfBuyer(e.target.value)}
                placeholder="Buyer / Organization"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={pdfState}
                onChange={(e) => setPdfState(e.target.value)}
                placeholder="State (e.g. MH)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={pdfValue}
                onChange={(e) => setPdfValue(e.target.value)}
                placeholder="Estimated Value (e.g. 18.50 L)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfClosing}
                onChange={(e) => setPdfClosing(e.target.value)}
                placeholder="Closing Date IST (YYYY-MM-DD HH:mm)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <div className="col-span-full flex flex-wrap justify-end gap-2">
                <Button type="submit" variant="secondary" disabled={busy || !liveUser}>
                  {busy ? "Uploading..." : "Upload PDF & Save Tender"}
                </Button>
                <Button
                  type="button"
                  disabled={busy || !liveUser}
                  onClick={() => executePdfImport(true)}
                >
                  {busy ? "Running AI..." : "Import & Run AI Qualification →"}
                </Button>
              </div>
            </form>
          )}

          {activeTab === "feed" && (
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-[var(--text-secondary)]">
                Commercial tender feeds plug directly into BidCommand&apos;s{" "}
                <code className="font-mono">LicensedFeedAdapter</code> interface. Remember: in{" "}
                <strong>Admin → Approved Tender Sources</strong>,{" "}
                <em>Licensed Tender Feed Connector</em> starts <strong>Disabled</strong> by
                default — testing it while Disabled proves the source lock blocks intake cleanly!
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy || !liveUser} onClick={runFeedSync}>
                  {busy ? "Syncing..." : "Sync Configured Feed"}
                </Button>
                <Link href="/admin">
                  <Button size="sm" variant="secondary">
                    Manage Source Switch in Admin
                  </Button>
                </Link>
              </div>
            </div>
          )}

          {activeTab === "public_notice" && (
            <form onSubmit={runPublicNoticeImport} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                <div className="flex items-center gap-2">
                  <Badge variant={publicNoticeGate.canRun ? "go" : "nogo"}>
                    {publicNoticeGate.canRun ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <Lock className="h-3 w-3" />
                    )}
                    <span>
                      {publicNoticeGate.canRun
                        ? `Approved by ${publicNoticeGate.legalApprovedBy}`
                        : "Locked — Lawyer Sign-Off Required (Rule #2)"}
                    </span>
                  </Badge>
                </div>
                <Link href="/admin" className="font-semibold text-[var(--brand-blue)] hover:underline">
                  Configure Lawyer Approval in Admin →
                </Link>
              </div>

              <input
                type="url"
                required
                value={publicUrl}
                onChange={(e) => setPublicUrl(e.target.value)}
                placeholder="https://... (Lawyer-approved public non-login tender notice URL)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={publicPortal}
                  onChange={(e) => setPublicPortal(e.target.value)}
                  placeholder="Optional Portal Override"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={publicBidNo}
                  onChange={(e) => setPublicBidNo(e.target.value)}
                  placeholder="Optional Bid Number Override"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={publicBuyer}
                  onChange={(e) => setPublicBuyer(e.target.value)}
                  placeholder="Optional Buyer Name Override"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={publicTitle}
                  onChange={(e) => setPublicTitle(e.target.value)}
                  placeholder="Optional Tender Title"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={publicValue}
                  onChange={(e) => setPublicValue(e.target.value)}
                  placeholder="Optional Value (e.g. 24 L)"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={publicClosing}
                  onChange={(e) => setPublicClosing(e.target.value)}
                  placeholder="Optional Closing IST (YYYY-MM-DD HH:mm)"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={busy || !liveUser}>
                  {busy ? "Fetching..." : "Fetch Public Notice & Import"}
                </Button>
              </div>
            </form>
          )}

          {activeTab === "corrigenda" && (
            <div className="flex flex-col gap-5">
              <form onSubmit={handleRecordCorrigendum} className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">Target Tender</span>
                  <select
                    value={corrTenderId}
                    onChange={(e) => setCorrTenderId(Number(e.target.value))}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  >
                    {tenders.length === 0 ? (
                      <option value="">Import a tender first (CSV / Email tab)</option>
                    ) : (
                      tenders.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.portal_name} • {t.bid_number} — {t.title.slice(0, 45)}
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">Corrigendum Number</span>
                  <input
                    type="text"
                    required
                    value={corrNumber}
                    onChange={(e) => setCorrNumber(e.target.value)}
                    placeholder="e.g. CORR-01"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="col-span-full flex flex-col gap-1 text-xs">
                  <span className="font-semibold">Amendment Summary</span>
                  <input
                    type="text"
                    required
                    value={corrSummary}
                    onChange={(e) => setCorrSummary(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">New Closing Date &amp; Time (IST)</span>
                  <input
                    type="text"
                    value={corrClosingIst}
                    onChange={(e) => setCorrClosingIst(e.target.value)}
                    placeholder="DD-MM-YYYY HH:mm"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">New Estimated Value (INR / L / Cr)</span>
                  <input
                    type="text"
                    value={corrValue}
                    onChange={(e) => setCorrValue(e.target.value)}
                    placeholder="e.g. 54.00 L"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="col-span-full flex flex-col gap-1 text-xs">
                  <span className="font-semibold">New Title (optional — leave blank to keep current)</span>
                  <input
                    type="text"
                    value={corrTitle}
                    onChange={(e) => setCorrTitle(e.target.value)}
                    placeholder="Optional revised tender title"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <div className="col-span-full flex justify-end">
                  <Button type="submit" disabled={busy || !liveUser || tenders.length === 0}>
                    {busy ? "Recording..." : "Save Corrigendum & Capture Before/After"}
                  </Button>
                </div>
              </form>

              {/* Before/After Side-by-Side Diff Cards */}
              {corrigenda.length > 0 && (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-semibold">
                    Corrigenda History &amp; Before / After Diffs
                  </h3>
                  {corrigenda.map((c) => {
                    const { diffs } = computeCorrigendumDiff(c.before_snapshot, c.after_snapshot);
                    return (
                      <div
                        key={c.id}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="gold">
                              <FileDiff className="h-3 w-3" />
                              <span>{c.corrigendum_number}</span>
                            </Badge>
                            <span className="text-xs font-semibold">
                              {c.tenders?.portal_name} • {c.tenders?.bid_number}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                              {formatIstDateTime(c.issued_at)}
                            </span>
                          </div>
                          {c.reviewed_at ? (
                            <Badge variant="go">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Reviewed ({formatIstDateTime(c.reviewed_at)})</span>
                            </Badge>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => handleReviewCorrigendum(c.id)}
                            >
                              Mark Reviewed
                            </Button>
                          )}
                        </div>
                        <p className="mt-2 text-xs text-[var(--text-secondary)]">{c.summary}</p>
                        <div className="mt-3 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-[11px] uppercase text-[var(--text-secondary)]">
                              <tr>
                                <th className="px-3 py-2">Changed Field</th>
                                <th className="px-3 py-2">Before</th>
                                <th className="px-3 py-2">After</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-subtle)]">
                              {diffs.map((d) => (
                                <tr key={d.field}>
                                  <td className="px-3 py-2 font-semibold">{d.label}</td>
                                  <td className="px-3 py-2 text-[var(--status-nogo)] line-through">
                                    {d.beforeValue}
                                  </td>
                                  <td className="px-3 py-2 font-semibold text-[var(--status-go)]">
                                    <span className="inline-flex items-center gap-1">
                                      <ArrowRight className="h-3 w-3" />
                                      {d.afterValue}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "matching" && (
            <form onSubmit={handleSaveMatchingRules} className="grid gap-3 sm:grid-cols-2">
              <label className="col-span-full flex flex-col gap-1 text-xs">
                <span className="font-semibold">
                  Target Product Categories (comma-separated)
                </span>
                <input
                  type="text"
                  value={categoriesText}
                  onChange={(e) => setCategoriesText(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                />
              </label>
              <label className="col-span-full flex flex-col gap-1 text-xs">
                <span className="font-semibold">
                  Include Keywords (matches YD100, YA100, YW100, YM100, YT100, etc.)
                </span>
                <textarea
                  rows={2}
                  value={includeText}
                  onChange={(e) => setIncludeText(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm"
                />
              </label>
              <label className="col-span-full flex flex-col gap-1 text-xs">
                <span className="font-semibold">
                  Exclusion Keywords (auto-marks matching tenders as Ignored)
                </span>
                <textarea
                  rows={2}
                  value={excludeText}
                  onChange={(e) => setExcludeText(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold">Priority States (comma-separated codes)</span>
                <input
                  type="text"
                  value={preferredStatesText}
                  onChange={(e) => setPreferredStatesText(e.target.value)}
                  placeholder="MH, KA, DL, GJ"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold">Excluded States (auto-ignore)</span>
                <input
                  type="text"
                  value={excludedStatesText}
                  onChange={(e) => setExcludedStatesText(e.target.value)}
                  placeholder="Leave blank for All-India"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                />
              </label>
              <div className="col-span-full flex justify-end">
                <Button type="submit" disabled={busy || !liveUser}>
                  {busy ? "Saving & Re-Scoring..." : "Save Rules & Re-Score All Tenders"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Live Imported Tenders Table with Explainable Match Reasons */}
      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>
              Imported Tenders &amp; Match Explanations ({filteredTenders.length} of {tenders.length})
            </CardTitle>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
                <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={tenderSearch}
                  onChange={(e) => setTenderSearch(e.target.value)}
                  placeholder="Filter bid, buyer, model..."
                  className="bg-transparent text-xs focus:outline-none"
                />
              </div>
              {(["all", "matched", "needs_review", "ignored"] as const).map((status) => (
                <Button
                  key={status}
                  size="sm"
                  variant={matchFilter === status ? "primary" : "secondary"}
                  onClick={() => setMatchFilter(status)}
                >
                  {status === "all"
                    ? "All"
                    : status === "matched"
                    ? "Matched"
                    : status === "needs_review"
                    ? "Needs Review"
                    : "Ignored"}
                </Button>
              ))}
              {filteredTenders.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsvFile(
                      "bidcommand-imported-tenders.csv",
                      [
                        "Portal",
                        "Bid Number",
                        "Title",
                        "Buyer",
                        "State",
                        "Match Status",
                        "Score %",
                        "Models",
                        "Est Value INR",
                        "Closing (IST)",
                      ],
                      filteredTenders.map((t) => [
                        t.portal_name,
                        t.bid_number,
                        t.title,
                        t.buyer_name,
                        t.state_code ?? "IN",
                        t.match_status,
                        t.match_score,
                        (t.matched_products ?? []).join("; "),
                        t.estimated_value_inr ?? "",
                        formatIstDateTime(t.closing_at),
                      ])
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </Button>
              )}
            </div>
          </div>

          <SavedViewsBar
            screenKey="intake_imported_tenders"
            currentFilter={{ matchFilter, tenderSearch }}
            onApplyFilter={(f) => {
              setMatchFilter(
                f.matchFilter === "matched" ||
                  f.matchFilter === "needs_review" ||
                  f.matchFilter === "ignored"
                  ? f.matchFilter
                  : "all"
              );
              setTenderSearch(typeof f.tenderSearch === "string" ? f.tenderSearch : "");
            }}
          />
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {filteredTenders.length === 0 ? (
            <div className="flex items-center gap-2 p-5 text-sm text-[var(--text-secondary)]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                No tenders imported yet. Upload a bid PDF, import a CSV file, or paste a tender
                alert email above.
              </span>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Portal &amp; Bid Number</th>
                  <th className="px-4 py-2.5">Title, Models &amp; Why It Matched</th>
                  <th className="px-4 py-2.5">Match Score</th>
                  <th className="px-4 py-2.5">Est. Value</th>
                  <th className="px-4 py-2.5">Closing (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredTenders.map((t) => (
                  <tr key={t.id} className="align-top hover:bg-[var(--bg-muted)]/40">
                    <td className="px-4 py-3 text-xs">
                      <p className="font-semibold">{t.portal_name}</p>
                      <p className="font-mono text-[var(--text-secondary)]">{t.bid_number}</p>
                      {t.corrigendum_count > 0 && (
                        <Badge variant="gold" className="mt-1">
                          <FileDiff className="h-3 w-3" />
                          <span>{t.corrigendum_count} Corrigenda</span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold">{t.title}</span>
                        {t.is_sample_data && <Badge variant="gold">[SAMPLE DATA]</Badge>}
                      </div>
                      <p className="mt-0.5 text-[var(--text-secondary)]">
                        {t.buyer_name} {t.state_code ? `• ${t.state_code}` : ""}{" "}
                        {t.category ? `• ${t.category}` : ""}
                      </p>
                      {Array.isArray(t.matched_products) && t.matched_products.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {t.matched_products.map((prod) => (
                            <Badge key={prod} variant="brand">
                              <span>Model: {prod}</span>
                            </Badge>
                          ))}
                        </div>
                      )}
                      {Array.isArray(t.match_reasons) && t.match_reasons.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                          {t.match_reasons.map((r, idx) => (
                            <li key={idx}>
                              • {r.message}{" "}
                              {r.points > 0 ? (
                                <span className="font-mono font-semibold text-[var(--status-go)]">
                                  (+{r.points})
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {t.match_status === "matched" ? (
                        <Badge variant="go">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Matched ({t.match_score}%)</span>
                        </Badge>
                      ) : t.match_status === "needs_review" ? (
                        <Badge variant="fix">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>Needs Review ({t.match_score}%)</span>
                        </Badge>
                      ) : (
                        <Badge variant="neutral">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          <span>Ignored</span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                      {formatInrLakhCrore(t.estimated_value_inr)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                      <div>{formatIstDateTime(t.closing_at)}</div>
                      <Link
                        href={`/workspace/qualification?tenderId=${t.id}`}
                        className="mt-1 inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-[var(--brand-blue)] hover:underline"
                      >
                        <span>Qualify Bid</span>
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Intake Runs Summary */}
      {intakeRuns.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Intake Runs ({intakeRuns.length})</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2">When (IST)</th>
                  <th className="px-4 py-2">Source</th>
                  <th className="px-4 py-2">Received</th>
                  <th className="px-4 py-2">Matched</th>
                  <th className="px-4 py-2">Duplicates Blocked</th>
                  <th className="px-4 py-2">Ignored</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {intakeRuns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2 font-mono">{formatIstDateTime(r.started_at)}</td>
                    <td className="px-4 py-2 font-semibold">
                      {r.tender_sources?.display_name ?? "Intake"}
                    </td>
                    <td className="px-4 py-2">{r.received_count}</td>
                    <td className="px-4 py-2 font-semibold text-[var(--status-go)]">
                      {r.matched_count}
                    </td>
                    <td className="px-4 py-2 font-semibold text-[var(--status-fix)]">
                      {r.duplicate_count}
                    </td>
                    <td className="px-4 py-2">{r.ignored_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
