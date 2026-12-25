"use client";

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Database,
  Handshake,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { INITIAL_ACTION_CENTER_SAMPLES } from "@/lib/sample-data";
import {
  formatInrLakhCrore,
  formatIstDateTime,
  getClosingUrgency,
} from "@/lib/formatters";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";

interface LiveClosingTender {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  stage: string;
  estimated_value_inr: number | null;
  closing_at: string;
  is_sample_data: boolean;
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
          <h1 className="text-xl font-bold">Welcome to YURAPC Partner Access</h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            For confidentiality and anti-price-coordination compliance (Rule #5), SI Partners see
            only their own Deal Registrations and OEM Authorisation (MAF) requests — never
            internal YURAPC bids, other partners&apos; records, or pricing.
          </p>
          <Link href="/workspace/partner-portal">
            <Button>
              Open My Partner Portal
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
      {/* Red Failed Source Banner across Home */}
      {failedSources.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[var(--status-nogo)] bg-[var(--status-nogo-bg)] px-4 py-3 text-[var(--status-nogo)]"
        >
          <div className="flex items-center gap-2.5 text-sm font-bold">
            <ShieldAlert className="h-5 w-5 shrink-0" />
            <span>
              RED ALERT: {failedSources.map((s) => s.display_name).join(", ")} failed!
            </span>
          </div>
          <Link href="/workspace/daily-health">
            <Button size="sm" variant="danger">
              Open Daily Health Report
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      )}

      {/* Header & Supabase Setup Card */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:flex-row sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">Home — Action Center</h1>
            <Badge variant="go">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>BidCommand Live • Phases 1–4</span>
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Answers at a glance: <strong>What closes soon</strong>,{" "}
            <strong>what is blocked</strong>, and <strong>who must act</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {liveUser && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={runAlertCheck}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Check 7d/3d/24h Alerts</span>
            </Button>
          )}
          <div className="flex flex-col items-start gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs sm:items-end">
            <div className="flex items-center gap-1.5 font-semibold">
              <Database className="h-3.5 w-3.5 text-[var(--brand-blue)]" />
              <span>
                {supabaseStatus.configured
                  ? `Connected: ${supabaseStatus.urlHost}`
                  : "Supabase Not Linked Yet"}
              </span>
            </div>
            <p className="text-[var(--text-secondary)]">
              {closingTenders.length > 0
                ? `${closingTenders.length} open tender(s) tracked live`
                : "Import sample tenders in Intake to populate live cards"}
            </p>
          </div>
        </div>
      </div>

      {dbPendingPhases && (
        <PhaseSqlBanner
          phaseLabel="Phases 2–4"
          description="Phase 1 intake & AI keys are live. Complete the 1-click Phases 2–4 SQL setup in Admin to persist certificates, qualification matrices, bid packs, and rival history."
          onRefresh={loadDashboard}
          refreshLabel="Re-check DB"
        />
      )}

      {/* Three Core Action Center Columns */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* 1. What Closes Soon */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[var(--status-nogo)]" />
                What Closes Soon (IST)
              </span>
              <Badge variant="nogo">
                <Clock className="h-3 w-3" />
                <span>24h / 3d / 7d</span>
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {closingTenders.length > 0
              ? closingTenders.slice(0, 5).map((t) => {
                  const urgency = getClosingUrgency(t.closing_at, nowDate);
                  return (
                    <div
                      key={t.id}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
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
                        <span className="font-mono text-xs font-bold text-[var(--brand-blue)]">
                          {formatInrLakhCrore(t.estimated_value_inr)}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-semibold">{t.title}</p>
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {t.portal_name} • {t.bid_number}
                      </p>
                      <p className="mt-2 font-mono text-[11px]">
                        Closes: {formatIstDateTime(t.closing_at)}
                      </p>
                    </div>
                  );
                })
              : INITIAL_ACTION_CENTER_SAMPLES.closingSoon.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="nogo">
                        <Clock className="h-3 w-3" />
                        <span>{item.statusLabel}</span>
                      </Badge>
                      {item.estimatedValueInr !== null && (
                        <span className="font-mono text-xs font-bold text-[var(--brand-blue)]">
                          {formatInrLakhCrore(item.estimatedValueInr)}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-sm font-semibold">{item.title}</p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {item.portalAndRef}
                    </p>
                    {item.closingAt && (
                      <p className="mt-2 font-mono text-[11px]">
                        Closes: {formatIstDateTime(item.closingAt)}
                      </p>
                    )}
                  </div>
                ))}
            <Link href="/workspace/tenders">
              <Button variant="secondary" size="sm" className="w-full">
                Open 10-Stage Pipeline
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
              <Badge variant="fix">
                <AlertTriangle className="h-3 w-3" />
                <span>FIX Only (Never GO)</span>
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {blockedItems.length > 0
              ? blockedItems.map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    className="block rounded-lg border border-[var(--status-fix)]/30 bg-[var(--status-fix-bg)]/50 p-3.5 transition-colors hover:border-[var(--brand-blue)]"
                  >
                    <Badge variant="fix">
                      <AlertTriangle className="h-3 w-3" />
                      <span>{item.statusLabel}</span>
                    </Badge>
                    <p className="mt-2 text-sm font-semibold">{item.title}</p>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{item.detail}</p>
                  </Link>
                ))
              : INITIAL_ACTION_CENTER_SAMPLES.blocked.map((item) => (
                  <Link
                    key={item.id}
                    href="/workspace/catalogue-vault"
                    className="block rounded-lg border border-[var(--status-fix)]/30 bg-[var(--status-fix-bg)]/50 p-3.5 transition-colors hover:border-[var(--brand-blue)]"
                  >
                    <Badge variant="fix">
                      <AlertTriangle className="h-3 w-3" />
                      <span>{item.statusLabel}</span>
                    </Badge>
                    <p className="mt-2 text-sm font-semibold">{item.title}</p>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{item.portalAndRef}</p>
                  </Link>
                ))}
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
              openAlerts.slice(0, 4).map((a) => (
                <div
                  key={a.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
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
              INITIAL_ACTION_CENTER_SAMPLES.ownerActions.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="brand">
                      <UserCheck className="h-3 w-3" />
                      <span>Owner: {item.ownerName}</span>
                    </Badge>
                    <Badge variant="neutral">
                      <span>{item.statusLabel}</span>
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm font-semibold">{item.title}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.portalAndRef}</p>
                </div>
              ))
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Link href="/workspace/intake">
                <Button variant="secondary" size="sm" className="w-full">
                  Intake Center
                </Button>
              </Link>
              <Link href="/workspace/daily-health">
                <Button variant="secondary" size="sm" className="w-full">
                  Daily Health
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
