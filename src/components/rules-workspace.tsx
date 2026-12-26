"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  RefreshCw,
  Save,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { downloadCsvFile } from "@/lib/csv-download";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WorkspaceHero } from "@/components/ui/workspace-hero";
import { DEFAULT_ELIGIBILITY_RULES, type EligibilityRuleRecord } from "@/lib/qualification";
import { type RejectionLibraryRecord } from "@/lib/post-award-rejections";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";

export function RulesWorkspace() {
  const { role } = useBidCommandShell();
  const isInternal = ALL_INTERNAL_ROLES.includes(role);
  const canEditRules = role === "admin" || role === "bid_manager" || role === "leadership";

  const [rules, setRules] = useState<EligibilityRuleRecord[]>(DEFAULT_ELIGIBILITY_RULES);
  const [rejections, setRejections] = useState<RejectionLibraryRecord[]>([]);
  const [needsPhase2Sql, setNeedsPhase2Sql] = useState(false);
  const [needsPhase4Sql, setNeedsPhase4Sql] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [draftConfigs, setDraftConfigs] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [rejSearch, setRejSearch] = useState("");
  const [rejStatusFilter, setRejStatusFilter] = useState("ALL");

  const filteredRejections = useMemo(() => {
    const q = rejSearch.trim().toLowerCase();
    return rejections.filter((r) => {
      if (rejStatusFilter !== "ALL" && r.approval_status !== rejStatusFilter) return false;
      if (!q) return true;
      return (
        r.bidder_name.toLowerCase().includes(q) ||
        r.bid_number.toLowerCase().includes(q) ||
        r.rejection_reason.toLowerCase().includes(q) ||
        r.rule_category.toLowerCase().includes(q)
      );
    });
  }, [rejections, rejSearch, rejStatusFilter]);

  const loadRules = useCallback(async () => {
    const res = await fetch("/api/eligibility-rules");
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) return;
    setNeedsPhase2Sql(Boolean(json.needsPhase2Sql));
    const list = (json.rules ?? DEFAULT_ELIGIBILITY_RULES) as EligibilityRuleRecord[];
    setRules(list);
    const nextDrafts: Record<string, string> = {};
    for (const r of list) {
      nextDrafts[r.rule_key] = JSON.stringify(r.rule_config ?? {}, null, 2);
    }
    setDraftConfigs(nextDrafts);
  }, []);

  useEffect(() => {
    if (!isInternal) return;
    let cancelled = false;
    fetch("/api/eligibility-rules")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setNeedsPhase2Sql(Boolean(json.needsPhase2Sql));
        const list = (json.rules ?? DEFAULT_ELIGIBILITY_RULES) as EligibilityRuleRecord[];
        setRules(list);
        const nextDrafts: Record<string, string> = {};
        for (const r of list) {
          nextDrafts[r.rule_key] = JSON.stringify(r.rule_config ?? {}, null, 2);
        }
        setDraftConfigs(nextDrafts);
      })
      .catch(() => {
        // Fallback to defaults
      });
    fetch("/api/rejection-library")
      .then((res) => (res.ok ? res.json() : null))
      .then((rej) => {
        if (cancelled || !rej) return;
        setNeedsPhase4Sql(Boolean(rej.needsPhase4Sql));
        setRejections((rej.rejections ?? []) as RejectionLibraryRecord[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isInternal]);

  const handleReviewRejection = async (
    rej: RejectionLibraryRecord,
    nextStatus: "HUMAN_APPROVED" | "DISMISSED"
  ) => {
    if (!canEditRules) return;
    setErrorBanner(null);
    setStatusMessage(null);
    setSavingKey(`rej-${rej.id}`);
    try {
      if (needsPhase4Sql) {
        setRejections((prev) =>
          prev.map((item) =>
            item.id === rej.id ? { ...item, approval_status: nextStatus } : item
          )
        );
        setStatusMessage(
          nextStatus === "HUMAN_APPROVED"
            ? `Approved rejection learning in preview mode (run Phase 4 SQL to persist rule v+1).`
            : `Dismissed rejection proposal in preview mode.`
        );
        return;
      }

      const res = await fetch("/api/rejection-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          rejectionId: rej.id,
          nextStatus,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Failed to update rejection library.");
        return;
      }
      setRejections((prev) =>
        prev.map((item) => (item.id === rej.id ? (json.rejection as RejectionLibraryRecord) : item))
      );
      if (json.updatedRuleVersion) {
        await loadRules();
      }
      setStatusMessage(
        nextStatus === "HUMAN_APPROVED"
          ? `Approved & applied rule patch for "${rej.proposed_rule_key}"${
              json.updatedRuleVersion ? ` (v${json.updatedRuleVersion})` : ""
            }.`
          : `Dismissed rejection proposal "${rej.bid_number}".`
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleSyncFromResults = async () => {
    if (!canEditRules) return;
    setErrorBanner(null);
    setStatusMessage(null);
    setSavingKey("sync");
    try {
      const res = await fetch("/api/rejection-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_from_results" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Failed to sync disqualifications.");
        return;
      }
      const listRes = await fetch("/api/rejection-library");
      const listJson = await listRes.json().catch(() => null);
      if (listRes.ok && listJson) {
        setRejections((listJson.rejections ?? []) as RejectionLibraryRecord[]);
      }
      setStatusMessage(
        `Synced ${json.syncedCount ?? 0} new disqualification case(s) from published GeM/CPPP results (all queued as PENDING_REVIEW for human approval).`
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveRule = async (
    rule: EligibilityRuleRecord,
    overrides?: { isActive?: boolean; description?: string }
  ) => {
    if (!canEditRules) {
      setErrorBanner(`Role "${role}" is view-only here. Only Admin, Bid Manager, or Leadership can edit rules.`);
      return;
    }

    let parsedConfig: Record<string, unknown> = rule.rule_config;
    const draftJson = draftConfigs[rule.rule_key];
    if (draftJson) {
      try {
        parsedConfig = JSON.parse(draftJson) as Record<string, unknown>;
      } catch {
        setErrorBanner(`Rule "${rule.rule_name}" settings JSON is invalid.`);
        return;
      }
    }

    setErrorBanner(null);
    setStatusMessage(null);
    setSavingKey(rule.rule_key);

    const res = await fetch("/api/eligibility-rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ruleKey: rule.rule_key,
        description: overrides?.description ?? rule.description,
        isActive: overrides?.isActive ?? rule.is_active,
        ruleConfig: parsedConfig,
        missingDataOutcome: "FIX",
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSavingKey(null);
    if (!res.ok) {
      setErrorBanner(json.error ?? "Failed to save rule.");
      return;
    }

    setStatusMessage(`Saved "${rule.rule_name}" (v${json.rule.version_number}). Missing data stays locked to FIX.`);
    loadRules();
  };

  if (!isInternal) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Internal Only</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            Eligibility rules are strictly internal to YURAPC.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 2 & Phase 4 • Governance Guardrails"
        title="Editable Eligibility Rules &"
        accentTitle="Rejection Library"
        subtitle="Plain-English rules deciding every tender's GO / FIX / NO-GO Matrix, updated only after human review."
        actions={
          <>
            <Badge variant="gold">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Rule #4 Locked: Missing Data = FIX</span>
            </Badge>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadCsvFile(
                  "bidcommand-eligibility-rules.csv",
                  ["Rule Key", "Name", "Category", "Missing Outcome", "Version", "Active", "Description"],
                  rules.map((r) => [
                    r.rule_key,
                    r.rule_name,
                    r.rule_category,
                    r.missing_data_outcome,
                    r.version_number,
                    r.is_active ? "Yes" : "No",
                    r.description,
                  ])
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Rules CSV</span>
            </Button>
          </>
        }
      />

      {needsPhase2Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 2"
          description="Showing default 9 rules in preview mode. Complete Phases 2–4 SQL setup in Admin to save rule edits permanently."
        />
      )}

      {errorBanner && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] px-4 py-3 text-sm text-[var(--status-nogo)]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--status-go)]/40 bg-[var(--status-go-bg)] px-4 py-3 text-sm text-[var(--status-go)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {rules.map((rule) => (
          <Card key={rule.rule_key}>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Scale className="h-4 w-4 text-[var(--brand-blue)]" />
                  <span>{rule.rule_name}</span>
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <Badge variant="brand">
                    <span>v{rule.version_number}</span>
                  </Badge>
                  <Badge variant="fix">
                    <Lock className="h-3 w-3" />
                    <span>Missing → {rule.missing_data_outcome}</span>
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-xs text-[var(--text-secondary)]">{rule.description}</p>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-[var(--text-secondary)]">
                  Rule Thresholds / Parameters (JSON)
                </label>
                <textarea
                  rows={3}
                  disabled={!canEditRules}
                  value={draftConfigs[rule.rule_key] ?? JSON.stringify(rule.rule_config, null, 2)}
                  onChange={(e) =>
                    setDraftConfigs((prev) => ({ ...prev, [rule.rule_key]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant={rule.is_active ? "go" : "neutral"}>
                  {rule.is_active ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      <span>Active</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3 w-3" />
                      <span>Paused</span>
                    </>
                  )}
                </Badge>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canEditRules || savingKey === rule.rule_key}
                    onClick={() => handleSaveRule(rule, { isActive: !rule.is_active })}
                  >
                    <span>{rule.is_active ? "Pause Rule" : "Activate Rule"}</span>
                  </Button>
                  <Button
                    size="sm"
                    disabled={!canEditRules || savingKey === rule.rule_key}
                    onClick={() => handleSaveRule(rule)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingKey === rule.rule_key ? "Saving..." : "Save v" + (rule.version_number + 1)}</span>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <span>
                Disqualification &amp; Rejection Library ({filteredRejections.length} of{" "}
                {rejections.length} Learned Cases)
              </span>
              <Badge variant="gold">
                <span>Human Approval Required Before Rule Update</span>
              </Badge>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              {rejections.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsvFile(
                      "bidcommand-rejection-library.csv",
                      ["Portal", "Bid Number", "Bidder", "Category", "Status", "Proposed Rule", "Rejection Reason"],
                      filteredRejections.map((r) => [
                        r.portal_name,
                        r.bid_number,
                        r.bidder_name,
                        r.rule_category,
                        r.approval_status,
                        r.proposed_rule_key ?? "",
                        r.rejection_reason,
                      ])
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </Button>
              )}
              {canEditRules && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={savingKey === "sync"}
                  onClick={handleSyncFromResults}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {savingKey === "sync" ? "Syncing..." : "Sync Disqualifications from Results"}
                  </span>
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
              <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={rejSearch}
                onChange={(e) => setRejSearch(e.target.value)}
                placeholder="Filter bidder, category, reason..."
                className="bg-transparent text-xs focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter rejection approval status"
              value={rejStatusFilter}
              onChange={(e) => setRejStatusFilter(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Review Statuses</option>
              <option value="PENDING_REVIEW">PENDING_REVIEW</option>
              <option value="HUMAN_APPROVED">HUMAN_APPROVED</option>
              <option value="DISMISSED">DISMISSED</option>
            </select>
          </div>

          <SavedViewsBar
            screenKey="rules_rejections"
            currentFilter={{ rejSearch, rejStatusFilter }}
            onApplyFilter={(f) => {
              setRejSearch(typeof f.rejSearch === "string" ? f.rejSearch : "");
              setRejStatusFilter(
                typeof f.rejStatusFilter === "string" ? f.rejStatusFilter : "ALL"
              );
            }}
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-xs text-[var(--text-secondary)]">
            Published disqualifications imported in Rivals &amp; Results propose rule refinements
            below. Rules above are <strong>never modified automatically</strong> until an authorised
            human clicks <strong>Approve &amp; Apply Rule Update</strong>.
          </p>

          {filteredRejections.length === 0 ? (
            <EmptyState
              icon={Scale}
              title={
                rejections.length === 0
                  ? "No Disqualification Cases Queued for Review"
                  : "No Matching Rejection Cases"
              }
              description={
                rejections.length === 0
                  ? "Scan your published GeM/CPPP results to pull YURATECH and competitor technical disqualifications into this review queue without modifying any active rule."
                  : "Adjust or clear the search or status filter above to see all learned cases."
              }
              actionLabel={rejections.length === 0 && canEditRules ? "Sync Disqualifications from Results" : undefined}
              onAction={rejections.length === 0 && canEditRules ? handleSyncFromResults : undefined}
            />
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
            {filteredRejections.map((rej) => (
              <div
                key={rej.id}
                className="flex flex-col justify-between gap-3 p-3 sm:flex-row sm:items-center"
              >
                <div className="flex flex-col gap-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">{rej.bidder_name}</span>
                    <Badge variant="brand">
                      <span>
                        {rej.portal_name} • {rej.bid_number}
                      </span>
                    </Badge>
                    <Badge variant="fix">
                      <span>{rej.rule_category}</span>
                    </Badge>
                    <Badge
                      variant={
                        rej.approval_status === "HUMAN_APPROVED"
                          ? "go"
                          : rej.approval_status === "DISMISSED"
                          ? "neutral"
                          : "gold"
                      }
                    >
                      <span>{rej.approval_status}</span>
                    </Badge>
                  </div>
                  <p className="text-[var(--text-primary)]">
                    Rejection Reason: <strong>{rej.rejection_reason}</strong>
                  </p>
                  {rej.proposed_rule_key && (
                    <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Proposed Target Rule: <strong>{rej.proposed_rule_key}</strong> • Patch:{" "}
                      {JSON.stringify(rej.proposed_rule_patch)}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={
                      !canEditRules ||
                      savingKey === `rej-${rej.id}` ||
                      rej.approval_status === "HUMAN_APPROVED"
                    }
                    onClick={() => handleReviewRejection(rej, "HUMAN_APPROVED")}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Approve &amp; Apply Rule Update</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={
                      !canEditRules ||
                      savingKey === `rej-${rej.id}` ||
                      rej.approval_status === "DISMISSED"
                    }
                    onClick={() => handleReviewRejection(rej, "DISMISSED")}
                  >
                    <span>Dismiss</span>
                  </Button>
                </div>
              </div>
            ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
