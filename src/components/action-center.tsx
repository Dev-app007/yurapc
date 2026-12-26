"use client";

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Database,
  FileUp,
  Handshake,
  IndianRupee,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import {
  formatInrLakhCrore,
  formatIstDateTime,
  getClosingUrgency,
} from "@/lib/formatters";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";

interface LiveClosingTender {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  stage: string;
  estimated_value_inr: number | null;
  closing_at: string;
}

interface LiveAlertRow {
  id: number;
  alert_type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  due_at: string | null;
  escalated_at: string | null;
  acknowledged_at: string | null;
}

interface LiveBlockedItem {
  id: string;
  title: string;
  statusLabel: string;
  detail: string;
  href: string;
}

interface FailedSourceRow {
  id: number;
  display_name: string;
  last_error_message: string | null;
}

function subscribeMinute(onChange: () => void) {
  const timer = window.setInterval(onChange, 60_000);
  const immediate = window.setTimeout(onChange, 0);
  return () => {
    window.clearInterval(timer);
    window.clearTimeout(immediate);
  };
}

export function ActionCenterDashboard() {
  const { role, supabaseStatus, liveUser } = useBidCommandShell();
  const [closingTenders, setClosingTenders] = useState<LiveClosingTender[]>([]);
  const [alerts, setAlerts] = useState<LiveAlertRow[]>([]);
  const [failedSources, setFailedSources] = useState<FailedSourceRow[]>([]);
  const [blockedItems, setBlockedItems] = useState<LiveBlockedItem[]>([]);
  const [marketResultsCount, setMarketResultsCount] = useState<number>(0);
  const [dbPendingPhases, setDbPendingPhases] = useState(false);
  const [busy, setBusy] = useState(false);

  const minuteBucket = useSyncExternalStore<number>(
    subscribeMinute,
    () => Math.floor(Date.now() / 60_000),
    () => 0
  );
  const nowDate = useMemo(
    () => (minuteBucket > 0 ? new Date(minuteBucket * 60_000) : new Date("2026-12-25T11:00:00Z")),
    [minuteBucket]
  );

  const loadDashboard = useCallback(() => {
    if (!liveUser || role === "si_partner") return;
    fetch("/api/alerts")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setClosingTenders(data.closingSoon ?? []);
        setAlerts(data.alerts ?? []);
        setFailedSources(data.failedSources ?? []);
        setBlockedItems(data.blockedItems ?? []);
        setMarketResultsCount(Number(data.marketResultsCount ?? 0));
      })
      .catch(() => {});

    fetch("/api/setup-status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (typeof data?.allPhasesReady === "boolean") {
          setDbPendingPhases(!data.allPhasesReady);
        }
      })
      .catch(() => {});
  }, [liveUser, role]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  if (role === "si_partner") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-4 py-8">
          <Badge variant="brand">
            <Handshake className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active</span>
          </Badge>
          <h1 className="text-xl font-bold">Welcome to YURAPC Partner Portal</h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            For confidentiality and anti-price-coordination compliance (Rule #5), SI Partners see
            only their own Deal Registrations and OEM Authorisation (MAF) requests — never internal
            YURAPC bids, other partners&apos; records, or pricing.
          </p>
          <Link href="/workspace/partner-portal">
            <Button>
              <span>Open My Partner Portal</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const runAlertCheck = async () => {
    setBusy(true);
    await fetch("/api/alerts/sync", { method: "POST" });
    setBusy(false);
    loadDashboard();
  };

  const acknowledgeAlert = async (id: number) => {
    setBusy(true);
    await fetch(`/api/alerts/${id}/acknowledge`, { method: "POST" });
    setBusy(false);
    loadDashboard();
  };

  const openAlerts = alerts.filter((a) => !a.acknowledged_at);

  return (
    <div className="flex flex-col gap-6">
      {/* Red Failed Source Banner */}
      {failedSources.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--status-nogo)]/50 bg-[var(--status-nogo-bg)] px-5 py-3.5 text-[var(--status-nogo)]"
        >
          <div className="flex items-center gap-2.5 text-sm font-bold">
            <ShieldAlert className="h-5 w-5 shrink-0" />
            <span>
              SOURCE FAILURE ALERT: {failedSources.map((s) => s.display_name).join(", ")} failed!
            </span>
          </div>
          <Link href="/workspace/daily-health">
            <Button size="sm" variant="danger">
              <span>Inspect Daily Health</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      )}

      {/* Executive Command Header */}
      <div className="relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-br from-[var(--bg-surface)] via-[var(--bg-surface)] to-[var(--brand-blue)]/[0.07] p-5 shadow-[var(--shadow-card)] dark:border-white/[0.08] sm:flex-row sm:items-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-14 -top-14 h-40 w-40 rounded-full bg-radial from-[var(--brand-blue)]/15 via-transparent to-transparent blur-2xl"
        />
        <div className="relative z-10">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--brand-blue)]">
            YURAPC • Tender Intelligence &amp; Bid Operations
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-reveal text-2xl font-extrabold tracking-tight">
              Home — <span className="text-gradient-brand">Bid Command Center</span>
            </h1>
            <Badge variant="go">
              <span className="pulse-live-dot h-2 w-2 rounded-full bg-[var(--status-go)]" />
              <span>Production Workspace</span>
            </Badge>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            Real-time operational cockpit:{" "}
            <strong className="text-[var(--text-primary)]">What closes soon</strong>,{" "}
            <strong className="text-[var(--text-primary)]">what is blocked</strong>, and{" "}
            <strong className="text-[var(--text-primary)]">who must act</strong>.
          </p>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2.5">
          {liveUser && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={runAlertCheck}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Sync 7d/3d/24h Alerts</span>
            </Button>
          )}
          <div className="flex flex-col items-start gap-0.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 px-3.5 py-2 text-xs shadow-2xs sm:items-end">
            <div className="flex items-center gap-1.5 font-semibold">
              <Database className="h-3.5 w-3.5 text-[var(--brand-blue)]" />
              <span>
                {supabaseStatus.configured
                  ? `Supabase: ${supabaseStatus.urlHost}`
                  : "Database Not Configured"}
              </span>
            </div>
            <p className="tabular-nums text-[var(--text-secondary)]">
              {closingTenders.length} open bid(s) • {blockedItems.length} blocker(s) •{" "}
              {openAlerts.length} open alert(s)
            </p>
          </div>
        </div>
      </div>

      {/* Live Operational Telemetry Strip (strictly from real API counts) */}
      <div className="stagger-grid grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/workspace/tenders"
          className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand-blue)]/40 hover:shadow-[var(--shadow-card-hover)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Open Pipeline Bids</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--brand-blue)]/10 text-[var(--brand-blue)]">
              <Clock className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-extrabold tracking-tight">
              {closingTenders.length}
            </span>
            <span className="tabular-nums font-mono text-xs font-semibold text-[var(--brand-blue)]">
              {formatInrLakhCrore(
                closingTenders.reduce((sum, t) => sum + Number(t.estimated_value_inr ?? 0), 0)
              )}
            </span>
          </div>
        </Link>

        <Link
          href="/workspace/catalogue-vault"
          className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--status-fix)]/45 hover:shadow-[var(--shadow-card-hover)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Compliance &amp; SLA Blockers</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--status-fix-bg)] text-[var(--status-fix)]">
              <ShieldAlert className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-extrabold tracking-tight text-[var(--status-fix)]">
              {blockedItems.length}
            </span>
            <span className="text-xs font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
              Inspect blockers →
            </span>
          </div>
        </Link>

        <Link
          href="/workspace/daily-health"
          className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand-blue)]/40 hover:shadow-[var(--shadow-card-hover)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Pending Alerts &amp; Sources</span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                failedSources.length > 0
                  ? "bg-[var(--status-nogo-bg)] text-[var(--status-nogo)]"
                  : "bg-[var(--status-go-bg)] text-[var(--status-go)]"
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-extrabold tracking-tight">
              {openAlerts.length}
            </span>
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {failedSources.length === 0
                ? "All sources healthy"
                : `${failedSources.length} source failed`}
            </span>
          </div>
        </Link>

        <Link
          href="/workspace/rivals"
          className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand-blue)]/40 hover:shadow-[var(--shadow-card-hover)]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Published Market Outcomes</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--brand-gold-bg)] text-[var(--brand-gold)]">
              <IndianRupee className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-extrabold tracking-tight">
              {marketResultsCount}
            </span>
            <span className="text-xs font-medium text-[var(--brand-blue)] transition-transform group-hover:translate-x-0.5">
              Rivals &amp; L1 →
            </span>
          </div>
        </Link>
      </div>

      {dbPendingPhases && (
        <PhaseSqlBanner
          phaseLabel="Phases 2–4"
          description="Database tables for Certificates, Qualification Matrices, Bid Packs, Rivals, and Contracts are pending one-click setup in Admin."
          onRefresh={loadDashboard}
          refreshLabel="Re-check DB"
        />
      )}

      {/* Three Core Action Columns */}
      <div className="stagger-grid grid gap-5 lg:grid-cols-3">
        {/* 1. What Closes Soon */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[var(--status-nogo)]" />
                What Closes Soon (IST)
              </span>
              <Badge variant="neutral">
                <Clock className="h-3 w-3" />
                <span className="tabular-nums">{closingTenders.length} Active</span>
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {closingTenders.length > 0 ? (
              closingTenders.slice(0, 6).map((t) => {
                const urgency = getClosingUrgency(t.closing_at, nowDate);
                return (
                  <Link
                    key={t.id}
                    href={`/workspace/qualification?tenderId=${t.id}`}
                    className="group block rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand-blue)] hover:shadow-[var(--shadow-card-hover)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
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
                        <span>
                          {urgency.label} • {t.stage}
                        </span>
                      </Badge>
                      <span className="tabular-nums font-mono text-xs font-bold text-[var(--brand-blue)]">
                        {formatInrLakhCrore(t.estimated_value_inr)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-semibold">{t.title}</p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {t.portal_name} • {t.bid_number}
                    </p>
                    <p className="mt-2 tabular-nums font-mono text-[11px] text-[var(--text-secondary)]">
                      Closes: {formatIstDateTime(t.closing_at)}
                    </p>
                  </Link>
                );
              })
            ) : (
              <EmptyState
                icon={FileUp}
                title="No Live Tenders Imported Yet"
                description="Import your first real GeM, CPPP, or PSU bid via PDF upload, CSV sheet, or forwarded tender alert email."
                actionLabel="Open Tender Intake"
                actionHref="/workspace/intake"
              />
            )}
            <Link href="/workspace/tenders">
              <Button variant="secondary" size="sm" className="w-full">
                <span>Open 10-Stage Pipeline</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </CardContent>
        </Card>

        {/* 2. What Is Blocked */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[var(--status-fix)]" />
                What Is Blocked
              </span>
              <Badge variant={blockedItems.length > 0 ? "fix" : "go"}>
                <AlertTriangle className="h-3 w-3" />
                <span>Rule #4 Guard</span>
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {blockedItems.length > 0 ? (
              blockedItems.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="block rounded-xl border border-[var(--status-fix)]/30 bg-[var(--status-fix-bg)]/50 p-3.5 shadow-2xs transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--brand-blue)] hover:shadow-[var(--shadow-card)]"
                >
                  <Badge variant="fix">
                    <AlertTriangle className="h-3 w-3" />
                    <span>{item.statusLabel}</span>
                  </Badge>
                  <p className="mt-2 text-sm font-semibold">{item.title}</p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{item.detail}</p>
                </Link>
              ))
            ) : (
              <div className="flex flex-col gap-3">
                <div className="rounded-xl border border-[var(--status-fix)]/30 bg-[var(--status-fix-bg)]/40 p-4">
                  <Badge variant="fix">
                    <AlertTriangle className="h-3 w-3" />
                    <span>Compliance Vault Action Needed</span>
                  </Badge>
                  <p className="mt-2 text-sm font-semibold">
                    Verify YURAPC Certificates &amp; MSME Status
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    All 10 listed certifications (ISO 9001/14001/20000-1/27001/45001, BIS, CE, RoHS,
                    UL, BEE) start UNVERIFIED until uploaded with numbers &amp; expiry dates.
                  </p>
                  <Link href="/workspace/catalogue-vault" className="mt-3 inline-block">
                    <Button size="sm" variant="secondary">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Upload Certificates in Vault</span>
                    </Button>
                  </Link>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 3. Who Must Act */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[var(--brand-blue)]" />
                Who Must Act ({openAlerts.length})
              </span>
              <Badge variant="brand">
                <CheckCircle2 className="h-3 w-3" />
                <span>Action Queue</span>
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {openAlerts.length > 0 ? (
              openAlerts.slice(0, 5).map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge
                      variant={
                        a.severity === "critical"
                          ? "nogo"
                          : a.severity === "warning"
                          ? "fix"
                          : "brand"
                      }
                    >
                      <AlertTriangle className="h-3 w-3" />
                      <span>{a.alert_type}</span>
                    </Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => acknowledgeAlert(a.id)}
                    >
                      Acknowledge
                    </Button>
                  </div>
                  <p className="mt-2 text-sm font-semibold">{a.title}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{a.detail}</p>
                </div>
              ))
            ) : (
              <EmptyState
                icon={CheckCircle2}
                title="No Unacknowledged Alerts"
                description="Closing reminders (7d / 3d / 24h) and failed-source escalations will appear here as soon as live tenders are tracked."
                actionLabel="View Daily Health Report"
                actionHref="/workspace/daily-health"
              />
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Link href="/workspace/intake">
                <Button variant="secondary" size="sm" className="w-full">
                  <span>Intake Center</span>
                </Button>
              </Link>
              <Link href="/workspace/daily-health">
                <Button variant="secondary" size="sm" className="w-full">
                  <span>Daily Health</span>
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
