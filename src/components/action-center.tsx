"use client";

import React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Database,
  Handshake,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { INITIAL_ACTION_CENTER_SAMPLES } from "@/lib/sample-data";
import { formatInrLakhCrore, formatIstDateTime } from "@/lib/formatters";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function ActionCenterDashboard() {
  const { role, supabaseStatus } = useBidCommandShell();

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

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Supabase Setup Card */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:flex-row sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">Home — Action Center</h1>
            <Badge variant="gold">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Phase 1 • Step 1.1 Foundation</span>
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Answers at a glance: <strong>What closes soon</strong>,{" "}
            <strong>what is blocked</strong>, and <strong>who must act</strong>. All sample cards
            below are clearly labelled <code className="font-mono">[SAMPLE DATA]</code>.
          </p>
        </div>

        <div className="flex shrink-0 flex-col items-start gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 text-xs sm:items-end">
          <div className="flex items-center gap-1.5 font-semibold">
            <Database className="h-3.5 w-3.5 text-[var(--brand-blue)]" />
            <span>
              {supabaseStatus.configured
                ? `Connected: ${supabaseStatus.urlHost}`
                : "Supabase Not Linked Yet (Using Safe Preview)"}
            </span>
          </div>
          <p className="text-[var(--text-secondary)]">
            {supabaseStatus.configured
              ? "Ready to sync live tables in Mumbai."
              : "Paste your 3 keys in .env.local once your Mumbai project is Active."}
          </p>
        </div>
      </div>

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
            {INITIAL_ACTION_CENTER_SAMPLES.closingSoon.map((item) => (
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
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.portalAndRef}</p>
                {item.closingAt && (
                  <p className="mt-2 font-mono text-[11px] text-[var(--text-primary)]">
                    Closes: {formatIstDateTime(item.closingAt)}
                  </p>
                )}
              </div>
            ))}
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
            {INITIAL_ACTION_CENTER_SAMPLES.blocked.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-[var(--status-fix)]/30 bg-[var(--status-fix-bg)]/50 p-3.5"
              >
                <Badge variant="fix">
                  <AlertTriangle className="h-3 w-3" />
                  <span>{item.statusLabel}</span>
                </Badge>
                <p className="mt-2 text-sm font-semibold">{item.title}</p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">{item.portalAndRef}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* 3. Who Must Act */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[var(--brand-blue)]" />
                Who Must Act
              </span>
              <Badge variant="brand">
                <CheckCircle2 className="h-3 w-3" />
                <span>Action Queue</span>
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {INITIAL_ACTION_CENTER_SAMPLES.ownerActions.map((item) => (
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
            ))}

            <Link href="/admin" className="mt-1">
              <Button variant="secondary" size="sm" className="w-full">
                Open Admin Source Plug-ins &amp; Audit Log
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
