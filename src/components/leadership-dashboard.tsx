"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  IndianRupee,
  LayoutDashboard,
  Lock,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { WorkspaceHero } from "@/components/ui/workspace-hero";
import { formatInrExact, formatInrLakhCrore, sanitizeCsvCell } from "@/lib/formatters";
import {
  canAccessLeadershipDashboard,
  getEmptyLeadershipMetrics,
  type LeadershipMetricsSummary,
} from "@/lib/leadership";

export function LeadershipDashboard() {
  const { role } = useBidCommandShell();
  const hasAccess = canAccessLeadershipDashboard(role);

  const [metrics, setMetrics] = useState<LeadershipMetricsSummary>(getEmptyLeadershipMetrics);
  const [usingFallbackDefaults, setUsingFallbackDefaults] = useState(false);
  const [showAllReasons, setShowAllReasons] = useState(false);

  useEffect(() => {
    if (!hasAccess) return;
    let cancelled = false;
    fetch("/api/leadership")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.metrics) return;
        setMetrics(json.metrics as LeadershipMetricsSummary);
        setUsingFallbackDefaults(Boolean(json.usingFallbackDefaults));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasAccess, role]);

  const exportExecutiveCsv = () => {
    const header = ["Metric", "Value", "Sample Size / Context"];
    const rows = [
      ["Active Pipeline Value", metrics.activePipelineValueDisplay, `${metrics.activePipelineCount} active bids`],
      ["Technical Qualification Pass Rate", metrics.technicalPassDisplay, `${metrics.technicalPassCount} passed`],
      ["Win Rate", metrics.winRateDisplay, `${metrics.wonCount} won (${metrics.wonValueDisplay})`],
      ["Active ePBG Exposure", formatInrLakhCrore(metrics.postAwardSummary.activeEpbgExposureInr), `${metrics.postAwardSummary.totalContracts} contracts`],
      ["Pending EMD Refunds", formatInrLakhCrore(metrics.postAwardSummary.pendingEmdRefundsInr), `Recovered: ${formatInrExact(metrics.postAwardSummary.refundedEmdInr)}`],
      ...metrics.lossAndSkipReasons.map((r) => [
        `Reason (${r.source})`,
        r.reason,
        `n = ${r.count}`,
      ]),
    ].map((row) => row.map(sanitizeCsvCell).join(","));

    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bidcommand-leadership-summary.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!hasAccess) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Executive View Restricted</span>
          </Badge>
          <h1 className="text-lg font-semibold">Leadership Dashboard Restricted</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Only <strong>Admin</strong> and <strong>Leadership</strong> roles can view company-wide
            executive pipeline &amp; win analytics. Your current role is <strong>{role}</strong>.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 4 • Executive Board View"
        title="Leadership"
        accentTitle="Executive Dashboard"
        subtitle={
          <>
            Pipeline value in <strong>INR Lakh / Crore</strong>, technical pass rate, win rate,
            loss reasons, and compliance readiness — always displaying exact sample sizes.
          </>
        }
        actions={
          <>
            {metrics.includesSampleData && (
              <Badge variant="gold">
                <span>Includes [SAMPLE DATA]</span>
              </Badge>
            )}
            <Button size="sm" variant="secondary" onClick={exportExecutiveCsv}>
              <Download className="h-3.5 w-3.5" />
              <span>Export Executive CSV</span>
            </Button>
          </>
        }
      />

      {usingFallbackDefaults && (
        <PhaseSqlBanner
          phaseLabel="Phases 2–4"
          description="Some Phases 2–4 tables are not yet active in Supabase — complete Phases 2–4 SQL setup in Admin to enable live persistence."
        />
      )}

      {/* Primary Executive KPI Cards */}
      <div className="stagger-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link href="/workspace/tenders" className="group block">
          <Card className="h-full transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-[var(--brand-blue)]/40 group-hover:shadow-[var(--shadow-card-hover)]">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span>Active Pipeline Value</span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--brand-blue)]/10 text-[var(--brand-blue)]">
                  <IndianRupee className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2 tabular-nums text-2xl font-bold tracking-tight">
                {metrics.activePipelineValueDisplay}
              </div>
              <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
                Across <strong>n = {metrics.activePipelineCount}</strong> active bid(s) (Won:{" "}
                {metrics.wonValueDisplay})
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/workspace/qualification" className="group block">
          <Card className="h-full transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-[var(--status-go)]/40 group-hover:shadow-[var(--shadow-card-hover)]">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span>Technical Pass Rate</span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--status-go-bg)] text-[var(--status-go)]">
                  <ShieldCheck className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2 tabular-nums text-2xl font-bold tracking-tight">
                {metrics.technicalPassDisplay}
              </div>
              <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
                {metrics.technicalPassCount} technically qualified out of{" "}
                {metrics.technicalPassSampleSize} evaluated
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/workspace/rivals" className="group block">
          <Card className="h-full transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-[var(--brand-gold)]/45 group-hover:shadow-[var(--shadow-card-hover)]">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span>Bid Win Rate</span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--brand-gold-bg)] text-[var(--brand-gold)]">
                  <TrendingUp className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2 tabular-nums text-2xl font-bold tracking-tight">
                {metrics.winRateDisplay}
              </div>
              <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
                {metrics.wonCount} won tender(s) • Won Total: {metrics.wonValueDisplay}
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/workspace/post-award" className="group block">
          <Card className="h-full transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-[var(--status-fix)]/45 group-hover:shadow-[var(--shadow-card-hover)]">
            <CardContent className="pt-4">
              <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                <span>Pending EMD &amp; Active ePBG</span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--status-fix-bg)] text-[var(--status-fix)]">
                  <LayoutDashboard className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2 tabular-nums text-2xl font-bold tracking-tight">
                {formatInrLakhCrore(metrics.postAwardSummary.pendingEmdRefundsInr)}
              </div>
              <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
                Pending EMD • Active ePBG:{" "}
                {formatInrLakhCrore(metrics.postAwardSummary.activeEpbgExposureInr)}
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Compliance Vault Health Snapshot */}
      <Card>
        <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              {metrics.verifiedCertCount < metrics.totalCertCount ||
              metrics.msmeCategory === "UNCONFIRMED" ? (
                <Badge variant="fix">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Action Required in Vault</span>
                </Badge>
              ) : (
                <Badge variant="go">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Compliance Ready</span>
                </Badge>
              )}
              <span className="tabular-nums">
                Verified Certificates:{" "}
                <strong>
                  {metrics.verifiedCertCount} / {metrics.totalCertCount}
                </strong>{" "}
                • MSME Category: <strong>{metrics.msmeCategory}</strong>
              </span>
            </div>
            <div className="h-2 w-full max-w-md overflow-hidden rounded-full bg-[var(--bg-muted)]">
              <div
                className="h-full rounded-full bg-[var(--status-go)] transition-all duration-500"
                style={{
                  width: `${
                    metrics.totalCertCount > 0
                      ? Math.round((metrics.verifiedCertCount / metrics.totalCertCount) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
          <Link href="/workspace/catalogue-vault">
            <Button size="sm" variant="secondary">
              Open Catalogue &amp; Vault
            </Button>
          </Link>
        </CardContent>
      </Card>

      {/* Pipeline Stages + Loss & Rejection Reasons */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-[var(--brand-blue)]" />
              10-Stage Pipeline Breakdown ({metrics.totalTenders} Total Tenders)
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Stage</th>
                  <th className="px-4 py-2.5">Count (n)</th>
                  <th className="px-4 py-2.5">Est. Value (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {metrics.stageBreakdown.map((item) => {
                  const maxCount = Math.max(
                    1,
                    ...metrics.stageBreakdown.map((s) => s.count)
                  );
                  const pct = Math.round((item.count / maxCount) * 100);
                  return (
                    <tr key={item.stage} className="group hover:bg-[var(--bg-muted)]/40">
                      <td className="px-4 py-2 font-semibold">
                        <Link
                          href={`/workspace/tenders?stage=${encodeURIComponent(item.stage)}`}
                          className="flex items-center justify-between gap-3 text-[var(--text-primary)] group-hover:text-[var(--brand-blue)]"
                        >
                          <span className="flex items-center gap-1.5">
                            <span>{item.stage}</span>
                            <span className="text-[10px] opacity-0 transition-opacity group-hover:opacity-100">
                              →
                            </span>
                          </span>
                          <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-[var(--bg-muted)] sm:block">
                            <div
                              className="h-full rounded-full bg-[var(--brand-blue)] transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </Link>
                      </td>
                      <td className="px-4 py-2 tabular-nums font-mono">n = {item.count}</td>
                      <td className="px-4 py-2 tabular-nums font-mono">{item.valueDisplay}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">
              Top Loss, Skip &amp; Disqualification Reasons ({metrics.lossAndSkipReasons.length})
            </CardTitle>
            <div className="flex items-center gap-2">
              {metrics.lossAndSkipReasons.length > 10 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowAllReasons((v) => !v)}
                >
                  {showAllReasons
                    ? "Top 10"
                    : `Show All (${metrics.lossAndSkipReasons.length})`}
                </Button>
              )}
              <Link href="/workspace/rules-rejections">
                <Button size="sm" variant="secondary">
                  Review Rejection Library
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--border-subtle)] p-0">
            {metrics.lossAndSkipReasons.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
                No loss or skip reasons recorded yet.
              </div>
            ) : (
              (showAllReasons
                ? metrics.lossAndSkipReasons
                : metrics.lossAndSkipReasons.slice(0, 10)
              ).map((item, idx) => {
                const maxReasonCount = Math.max(
                  1,
                  ...metrics.lossAndSkipReasons.map((r) => r.count)
                );
                const widthPct = Math.round((item.count / maxReasonCount) * 100);
                return (
                  <div
                    key={idx}
                    className="flex flex-col gap-1.5 px-4 py-3 text-xs hover:bg-[var(--bg-muted)]/30"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-[var(--text-primary)]">{item.reason}</div>
                        <Badge
                          className="mt-1"
                          variant={item.source === "Published Disqualification" ? "nogo" : "fix"}
                        >
                          <span>{item.source}</span>
                        </Badge>
                      </div>
                      <span className="shrink-0 tabular-nums font-mono font-bold">
                        n = {item.count}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                      <div
                        className="h-full rounded-full bg-[var(--status-nogo)]/70"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Root-Cause Disqualification Categories */}
      {metrics.disqualificationThemes && metrics.disqualificationThemes.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              Published Disqualification Root-Cause Categories (n ={" "}
              {metrics.disqualificationThemes[0]?.totalDisqualified ?? 0} Disqualified Bids)
            </CardTitle>
            <Link href="/workspace/rules-rejections">
              <Button size="sm" variant="secondary">
                Inspect Rules &amp; Sync Queue →
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {metrics.disqualificationThemes.map((theme) => (
              <div
                key={theme.category}
                className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="brand">
                      <span className="uppercase">{theme.category}</span>
                    </Badge>
                    <span className="tabular-nums font-mono font-bold text-[var(--status-nogo)]">
                      {theme.count} bid(s) • {theme.shareDisplay}
                    </span>
                  </div>
                  {theme.selfAffectedCount > 0 && (
                    <Badge variant="nogo" className="mt-2">
                      <span>YURAPC affected: n = {theme.selfAffectedCount}</span>
                    </Badge>
                  )}
                  {theme.sampleReasons.length > 0 && (
                    <p className="mt-2 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                      e.g. {theme.sampleReasons[0]}
                    </p>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                  <div
                    className="h-full rounded-full bg-[var(--status-nogo)]/75 transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.round(theme.sharePct))}%` }}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
