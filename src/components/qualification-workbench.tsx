"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileSearch,
  FileText,
  Flag,
  Scale,
  Languages,
  Layers,
  Lock,
  Play,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WorkspaceHero } from "@/components/ui/workspace-hero";
import { formatIstDateTime, sanitizeCsvCell } from "@/lib/formatters";
import type { QualificationEvaluationResult } from "@/lib/qualification";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";

interface TenderSummaryRow {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  buyer_name: string;
  category?: string | null;
  state_code: string | null;
  stage: string;
  closing_at: string;
  is_sample_data: boolean;
}

interface ExtractionRow {
  id: number;
  tender_id: number;
  source_file_name: string;
  field_key: string;
  field_label: string;
  extracted_value_text: string | null;
  extracted_payload: Record<string, unknown>;
  page_number: number;
  source_snippet: string;
  confidence_score: number;
  ocr_tool_used: string;
  llm_provider_used: string;
  human_verified: boolean;
  created_at?: string;
}

interface AttemptTraceItem {
  engine_key: string;
  engine_category: string;
  cost_tier: string;
  outcome: string;
  failover_to_engine: string | null;
  latency_ms: number;
  estimated_cost_inr: number;
  detail: string;
  created_at?: string;
}

export function QualificationWorkbench() {
  const { role } = useBidCommandShell();
  const isInternal = ALL_INTERNAL_ROLES.includes(role);
  const canEdit = role !== "finance" && isInternal;
  const searchParams = useSearchParams();
  const initialQueryTenderId = Number(searchParams.get("tenderId") || "");

  const [tenders, setTenders] = useState<TenderSummaryRow[]>([]);
  const [selectedTenderId, setSelectedTenderId] = useState<number | "">(
    Number.isFinite(initialQueryTenderId) && initialQueryTenderId > 0 ? initialQueryTenderId : ""
  );
  const [extractions, setExtractions] = useState<ExtractionRow[]>([]);
  const [tenderDocuments, setTenderDocuments] = useState<
    Array<{
      id: number;
      tender_id: number;
      doc_kind: string;
      file_name: string;
      storage_path: string;
      page_count: number | null;
      created_at: string;
    }>
  >([]);
  const [openingDocId, setOpeningDocId] = useState<number | null>(null);
  const [aiLogs, setAiLogs] = useState<Array<Record<string, unknown>>>([]);
  const [latestAttempts, setLatestAttempts] = useState<AttemptTraceItem[]>([]);
  const [pythonWorker, setPythonWorker] = useState<{ status: "online" | "offline"; url: string }>({
    status: "offline",
    url: "http://127.0.0.1:8001",
  });
  const [needsPhase2Sql, setNeedsPhase2Sql] = useState(false);

  const [inputMode, setInputMode] = useState<"pdf" | "stored" | "text">("pdf");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedDocName, setPastedDocName] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [onlyUnverified, setOnlyUnverified] = useState(false);

  const [running, setRunning] = useState(false);
  const [evaluatingMatrix, setEvaluatingMatrix] = useState(false);
  const [updatingStage, setUpdatingStage] = useState(false);
  const [matrixEval, setMatrixEval] = useState<QualificationEvaluationResult | null>(null);
  const [representations, setRepresentations] = useState<Array<Record<string, unknown>>>([]);
  const [scanningReps, setScanningReps] = useState(false);
  const [extraAtcCheck, setExtraAtcCheck] = useState("");
  const [clarifications, setClarifications] = useState<Array<Record<string, unknown>>>([]);
  const [clarSummary, setClarSummary] = useState("");
  const [clarDetail, setClarDetail] = useState("");
  const [clarDueIst, setClarDueIst] = useState("");
  const [clarUrgency, setClarUrgency] = useState<"normal" | "urgent" | "critical">("urgent");
  const [savingClar, setSavingClar] = useState(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const applyPayload = useCallback(
    (data: Record<string, unknown>, tenderFilter?: number | "") => {
      setNeedsPhase2Sql(Boolean(data.needsPhase2Sql));
      const tenderList = Array.isArray(data.tenders)
        ? (data.tenders as TenderSummaryRow[])
        : [];
      setTenders(tenderList);
      if (!tenderFilter && tenderList.length > 0) {
        setSelectedTenderId((prev) => (prev === "" ? tenderList[0].id : prev));
      }
      const nextExtractions = Array.isArray(data.extractions)
        ? (data.extractions as ExtractionRow[])
        : [];
      setExtractions(nextExtractions);
      setTenderDocuments(
        Array.isArray(data.documents)
          ? (data.documents as Array<{
              id: number;
              tender_id: number;
              doc_kind: string;
              file_name: string;
              storage_path: string;
              page_count: number | null;
              created_at: string;
            }>)
          : []
      );
      setAiLogs(
        Array.isArray(data.aiLogs) ? (data.aiLogs as Array<Record<string, unknown>>) : []
      );
      if (data.pythonWorker && typeof data.pythonWorker === "object") {
        setPythonWorker(data.pythonWorker as { status: "online" | "offline"; url: string });
      }
    },
    []
  );

  const loadData = useCallback(
    async (tenderFilter?: number | "") => {
      const query = tenderFilter ? `?tenderId=${tenderFilter}` : "";
      const res = await fetch(`/api/extractions${query}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setErrorBanner(data?.error ?? "Unable to load qualification workspace.");
        return;
      }
      applyPayload(data, tenderFilter);
    },
    [applyPayload]
  );

  useEffect(() => {
    if (!isInternal) return;
    let cancelled = false;
    const query = selectedTenderId ? `?tenderId=${selectedTenderId}` : "";
    fetch(`/api/extractions${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          applyPayload(data, selectedTenderId);
        }
      })
      .catch(() => {
        // Ignore abort/offline fetch
      });
    fetch(`/api/representations${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((repData) => {
        if (!cancelled && repData) {
          setRepresentations(Array.isArray(repData.representations) ? repData.representations : []);
        }
      })
      .catch(() => {});
    fetch(`/api/clarifications${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((clarData) => {
        if (!cancelled && clarData) {
          setClarifications(Array.isArray(clarData.clarifications) ? clarData.clarifications : []);
        }
      })
      .catch(() => {});
    fetch(`/api/qualification/matrix${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((matrixData) => {
        if (!cancelled && matrixData) {
          setMatrixEval(
            (matrixData.evaluation as QualificationEvaluationResult | null) ?? null
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isInternal, selectedTenderId, applyPayload]);

  const handleScanRepresentations = async (overrideExtractions?: ExtractionRow[]) => {
    const sourceRows = overrideExtractions ?? extractions;
    const selectedTender = tenders.find((t) => t.id === selectedTenderId);
    setScanningReps(true);
    try {
      const res = await fetch("/api/representations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "scan",
          tenderId: selectedTenderId || null,
          tenderTitle: selectedTender?.title ?? "Tender Document Qualification",
          portalName: selectedTender?.portal_name ?? "",
          bidNumber: selectedTender?.bid_number ?? "",
          additionalText: extraAtcCheck,
          previewExtractions: sourceRows.map((row) => ({
            field_key: row.field_key,
            field_label: row.field_label,
            extracted_value_text: row.extracted_value_text ?? null,
            extracted_payload: row.extracted_payload ?? {},
            source_file_name: row.source_file_name,
            page_number: row.page_number,
            source_snippet: row.source_snippet,
            confidence_score: Number(row.confidence_score),
          })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(json.representations)) {
        setRepresentations(json.representations);
      }
    } finally {
      setScanningReps(false);
    }
  };

  const handleRepresentationStatus = async (
    rep: Record<string, unknown>,
    nextStatus: "DRAFT" | "HUMAN_APPROVED" | "SUBMITTED" | "DISMISSED"
  ) => {
    if (!canEdit) return;
    const repId = Number(rep.id);
    if (repId < 0) {
      if (nextStatus === "SUBMITTED" && rep.review_status !== "HUMAN_APPROVED") {
        setErrorBanner(
          "Safety Gate: A representation MUST be marked HUMAN_APPROVED before Submitted."
        );
        return;
      }
      setRepresentations((prev) =>
        prev.map((item) => (Number(item.id) === repId ? { ...item, review_status: nextStatus } : item))
      );
      return;
    }

    const res = await fetch("/api/representations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update",
        repId,
        nextStatus,
        draftRepresentationText: String(rep.draft_representation_text ?? ""),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorBanner(json.error ?? "Failed to update representation.");
      return;
    }
    setRepresentations((prev) =>
      prev.map((item) => (Number(item.id) === repId ? json.representation : item))
    );
  };

  const handleCreateClarification = async () => {
    if (!canEdit) return;
    if (clarSummary.trim().length < 5 || clarDetail.trim().length < 5) {
      setErrorBanner("Enter a short clarification subject and question detail.");
      return;
    }
    setErrorBanner(null);
    setSavingClar(true);
    try {
      const res = await fetch("/api/clarifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          tenderId: selectedTenderId || null,
          questionSummary: clarSummary,
          requestDetail: clarDetail,
          responseDueAt: clarDueIst,
          urgency: clarUrgency,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Failed to log buyer clarification.");
        return;
      }
      if (json.clarification) {
        setClarifications((prev) => [json.clarification, ...prev]);
      }
      setClarSummary("");
      setClarDetail("");
      setStatusMessage(
        `Logged ${String(json.urgency ?? clarUrgency).toUpperCase()} clarification${
          json.alertCreated
            ? " and triggered an urgent alert on your Home Action Center!"
            : "."
        }`
      );
    } finally {
      setSavingClar(false);
    }
  };

  const handleClarificationStatus = async (
    clar: Record<string, unknown>,
    nextStatus: "DRAFTED" | "SUBMITTED" | "CLOSED"
  ) => {
    const id = Number(clar.id);
    if (id < 0) {
      setClarifications((prev) =>
        prev.map((c) => (Number(c.id) === id ? { ...c, status: nextStatus } : c))
      );
      return;
    }
    const res = await fetch("/api/clarifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_status", clarificationId: id, nextStatus }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.clarification) {
      setClarifications((prev) =>
        prev.map((c) => (Number(c.id) === id ? json.clarification : c))
      );
    }
  };

  const handleEvaluateMatrix = async (overrideExtractions?: ExtractionRow[]) => {
    const sourceRows = overrideExtractions ?? extractions;
    const selectedTender = tenders.find((t) => t.id === selectedTenderId);
    setEvaluatingMatrix(true);
    try {
      const res = await fetch("/api/qualification/matrix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "evaluate",
          tenderId: selectedTenderId || null,
          tenderTitle: selectedTender?.title ?? "Tender Qualification",
          tenderCategory: selectedTender?.category ?? "Desktop Computers",
          closingAt: selectedTender?.closing_at ?? null,
          previewExtractions: sourceRows.map((row) => ({
            field_key: row.field_key,
            field_label: row.field_label,
            extracted_value_text: row.extracted_value_text ?? null,
            extracted_payload: row.extracted_payload ?? {},
            source_file_name: row.source_file_name,
            page_number: row.page_number,
            source_snippet: row.source_snippet,
            confidence_score: Number(row.confidence_score),
          })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.evaluation) {
        setMatrixEval(json.evaluation as QualificationEvaluationResult);
      }
    } finally {
      setEvaluatingMatrix(false);
    }
  };

  const handleRunExtraction = async () => {
    if (!canEdit) {
      setErrorBanner(`Role "${role}" is view-only here.`);
      return;
    }
    setErrorBanner(null);
    setStatusMessage(null);
    setRunning(true);

    try {
      let res: Response;
      if (inputMode === "pdf") {
        if (!selectedFile) {
          setErrorBanner("Choose a PDF file first.");
          setRunning(false);
          return;
        }
        const formData = new FormData();
        formData.append("file", selectedFile);
        if (selectedTenderId) formData.append("tenderId", String(selectedTenderId));
        res = await fetch("/api/extractions/run", { method: "POST", body: formData });
      } else if (inputMode === "text") {
        if (pastedText.trim().length < 20) {
          setErrorBanner("Paste at least 20 characters of Hindi or English tender text.");
          setRunning(false);
          return;
        }
        res = await fetch("/api/extractions/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenderId: selectedTenderId || null,
            sourceFileName: pastedDocName.trim() || "pasted-tender.pdf",
            rawText: pastedText,
            mode: "raw_text",
          }),
        });
      } else {
        if (!selectedTenderId) {
          setErrorBanner("Select a tender linked to an uploaded PDF first, or switch to Upload PDF.");
          setRunning(false);
          return;
        }
        res = await fetch("/api/extractions/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenderId: Number(selectedTenderId),
            mode: "stored_document",
          }),
        });
      }

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Extraction failed.");
        setRunning(false);
        return;
      }

      setExtractions(json.extractions ?? []);
      setLatestAttempts(json.attempts ?? []);
      setNeedsPhase2Sql(Boolean(json.needsPhase2Sql));
      setStatusMessage(
        `Extracted ${json.extractions?.length ?? 0} cited clauses using OCR="${json.ocrToolUsed}" and AI="${json.llmProviderUsed}"${
          json.usedPythonWorker ? " (via Python OCR Worker)" : " (built-in Next.js relay)"
        }.`
      );
      await handleEvaluateMatrix(json.extractions ?? []);
      await handleScanRepresentations(json.extractions ?? []);
      loadData(selectedTenderId);
    } finally {
      setRunning(false);
    }
  };

  const exportMatrixCsv = () => {
    if (!matrixEval) return;
    const header = [
      "Outcome",
      "Clause",
      "Reason",
      "Matched YURAPC Model",
      "Owner Role",
      "Due Date (IST)",
      "Source Doc",
      "Source Page",
    ];
    const rows = matrixEval.matrixRows.map((r) => [
      sanitizeCsvCell(r.outcome),
      sanitizeCsvCell(r.clauseTitle),
      sanitizeCsvCell(r.outcomeReason),
      sanitizeCsvCell(r.bestModelCode ?? ""),
      sanitizeCsvCell(r.ownerRoleHint),
      sanitizeCsvCell(formatIstDateTime(r.dueAt)),
      sanitizeCsvCell(r.sourceDoc ?? ""),
      sanitizeCsvCell(r.sourcePage ? String(r.sourcePage) : ""),
    ]);
    const csv = [header.join(","), ...rows.map((row) => row.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bidcommand-qualification-matrix.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleVerified = async (row: ExtractionRow) => {
    if (!canEdit) return;
    if (row.id < 0) {
      setExtractions((prev) =>
        prev.map((item) =>
          item.id === row.id ? { ...item, human_verified: !item.human_verified } : item
        )
      );
      return;
    }

    setVerifyingId(row.id);
    const res = await fetch(`/api/extractions/${row.id}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ humanVerified: !row.human_verified }),
    });
    const json = await res.json().catch(() => ({}));
    setVerifyingId(null);
    if (!res.ok) {
      setErrorBanner(json.error ?? "Could not update verification status.");
      return;
    }
    setExtractions((prev) => prev.map((item) => (item.id === row.id ? json.extraction : item)));
  };

  const filteredExtractions = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return extractions.filter((row) => {
      if (onlyUnverified && row.human_verified) return false;
      if (!q) return true;
      return (
        row.field_label.toLowerCase().includes(q) ||
        row.field_key.toLowerCase().includes(q) ||
        (row.extracted_value_text ?? "").toLowerCase().includes(q) ||
        row.source_snippet.toLowerCase().includes(q)
      );
    });
  }, [extractions, searchFilter, onlyUnverified]);

  const exportCsv = () => {
    const header = [
      "Field",
      "Extracted Value",
      "Source Document",
      "Page #",
      "Exact Source Quote",
      "Confidence %",
      "OCR Tool",
      "AI Engine",
      "Human Verified",
    ];
    const rows = filteredExtractions.map((row) => [
      sanitizeCsvCell(row.field_label),
      sanitizeCsvCell(row.extracted_value_text ?? ""),
      sanitizeCsvCell(row.source_file_name),
      sanitizeCsvCell(String(row.page_number)),
      sanitizeCsvCell(row.source_snippet),
      sanitizeCsvCell(String(row.confidence_score)),
      sanitizeCsvCell(row.ocr_tool_used),
      sanitizeCsvCell(row.llm_provider_used),
      sanitizeCsvCell(row.human_verified ? "YES" : "NO"),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bidcommand-cited-requirements.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!isInternal) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Internal Only (Rule #5)</span>
          </Badge>
          <h1 className="text-lg font-semibold">Tender Qualification Restricted</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            SI Partners can access only the Partner Portal. Internal compliance and qualification
            extractions stay isolated inside YURAPC.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Runtime Status */}
      <WorkspaceHero
        eyebrow="Phase 2 • Bilingual Extraction & Qualification"
        title="Qualify:"
        accentTitle="Hindi/English PDF & Cited AI"
        subtitle={
          <>
            Reads bid PDFs and ATC clauses in English or Hindi. Every extracted item strictly
            displays its <strong>source file, page number, verbatim quote, and confidence score</strong>.
          </>
        }
        actions={
          <>
            <Badge variant={pythonWorker.status === "online" ? "go" : "fix"}>
              <Cpu className="h-3.5 w-3.5" />
              <span>
                {pythonWorker.status === "online"
                  ? "Python OCR Worker Online"
                  : "Built-In Relay Active (Optional Python Worker Offline)"}
              </span>
            </Badge>
            <Badge variant="gold">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Rule #3 Strict Citations</span>
            </Badge>
            <Link
              href={
                selectedTenderId
                  ? `/workspace/bid-prep?tenderId=${selectedTenderId}`
                  : "/workspace/bid-prep"
              }
            >
              <Button size="sm" variant="secondary">
                Open Bid Prep →
              </Button>
            </Link>
            {(role === "leadership" || role === "finance" || role === "admin") && (
              <Link
                href={
                  selectedTenderId
                    ? `/workspace/pricing?tenderId=${selectedTenderId}`
                    : "/workspace/pricing"
                }
              >
                <Button size="sm" variant="ghost">
                  Pricing Desk →
                </Button>
              </Link>
            )}
          </>
        }
      />

      {needsPhase2Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 2"
          description="Preview extraction works right now; complete Phases 2–4 SQL setup in Admin so extracted clauses save permanently in Supabase."
        />
      )}

      {errorBanner && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] px-4 py-3 text-sm font-medium text-[var(--status-nogo)]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--status-go)]/40 bg-[var(--status-go-bg)] px-4 py-3 text-sm font-medium text-[var(--status-go)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* 4-Step Interactive Qualification Stepper */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            href: "#step-extract",
            num: "Step 1",
            label: "PDF & Cited Clauses",
            count: `${extractions.length} cited`,
            active: extractions.length > 0,
          },
          {
            href: "#step-matrix",
            num: "Step 2",
            label: "GO / FIX / NO-GO Matrix",
            count: matrixEval ? `${matrixEval.matrixRows.length} rules` : "Pending",
            active: Boolean(matrixEval),
          },
          {
            href: "#step-representations",
            num: "Step 3",
            label: "Representations",
            count: `${representations.length} flagged`,
            active: representations.length > 0,
          },
          {
            href: "#step-clarifications",
            num: "Step 4",
            label: "Buyer Clarifications",
            count: `${clarifications.length} logged`,
            active: clarifications.length > 0,
          },
        ].map((step) => (
          <a
            key={step.href}
            href={step.href}
            className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs shadow-2xs transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--brand-blue)] hover:shadow-[var(--shadow-card)]"
          >
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                {step.num}
              </div>
              <div className="mt-0.5 font-semibold text-[var(--text-primary)]">{step.label}</div>
            </div>
            <Badge variant={step.active ? "brand" : "neutral"}>
              <span className="tabular-nums">{step.count}</span>
            </Badge>
          </a>
        ))}
      </div>

      {/* Extraction Runner Card */}
      {selectedTenderId && (() => {
        const activeTender = tenders.find((t) => t.id === selectedTenderId);
        const canUpdateStage = ["admin", "leadership", "bid_manager", "bid_executive"].includes(role);
        if (!activeTender) return null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--text-secondary)]">Active Tender Stage:</span>
              <Badge variant="brand">
                <span>{activeTender.stage}</span>
              </Badge>
              <span className="font-mono text-[var(--text-secondary)]">
                {activeTender.portal_name} • {activeTender.bid_number}
              </span>
            </div>
            {canUpdateStage && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-secondary)]">Move to:</span>
                {(["Reviewing", "Go", "Preparing"] as const).map((nextStage) => (
                  <Button
                    key={nextStage}
                    size="sm"
                    variant={activeTender.stage === nextStage ? "primary" : "secondary"}
                    disabled={updatingStage || activeTender.stage === nextStage}
                    onClick={async () => {
                      setUpdatingStage(true);
                      setErrorBanner(null);
                      try {
                        const res = await fetch(`/api/tenders/${activeTender.id}/stage`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ stage: nextStage }),
                        });
                        const json = await res.json().catch(() => ({}));
                        if (!res.ok) {
                          setErrorBanner(json.error ?? "Failed to update tender stage.");
                          return;
                        }
                        setTenders((prev) =>
                          prev.map((row) =>
                            row.id === activeTender.id ? { ...row, stage: nextStage } : row
                          )
                        );
                        setStatusMessage(
                          `Moved ${activeTender.bid_number} to pipeline stage "${nextStage}".`
                        );
                      } finally {
                        setUpdatingStage(false);
                      }
                    }}
                  >
                    <span>{nextStage}</span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      <Card id="step-extract">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileSearch className="h-4 w-4 text-[var(--brand-blue)]" />
            Step 1: Read Bid Document &amp; Extract Requirements
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Link Extraction to Tender
              </label>
              <select
                value={selectedTenderId}
                onChange={(e) =>
                  setSelectedTenderId(e.target.value ? Number(e.target.value) : "")
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="">-- Select an Imported Tender (or Upload PDF below) --</option>
                {tenders.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.portal_name} • {t.bid_number} — {t.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Choose Document Input Method
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={inputMode === "pdf" ? "primary" : "secondary"}
                  onClick={() => setInputMode("pdf")}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload PDF</span>
                </Button>
                <Button
                  size="sm"
                  variant={inputMode === "stored" ? "primary" : "secondary"}
                  onClick={() => setInputMode("stored")}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Stored Tender PDF</span>
                </Button>
                <Button
                  size="sm"
                  variant={inputMode === "text" ? "primary" : "secondary"}
                  onClick={() => setInputMode("text")}
                >
                  <Languages className="h-3.5 w-3.5" />
                  <span>Paste Hindi/English Text</span>
                </Button>
              </div>
            </div>
          </div>

          {inputMode === "stored" && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-secondary)]">
              Reads the latest bid PDF already uploaded for the selected tender from private Supabase Storage and extracts cited requirements via OCR + Free AI.
            </div>
          )}

          {tenderDocuments.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">
                Stored Bid PDFs ({tenderDocuments.length}):
              </span>
              <div className="flex flex-wrap gap-2">
                {tenderDocuments.slice(0, 4).map((doc) => (
                  <Button
                    key={doc.id}
                    size="sm"
                    variant="secondary"
                    disabled={openingDocId === doc.id}
                    onClick={async () => {
                      setOpeningDocId(doc.id);
                      setErrorBanner(null);
                      try {
                        const res = await fetch(
                          `/api/storage/signed-url?bucket=tender-documents&path=${encodeURIComponent(
                            doc.storage_path
                          )}`
                        );
                        const json = await res.json().catch(() => ({}));
                        if (!res.ok || !json.signedUrl) {
                          setErrorBanner(json.error ?? "Could not open stored PDF.");
                          return;
                        }
                        window.open(json.signedUrl, "_blank", "noopener,noreferrer");
                      } finally {
                        setOpeningDocId(null);
                      }
                    }}
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>
                      {openingDocId === doc.id ? "Opening..." : `Open ${doc.file_name}`}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          )}

          {inputMode === "pdf" && (
            <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="text-sm"
              />
              <p className="text-xs text-[var(--text-secondary)]">
                Digital PDFs extract automatically. For scanned/image-only Hindi or English PDFs,
                start the local Python worker (<code>uvicorn worker.app:app --port 8001</code>) with
                Docling/PaddleOCR/Tesseract.
              </p>
            </div>
          )}

          {inputMode === "text" && (
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={pastedDocName}
                onChange={(e) => setPastedDocName(e.target.value)}
                placeholder="Document File Name (e.g. GeM-ATC-Notice.pdf)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm"
              />
              <textarea
                rows={4}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste Hindi or English clauses here... (Optionally separate pages with --- PAGE 2 ---)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--text-secondary)]">
              Uses Admin-configured Free AI Relay (Gemini Free → Groq Free → OpenRouter :free → $0
              Bilingual Parser) unless you switch to Paid Best-Result in{" "}
              <Link href="/admin" className="font-semibold text-[var(--brand-blue)] underline">
                Admin Console
              </Link>
              .
            </p>
            <Button disabled={running || !canEdit} onClick={handleRunExtraction}>
              <Play className="h-3.5 w-3.5" />
              <span>{running ? "Extracting & Citing..." : "Run Extraction Now"}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* AI Relay Execution Trace */}
      {(latestAttempts.length > 0 || aiLogs.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--brand-blue)]" />
              AI Relay Execution &amp; Failover Trace (Cost Kept Transparent)
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {(latestAttempts.length > 0 ? latestAttempts : aiLogs.slice(0, 6)).map(
              (attempt, index) => {
                const outcome = String(attempt.outcome ?? "succeeded");
                const costInr = Number(attempt.estimated_cost_inr ?? 0);
                return (
                  <div
                    key={index}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">
                        {String(attempt.engine_key)}
                      </span>
                      <Badge variant={outcome === "succeeded" ? "go" : "fix"}>
                        {outcome === "succeeded" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        <span>{outcome}</span>
                      </Badge>
                      {attempt.failover_to_engine ? (
                        <span className="text-[var(--text-secondary)]">
                          → failed over to <strong>{String(attempt.failover_to_engine)}</strong>
                        </span>
                      ) : null}
                      {attempt.detail ? (
                        <span className="text-[var(--text-secondary)]">
                          — {String(attempt.detail)}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[var(--text-secondary)]">
                      <span>{String(attempt.latency_ms ?? 0)} ms</span>
                      <span>₹{costInr.toFixed(2)}</span>
                      {attempt.created_at ? (
                        <span>{formatIstDateTime(String(attempt.created_at))}</span>
                      ) : null}
                    </div>
                  </div>
                );
              }
            )}
          </CardContent>
        </Card>
      )}

      {/* Cited Requirements Table */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--brand-blue)]" />
            Cited Bid Requirements ({filteredExtractions.length})
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
              <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter clause or quote..."
                className="bg-transparent text-xs focus:outline-none"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={onlyUnverified}
                onChange={(e) => setOnlyUnverified(e.target.checked)}
              />
              <span>Needs Human Check</span>
            </label>
            <Button
              size="sm"
              variant="secondary"
              disabled={filteredExtractions.length === 0}
              onClick={exportCsv}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredExtractions.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[var(--text-secondary)]">
              No extracted requirements loaded yet. Click <strong>Run Extraction Now</strong> above
              after uploading a bid PDF, selecting a stored tender document, or pasting bid text.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {filteredExtractions.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-col gap-2 p-4 hover:bg-[var(--bg-muted)]/30"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{row.field_label}</span>
                      <Badge variant="brand">
                        <span>Page {row.page_number}</span>
                      </Badge>
                      <Badge
                        variant={
                          row.confidence_score >= 85
                            ? "go"
                            : row.confidence_score >= 60
                            ? "fix"
                            : "nogo"
                        }
                      >
                        <span>{Math.round(row.confidence_score)}% Confidence</span>
                      </Badge>
                      <Badge variant={row.human_verified ? "go" : "neutral"}>
                        {row.human_verified ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Human Verified</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="h-3 w-3" />
                            <span>Needs Review</span>
                          </>
                        )}
                      </Badge>
                    </div>

                    <Button
                      size="sm"
                      variant={row.human_verified ? "secondary" : "primary"}
                      disabled={!canEdit || verifyingId === row.id}
                      onClick={() => handleToggleVerified(row)}
                    >
                      {verifyingId === row.id
                        ? "Saving..."
                        : row.human_verified
                        ? "Unverify"
                        : "Mark Verified"}
                    </Button>
                  </div>

                  {row.extracted_value_text && (
                    <div className="text-sm font-medium text-[var(--text-primary)]">
                      {row.extracted_value_text}
                    </div>
                  )}

                  <blockquote className="rounded-lg border-l-4 border-[var(--brand-blue)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    “{row.source_snippet}”
                  </blockquote>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                    <span>
                      Source: <strong>{row.source_file_name}</strong> (Page {row.page_number})
                    </span>
                    <span>•</span>
                    <span>
                      OCR: <code>{row.ocr_tool_used}</code>
                    </span>
                    <span>•</span>
                    <span>
                      AI Engine: <code>{row.llm_provider_used}</code>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 2 & Step 3: Best YURAPC Model Fit, Spec Shortfalls & GO / FIX / NO-GO Matrix */}
      <Card id="step-matrix">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[var(--brand-blue)]" />
              Step 2: Best YURAPC Model Match &amp; Clause-by-Clause GO / FIX / NO-GO Matrix
            </CardTitle>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Rule #4 Guarantee: Missing, unverified, or ambiguous data always returns{" "}
              <strong>FIX</strong> (never GO).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link href="/workspace/rules-rejections">
              <Button size="sm" variant="secondary">
                <span>Edit Eligibility Rules</span>
              </Button>
            </Link>
            {matrixEval && (
              <Button size="sm" variant="secondary" onClick={exportMatrixCsv}>
                <Download className="h-3.5 w-3.5" />
                <span>Export Matrix CSV</span>
              </Button>
            )}
            <Button
              size="sm"
              disabled={evaluatingMatrix || !canEdit}
              onClick={() => handleEvaluateMatrix()}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{evaluatingMatrix ? "Evaluating..." : "Evaluate GO / FIX / NO-GO Matrix"}</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-5">
          {!matrixEval ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-6 text-center text-sm text-[var(--text-secondary)]">
              Click <strong>Evaluate GO / FIX / NO-GO Matrix</strong> (or run Extraction above) to
              match the best YURAPC product model, inspect specification shortfalls, and compute every
              clause owner &amp; due date.
            </div>
          ) : (
            <>
              {/* Summary Bar */}
              <div className="grid gap-3 md:grid-cols-4">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                  <div className="text-xs text-[var(--text-secondary)]">Overall Qualification</div>
                  <div className="mt-1 flex items-center gap-2">
                    <Badge
                      variant={
                        matrixEval.overallVerdict === "GO"
                          ? "go"
                          : matrixEval.overallVerdict === "FIX"
                          ? "fix"
                          : "nogo"
                      }
                    >
                      {matrixEval.overallVerdict === "GO" ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : matrixEval.overallVerdict === "FIX" ? (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      <span>{matrixEval.overallVerdict}</span>
                    </Badge>
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                  <div className="text-xs text-[var(--text-secondary)]">Clause Breakdown</div>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs font-semibold">
                    <span className="text-[var(--status-go)]">{matrixEval.goCount} GO</span>
                    <span>•</span>
                    <span className="text-[var(--status-fix)]">{matrixEval.fixCount} FIX</span>
                    <span>•</span>
                    <span className="text-[var(--status-nogo)]">{matrixEval.noGoCount} NO-GO</span>
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 md:col-span-2">
                  <div className="text-xs text-[var(--text-secondary)]">Best-Matching YURAPC Model</div>
                  {matrixEval.bestMatch ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Layers className="h-4 w-4 text-[var(--brand-blue)]" />
                      <span className="font-mono text-sm font-bold">
                        {matrixEval.bestMatch.product.model_code}
                      </span>
                      <Badge variant="brand">
                        <span>{matrixEval.bestMatch.score}% Fit</span>
                      </Badge>
                      <Badge variant={matrixEval.bestMatch.product.make_in_india_claimed ? "go" : "nogo"}>
                        <span>
                          {matrixEval.bestMatch.product.make_in_india_claimed
                            ? "Make in India Claimed"
                            : "No MII Claim"}
                        </span>
                      </Badge>
                      <Badge
                        variant={matrixEval.bestMatch.product.spec_status === "VERIFIED" ? "go" : "fix"}
                      >
                        <span>Specs: {matrixEval.bestMatch.product.spec_status}</span>
                      </Badge>
                    </div>
                  ) : (
                    <div className="mt-1 text-sm">No matching active YURAPC model found.</div>
                  )}
                  {matrixEval.runnerUps && matrixEval.runnerUps.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--text-secondary)]">
                      <span className="font-semibold">Alternates:</span>
                      {matrixEval.runnerUps.slice(0, 3).map((ru) => (
                        <Badge key={ru.product.model_code} variant="neutral">
                          <span className="font-mono">{ru.product.model_code}</span>
                          <span>• {ru.score}%</span>
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Spec Shortfalls */}
              {matrixEval.bestMatch && matrixEval.bestMatch.shortfalls.length > 0 && (
                <div className="rounded-xl border border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)]/40 p-4">
                  <div className="mb-2 text-sm font-semibold">
                    Specification &amp; Compliance Shortfalls for{" "}
                    <span className="font-mono">{matrixEval.bestMatch.product.model_code}</span> (
                    {matrixEval.bestMatch.shortfalls.length})
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {matrixEval.bestMatch.shortfalls.map((sf, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{sf.attribute}</span>
                          <Badge variant={sf.status === "NO_GO" ? "nogo" : "fix"}>
                            <span>{sf.status}</span>
                          </Badge>
                        </div>
                        <div className="mt-1 text-[var(--text-secondary)]">
                          Bid: <strong>{sf.bidRequirement}</strong> | Model:{" "}
                          <strong>{sf.productValue}</strong>
                        </div>
                        <p className="mt-1 text-[var(--text-secondary)]">{sf.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Matrix Clause Table */}
              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Requirement / Rule</th>
                      <th className="px-3 py-2.5">Evaluation &amp; Source Citation</th>
                      <th className="px-3 py-2.5">Owner &amp; Due (IST)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {matrixEval.matrixRows.map((row) => (
                      <tr key={row.ruleKey} className="align-top hover:bg-[var(--bg-muted)]/30">
                        <td className="px-3 py-3 whitespace-nowrap">
                          <Badge
                            variant={
                              row.outcome === "GO"
                                ? "go"
                                : row.outcome === "FIX"
                                ? "fix"
                                : "nogo"
                            }
                          >
                            {row.outcome === "GO" ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : row.outcome === "FIX" ? (
                              <AlertTriangle className="h-3 w-3" />
                            ) : (
                              <XCircle className="h-3 w-3" />
                            )}
                            <span>{row.outcome}</span>
                          </Badge>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <div className="font-semibold text-[var(--text-primary)]">
                            {row.clauseTitle}
                          </div>
                          <div className="mt-1 text-[var(--text-secondary)]">{row.clauseText}</div>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <div className="font-medium">{row.outcomeReason}</div>
                          {row.sourceDoc && (
                            <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                              Citation: <strong>{row.sourceDoc}</strong> (Page {row.sourcePage})
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs whitespace-nowrap">
                          <div className="font-semibold">{row.ownerRoleHint}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                            {formatIstDateTime(row.dueAt)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Step 3: Restrictive Clauses & Human-Approved Representation Drafter */}
      <Card id="step-representations">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Flag className="h-4 w-4 text-[var(--status-fix)]" />
              Step 3: Restrictive Clause Scanner &amp; Draft Representations (Human Review Required)
            </CardTitle>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Flags state registration, local office, or brand-lock ATC clauses and prepares respectful
              GFR/GeM pre-bid drafts. Nothing can be marked Submitted until approved by a human.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={scanningReps || !canEdit}
            onClick={() => handleScanRepresentations()}
          >
            <Flag className="h-3.5 w-3.5" />
            <span>{scanningReps ? "Scanning..." : "Scan & Draft Representations"}</span>
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={extraAtcCheck}
              onChange={(e) => setExtraAtcCheck(e.target.value)}
              placeholder="Optional: paste any suspect buyer-added ATC sentence (English/Hindi) to test drafting..."
              className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            />
          </div>

          {representations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5 text-center text-sm text-[var(--text-secondary)]">
              No restrictive clauses flagged yet. Click <strong>Scan &amp; Draft Representations</strong>{" "}
              after extracting requirements, or paste a suspect buyer-added ATC sentence above.
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {representations.map((rep) => {
                const repId = Number(rep.id);
                const status = String(rep.review_status ?? "DRAFT") as
                  | "DRAFT"
                  | "HUMAN_APPROVED"
                  | "SUBMITTED"
                  | "DISMISSED";
                return (
                  <div
                    key={repId}
                    className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="fix">
                          <Flag className="h-3 w-3" />
                          <span>{String(rep.clause_category)}</span>
                        </Badge>
                        <Badge
                          variant={
                            status === "HUMAN_APPROVED" || status === "SUBMITTED"
                              ? "go"
                              : status === "DISMISSED"
                              ? "neutral"
                              : "gold"
                          }
                        >
                          <span>{status}</span>
                        </Badge>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant={status === "HUMAN_APPROVED" ? "secondary" : "primary"}
                          disabled={!canEdit || status === "HUMAN_APPROVED"}
                          onClick={() => handleRepresentationStatus(rep, "HUMAN_APPROVED")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Approve Representation</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!canEdit || status !== "HUMAN_APPROVED"}
                          onClick={() => handleRepresentationStatus(rep, "SUBMITTED")}
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>Mark Manually Submitted</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!canEdit || status === "DISMISSED"}
                          onClick={() => handleRepresentationStatus(rep, "DISMISSED")}
                        >
                          <span>Dismiss</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            const letterText = String(rep.draft_representation_text ?? "");
                            const blob = new Blob([letterText], { type: "text/plain;charset=utf-8;" });
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement("a");
                            link.href = url;
                            link.download = `yurapc-representation-${String(rep.clause_category)}-${repId}.txt`;
                            link.click();
                            URL.revokeObjectURL(url);
                          }}
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Download Letter</span>
                        </Button>
                      </div>
                    </div>

                    <blockquote className="rounded border-l-4 border-[var(--status-fix)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                      Quoted Clause: “{String(rep.clause_quote)}”
                    </blockquote>
                    <p className="text-xs font-medium text-[var(--text-primary)]">
                      Risk: {String(rep.risk_reason)}
                    </p>
                    <textarea
                      rows={6}
                      value={String(rep.draft_representation_text ?? "")}
                      onChange={(e) =>
                        setRepresentations((prev) =>
                          prev.map((item) =>
                            Number(item.id) === repId
                              ? { ...item, draft_representation_text: e.target.value }
                              : item
                          )
                        )
                      }
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 4: Urgent Buyer Clarification Request Workflow */}
      <Card id="step-clarifications">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[var(--status-nogo)]" />
            Step 4: Buyer Clarification Requests &amp; Urgent Action Center Alerts
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-4">
            <input
              type="text"
              value={clarSummary}
              onChange={(e) => setClarSummary(e.target.value)}
              placeholder="Clarification Subject (e.g. Confirm BIOS Type / Service undertaking)"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm md:col-span-2"
            />
            <input
              type="text"
              value={clarDueIst}
              onChange={(e) => setClarDueIst(e.target.value)}
              placeholder="IST Due (YYYY-MM-DD HH:MM)"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            />
            <select
              value={clarUrgency}
              onChange={(e) =>
                setClarUrgency(e.target.value as "normal" | "urgent" | "critical")
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              <option value="urgent">Urgent (Warning Alert)</option>
              <option value="critical">Critical (&lt;24h Escalate)</option>
              <option value="normal">Normal Window</option>
            </select>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <textarea
              rows={2}
              value={clarDetail}
              onChange={(e) => setClarDetail(e.target.value)}
              placeholder="Exact clarification / shortfall notice received from buyer on GeM/CPPP..."
              className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            />
            <Button disabled={savingClar || !canEdit} onClick={handleCreateClarification}>
              <Bell className="h-3.5 w-3.5" />
              <span>{savingClar ? "Raising Alert..." : "Log Clarification & Alert Team"}</span>
            </Button>
          </div>

          {clarifications.length > 0 && (
            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {clarifications.map((c) => {
                const urgency = String(c.urgency ?? "urgent");
                const status = String(c.status ?? "OPEN");
                return (
                  <div
                    key={String(c.id)}
                    className="flex flex-col justify-between gap-3 p-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{String(c.question_summary)}</span>
                        <Badge
                          variant={
                            urgency === "critical" ? "nogo" : urgency === "urgent" ? "fix" : "brand"
                          }
                        >
                          <span>{urgency.toUpperCase()}</span>
                        </Badge>
                        <Badge variant={status === "SUBMITTED" || status === "CLOSED" ? "go" : "gold"}>
                          <span>{status}</span>
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">{String(c.request_detail)}</p>
                      <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                        Response Due (IST): {formatIstDateTime(String(c.response_due_at))}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!canEdit || status === "DRAFTED"}
                        onClick={() => handleClarificationStatus(c, "DRAFTED")}
                      >
                        Drafted
                      </Button>
                      <Button
                        size="sm"
                        disabled={!canEdit || status === "SUBMITTED"}
                        onClick={() => handleClarificationStatus(c, "SUBMITTED")}
                      >
                        Submitted Manually
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!canEdit || status === "CLOSED"}
                        onClick={() => handleClarificationStatus(c, "CLOSED")}
                      >
                        Close
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
