"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Archive,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileCheck2,
  FileText,
  Lock,
  Plus,
  Printer,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspaceHero } from "@/components/ui/workspace-hero";
import {
  scanTechnicalPackForPriceLeaks,
  type BidApprovalsState,
  type BidChecklistItem,
  type PacketMode,
} from "@/lib/bid-pack";
import { formatIstDateTime } from "@/lib/formatters";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";

interface TenderOption {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  buyer_name: string;
  stage: string;
  closing_at: string;
  is_sample_data: boolean;
}

interface ProductOption {
  model_code: string;
  family_name: string;
}

interface AnnexureDoc {
  fileName: string;
  title: string;
  content: string;
}

export function BidPrepWorkspace() {
  const { role } = useBidCommandShell();
  const isInternal = ALL_INTERNAL_ROLES.includes(role);
  const searchParams = useSearchParams();
  const initialQueryTenderId = Number(searchParams.get("tenderId") || "");

  const [needsPhase3Sql, setNeedsPhase3Sql] = useState(false);
  const [tenders, setTenders] = useState<TenderOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [selectedTenderId, setSelectedTenderId] = useState<number | "">(
    Number.isFinite(initialQueryTenderId) && initialQueryTenderId > 0 ? initialQueryTenderId : ""
  );

  const [packetMode, setPacketMode] = useState<PacketMode>("two_packet");
  const [matchedModelCode, setMatchedModelCode] = useState("YD100-TWR-INTEL");
  const [portalStatus, setPortalStatus] = useState("PREPARING");
  const [checklist, setChecklist] = useState<BidChecklistItem[]>([]);
  const [approvals, setApprovals] = useState<BidApprovalsState>({
    technicalApprovedBy: null,
    technicalApprovedAt: null,
    financeApprovedBy: null,
    financeApprovedAt: null,
    bidManagerApprovedBy: null,
    bidManagerApprovedAt: null,
  });
  const [annexures, setAnnexures] = useState<AnnexureDoc[]>([]);
  const [activeAnnexureIdx, setActiveAnnexureIdx] = useState(0);
  const [lastPackSha, setLastPackSha] = useState<string | null>(null);
  const [manualSubmittedByName, setManualSubmittedByName] = useState("");
  const [manualPortalRef, setManualPortalRef] = useState("");
  const [recordedSubmitInfo, setRecordedSubmitInfo] = useState<{
    by: string | null;
    at: string | null;
    ref: string | null;
  }>({ by: null, at: null, ref: null });

  const [newItemTitle, setNewItemTitle] = useState("");
  const [newItemPacket, setNewItemPacket] = useState<"technical" | "financial">("technical");

  const [saving, setSaving] = useState(false);
  const [updatingStage, setUpdatingStage] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [qualificationSummary, setQualificationSummary] = useState<{
    total: number;
    goCount: number;
    fixCount: number;
    nogoCount: number;
  } | null>(null);
  const [vaultReadiness, setVaultReadiness] = useState<{
    verifiedCertCount: number;
    totalCertCount: number;
    msmeCategory: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const applyWorkspacePayload = useCallback((data: Record<string, unknown>) => {
    setNeedsPhase3Sql(Boolean(data.needsPhase3Sql));
    const tList = (data.tenders ?? []) as TenderOption[];
    setTenders(tList);
    setProducts((data.products ?? []) as ProductOption[]);

    const ws = (data.workspace ?? {}) as Record<string, unknown>;
    if (ws.tenderId && typeof ws.tenderId === "number") {
      setSelectedTenderId((prev) => (prev === "" ? (ws.tenderId as number) : prev));
    }
    setPacketMode(ws.packetMode === "single_packet" ? "single_packet" : "two_packet");
    setMatchedModelCode(String(ws.matchedModelCode ?? "YD100-TWR-INTEL"));
    setPortalStatus(String(ws.portalSubmissionStatus ?? "PREPARING"));
    setChecklist(Array.isArray(ws.checklist) ? (ws.checklist as BidChecklistItem[]) : []);
    if (ws.approvals && typeof ws.approvals === "object") {
      setApprovals(ws.approvals as BidApprovalsState);
    }
    setLastPackSha(ws.lastPackSha256 ? String(ws.lastPackSha256) : null);
    setRecordedSubmitInfo({
      by: ws.manualSubmittedByName ? String(ws.manualSubmittedByName) : null,
      at: ws.manualSubmittedAt ? String(ws.manualSubmittedAt) : null,
      ref: ws.portalAcknowledgementRef ? String(ws.portalAcknowledgementRef) : null,
    });
    setAnnexures(Array.isArray(data.annexures) ? (data.annexures as AnnexureDoc[]) : []);
    if (data.qualificationSummary && typeof data.qualificationSummary === "object") {
      setQualificationSummary(
        data.qualificationSummary as { total: number; goCount: number; fixCount: number; nogoCount: number }
      );
    }
    if (data.vaultReadiness && typeof data.vaultReadiness === "object") {
      setVaultReadiness(
        data.vaultReadiness as { verifiedCertCount: number; totalCertCount: number; msmeCategory: string }
      );
    }
  }, []);

  useEffect(() => {
    if (!isInternal) return;
    let cancelled = false;
    const query = selectedTenderId ? `?tenderId=${selectedTenderId}` : "";
    fetch(`/api/bid-workspaces${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          applyWorkspacePayload(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isInternal, selectedTenderId, applyWorkspacePayload]);

  const liveLeakScan = useMemo(
    () =>
      scanTechnicalPackForPriceLeaks({
        packetMode,
        items: checklist,
        annexures: annexures.map((a) => ({ fileName: a.fileName, content: a.content })),
      }),
    [packetMode, checklist, annexures]
  );

  const selectedTender = useMemo(
    () => tenders.find((t) => t.id === selectedTenderId) ?? tenders[0] ?? null,
    [tenders, selectedTenderId]
  );

  const saveWorkspace = async (
    action: "save" | "approve" | "manual_handoff",
    extra?: {
      checklistOverride?: BidChecklistItem[];
      approvalRole?: "technical" | "finance" | "bid_manager";
    }
  ) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      const res = await fetch("/api/bid-workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          tenderId: selectedTender?.id ?? null,
          tenderTitle: selectedTender?.title ?? "YURAPC Tender",
          portalName: selectedTender?.portal_name ?? "GeM",
          bidNumber: selectedTender?.bid_number ?? "UNSPECIFIED-BID",
          buyerName: selectedTender?.buyer_name ?? "Government Buyer",
          packetMode,
          matchedModelCode,
          checklist: extra?.checklistOverride ?? checklist,
          approvalRole: extra?.approvalRole,
          submittedByName: manualSubmittedByName,
          portalReference: manualPortalRef,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Failed to update Bid Workspace.");
        return;
      }
      applyWorkspacePayload({
        ...json,
        tenders,
        products,
      });
      setStatusMessage(
        action === "manual_handoff"
          ? "Manual portal submission logged cleanly in Audit Trail."
          : action === "approve"
          ? `Recorded ${extra?.approvalRole} department approval.`
          : "Bid workspace checklist & auto-filled annexures updated."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleExportZip = async (packType: "technical" | "combined") => {
    setErrorBanner(null);
    setStatusMessage(null);
    setExporting(true);
    try {
      const res = await fetch("/api/bid-workspaces/export-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenderId: selectedTender?.id ?? null,
          portalName: selectedTender?.portal_name ?? "GeM",
          bidNumber: selectedTender?.bid_number ?? "UNSPECIFIED-BID",
          tenderTitle: selectedTender?.title ?? "YURAPC Bid Pack",
          buyerName: selectedTender?.buyer_name ?? "Government Buyer",
          packetMode,
          packType,
          matchedModelCode,
          checklist,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        setErrorBanner(errJson.error ?? "ZIP Export blocked.");
        return;
      }

      const sha = res.headers.get("X-BidCommand-Pack-Sha256");
      if (sha) setLastPackSha(sha);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeRef = (selectedTender?.bid_number ?? "BID-PACK").replace(/[^A-Za-z0-9._-]/g, "_");
      a.download = `YURAPC-${safeRef}-${packType.toUpperCase()}-PACK.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setPortalStatus("PACK_GENERATED");
      setStatusMessage(
        `Downloaded ${packType.toUpperCase()} ZIP Pack safely (SHA-256: ${sha ? sha.slice(0, 12) + "..." : "verified"}).`
      );
    } finally {
      setExporting(false);
    }
  };

  const handleAddChecklistItem = () => {
    if (newItemTitle.trim().length < 4) return;
    const nextItem: BidChecklistItem = {
      id: `custom-${Date.now()}`,
      title: newItemTitle.trim(),
      packetType: newItemPacket,
      ownerRole: newItemPacket === "financial" ? "Finance" : "Bid Executive",
      status: "PENDING",
      attachmentName: `${newItemTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}.txt`,
      documentText: `Prepared technical/submission note for: ${newItemTitle.trim()}`,
    };
    const nextList = [...checklist, nextItem];
    setChecklist(nextList);
    setNewItemTitle("");
    saveWorkspace("save", { checklistOverride: nextList });
  };

  if (!isInternal) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Internal Only (Rule #5)</span>
          </Badge>
          <h1 className="text-lg font-semibold">Bid Preparation Workspace Restricted</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            SI Partners cannot access YURAPC internal bid packs, annexures, or commercial approvals.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 3 • Pre-Submission Quality Gate"
        title="Bid Workspace,"
        accentTitle="Auto-Annexures & ZIP Pack"
        subtitle="Prepare checklists, collect approvals, block any accidental prices inside Technical Packets, and download clean submission ZIP packs."
        actions={
          <>
            <Badge variant={liveLeakScan.blocked ? "nogo" : "go"}>
              {liveLeakScan.blocked ? (
                <ShieldAlert className="h-3.5 w-3.5" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              <span>
                {liveLeakScan.blocked ? "Price Leak Blocked" : "Two-Packet Scan Clean"}
              </span>
            </Badge>
            <Badge variant="gold">
              <span>Status: {portalStatus}</span>
            </Badge>
          </>
        }
      />

      {needsPhase3Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 3"
          description="Showing safe preview mode. Full checklist & ZIP download work right now; run the consolidated setup SQL to save pack exports permanently."
        />
      )}

      {(qualificationSummary || vaultReadiness) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[var(--text-secondary)]">Phase 2 Readiness:</span>
            {qualificationSummary && (
              <Badge
                variant={
                  qualificationSummary.nogoCount > 0
                    ? "nogo"
                    : qualificationSummary.fixCount > 0 || qualificationSummary.total === 0
                    ? "fix"
                    : "go"
                }
              >
                <span>
                  {qualificationSummary.total === 0
                    ? "Matrix Not Evaluated Yet"
                    : `Matrix: ${qualificationSummary.goCount} GO • ${qualificationSummary.fixCount} FIX • ${qualificationSummary.nogoCount} NO-GO`}
                </span>
              </Badge>
            )}
            {vaultReadiness && (
              <Badge
                variant={
                  vaultReadiness.verifiedCertCount === vaultReadiness.totalCertCount &&
                  vaultReadiness.msmeCategory !== "UNCONFIRMED"
                    ? "go"
                    : "fix"
                }
              >
                <span>
                  Vault: {vaultReadiness.verifiedCertCount}/{vaultReadiness.totalCertCount} Certs Verified • MSME:{" "}
                  {vaultReadiness.msmeCategory}
                </span>
              </Badge>
            )}
          </div>
          <div className="flex gap-3">
            {selectedTenderId && (
              <Link
                href={`/workspace/qualification?tenderId=${selectedTenderId}`}
                className="font-semibold text-[var(--brand-blue)] hover:underline"
              >
                Open Qualification →
              </Link>
            )}
            <Link
              href="/workspace/catalogue-vault"
              className="font-semibold text-[var(--brand-blue)] hover:underline"
            >
              Verify Vault →
            </Link>
          </div>
        </div>
      )}

      {/* Selected Tender Quick Stage Transition */}
      {selectedTender && (() => {
        const canUpdateStage = ["admin", "leadership", "bid_manager", "bid_executive"].includes(role);
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--text-secondary)]">Active Tender Stage:</span>
              <Badge variant="brand">
                <span>{selectedTender.stage}</span>
              </Badge>
              <span className="font-mono text-[var(--text-secondary)]">
                {selectedTender.portal_name} • {selectedTender.bid_number}
              </span>
            </div>
            {canUpdateStage && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-secondary)]">Move to:</span>
                {(["Preparing", "Submitted", "Technical", "Financial"] as const).map((nextStage) => (
                  <Button
                    key={nextStage}
                    size="sm"
                    variant={selectedTender.stage === nextStage ? "primary" : "secondary"}
                    disabled={updatingStage || selectedTender.stage === nextStage}
                    onClick={async () => {
                      setUpdatingStage(true);
                      setErrorBanner(null);
                      try {
                        const res = await fetch(`/api/tenders/${selectedTender.id}/stage`, {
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
                          prev.map((t) =>
                            t.id === selectedTender.id ? { ...t, stage: nextStage } : t
                          )
                        );
                        setStatusMessage(`Moved tender ${selectedTender.bid_number} to ${nextStage}.`);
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

      {errorBanner && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] px-4 py-3 text-sm font-medium text-[var(--status-nogo)]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--status-go)]/40 bg-[var(--status-go-bg)] px-4 py-3 text-sm font-medium text-[var(--status-go)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Tender & Packet Configuration */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-[var(--brand-blue)]" />
            1. Tender Selection, Envelope Mode &amp; Two-Packet Price-Leak Blocker
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Active Tender
              </label>
              <select
                value={selectedTenderId}
                onChange={(e) =>
                  setSelectedTenderId(e.target.value ? Number(e.target.value) : "")
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                {tenders.length === 0 && (
                  <option value="">No live tenders imported yet</option>
                )}
                {tenders.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.portal_name} • {t.bid_number} — {t.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Bid Envelope Type
              </label>
              <select
                value={packetMode}
                onChange={(e) => setPacketMode(e.target.value as PacketMode)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                <option value="two_packet">Two-Packet Bid (Strict Technical Price Blocker ON)</option>
                <option value="single_packet">Single-Packet Bid (Combined Pack Allowed)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                YURAPC Model for Annexures
              </label>
              <select
                value={matchedModelCode}
                onChange={(e) => setMatchedModelCode(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                {products.map((p) => (
                  <option key={p.model_code} value={p.model_code}>
                    {p.model_code} — {p.family_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Price Leak Alert Box */}
          <div
            className={`rounded-xl border p-4 ${
              liveLeakScan.blocked
                ? "border-[var(--status-nogo)] bg-[var(--status-nogo-bg)]"
                : "border-[var(--status-go)]/40 bg-[var(--status-go-bg)]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                {liveLeakScan.blocked ? (
                  <ShieldAlert className="h-4 w-4 text-[var(--status-nogo)]" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-[var(--status-go)]" />
                )}
                <span>{liveLeakScan.summary}</span>
              </div>
            </div>

            {liveLeakScan.findings.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1.5 text-xs">
                {liveLeakScan.findings.map((f, idx) => (
                  <li
                    key={idx}
                    className="rounded border border-[var(--status-nogo)]/30 bg-[var(--bg-surface)] px-3 py-2"
                  >
                    <strong>{f.itemTitle}</strong> — Found <code>{f.matchedPhrase}</code> (
                    {f.reason})
                    <div className="mt-0.5 text-[var(--text-secondary)]">“{f.lineSnippet}”</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Checklist & Department Approvals */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-[var(--brand-blue)]" />
              2. Bid Pack Checklist ({checklist.length} Documents)
            </CardTitle>
            <Button size="sm" disabled={saving} onClick={() => saveWorkspace("save")}>
              <span>{saving ? "Saving..." : "Save Checklist"}</span>
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {checklist.length === 0 && (
              <EmptyState
                icon={ClipboardCheck}
                title="Select or Import a Tender First"
                description="Import a real bid in Tender Intake, then choose it above to auto-generate YURAPC's Bid Checklist, Annexures, and Two-Packet ZIP Pack."
                actionLabel="Open Tender Intake"
                actionHref="/workspace/intake"
              />
            )}
            {checklist.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{item.title}</span>
                    <Badge variant={item.packetType === "technical" ? "brand" : "gold"}>
                      <span>
                        {item.packetType === "technical"
                          ? "Packet 1: Technical"
                          : "Packet 2: Financial"}
                      </span>
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={item.packetType}
                      onChange={(e) =>
                        setChecklist((prev) =>
                          prev.map((c) =>
                            c.id === item.id
                              ? { ...c, packetType: e.target.value as "technical" | "financial" }
                              : c
                          )
                        )
                      }
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                    >
                      <option value="technical">Technical Packet</option>
                      <option value="financial">Financial Packet</option>
                    </select>
                    <select
                      value={item.status}
                      onChange={(e) =>
                        setChecklist((prev) =>
                          prev.map((c) =>
                            c.id === item.id
                              ? { ...c, status: e.target.value as BidChecklistItem["status"] }
                              : c
                          )
                        )
                      }
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                    >
                      <option value="PENDING">PENDING</option>
                      <option value="READY">READY</option>
                      <option value="APPROVED">APPROVED</option>
                    </select>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={item.documentText}
                  onChange={(e) =>
                    setChecklist((prev) =>
                      prev.map((c) =>
                        c.id === item.id ? { ...c, documentText: e.target.value } : c
                      )
                    )
                  }
                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}

            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="text"
                value={newItemTitle}
                onChange={(e) => setNewItemTitle(e.target.value)}
                placeholder="Add custom bid document / annexure title..."
                className="min-w-[240px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm"
              />
              <select
                value={newItemPacket}
                onChange={(e) =>
                  setNewItemPacket(e.target.value as "technical" | "financial")
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="technical">Technical Packet</option>
                <option value="financial">Financial Packet</option>
              </select>
              <Button size="sm" variant="secondary" onClick={handleAddChecklistItem}>
                <Plus className="h-3.5 w-3.5" />
                <span>Add Item</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Department Approvals + ZIP Download */}
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <UserCheck className="h-4 w-4 text-[var(--brand-blue)]" />
                3. Department Sign-Offs
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-xs">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div>
                  <div className="font-semibold">Technical / Pre-sales</div>
                  <div className="text-[var(--text-secondary)]">
                    {approvals.technicalApprovedBy
                      ? `Signed: ${approvals.technicalApprovedBy}`
                      : "Pending sign-off"}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={approvals.technicalApprovedBy ? "secondary" : "primary"}
                  disabled={saving}
                  onClick={() => saveWorkspace("approve", { approvalRole: "technical" })}
                >
                  Sign Off
                </Button>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div>
                  <div className="font-semibold">Finance Compliance</div>
                  <div className="text-[var(--text-secondary)]">
                    {approvals.financeApprovedBy
                      ? `Signed: ${approvals.financeApprovedBy}`
                      : "Pending Finance / Leadership"}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={approvals.financeApprovedBy ? "secondary" : "primary"}
                  disabled={saving}
                  onClick={() => saveWorkspace("approve", { approvalRole: "finance" })}
                >
                  Sign Off
                </Button>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] p-2.5">
                <div>
                  <div className="font-semibold">Bid Manager Final Check</div>
                  <div className="text-[var(--text-secondary)]">
                    {approvals.bidManagerApprovedBy
                      ? `Signed: ${approvals.bidManagerApprovedBy}`
                      : "Pending final check"}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={approvals.bidManagerApprovedBy ? "secondary" : "primary"}
                  disabled={saving}
                  onClick={() => saveWorkspace("approve", { approvalRole: "bid_manager" })}
                >
                  Sign Off
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Archive className="h-4 w-4 text-[var(--brand-blue)]" />
                4. Build Final ZIP Pack &amp; Portal Handoff
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Button
                disabled={exporting || liveLeakScan.blocked}
                onClick={() => handleExportZip("technical")}
              >
                <Archive className="h-4 w-4" />
                <span>
                  {liveLeakScan.blocked
                    ? "ZIP Blocked (Fix Price Leak First)"
                    : exporting
                    ? "Building Technical ZIP..."
                    : "Download Technical Packet ZIP"}
                </span>
              </Button>
              {packetMode === "single_packet" && (
                <Button
                  variant="secondary"
                  disabled={exporting}
                  onClick={() => handleExportZip("combined")}
                >
                  <span>Download Combined Single-Packet ZIP</span>
                </Button>
              )}

              {lastPackSha && (
                <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                  Pack SHA-256: {lastPackSha.slice(0, 24)}...
                </div>
              )}

              <div className="border-t border-[var(--border-subtle)] pt-3 text-xs">
                <div className="font-semibold">Rule #1 Manual Portal Submission Log</div>
                <p className="mt-1 text-[var(--text-secondary)]">
                  Sign with DSC and submit manually on the government portal, then record the
                  portal receipt ID here (no passwords or DSC ever stored):
                </p>
                <div className="mt-2 flex flex-col gap-2">
                  <input
                    type="text"
                    value={manualSubmittedByName}
                    onChange={(e) => setManualSubmittedByName(e.target.value)}
                    placeholder="Authorised Submitter Full Name"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={manualPortalRef}
                    onChange={(e) => setManualPortalRef(e.target.value)}
                    placeholder="Portal Acknowledgement / Ref No."
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => saveWorkspace("manual_handoff")}
                  >
                    <span>Confirm Manual Portal Submission</span>
                  </Button>
                </div>
                {recordedSubmitInfo.ref && (
                  <div className="mt-2 rounded bg-[var(--status-go-bg)] p-2 text-[11px] text-[var(--status-go)]">
                    Submitted by <strong>{recordedSubmitInfo.by}</strong> • Ref:{" "}
                    <strong>{recordedSubmitInfo.ref}</strong>{" "}
                    {recordedSubmitInfo.at ? `(${formatIstDateTime(recordedSubmitInfo.at)})` : ""}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Auto-Filled Annexures Preview */}
      {annexures.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="h-4 w-4 text-[var(--brand-blue)]" />
              Auto-Filled Government Bid Annexures (Included Automatically in ZIP Pack)
            </CardTitle>
            <div className="flex flex-wrap gap-1.5">
              {annexures.map((a, idx) => (
                <Button
                  key={a.fileName}
                  size="sm"
                  variant={activeAnnexureIdx === idx ? "primary" : "secondary"}
                  onClick={() => setActiveAnnexureIdx(idx)}
                >
                  <span>Annexure {idx + 1}</span>
                </Button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {annexures[activeAnnexureIdx] && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[var(--text-secondary)]">
                    File: <strong>{annexures[activeAnnexureIdx].fileName}</strong>
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        navigator.clipboard.writeText(annexures[activeAnnexureIdx].content);
                        setStatusMessage(
                          `Copied ${annexures[activeAnnexureIdx].fileName} to clipboard.`
                        );
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Annexure</span>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => window.print()}>
                      <Printer className="h-3.5 w-3.5" />
                      <span>Print Pack Brief</span>
                    </Button>
                  </div>
                </div>
                <pre className="max-h-72 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 font-mono text-xs whitespace-pre-wrap">
                  {annexures[activeAnnexureIdx].content}
                </pre>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
