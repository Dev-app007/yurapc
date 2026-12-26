"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Download,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { downloadCsvFile } from "@/lib/csv-download";
import {
  buildDailyHealthCsv,
  toIstDateKey,
  type DailyHealthReport,
} from "@/lib/daily-report";
import { formatIstDateTime } from "@/lib/formatters";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";
import { WorkspaceHero } from "@/components/ui/workspace-hero";

interface AlertItemRow {
  id: number;
  alert_type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  due_at: string | null;
  escalated_at: string | null;
  acknowledged_at: string | null;
  created_at: string;
}

export function DailyHealthReportView() {
  const { role, liveUser } = useBidCommandShell();
  const [dateIst, setDateIst] = useState<string>(() => toIstDateKey(new Date()));
  const [report, setReport] = useState<DailyHealthReport | null>(null);
  const [alerts, setAlerts] = useState<AlertItemRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [alertSearch, setAlertSearch] = useState("");
  const [alertFilter, setAlertFilter] = useState<"ALL" | "OPEN" | "CRITICAL" | "ACKNOWLEDGED">(
    "ALL"
  );

  const filteredAlerts = useMemo(() => {
    const q = alertSearch.trim().toLowerCase();
    return alerts.filter((a) => {
      if (alertFilter === "OPEN" && a.acknowledged_at) return false;
      if (alertFilter === "ACKNOWLEDGED" && !a.acknowledged_at) return false;
      if (alertFilter === "CRITICAL" && a.severity !== "critical" && !a.escalated_at) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.detail.toLowerCase().includes(q) ||
        a.alert_type.toLowerCase().includes(q)
      );
    });
  }, [alerts, alertSearch, alertFilter]);

  const loadAll = useCallback(() => {
    if (!liveUser) return;
    Promise.all([
      fetch(`/api/reports/daily?dateIst=${encodeURIComponent(dateIst)}`).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch("/api/alerts").then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([rData, aData]) => {
        if (rData?.report) setReport(rData.report);
        if (aData?.alerts) setAlerts(aData.alerts);
      })
      .catch(() => {});
  }, [liveUser, dateIst]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  if (role === "si_partner") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            Daily intake health &amp; internal deadline alerts are only visible to YURAPC staff.
          </p>
        </CardContent>
      </Card>
    );
  }

  const runAlertSweep = async () => {
    setBusy(true);
    setBannerMsg(null);
    const res = await fetch("/api/alerts/sync", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) {
      setBannerMsg(
        `Checked ${data.evaluatedOpenTenders} open tender(s): generated ${data.createdDeadlineAlerts} new closing alert(s) and ${data.createdSourceAlerts} source alert(s).`
      );
      loadAll();
    }
  };

  const toggleSimulatedFailure = async (action: "simulate" | "clear") => {
    setBusy(true);
    setBannerMsg(null);
    const res = await fetch("/api/reports/daily/test-failure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(false);
    if (res.ok) {
      setBannerMsg(
        action === "simulate"
          ? "Test source failure triggered so you can verify the Red Alert banner."
          : "Cleared test source failure — source marked Healthy again."
      );
      loadAll();
    }
  };

  const acknowledgeAlert = async (id: number) => {
    setBusy(true);
    await fetch(`/api/alerts/${id}/acknowledge`, { method: "POST" });
    setBusy(false);
    loadAll();
  };

  const exportCsv = () => {
    if (!report) return;
    const csv = buildDailyHealthCsv(report);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bidcommand-daily-health-${report.dateIst}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 1 • Monitoring & SLA Alerts"
        title="Daily Intake Health &"
        accentTitle="Closing Alerts"
        subtitle="Daily IST summary of received, matched, ignored, and failed sources, plus 7d / 3d / 24h deadline alerts with escalation."
        actions={
          <>
            <input
              type="date"
              aria-label="IST Report Date"
              value={dateIst}
              onChange={(e) => setDateIst(e.target.value)}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs"
            />
            <Button size="sm" onClick={runAlertSweep} disabled={busy || !liveUser}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Run 7d/3d/24h Alert Check</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={exportCsv} disabled={!report}>
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
          </>
        }
      />

      {/* Prominent Red Failed-Source Alert Banner */}
      {report?.hasRedAlert && (
        <div
          role="alert"
          className="flex flex-col justify-between gap-3 rounded-xl border-2 border-[var(--status-nogo)] bg-[var(--status-nogo-bg)] p-4 text-[var(--status-nogo)] sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="text-sm font-bold">
                RED ALERT: Failed Source Detected ({report.failedSources.length} failed source(s),{" "}
                {report.failedRunsCount} failed run(s) on {report.dateIst} IST)
              </p>
              <p className="mt-0.5 text-xs">
                {report.failedSources
                  .map((s) => `${s.display_name}: ${s.last_error_message ?? "Error"}`)
                  .join(" • ") || "Check the Failed Intake Runs table below."}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="danger"
            disabled={busy}
            onClick={() => toggleSimulatedFailure("clear")}
          >
            Mark Source Healthy &amp; Clear Alert
          </Button>
        </div>
      )}

      {bannerMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--brand-blue)]/30 bg-[var(--brand-blue)]/10 px-4 py-2.5 text-xs font-medium text-[var(--brand-blue)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{bannerMsg}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Received ({dateIst} IST)</p>
            <p className="mt-1.5 tabular-nums text-2xl font-bold tracking-tight">
              {report?.totalReceived ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Matched Tenders</p>
            <p className="mt-1.5 tabular-nums text-2xl font-bold tracking-tight text-[var(--status-go)]">
              {report?.totalMatched ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Duplicates Blocked</p>
            <p className="mt-1.5 tabular-nums text-2xl font-bold tracking-tight text-[var(--brand-blue)]">
              {report?.totalDuplicates ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Ignored (Exclusions)</p>
            <p className="mt-1.5 tabular-nums text-2xl font-bold tracking-tight text-[var(--text-secondary)]">
              {report?.totalIgnored ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Failed Sources</p>
            <p
              className={`mt-1.5 tabular-nums text-2xl font-bold tracking-tight ${
                report?.hasRedAlert ? "text-[var(--status-nogo)]" : "text-[var(--status-go)]"
              }`}
            >
              {report?.failedSources.length ?? 0}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Test Red Alert Trigger + Active Alerts */}
      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-[var(--brand-blue)]" />
              Deadline &amp; Escalation Alerts ({filteredAlerts.length} of {alerts.length})
            </CardTitle>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !liveUser}
                onClick={() => toggleSimulatedFailure("simulate")}
              >
                <AlertTriangle className="h-3.5 w-3.5 text-[var(--status-nogo)]" />
                <span>Test Red Failed-Source Alert</span>
              </Button>
              {filteredAlerts.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadCsvFile(
                      `bidcommand-alerts-${dateIst}.csv`,
                      ["Type", "Severity", "Title", "Detail", "Due (IST)", "Acknowledged"],
                      filteredAlerts.map((a) => [
                        a.alert_type,
                        a.severity,
                        a.title,
                        a.detail,
                        a.due_at ? formatIstDateTime(a.due_at) : "",
                        a.acknowledged_at ? formatIstDateTime(a.acknowledged_at) : "Open",
                      ])
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Alerts CSV</span>
                </Button>
              )}
              <Link href="/workspace/tenders">
                <Button size="sm" variant="ghost">
                  Open Pipeline
                </Button>
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
              <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={alertSearch}
                onChange={(e) => setAlertSearch(e.target.value)}
                placeholder="Filter alert title, bid, detail..."
                className="bg-transparent text-xs focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter alert status"
              value={alertFilter}
              onChange={(e) =>
                setAlertFilter(
                  e.target.value as "ALL" | "OPEN" | "CRITICAL" | "ACKNOWLEDGED"
                )
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Alerts</option>
              <option value="OPEN">Unacknowledged Only</option>
              <option value="CRITICAL">Critical / Escalated</option>
              <option value="ACKNOWLEDGED">Acknowledged</option>
            </select>
          </div>

          <SavedViewsBar
            screenKey="daily_health_alerts"
            currentFilter={{ alertSearch, alertFilter }}
            onApplyFilter={(f) => {
              setAlertSearch(typeof f.alertSearch === "string" ? f.alertSearch : "");
              setAlertFilter(
                f.alertFilter === "OPEN" ||
                  f.alertFilter === "CRITICAL" ||
                  f.alertFilter === "ACKNOWLEDGED"
                  ? f.alertFilter
                  : "ALL"
              );
            }}
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          {filteredAlerts.length === 0 ? (
            <EmptyState
              icon={BellRing}
              title={alerts.length === 0 ? "No Active Deadline Alerts" : "No Matching Alerts"}
              description={
                alerts.length === 0
                  ? "Click Run 7d/3d/24h Alert Check above to sweep all active tenders and source connections in IST."
                  : "Adjust or reset the alert filter above to see all deadline alerts."
              }
            />
          ) : (
            filteredAlerts.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 sm:flex-row sm:items-center"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        a.severity === "critical"
                          ? "nogo"
                          : a.severity === "warning"
                          ? "fix"
                          : "brand"
                      }
                    >
                      {a.severity === "critical" ? (
                        <ShieldAlert className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      <span>{a.alert_type}</span>
                    </Badge>
                    <span className="text-sm font-semibold">{a.title}</span>
                    {a.escalated_at && (
                      <Badge variant="gold">
                        <span>Escalated</span>
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">{a.detail}</p>
                  {a.due_at && (
                    <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Closing IST: {formatIstDateTime(a.due_at)}
                    </p>
                  )}
                </div>

                {a.acknowledged_at ? (
                  <Badge variant="go">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>Acknowledged</span>
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => acknowledgeAlert(a.id)}
                  >
                    Acknowledge
                  </Button>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Runs for Selected IST Date */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--brand-blue)]" />
            Intake Runs on {dateIst} IST ({report?.runs.length ?? 0})
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {!report || report.runs.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={Activity}
                title={`No Intake Runs Logged on ${dateIst} IST`}
                description="Import a tender CSV, bid PDF, alert email, or approved notice URL to record intake source runs and duplicate counts."
                actionLabel="Open Tender Intake"
                actionHref="/workspace/intake"
              />
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Run Time (IST)</th>
                  <th className="px-4 py-2.5">Source</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Received</th>
                  <th className="px-4 py-2.5">Matched</th>
                  <th className="px-4 py-2.5">Duplicates</th>
                  <th className="px-4 py-2.5">Ignored</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {report.runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono">{formatIstDateTime(r.started_at)}</td>
                    <td className="px-4 py-2.5 font-semibold">
                      {r.source_name ?? r.source_key ?? `Source #${r.source_id}`}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={r.status === "failed" ? "nogo" : "go"}>
                        <span>{r.status}</span>
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5">{r.received_count}</td>
                    <td className="px-4 py-2.5 font-semibold text-[var(--status-go)]">
                      {r.matched_count}
                    </td>
                    <td className="px-4 py-2.5">{r.duplicate_count}</td>
                    <td className="px-4 py-2.5">{r.ignored_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
