"use client";

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileDiff,
  Kanban,
  ListFilter,
  Lock,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  formatInrLakhCrore,
  formatIstDateTime,
  getClosingUrgency,
} from "@/lib/formatters";
import {
  buildPipelineCsvExport,
  DEFAULT_PIPELINE_FILTERS,
  filterPipelineTenders,
  summarizeByStage,
  type ClosingWindowFilter,
  type PipelineFilterState,
  type PipelineTenderRecord,
} from "@/lib/pipeline";
import { PIPELINE_STAGES, validateStageTransition, type PipelineStage } from "@/lib/sources";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WorkspaceHero } from "@/components/ui/workspace-hero";

interface SavedViewRecord {
  id: number;
  view_name: string;
  filter_state: PipelineFilterState;
}

function subscribeMinuteTick(onChange: () => void) {
  const timer = window.setInterval(onChange, 60_000);
  const immediate = window.setTimeout(onChange, 0);
  return () => {
    window.clearInterval(timer);
    window.clearTimeout(immediate);
  };
}

function getStageBadgeVariant(
  stage: PipelineStage
): "go" | "fix" | "nogo" | "brand" | "gold" | "neutral" {
  if (stage === "Won") return "go";
  if (stage === "Lost") return "nogo";
  if (stage === "Skipped") return "neutral";
  if (stage === "Go" || stage === "Preparing" || stage === "Submitted") return "brand";
  if (stage === "Technical" || stage === "Financial") return "gold";
  return "fix";
}

export function PipelineWorkspace() {
  const searchParams = useSearchParams();
  const queryStage = searchParams.get("stage");
  const queryText = searchParams.get("q") ?? "";
  const matchedStage: PipelineFilterState["stage"] =
    queryStage && PIPELINE_STAGES.includes(queryStage as PipelineStage)
      ? (queryStage as PipelineStage)
      : "all";

  return (
    <PipelineWorkspaceContent
      key={`${matchedStage}|${queryText}`}
      initialStage={matchedStage}
      initialSearch={queryText}
    />
  );
}

