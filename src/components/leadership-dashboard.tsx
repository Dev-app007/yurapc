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
import { formatInrExact, formatInrLakhCrore, sanitizeCsvCell } from "@/lib/formatters";
import {
  canAccessLeadershipDashboard,
  getInitialLeadershipDashboardPreview,
  type LeadershipMetricsSummary,
} from "@/lib/leadership";

export function LeadershipDashboard() {
  const { role } = useBidCommandShell();
  const hasAccess = canAccessLeadershipDashboard(role);

  const [metrics, setMetrics] = useState<LeadershipMetricsSummary>(
    getInitialLeadershipDashboardPreview
  );
  const [usingFallbackDefaults, setUsingFallbackDefaults] = useState(false);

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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">
            Leadership Executive Dashboard (Step 4.3)
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Pipeline value in <strong>INR Lakh / Crore</strong>, technical pass rate, win rate,
            loss reasons, and compliance readiness — always displaying exact sample sizes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {metrics.includesSampleData && (
            <Badge variant="gold">
              <span>Includes [SAMPLE DATA]</span>
            </Badge>
          )}
          <Button size="sm" variant="secondary" onClick={exportExecutiveCsv}>
            <Download className="h-3.5 w-3.5" />
            <span>Export Executive CSV</span>
          </Button>
        </div>
      </div>

      {usingFallbackDefaults && (
        <div className="rounded-xl border border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] px-4 py-3 text-sm">
          Some Phase 2/4 SQL scripts are not yet applied in Supabase — showing clean sample baseline
          metrics alongside any live tenders.
        </div>
      )}

      {/* Primary Executive KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Active Pipeline Value</span>
              <IndianRupee className="h-4 w-4 text-[var(--brand-blue)]" />
            </div>
            <div className="mt-1 text-2xl font-bold">
              {metrics.activePipelineValueDisplay}
            </div>
            <div className="mt-1 text-xs text-[var(--text-secondary)]">
              Across <strong>n = {metrics.activePipelineCount}</strong> active bid(s) (Won:{" "}
              {metrics.wonValueDisplay})
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Technical Pass Rate</span>
              <ShieldCheck className="h-4 w-4 text-[var(--status-go)]" />
            </div>
            <div className="mt-1 text-2xl font-bold">{metrics.technicalPassDisplay}</div>
            <div className="mt-1 text-xs text-[var(--text-secondary)]">
              {metrics.technicalPassCount} technically qualified out of{" "}
              {metrics.technicalPassSampleSize} evaluated
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Bid Win Rate</span>
              <TrendingUp className="h-4 w-4 text-[var(--brand-gold)]" />
            </div>
            <div className="mt-1 text-2xl font-bold">{metrics.winRateDisplay}</div>
            <div className="mt-1 text-xs text-[var(--text-secondary)]">
              {metrics.wonCount} won tender(s) • Won Total: {metrics.wonValueDisplay}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Pending EMD &amp; Active ePBG</span>
              <LayoutDashboard className="h-4 w-4 text-[var(--status-fix)]" />
            </div>
            <div className="mt-1 text-2xl font-bold">
              {formatInrLakhCrore(metrics.postAwardSummary.pendingEmdRefundsInr)}
            </div>
            <div className="mt-1 text-xs text-[var(--text-secondary)]">
              Pending EMD • Active ePBG:{" "}
              {formatInrLakhCrore(metrics.postAwardSummary.activeEpbgExposureInr)}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Compliance Vault Health Snapshot */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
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
            <span>
              Verified Certificates:{" "}
              <strong>
                {metrics.verifiedCertCount} / {metrics.totalCertCount}
              </strong>{" "}
              • MSME Category: <strong>{metrics.msmeCategory}</strong>
            </span>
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
                {metrics.stageBreakdown.map((item) => (
                  <tr key={item.stage}>
                    <td className="px-4 py-2 font-semibold">{item.stage}</td>
                    <td className="px-4 py-2 font-mono">n = {item.count}</td>
                    <td className="px-4 py-2 font-mono">{item.valueDisplay}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">
              Top Loss, Skip &amp; Disqualification Reasons
            </CardTitle>
            <Link href="/workspace/rules-rejections">
              <Button size="sm" variant="ghost">
                Review Rejection Library
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--border-subtle)] p-0">
            {metrics.lossAndSkipReasons.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
                No loss or skip reasons recorded yet.
              </div>
            ) : (
              metrics.lossAndSkipReasons.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{item.reason}</div>
                    <Badge variant={item.source === "Published Disqualification" ? "nogo" : "fix"}>
                      <span>{item.source}</span>
                    </Badge>
                  </div>
                  <span className="shrink-0 font-mono font-bold">n = {item.count}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
