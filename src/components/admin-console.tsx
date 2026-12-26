"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Lock,
  Power,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  DEFAULT_AI_ENGINES,
  type AiEngineRecord,
} from "@/lib/ai-router";
import {
  DEFAULT_TENDER_SOURCES,
  validateAndApplySourceToggle,
  type AuditLogEntry,
  type LegalApprovalInput,
  type TenderSourceRecord,
} from "@/lib/sources";
import { formatIstDateTime, sanitizeCsvCell } from "@/lib/formatters";
import {
  ROLE_DEFINITIONS,
  canAccessPricingDesk,
  canManageSourcesAndAi,
  canViewAuditLog,
  getNavigationItemsForRole,
} from "@/lib/roles";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { WorkspaceHero } from "@/components/ui/workspace-hero";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";

export function AdminConsole() {
  const { role, liveUser } = useBidCommandShell();
  const isAdmin = canManageSourcesAndAi(role);
  const canReadAudit = canViewAuditLog(role);

  const [sources, setSources] = useState<TenderSourceRecord[]>(DEFAULT_TENDER_SOURCES);
  const [aiEngines, setAiEngines] = useState<AiEngineRecord[]>(DEFAULT_AI_ENGINES);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [liveSynced, setLiveSynced] = useState(false);

  const [legalSourceId, setLegalSourceId] = useState<number | null>(null);
  const [legalName, setLegalName] = useState("");
  const [legalDate, setLegalDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [legalNotes, setLegalNotes] = useState("");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditActionFilter, setAuditActionFilter] = useState("ALL");
  const [setupStatus, setSetupStatus] = useState<{
    supabaseSqlEditorUrl: string | null;
    allPhasesReady: boolean;
    phases: {
      phase1: { ready: boolean; rowCount: number };
      phase2: { ready: boolean; rowCount: number };
      phase3: { ready: boolean; rowCount: number };
      phase4: { ready: boolean; rowCount: number };
    };
    diagnostics?: {
      pythonWorkerOnline: boolean;
      storageReady: { tenderDocuments: boolean; complianceVault: boolean };
      aiKeysConfigured: { gemini: boolean; groq: boolean; openrouter: boolean; ollama: boolean };
    };
  } | null>(null);
  const [setupNotice, setSetupNotice] = useState<string | null>(null);
  const [copyingSql, setCopyingSql] = useState(false);
  const nextLogIdRef = React.useRef<number>(100);

  const loadSetupStatus = useCallback(() => {
    if (!liveUser || !canReadAudit) return;
    fetch("/api/setup-status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.phases) {
          setSetupStatus({
            supabaseSqlEditorUrl: data.supabaseSqlEditorUrl ?? null,
            allPhasesReady: Boolean(data.allPhasesReady),
            phases: data.phases,
            diagnostics: data.diagnostics,
          });
        }
      })
      .catch(() => {});
  }, [liveUser, canReadAudit]);

  const loadFromSupabase = useCallback(() => {
    if (!liveUser || !canReadAudit) return;
    fetch("/api/sources")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.sources) return;
        setSources(
          data.sources.map((row: Record<string, unknown>) => ({
            id: Number(row.id),
            sourceKey: String(row.source_key),
            displayName: String(row.display_name),
            sourceType: row.source_type as TenderSourceRecord["sourceType"],
            isEnabled: Boolean(row.is_enabled),
            description: String(row.description),
            legalApprovedBy: (row.legal_approved_by as string | null) ?? null,
            legalApprovedAt: (row.legal_approved_at as string | null) ?? null,
            legalNotes: (row.legal_notes as string | null) ?? null,
            lastRunAt: (row.last_run_at as string | null) ?? null,
            lastHealthStatus: row.last_health_status as TenderSourceRecord["lastHealthStatus"],
            lastErrorMessage: (row.last_error_message as string | null) ?? null,
          }))
        );
        if (Array.isArray(data.aiEngines)) {
          setAiEngines(
            data.aiEngines.map((row: Record<string, unknown>) => ({
              id: Number(row.id),
              engineKey: String(row.engine_key),
              displayName: String(row.display_name),
              category: row.engine_category as "llm" | "ocr",
              costTier: row.cost_tier as "free" | "paid",
              isEnabled: Boolean(row.is_enabled),
              priorityOrder: Number(row.priority_order),
              usageMode: (row.usage_mode as AiEngineRecord["usageMode"]) ?? "free_relay",
              secretConfigured: Boolean(row.secretConfigured),
              status: row.is_enabled ? "ready" : "disabled",
              note: String(row.status_note ?? ""),
            }))
          );
        }
        if (Array.isArray(data.auditLogs)) {
          setAuditLogs(
            data.auditLogs.map((row: Record<string, unknown>) => ({
              id: Number(row.id),
              actorName: String(row.actor_role),
              actorRole: String(row.actor_role),
              action: String(row.action),
              entityType: String(row.entity_type),
              entityId: String(row.entity_id),
              summary: String(row.summary),
              createdAt: String(row.created_at),
            }))
          );
        }
        setLiveSynced(true);
      })
      .catch(() => {
        // Fallback to initial state if unreachable
      });
  }, [liveUser, canReadAudit]);

  useEffect(() => {
    loadFromSupabase();
    loadSetupStatus();
  }, [loadFromSupabase, loadSetupStatus]);

  const handleCopySetupSql = async () => {
    setCopyingSql(true);
    setSetupNotice(null);
    try {
      const res = await fetch("/api/setup-status?includeSql=1");
      const data = (await res.json()) as { sqlBundle?: string; error?: string };
      if (!res.ok || !data.sqlBundle) {
        setSetupNotice(data.error ?? "Could not load consolidated setup SQL.");
      } else {
        await navigator.clipboard.writeText(data.sqlBundle);
        setSetupNotice(
          "Copied complete Phases 2–4 SQL (idempotent). Click 'Open Supabase SQL Editor', paste, and press Run."
        );
      }
    } catch {
      setSetupNotice("Clipboard copy failed — open supabase/setup_phases_2_to_4.sql directly.");
    } finally {
      setCopyingSql(false);
    }
  };

  const handleToggleSource = async (
    source: TenderSourceRecord,
    legalInput?: LegalApprovalInput
  ) => {
    if (!isAdmin) {
      setErrorBanner("Access Blocked: Only Admin role can switch tender source plug-ins.");
      return;
    }

    const nextEnabled = !source.isEnabled;
    if (nextEnabled && source.sourceType === "approved_public_page" && !legalInput) {
      setLegalSourceId(source.id);
      setErrorBanner(null);
      return;
    }

    const outcome = validateAndApplySourceToggle(source, nextEnabled, legalInput);
    if (!outcome.allowed || !outcome.updatedSource) {
      setErrorBanner(outcome.reason ?? "Toggle not allowed.");
      return;
    }

    // If signed into Supabase, persist directly to live database
    if (liveUser) {
      setSavingKey(source.sourceKey);
      const res = await fetch("/api/sources/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceKey: source.sourceKey,
          nextEnabled,
          legalApproval: legalInput,
        }),
      });
      const json = await res.json().catch(() => ({}));
      setSavingKey(null);
      if (!res.ok) {
        setErrorBanner(json.error ?? "Failed to update source in Supabase.");
        return;
      }
      setErrorBanner(null);
      setLegalSourceId(null);
      loadFromSupabase();
      return;
    }

    // Preview mode fallback when not signed in
    setErrorBanner(null);
    setLegalSourceId(null);
    setSources((prev) =>
      prev.map((item) => (item.id === source.id ? outcome.updatedSource! : item))
    );

    nextLogIdRef.current += 1;
    const nextLog: AuditLogEntry = {
      id: nextLogIdRef.current,
      actorName: "Preview Admin",
      actorRole: role,
      action: nextEnabled ? "SOURCE_ENABLED" : "SOURCE_DISABLED",
      entityType: "tender_sources",
      entityId: source.sourceKey,
      summary: nextEnabled
        ? `Turned ON "${source.displayName}"${
            legalInput ? ` (Lawyer sign-off: ${legalInput.approvedBy})` : ""
          }.`
        : `Turned OFF "${source.displayName}".`,
      createdAt: new Date().toISOString(),
    };
    setAuditLogs((prev) => [nextLog, ...prev]);
  };

  const currentAiUsageMode = aiEngines[0]?.usageMode ?? "free_relay";

  const handleAiModeChange = async (
    nextMode: "free_relay" | "smart_hybrid" | "best_result_everywhere"
  ) => {
    if (!isAdmin) {
      setErrorBanner("Access Blocked: Only Admin role can change AI router mode.");
      return;
    }
    if (!liveUser) {
      setAiEngines((prev) => prev.map((e) => ({ ...e, usageMode: nextMode })));
      return;
    }
    setSavingKey("ai_mode");
    const res = await fetch("/api/ai-engines/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usageMode: nextMode }),
    });
    const json = await res.json().catch(() => ({}));
    setSavingKey(null);
    if (!res.ok) {
      setErrorBanner(json.error ?? "Failed to update AI mode.");
      return;
    }
    setErrorBanner(null);
    loadFromSupabase();
  };

  const handleToggleAiEngine = async (engine: AiEngineRecord) => {
    if (!isAdmin) {
      setErrorBanner("Access Blocked: Only Admin role can toggle AI or OCR engines.");
      return;
    }
    const nextEnabled = !engine.isEnabled;
    if (!liveUser) {
      setAiEngines((prev) =>
        prev.map((e) =>
          e.id === engine.id
            ? { ...e, isEnabled: nextEnabled, status: nextEnabled ? "ready" : "disabled" }
            : e
        )
      );
      return;
    }
    setSavingKey(engine.engineKey);
    const res = await fetch("/api/ai-engines/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engineKey: engine.engineKey, nextEnabled }),
    });
    const json = await res.json().catch(() => ({}));
    setSavingKey(null);
    if (!res.ok) {
      setErrorBanner(json.error ?? "Failed to toggle AI engine.");
      return;
    }
    setErrorBanner(null);
    loadFromSupabase();
  };

  const uniqueAuditActions = useMemo(
    () => Array.from(new Set(auditLogs.map((l) => l.action).filter(Boolean))).sort(),
    [auditLogs]
  );

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (auditActionFilter !== "ALL" && entry.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        entry.summary.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.entityId.toLowerCase().includes(q) ||
        entry.actorRole.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditActionFilter]);

  const exportAuditCsv = () => {
    const header = ["Timestamp (IST)", "Actor", "Role", "Action", "Entity", "Summary"];
    const rows = filteredLogs.map((log) => [
      sanitizeCsvCell(formatIstDateTime(log.createdAt)),
      sanitizeCsvCell(log.actorName),
      sanitizeCsvCell(log.actorRole),
      sanitizeCsvCell(log.action),
      sanitizeCsvCell(`${log.entityType}:${log.entityId}`),
      sanitizeCsvCell(log.summary),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bidcommand-audit-log.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!canReadAudit) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Access Restricted</span>
          </Badge>
          <h1 className="text-lg font-semibold">Admin &amp; Audit Console Blocked</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Your role (<strong>{role}</strong>) cannot view governance settings or audit logs.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Governance • Compliance, AI Routing & Audit"
        title="Admin:"
        accentTitle="Source Plug-ins, Free AI & Audit Log"
        subtitle="Every intake source is an independent On/Off plug-in. Public web pages stay locked until lawyer sign-off is saved."
        actions={
          <>
            <Badge variant={liveSynced ? "go" : "fix"}>
              {liveSynced ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Synced with Live Supabase</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Local Preview — Sign in to save live</span>
                </>
              )}
            </Badge>
            <Badge variant="gold">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>$0 Free AI &amp; OCR Relay</span>
            </Badge>
          </>
        }
      />

      {!liveUser && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--brand-blue)]/30 bg-[var(--brand-blue)]/10 px-4 py-3 text-sm">
          <span>
            Want your source toggles and audit log saved permanently to Supabase? Sign in with your{" "}
            <strong>YURAPC account</strong>.
          </span>
          <Link href="/login">
            <Button size="sm">Sign In Now</Button>
          </Link>
        </div>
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

      {setupStatus && (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[var(--brand-blue)]" />
              <span>Supabase Database Readiness (Phases 1–4)</span>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={setupStatus.allPhasesReady ? "go" : "fix"}>
                {setupStatus.allPhasesReady ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>All 4 Phases Connected</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Phases 2–4 SQL Pending</span>
                  </>
                )}
              </Badge>
              <Button size="sm" variant="secondary" onClick={loadSetupStatus}>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Re-check DB</span>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  ["Phase 1: Intake & Sources", setupStatus.phases.phase1, "tenders"],
                  ["Phase 2: Vault & Qualify", setupStatus.phases.phase2, "products"],
                  ["Phase 3: Prep & Pricing", setupStatus.phases.phase3, "workspaces"],
                  ["Phase 4: Rivals & Awards", setupStatus.phases.phase4, "results"],
                ] as const
              ).map(([label, state, countLabel]) => (
                <div
                  key={label}
                  className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-semibold">{label}</div>
                    <div className="text-[var(--text-secondary)]">
                      {state.ready ? `${state.rowCount} ${countLabel}` : "Run setup SQL"}
                    </div>
                  </div>
                  <Badge variant={state.ready ? "go" : "fix"}>
                    {state.ready ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Live</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3 w-3" />
                        <span>Pending</span>
                      </>
                    )}
                  </Badge>
                </div>
              ))}
            </div>

            {setupStatus.diagnostics && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
                <span className="font-semibold text-[var(--text-secondary)]">Runtime Health:</span>
                <Badge variant={setupStatus.diagnostics.pythonWorkerOnline ? "go" : "fix"}>
                  <span>
                    Python OCR Worker:{" "}
                    {setupStatus.diagnostics.pythonWorkerOnline ? "Online" : "Offline (Relay Active)"}
                  </span>
                </Badge>
                <Badge
                  variant={
                    setupStatus.diagnostics.storageReady.tenderDocuments &&
                    setupStatus.diagnostics.storageReady.complianceVault
                      ? "go"
                      : "neutral"
                  }
                >
                  <span>
                    Private Storage:{" "}
                    {(setupStatus.diagnostics.storageReady.tenderDocuments ? 1 : 0) +
                      (setupStatus.diagnostics.storageReady.complianceVault ? 1 : 0)}
                    /2 Buckets
                  </span>
                </Badge>
                <Badge variant="brand">
                  <span>
                    AI Keys:{" "}
                    {[
                      setupStatus.diagnostics.aiKeysConfigured.gemini && "Gemini",
                      setupStatus.diagnostics.aiKeysConfigured.groq && "Groq",
                      setupStatus.diagnostics.aiKeysConfigured.openrouter && "OpenRouter",
                      setupStatus.diagnostics.aiKeysConfigured.ollama && "Ollama",
                    ]
                      .filter(Boolean)
                      .join(" • ") || "None (Local Regex Only)"}
                  </span>
                </Badge>
              </div>
            )}

            {!setupStatus.allPhasesReady && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-muted)]/50 px-3 py-2.5 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Copy the one-paste Phases 2–4 SQL bundle, paste it into Supabase SQL Editor, click Run, then click Re-check DB.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {isAdmin && (
                    <Button size="sm" variant="primary" disabled={copyingSql} onClick={handleCopySetupSql}>
                      <Copy className="h-3.5 w-3.5" />
                      <span>{copyingSql ? "Copying..." : "Copy Phases 2–4 SQL"}</span>
                    </Button>
                  )}
                  {setupStatus.supabaseSqlEditorUrl && (
                    <a
                      href={setupStatus.supabaseSqlEditorUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Open Supabase SQL Editor</span>
                    </a>
                  )}
                </div>
              </div>
            )}

            {setupNotice && (
              <p className="text-xs font-medium text-[var(--brand-blue)]">{setupNotice}</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Power className="h-4 w-4 text-[var(--brand-blue)]" />
            Approved Tender Sources (Plug-in Switches)
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {sources.map((source) => (
            <div
              key={source.id}
              className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 sm:flex-row sm:items-center"
            >
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{source.displayName}</span>
                  {source.isEnabled ? (
                    <Badge variant="go">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Enabled</span>
                    </Badge>
                  ) : (
                    <Badge variant="neutral">
                      <Lock className="h-3.5 w-3.5" />
                      <span>Disabled</span>
                    </Badge>
                  )}
                  {source.sourceType === "approved_public_page" && (
                    <Badge variant={source.legalApprovedBy ? "go" : "fix"}>
                      <Scale className="h-3.5 w-3.5" />
                      <span>
                        {source.legalApprovedBy
                          ? `Lawyer Approved: ${source.legalApprovedBy}`
                          : "Needs Lawyer Sign-Off"}
                      </span>
                    </Badge>
                  )}
                </div>
                <p className="text-sm text-[var(--text-secondary)]">{source.description}</p>
              </div>

              <Button
                variant={source.isEnabled ? "secondary" : "primary"}
                size="sm"
                disabled={!isAdmin || savingKey === source.sourceKey}
                onClick={() => handleToggleSource(source)}
              >
                {savingKey === source.sourceKey
                  ? "Saving..."
                  : source.isEnabled
                  ? "Turn Off"
                  : "Turn On"}
              </Button>
            </div>
          ))}

          {legalSourceId !== null && (
            <div className="mt-2 rounded-xl border-2 border-[var(--brand-gold)] bg-[var(--brand-gold-bg)] p-4">
              <div className="flex items-center gap-2 font-semibold text-[var(--brand-gold)]">
                <Scale className="h-4 w-4" />
                <span>Lawyer Approval Required Before Enabling Public Web Source</span>
              </div>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Rule #2 check: Enter the approving lawyer&apos;s name, sign-off date, and portal
                scope.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Approving Lawyer Name"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
                <input
                  type="date"
                  value={legalDate}
                  onChange={(e) => setLegalDate(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  placeholder="Approved URLs / Legal Ref"
                  value={legalNotes}
                  onChange={(e) => setLegalNotes(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
              </div>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    const target = sources.find((s) => s.id === legalSourceId);
                    if (target) {
                      handleToggleSource(target, {
                        approvedBy: legalName,
                        approvedAt: legalDate,
                        notes: legalNotes,
                      });
                    }
                  }}
                >
                  Save Legal Sign-Off &amp; Enable
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setLegalSourceId(null)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--brand-blue)]" />
            AI &amp; Hindi/English OCR Router (Free Failover Chain + Optional Paid Best-Result)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              Routing Mode:
            </label>
            <select
              value={currentAiUsageMode}
              disabled={!isAdmin || savingKey === "ai_mode"}
              onChange={(e) =>
                handleAiModeChange(
                  e.target.value as "free_relay" | "smart_hybrid" | "best_result_everywhere"
                )
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium"
            >
              <option value="free_relay">$0 Free Relay Only (Default)</option>
              <option value="smart_hybrid">Smart Hybrid (Paid on complex docs)</option>
              <option value="best_result_everywhere">Paid Best-Result Everywhere</option>
            </select>
          </div>
        </CardHeader>
        <CardContent>
          <p className="mb-4 text-sm text-[var(--text-secondary)]">
            Free engines run automatically in priority order (#1 → #2 → #3). Switch any Free or Paid
            engine On/Off cleanly below. Paid tools stay skipped unless turned On and Routing Mode
            allows Paid.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {aiEngines.map((engine) => (
              <div
                key={engine.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold">{engine.displayName}</span>
                    <Badge variant={engine.costTier === "free" ? "go" : "gold"}>
                      <span>
                        {engine.costTier === "free"
                          ? `Free Relay #${engine.priorityOrder}`
                          : "Paid Option"}
                      </span>
                    </Badge>
                    <Badge variant="brand">
                      <span>{engine.category.toUpperCase()}</span>
                    </Badge>
                    {engine.secretConfigured ? (
                      <Badge variant="go">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Key Set</span>
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{engine.note}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {engine.isEnabled ? (
                    <Badge variant="go">
                      <CheckCircle2 className="h-3 w-3" />
                      <span>On</span>
                    </Badge>
                  ) : (
                    <Badge variant="neutral">
                      <AlertTriangle className="h-3 w-3" />
                      <span>Off</span>
                    </Badge>
                  )}
                  <Button
                    size="sm"
                    variant={engine.isEnabled ? "secondary" : "primary"}
                    disabled={!isAdmin || savingKey === engine.engineKey}
                    onClick={() => handleToggleAiEngine(engine)}
                  >
                    {savingKey === engine.engineKey
                      ? "..."
                      : engine.isEnabled
                      ? "Disable"
                      : "Enable"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Team Roles & Database-Enforced Access Matrix */}
      <Card>
        <CardHeader className="flex flex-col gap-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-[var(--brand-blue)]" />
            Team Roles &amp; Database-Enforced Permissions (7 Roles • Rule #5)
          </CardTitle>
          <p className="text-xs text-[var(--text-secondary)]">
            Every permission below is enforced simultaneously in the UI, API routes, and PostgreSQL
            Row-Level Security. Pricing Desk is strictly locked to Leadership &amp; Finance.
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] uppercase text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-2.5">Role</th>
                <th className="px-4 py-2.5">Workspaces Allowed</th>
                <th className="px-4 py-2.5">Pricing Desk</th>
                <th className="px-4 py-2.5">AI &amp; Source Admin</th>
                <th className="px-4 py-2.5">Plain-English Responsibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {Object.values(ROLE_DEFINITIONS).map((def) => {
                const screenCount = getNavigationItemsForRole(def.key).length;
                const pricingOk = canAccessPricingDesk(def.key);
                const adminOk = canManageSourcesAndAi(def.key);
                return (
                  <tr key={def.key} className="hover:bg-[var(--bg-muted)]/30">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-bold text-[var(--text-primary)]">{def.label}</span>
                      {!def.isInternal && (
                        <Badge variant="gold" className="ml-1.5">
                          <span>Own Records Only</span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{screenCount} screens</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={pricingOk ? "go" : "nogo"}>
                        <span>{pricingOk ? "Allowed" : "Locked (403)"}</span>
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={adminOk ? "brand" : "neutral"}>
                        <span>{adminOk ? "Full Toggle" : "View Only"}</span>
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-[var(--text-secondary)]">
                      {def.plainDescription}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>
              Audit Log ({filteredLogs.length} of {auditLogs.length} Events • IST Timestamps)
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
                <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter audit entries..."
                  className="bg-transparent text-xs focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter audit action"
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Actions</option>
                {uniqueAuditActions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="secondary" onClick={exportAuditCsv}>
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </Button>
            </div>
          </div>

          <SavedViewsBar
            screenKey="admin_audit_logs"
            currentFilter={{ auditSearch, auditActionFilter }}
            onApplyFilter={(f) => {
              setAuditSearch(typeof f.auditSearch === "string" ? f.auditSearch : "");
              setAuditActionFilter(
                typeof f.auditActionFilter === "string" ? f.auditActionFilter : "ALL"
              );
            }}
          />
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-2.5">When (IST)</th>
                <th className="px-4 py-2.5">Actor / Role</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6">
                    <EmptyState
                      icon={ShieldCheck}
                      title="No Matching Audit Events"
                      description="Source toggles, lawyer approvals, tender imports, eligibility reviews, and ZIP pack exports will automatically log here with IST timestamps."
                    />
                  </td>
                </tr>
              )}
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[var(--bg-muted)]/40">
                  <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                    {formatIstDateTime(log.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-xs">
                    <span className="font-semibold">{log.actorName}</span>{" "}
                    <span className="text-[var(--text-secondary)]">({log.actorRole})</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge variant="brand">{log.action}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-[var(--text-primary)]">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