function PipelineWorkspaceContent({
  initialStage,
  initialSearch,
}: {
  initialStage: PipelineFilterState["stage"];
  initialSearch: string;
}) {
  const { role, liveUser } = useBidCommandShell();
  const [viewMode, setViewMode] = useState<"board" | "list">("board");
  const [tenders, setTenders] = useState<PipelineTenderRecord[]>([]);
  const [savedViews, setSavedViews] = useState<SavedViewRecord[]>([]);
  const [filters, setFilters] = useState<PipelineFilterState>(() => ({
    ...DEFAULT_PIPELINE_FILTERS,
    stage: initialStage,
    search: initialSearch,
  }));
  const [newViewName, setNewViewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "go" | "nogo";
    message: string;
  } | null>(null);

  // Skip Reason Modal State
  const [skipModalTender, setSkipModalTender] = useState<PipelineTenderRecord | null>(null);
  const [skipReasonDraft, setSkipReasonDraft] = useState("");
  const [skipError, setSkipError] = useState<string | null>(null);
  const [detailTender, setDetailTender] = useState<PipelineTenderRecord | null>(null);

  const nowEpochMinute = useSyncExternalStore<number>(
    subscribeMinuteTick,
    () => Math.floor(Date.now() / 60_000),
    () => 0
  );

  const nowDate = useMemo(
    () => (nowEpochMinute > 0 ? new Date(nowEpochMinute * 60_000) : new Date("2026-12-25T11:00:00Z")),
    [nowEpochMinute]
  );

  const loadData = useCallback(() => {
    if (!liveUser) return;
    Promise.all([
      fetch("/api/tenders").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/saved-views?screenKey=tenders_pipeline").then((r) =>
        r.ok ? r.json() : null
      ),
    ])
      .then(([tData, vData]) => {
        if (tData?.tenders) {
          setTenders(tData.tenders);
        }
        if (vData?.views) {
          setSavedViews(vData.views);
        }
      })
      .catch(() => {
        // Silent fallback
      });
  }, [liveUser]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const uniqueStates = useMemo(() => {
    const set = new Set<string>();
    for (const t of tenders) {
      if (t.state_code) set.add(t.state_code.toUpperCase());
    }
    return Array.from(set).sort();
  }, [tenders]);

  const uniquePortals = useMemo(() => {
    const set = new Set<string>();
    for (const t of tenders) {
      if (t.portal_name) set.add(t.portal_name);
    }
    return Array.from(set).sort();
  }, [tenders]);

  const filteredTenders = useMemo(
    () => filterPipelineTenders(tenders, filters, nowDate),
    [tenders, filters, nowDate]
  );

  const stageSummary = useMemo(
    () => summarizeByStage(filteredTenders),
    [filteredTenders]
  );

  if (role === "si_partner") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            YURAPC&apos;s internal tender pipeline is strictly hidden from external SI Partners.
          </p>
        </CardContent>
      </Card>
    );
  }

  const canMoveStage =
    role === "admin" ||
    role === "leadership" ||
    role === "bid_manager" ||
    role === "bid_executive";

  const commitStageChange = async (
    tender: PipelineTenderRecord,
    nextStage: PipelineStage,
    skipReason?: string
  ) => {
    if (!canMoveStage) {
      setStatusBanner({
        tone: "nogo",
        message: `Role "${role}" is view-only for pipeline stages.`,
      });
      return;
    }

    if (nextStage === "Skipped" && skipReason === undefined) {
      setSkipModalTender(tender);
      setSkipReasonDraft(tender.skip_reason ?? "");
      setSkipError(null);
      return;
    }

    const check = validateStageTransition(nextStage, skipReason);
    if (!check.valid) {
      setSkipError(check.error ?? "Reason required.");
      return;
    }

    setBusy(true);
    setStatusBanner(null);
    const res = await fetch(`/api/tenders/${tender.id}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stage: nextStage,
        skipReason: nextStage === "Skipped" ? skipReason : null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      if (nextStage === "Skipped") {
        setSkipError(data.error ?? "Failed to save skip reason.");
      } else {
        setStatusBanner({ tone: "nogo", message: data.error ?? "Stage update failed." });
      }
      return;
    }

    setSkipModalTender(null);
    setSkipReasonDraft("");
    setSkipError(null);
    setStatusBanner({
      tone: "go",
      message: `Moved ${tender.bid_number} to "${nextStage}".`,
    });
    loadData();
  };

  const handleSaveView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newViewName.trim()) return;
    setBusy(true);
    const res = await fetch("/api/saved-views", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        screenKey: "tenders_pipeline",
        viewName: newViewName.trim(),
        isSharedInternal: true,
        filterState: filters,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setNewViewName("");
      loadData();
    }
  };

  const handleDeleteView = async (id: number) => {
    await fetch(`/api/saved-views?id=${id}`, { method: "DELETE" });
    loadData();
  };

  const handleExportCsv = () => {
    const csv = buildPipelineCsvExport(filteredTenders);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bidcommand-pipeline-export.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <WorkspaceHero
        eyebrow="Phase 1 • Stage Management"
        title="Tenders &"
        accentTitle="10-Stage Pipeline"
        subtitle={
          <>
            Track every bid from <strong>New</strong> to <strong>Won / Lost / Skipped</strong>{" "}
            (written reason mandatory to skip).
          </>
        }
        actions={
          <>
            <Button
              size="sm"
              variant={viewMode === "board" ? "primary" : "secondary"}
              onClick={() => setViewMode("board")}
            >
              <Kanban className="h-4 w-4" />
              <span>Board</span>
            </Button>
            <Button
              size="sm"
              variant={viewMode === "list" ? "primary" : "secondary"}
              onClick={() => setViewMode("list")}
            >
              <ListFilter className="h-4 w-4" />
              <span>List</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={handleExportCsv}>
              <Download className="h-4 w-4" />
              <span>Export CSV ({filteredTenders.length})</span>
            </Button>
          </>
        }
      />

      {statusBanner && (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium ${
            statusBanner.tone === "go"
              ? "border-[var(--status-go)]/40 bg-[var(--status-go-bg)] text-[var(--status-go)]"
              : "border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] text-[var(--status-nogo)]"
          }`}
        >
          {statusBanner.tone === "go" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          <span>{statusBanner.message}</span>
        </div>
      )}

      {/* Multi-Facet Filters & Saved Views */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm lg:col-span-2">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                placeholder="Search bid no, title, buyer, model..."
                className="w-full bg-transparent text-xs focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by stage"
              value={filters.stage}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  stage: e.target.value as PipelineFilterState["stage"],
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All 10 Stages</option>
              {PIPELINE_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by match status"
              value={filters.matchStatus}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  matchStatus: e.target.value as PipelineFilterState["matchStatus"],
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All Matches</option>
              <option value="matched">Matched Only</option>
              <option value="needs_review">Needs Review</option>
              <option value="ignored">Ignored</option>
            </select>

            <select
              aria-label="Filter by state"
              value={filters.stateCode}
              onChange={(e) => setFilters((f) => ({ ...f, stateCode: e.target.value }))}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All States</option>
              {uniqueStates.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by closing window"
              value={filters.closingWindow}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  closingWindow: e.target.value as ClosingWindowFilter,
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
            >
              <option value="all">Any Closing Date</option>
              <option value="under_24h">Closes Under 24h</option>
              <option value="under_3d">Closes Within 3 Days</option>
              <option value="under_7d">Closes Within 7 Days</option>
              <option value="expired">Closed / Past</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-1 text-xs font-semibold text-[var(--text-secondary)]">
                <Bookmark className="h-3.5 w-3.5" />
                Saved Views:
              </span>
              <select
                aria-label="Filter by portal"
                value={filters.portalName}
                onChange={(e) => setFilters((f) => ({ ...f, portalName: e.target.value }))}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
              >
                <option value="all">All Portals</option>
                {uniquePortals.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setFilters(DEFAULT_PIPELINE_FILTERS)}
              >
                Reset
              </Button>
              {savedViews.map((v) => (
                <div
                  key={v.id}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setFilters({ ...DEFAULT_PIPELINE_FILTERS, ...v.filter_state })}
                    className="font-medium hover:text-[var(--brand-blue)] cursor-pointer"
                  >
                    {v.view_name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete saved view ${v.view_name}`}
                    onClick={() => handleDeleteView(v.id)}
                    className="text-[var(--text-secondary)] hover:text-[var(--status-nogo)] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleSaveView} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder="Save current filter as..."
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs"
              />
              <Button size="sm" type="submit" variant="secondary" disabled={busy || !newViewName.trim()}>
                Save View
              </Button>
            </form>
          </div>
        </CardContent>
      </Card>

      {tenders.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-8">
            <Badge variant="fix">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Pipeline Empty</span>
            </Badge>
            <p className="text-sm text-[var(--text-secondary)]">
              No tenders are in Supabase yet. Head to <strong>Intake &amp; Corrigenda</strong> to
              import a CSV batch, PDF tender notice, or forwarded portal alert email.
            </p>
            <Link href="/workspace/intake">
              <Button size="sm">Open Tender Intake</Button>
            </Link>
          </CardContent>
        </Card>
      ) : viewMode === "board" ? (
        /* 10-Stage Kanban Board */
        <div className="flex gap-3 overflow-x-auto pb-3">
          {PIPELINE_STAGES.map((stage) => {
            const stageTenders = filteredTenders.filter((t) => t.stage === stage);
            const stat = stageSummary[stage];
            const topAccent =
              stage === "Won" || stage === "Go" || stage === "Submitted"
                ? "border-t-[var(--status-go)]"
                : stage === "Lost" || stage === "Skipped"
                ? "border-t-[var(--status-nogo)]"
                : stage === "Technical" || stage === "Financial"
                ? "border-t-[var(--brand-gold)]"
                : "border-t-[var(--brand-blue)]/75";
            return (
              <div
                key={stage}
                className={`flex w-76 shrink-0 flex-col rounded-2xl border border-[var(--border-subtle)] border-t-4 ${topAccent} bg-[var(--bg-surface)] shadow-[var(--shadow-card)]`}
              >
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <Badge variant={getStageBadgeVariant(stage)}>
                      <span>{stage}</span>
                    </Badge>
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      {stat.count}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                    {stat.totalInr > 0 ? formatInrLakhCrore(stat.totalInr) : "—"}
                  </span>
                </div>

                <div className="flex max-h-[520px] flex-col gap-2.5 overflow-y-auto p-2.5">
                  {stageTenders.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
                      No tenders in {stage}
                    </p>
                  ) : (
                    stageTenders.map((t) => {
                      const urgency = getClosingUrgency(t.closing_at, nowDate);
                      return (
                        <div
                          key={t.id}
                          className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--brand-blue)]/45 hover:shadow-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                              {t.portal_name} • {t.bid_number}
                            </span>
                            {t.is_sample_data && <Badge variant="gold">[SAMPLE]</Badge>}
                          </div>

                          <button
                            type="button"
                            onClick={() => setDetailTender(t)}
                            className="text-left font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--brand-blue)] hover:underline cursor-pointer"
                            title="Inspect match reasons, EMD & quick actions"
                          >
                            {t.title}
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={
                                urgency.bucket === "under_24h" || urgency.bucket === "expired"
                                  ? "nogo"
                                  : urgency.bucket === "under_3d"
                                  ? "fix"
                                  : "brand"
                              }
                            >
                              <Clock className="h-3 w-3" />
                              <span>{urgency.label}</span>
                            </Badge>
                            {t.estimated_value_inr !== null && (
                              <Badge variant="neutral">
                                <span>{formatInrLakhCrore(t.estimated_value_inr)}</span>
                              </Badge>
                            )}
                            {t.corrigendum_count > 0 && (
                              <Badge variant="gold">
                                <FileDiff className="h-3 w-3" />
                                <span>{t.corrigendum_count}</span>
                              </Badge>
                            )}
                          </div>

                          {t.matched_products?.length > 0 && (
                            <p className="text-[11px] text-[var(--brand-blue)] font-medium">
                              Model: {t.matched_products.join(", ")} ({t.match_score}%)
                            </p>
                          )}

                          {t.stage === "Skipped" && t.skip_reason && (
                            <p className="rounded bg-[var(--bg-muted)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                              <strong>Skip Reason:</strong> {t.skip_reason}
                            </p>
                          )}

                          <div className="mt-1 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                            <div className="flex items-center gap-2.5">
                              <Link
                                href={`/workspace/qualification?tenderId=${t.id}`}
                                className="font-semibold text-[var(--brand-blue)] hover:underline"
                              >
                                Qualify →
                              </Link>
                              <Link
                                href={`/workspace/bid-prep?tenderId=${t.id}`}
                                className="font-medium text-[var(--text-secondary)] hover:text-[var(--brand-blue)] hover:underline"
                              >
                                Prep →
                              </Link>
                            </div>
                            <label className="flex items-center gap-1.5">
                              <span className="text-[11px] text-[var(--text-secondary)]">Stage:</span>
                              <select
                                aria-label={`Stage for ${t.bid_number}`}
                                value={t.stage}
                                disabled={!canMoveStage || busy}
                                onChange={(e) =>
                                  commitStageChange(t, e.target.value as PipelineStage)
                                }
                                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold"
                              >
                                {PIPELINE_STAGES.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Dense Table View */
        <Card>
          <CardHeader>
            <CardTitle>Pipeline List ({filteredTenders.length})</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Portal &amp; Bid</th>
                  <th className="px-4 py-2.5">Title &amp; Models</th>
                  <th className="px-4 py-2.5">Match</th>
                  <th className="px-4 py-2.5">Value</th>
                  <th className="px-4 py-2.5">Closes (IST)</th>
                  <th className="px-4 py-2.5">Stage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredTenders.map((t) => {
                  const urgency = getClosingUrgency(t.closing_at, nowDate);
                  return (
                    <tr key={t.id} className="align-top hover:bg-[var(--bg-muted)]/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold">{t.portal_name}</p>
                        <p className="font-mono text-[var(--text-secondary)]">{t.bid_number}</p>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setDetailTender(t)}
                          className="text-left font-semibold text-[var(--text-primary)] hover:text-[var(--brand-blue)] hover:underline cursor-pointer"
                        >
                          {t.title}
                        </button>
                        <p className="text-[var(--text-secondary)]">
                          {t.buyer_name} {t.state_code ? `• ${t.state_code}` : ""}
                        </p>
                        {t.stage === "Skipped" && t.skip_reason && (
                          <p className="mt-1 text-[11px] text-[var(--status-nogo)]">
                            Skipped: {t.skip_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge
                          variant={
                            t.match_status === "matched"
                              ? "go"
                              : t.match_status === "needs_review"
                              ? "fix"
                              : "neutral"
                          }
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>
                            {t.match_status === "matched"
                              ? `Matched ${t.match_score}%`
                              : t.match_status}
                          </span>
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        {formatInrLakhCrore(t.estimated_value_inr)}
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        <p>{formatIstDateTime(t.closing_at)}</p>
                        <p className="text-[11px] text-[var(--text-secondary)]">{urgency.label}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Stage for ${t.bid_number}`}
                            value={t.stage}
                            disabled={!canMoveStage || busy}
                            onChange={(e) =>
                              commitStageChange(t, e.target.value as PipelineStage)
                            }
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs font-semibold"
                          >
                            {PIPELINE_STAGES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          <Link
                            href={`/workspace/qualification?tenderId=${t.id}`}
                            className="font-semibold text-[var(--brand-blue)] hover:underline whitespace-nowrap"
                          >
                            Qualify →
                          </Link>
                          <Link
                            href={`/workspace/bid-prep?tenderId=${t.id}`}
                            className="font-medium text-[var(--text-secondary)] hover:text-[var(--brand-blue)] hover:underline whitespace-nowrap"
                          >
                            Prep →
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Mandatory Skip Reason Modal */}
      {skipModalTender && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Skip Reason Required"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <XCircle className="h-4 w-4 text-[var(--status-nogo)]" />
                <span>Reason Required Before Skipping Tender</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-xs text-[var(--text-secondary)]">
                Skipping <strong>{skipModalTender.bid_number}</strong> requires a written reason
                for YURAPC&apos;s audit trail (for example: &ldquo;Product specs require non-MII
                item&rdquo; or &ldquo;Turnover shortfall&rdquo;).
              </p>
              <textarea
                rows={3}
                autoFocus
                value={skipReasonDraft}
                onChange={(e) => setSkipReasonDraft(e.target.value)}
                placeholder="Enter reason for skipping (min 5 characters)..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm"
              />
              {skipError && (
                <p role="alert" className="text-xs font-medium text-[var(--status-nogo)]">
                  {skipError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSkipModalTender(null);
                    setSkipError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    commitStageChange(skipModalTender, "Skipped", skipReasonDraft)
                  }
                >
                  {busy ? "Saving..." : "Confirm Skip"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Quick Tender Detail Modal */}
      {detailTender && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Tender Details ${detailTender.bid_number}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailTender(null);
          }}
        >
          <Card className="animate-dialog-in w-full max-w-2xl shadow-[var(--shadow-elevated)]">
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={getStageBadgeVariant(detailTender.stage)}>
                    <span>{detailTender.stage}</span>
                  </Badge>
                  <Badge variant="neutral">
                    <span>
                      {detailTender.portal_name} • {detailTender.bid_number}
                    </span>
                  </Badge>
                  {detailTender.corrigendum_count > 0 && (
                    <Badge variant="gold">
                      <FileDiff className="h-3 w-3" />
                      <span>{detailTender.corrigendum_count} Corrigenda</span>
                    </Badge>
                  )}
                </div>
                <CardTitle className="mt-2 text-base">{detailTender.title}</CardTitle>
              </div>
              <button
                type="button"
                aria-label="Close tender details"
                onClick={() => setDetailTender(null)}
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-xs">
              <div className="grid gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 sm:grid-cols-2">
                <div>
                  <span className="text-[var(--text-secondary)]">Buyer &amp; State:</span>{" "}
                  <strong>
                    {detailTender.buyer_name} ({detailTender.state_code || "IN"})
                  </strong>
                  {detailTender.department_name && (
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      Dept: {detailTender.department_name}
                    </p>
                  )}
                </div>
                <div>
                  <span className="text-[var(--text-secondary)]">Closing (IST):</span>{" "}
                  <strong className="font-mono">{formatIstDateTime(detailTender.closing_at)}</strong>
                  <p className="mt-0.5 text-[var(--text-secondary)]">
                    Value: <strong>{formatInrLakhCrore(detailTender.estimated_value_inr)}</strong>{" "}
                    • EMD:{" "}
                    <strong>
                      {detailTender.emd_amount_inr !== null && detailTender.emd_amount_inr !== undefined
                        ? formatInrLakhCrore(detailTender.emd_amount_inr)
                        : "Check PDF"}
                    </strong>
                  </p>
                </div>
              </div>

              {detailTender.matched_products?.length > 0 && (
                <div>
                  <p className="mb-1.5 font-semibold text-[var(--text-primary)]">
                    Matched YURAPC Models ({detailTender.match_score}% Match Score)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {detailTender.matched_products.map((model) => (
                      <Badge key={model} variant="brand">
                        <span>{model}</span>
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="mb-1.5 font-semibold text-[var(--text-primary)]">
                  Explainable Match Reasons
                </p>
                {Array.isArray(detailTender.match_reasons) && detailTender.match_reasons.length > 0 ? (
                  <ul className="flex flex-col gap-1.5">
                    {detailTender.match_reasons.map((r, i) => (
                      <li
                        key={i}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5"
                      >
                        <span>{r.message}</span>
                        <Badge variant={r.impact === "+" ? "go" : r.impact === "block" ? "nogo" : "fix"}>
                          <span>
                            {r.impact === "+" ? `+${r.points}` : r.impact === "block" ? "Blocked" : r.points}
                          </span>
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[var(--text-secondary)]">
                    No explicit rule-match flags logged for this tender yet.
                  </p>
                )}
              </div>

              {detailTender.stage === "Skipped" && detailTender.skip_reason && (
                <div className="rounded-lg border border-[var(--status-nogo)]/30 bg-[var(--status-nogo-bg)] px-3 py-2 text-[var(--status-nogo)]">
                  <strong>Skip Reason:</strong> {detailTender.skip_reason}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
                <Link href={`/workspace/qualification?tenderId=${detailTender.id}`}>
                  <Button size="sm">
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open Qualification &amp; Matrix</span>
                  </Button>
                </Link>
                <Link href={`/workspace/bid-prep?tenderId=${detailTender.id}`}>
                  <Button size="sm" variant="secondary">
                    <ArrowRight className="h-3.5 w-3.5" />
                    <span>Open Bid Prep &amp; ZIP</span>
                  </Button>
                </Link>
                {(role === "leadership" || role === "finance") && (
                  <Link href={`/workspace/pricing?tenderId=${detailTender.id}`}>
                    <Button size="sm" variant="secondary">
                      <span>Open Pricing Desk</span>
                    </Button>
                  </Link>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
