"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  Gavel,
  IndianRupee,
  Lock,
  Printer,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspaceHero } from "@/components/ui/workspace-hero";
import { downloadCsvFile } from "@/lib/csv-download";
import {
  formatInrExact,
  formatInrLakhCrore,
  sanitizeCsvCell,
} from "@/lib/formatters";
import {
  EMPTY_PRICING_SHEET,
  computeMaxAllowedLandedCostFromL1,
  computePricingBreakdown,
  summarizeMarketBenchmarks,
  type L1BenchmarkRecord,
} from "@/lib/pricing-desk";
import { canAccessPricingDesk } from "@/lib/roles";

interface TenderChoice {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  is_sample_data: boolean;
}

export function PricingDeskWorkspace() {
  const { role } = useBidCommandShell();
  const hasAccess = canAccessPricingDesk(role);
  const searchParams = useSearchParams();
  const initialQueryTenderId = Number(searchParams.get("tenderId") || "");

  const [needsPhase3Sql, setNeedsPhase3Sql] = useState(false);
  const [tenders, setTenders] = useState<TenderChoice[]>([]);
  const [selectedTenderId, setSelectedTenderId] = useState<number | "">(
    Number.isFinite(initialQueryTenderId) && initialQueryTenderId > 0 ? initialQueryTenderId : ""
  );
  const [models, setModels] = useState<Array<{ model_code: string; family_name: string }>>([]);
  const [benchmarks, setBenchmarks] = useState<L1BenchmarkRecord[]>([]);

  const [modelCode, setModelCode] = useState(EMPTY_PRICING_SHEET.modelCode);
  const [quantity, setQuantity] = useState(EMPTY_PRICING_SHEET.quantity);
  const [baseBomCostInr, setBaseBomCostInr] = useState(EMPTY_PRICING_SHEET.baseBomCostInr);
  const [freightLogisticsInr, setFreightLogisticsInr] = useState(
    EMPTY_PRICING_SHEET.freightLogisticsInr
  );
  const [installationSupportInr, setInstallationSupportInr] = useState(
    EMPTY_PRICING_SHEET.installationSupportInr
  );
  const [otherOverheadsInr, setOtherOverheadsInr] = useState(
    EMPTY_PRICING_SHEET.otherOverheadsInr
  );
  const [gstPercent, setGstPercent] = useState(EMPTY_PRICING_SHEET.gstPercent);
  const [targetMarginPercent, setTargetMarginPercent] = useState(
    EMPTY_PRICING_SHEET.targetMarginPercent
  );
  const [minMarginFloorPercent, setMinMarginFloorPercent] = useState(
    EMPTY_PRICING_SHEET.minMarginFloorPercent
  );
  const [raDecrementPercent, setRaDecrementPercent] = useState(
    EMPTY_PRICING_SHEET.raDecrementPercent
  );
  const [notes, setNotes] = useState(EMPTY_PRICING_SHEET.notes);
  const [leadershipOverride, setLeadershipOverride] = useState(false);

  const [financeApproved, setFinanceApproved] = useState(false);
  const [leadershipApproved, setLeadershipApproved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [benchmarkSearch, setBenchmarkSearch] = useState("");
  const [benchmarkStateFilter, setBenchmarkStateFilter] = useState("ALL");

  useEffect(() => {
    if (!hasAccess) return;
    let cancelled = false;
    const query = selectedTenderId ? `?tenderId=${selectedTenderId}` : "";
    fetch(`/api/pricing-desk${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setNeedsPhase3Sql(Boolean(data.needsPhase3Sql));
        setTenders(data.tenders ?? []);
        setModels(data.models ?? []);
        if (data.activeTenderId) {
          setSelectedTenderId((prev) => (prev === "" ? data.activeTenderId : prev));
        }
        if (Array.isArray(data.benchmarks)) {
          setBenchmarks(data.benchmarks);
        }
        const sheet = data.pricingSheet;
        if (sheet) {
          setModelCode(String(sheet.modelCode));
          setQuantity(Number(sheet.quantity));
          setBaseBomCostInr(Number(sheet.baseBomCostInr));
          setFreightLogisticsInr(Number(sheet.freightLogisticsInr));
          setInstallationSupportInr(Number(sheet.installationSupportInr));
          setOtherOverheadsInr(Number(sheet.otherOverheadsInr));
          setGstPercent(Number(sheet.gstPercent));
          setTargetMarginPercent(Number(sheet.targetMarginPercent));
          setMinMarginFloorPercent(Number(sheet.minMarginFloorPercent));
          setRaDecrementPercent(Number(sheet.raDecrementPercent));
          setNotes(String(sheet.notes ?? ""));
          setFinanceApproved(Boolean(sheet.approvedByFinance));
          setLeadershipApproved(Boolean(sheet.approvedByLeadership));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasAccess, selectedTenderId, role]);

  const breakdown = useMemo(
    () =>
      computePricingBreakdown({
        quantity: Math.max(1, quantity),
        baseBomCostInr: Math.max(0, baseBomCostInr),
        freightLogisticsInr: Math.max(0, freightLogisticsInr),
        installationSupportInr: Math.max(0, installationSupportInr),
        otherOverheadsInr: Math.max(0, otherOverheadsInr),
        gstPercent: Math.min(28, Math.max(0, gstPercent)),
        targetMarginPercent: Math.min(79.9, Math.max(0, targetMarginPercent)),
        minMarginFloorPercent: Math.min(79.9, Math.max(0, minMarginFloorPercent)),
        raDecrementPercent: Math.min(10, Math.max(0.1, raDecrementPercent)),
      }),
    [
      quantity,
      baseBomCostInr,
      freightLogisticsInr,
      installationSupportInr,
      otherOverheadsInr,
      gstPercent,
      targetMarginPercent,
      minMarginFloorPercent,
      raDecrementPercent,
    ]
  );

  const uniqueBenchmarkStates = useMemo(
    () =>
      Array.from(
        new Set(benchmarks.map((b) => b.state_code).filter((s): s is string => Boolean(s)))
      ).sort(),
    [benchmarks]
  );

  const filteredBenchmarks = useMemo(() => {
    const q = benchmarkSearch.trim().toLowerCase();
    return benchmarks.filter((b) => {
      if (benchmarkStateFilter !== "ALL" && b.state_code !== benchmarkStateFilter) return false;
      if (!q) return true;
      return (
        b.bid_reference.toLowerCase().includes(q) ||
        b.buyer_name.toLowerCase().includes(q) ||
        b.model_family.toLowerCase().includes(q) ||
        b.l1_winner_name.toLowerCase().includes(q)
      );
    });
  }, [benchmarks, benchmarkSearch, benchmarkStateFilter]);

  const marketSummary = useMemo(
    () =>
      summarizeMarketBenchmarks(
        filteredBenchmarks,
        breakdown.quotedInclGstUnitInr,
        breakdown.raWalkawayFloorInclGstUnitInr
      ),
    [filteredBenchmarks, breakdown.quotedInclGstUnitInr, breakdown.raWalkawayFloorInclGstUnitInr]
  );

  const medianLandedCeiling = useMemo(
    () =>
      marketSummary.medianL1Inr
        ? computeMaxAllowedLandedCostFromL1({
            l1UnitPriceInclGstInr: marketSummary.medianL1Inr,
            gstPercent,
            minMarginFloorPercent,
            targetMarginPercent,
          })
        : null,
    [marketSummary.medianL1Inr, gstPercent, minMarginFloorPercent, targetMarginPercent]
  );

  const handleAction = async (
    action: "save" | "approve_finance" | "approve_leadership"
  ) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      const res = await fetch("/api/pricing-desk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          tenderId: selectedTenderId || null,
          modelCode,
          quantity,
          baseBomCostInr,
          freightLogisticsInr,
          installationSupportInr,
          otherOverheadsInr,
          gstPercent,
          targetMarginPercent,
          minMarginFloorPercent,
          raDecrementPercent,
          leadershipOverrideBelowFloor: leadershipOverride,
          notes,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Could not save Pricing Desk calculation.");
        return;
      }
      if (action === "approve_finance") setFinanceApproved(true);
      if (action === "approve_leadership") setLeadershipApproved(true);
      setStatusMessage(
        action === "approve_finance"
          ? "Finance sign-off saved securely."
          : action === "approve_leadership"
          ? "Leadership final pricing & RA floor approval saved."
          : "Pricing breakdown saved cleanly."
      );
    } finally {
      setSaving(false);
    }
  };

  const exportRaGuideCsv = () => {
    const header = [
      "RA Round",
      "Decrement %",
      "Ex-GST Unit INR",
      "Incl-GST Unit INR",
      "Margin %",
      "Floor Status",
    ];
    const rows = breakdown.raRounds.map((r) => [
      sanitizeCsvCell(`Round ${r.round}`),
      sanitizeCsvCell(`${raDecrementPercent}%`),
      sanitizeCsvCell(String(r.decrementedExGstUnitInr)),
      sanitizeCsvCell(String(r.decrementedInclGstUnitInr)),
      sanitizeCsvCell(`${r.resultingMarginPercent}%`),
      sanitizeCsvCell(r.isSafeAboveFloor ? "SAFE ABOVE FLOOR" : "STOP — BELOW FLOOR"),
    ]);
    const csv = [header.join(","), ...rows.map((row) => row.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bidcommand-ra-floor-${modelCode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportBenchmarksCsv = () => {
    downloadCsvFile(
      "bidcommand-historical-l1-benchmarks.csv",
      [
        "Portal",
        "Bid Reference",
        "Model Family",
        "Buyer",
        "State",
        "L1 Winner",
        "L1 Price Incl GST INR",
        `Max Landed Cost @ ${minMarginFloorPercent}% Floor INR`,
        "Our Quote Gap %",
      ],
      filteredBenchmarks.map((b) => {
        const l1 = Number(b.l1_unit_price_incl_gst_inr);
        const ceiling = computeMaxAllowedLandedCostFromL1({
          l1UnitPriceInclGstInr: l1,
          gstPercent,
          minMarginFloorPercent,
          targetMarginPercent,
        });
        const gapPct =
          l1 > 0 && breakdown.quotedInclGstUnitInr > 0
            ? `${Math.round(((breakdown.quotedInclGstUnitInr - l1) / l1) * 1000) / 10}%`
            : "—";
        return [
          b.portal_name,
          b.bid_reference,
          b.model_family,
          b.buyer_name,
          b.state_code ?? "IN",
          b.l1_winner_name,
          l1,
          ceiling ? ceiling.maxLandedCostAtFloorInr : "",
          gapPct,
        ];
      })
    );
  };

  if (!hasAccess) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Strictly Restricted (Leadership &amp; Finance ONLY)</span>
          </Badge>
          <h1 className="text-lg font-semibold">Pricing Desk Blocked for Role &ldquo;{role}&rdquo;</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Costing, margin floors, historical L1 prices, and Reverse Auction floors are hidden
            from Admin, Bid Managers, Bid Executives, Pre-sales, and SI Partners at both the UI and
            PostgreSQL Row-Level Security layers.
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            To preview this screen during local development, switch the top-right{" "}
            <strong>Role Switcher</strong> to <strong>Leadership</strong> or <strong>Finance</strong>.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 3 • Leadership & Finance Only"
        title="Confidential"
        accentTitle="Pricing Desk & RA Strategy"
        subtitle={
          <>
            Strictly visible to <strong>Leadership and Finance ONLY</strong>. Enforces margin floor
            guardrails and calculates Reverse Auction walk-away guidance.
          </>
        }
        actions={
          <>
            <Badge variant="gold">
              <Lock className="h-3.5 w-3.5" />
              <span>Access: {role.toUpperCase()} ONLY</span>
            </Badge>
            <Badge variant={breakdown.belowMarginFloor ? "nogo" : "go"}>
              {breakdown.belowMarginFloor ? (
                <ShieldAlert className="h-3.5 w-3.5" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              <span>
                {breakdown.belowMarginFloor ? "BELOW MARGIN FLOOR" : "Margin Floor Met"}
              </span>
            </Badge>
            <Button size="sm" variant="ghost" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" />
              <span>Print Costing Brief</span>
            </Button>
          </>
        }
      />

      {needsPhase3Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 3"
          description="Preview mode active. Margin calculations & RA floor simulator work right now; complete Phases 2–4 SQL setup in Admin to persist confidential pricing sheets."
        />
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

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--status-go)]/40 bg-[var(--status-go-bg)] px-4 py-3 text-sm font-medium text-[var(--status-go)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Top Financial KPI Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Landed Cost / Unit</div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight">
              {formatInrExact(breakdown.landedCostPerUnitInr)}
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Lot Total: {formatInrLakhCrore(breakdown.totalLandedCostInr)} ({quantity} units)
            </div>
          </CardContent>
        </Card>

        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              Quoted Offer (Ex-GST / Incl. {gstPercent}% GST)
            </div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight">
              {formatInrExact(breakdown.quotedExGstUnitInr)} /{" "}
              <span className="text-[var(--brand-blue)]">
                {formatInrExact(breakdown.quotedInclGstUnitInr)}
              </span>
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Total Bid (Incl. GST):{" "}
              <strong>{formatInrLakhCrore(breakdown.totalQuotedInclGstInr)}</strong>
            </div>
          </CardContent>
        </Card>

        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Gross Margin vs Floor</div>
            <div className="mt-1.5 flex items-center gap-2 tabular-nums text-xl font-bold tracking-tight">
              <span>{breakdown.realizedMarginPercent}%</span>
              <Badge variant={breakdown.belowMarginFloor ? "nogo" : "go"}>
                <span>Floor: {minMarginFloorPercent}%</span>
              </Badge>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  breakdown.belowMarginFloor ? "bg-[var(--status-nogo)]" : "bg-[var(--status-go)]"
                }`}
                style={{
                  width: `${Math.min(100, Math.max(0, breakdown.realizedMarginPercent * 3))}%`,
                }}
              />
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Lot Gross Profit: {formatInrLakhCrore(breakdown.totalProfitInr)}
            </div>
          </CardContent>
        </Card>

        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              Reverse Auction Walk-Away Floor
            </div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight text-[var(--status-fix)]">
              {formatInrExact(breakdown.raWalkawayFloorInclGstUnitInr)}
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Ex-GST Floor: {formatInrExact(breakdown.raWalkawayFloorExGstUnitInr)} (Incl. GST)
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Cost & Margin Inputs + Sign-Off */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-[var(--brand-blue)]" />
              Cost Buildup, GST &amp; Margin Floor Calculator
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Linked Tender
              </label>
              <select
                value={selectedTenderId}
                onChange={(e) =>
                  setSelectedTenderId(e.target.value ? Number(e.target.value) : "")
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                {tenders.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.is_sample_data ? "[SAMPLE DATA] " : ""}
                    {t.portal_name} • {t.bid_number} — {t.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Model Code
              </label>
              <select
                value={modelCode}
                onChange={(e) => setModelCode(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              >
                {(models.length > 0
                  ? models
                  : [{ model_code: "YD100-TWR-INTEL", family_name: "YD100 Desktop" }]
                ).map((m) => (
                  <option key={m.model_code} value={m.model_code}>
                    {m.model_code}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Quantity (Units)
              </label>
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Base BOM / Factory Cost / Unit (₹)
              </label>
              <input
                type="number"
                min={0}
                value={baseBomCostInr}
                onChange={(e) => setBaseBomCostInr(Number(e.target.value))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Freight &amp; Transit Insurance / Unit (₹)
              </label>
              <input
                type="number"
                min={0}
                value={freightLogisticsInr}
                onChange={(e) => setFreightLogisticsInr(Number(e.target.value))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Installation &amp; On-Site Warranty Reserve (₹)
              </label>
              <input
                type="number"
                min={0}
                value={installationSupportInr}
                onChange={(e) => setInstallationSupportInr(Number(e.target.value))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                ePBG / Testing / Overheads / Unit (₹)
              </label>
              <input
                type="number"
                min={0}
                value={otherOverheadsInr}
                onChange={(e) => setOtherOverheadsInr(Number(e.target.value))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Target Gross Margin % vs Floor %
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.5"
                  value={targetMarginPercent}
                  onChange={(e) => setTargetMarginPercent(Number(e.target.value))}
                  className="w-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  step="0.5"
                  value={minMarginFloorPercent}
                  onChange={(e) => setMinMarginFloorPercent(Number(e.target.value))}
                  className="w-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                GST % &amp; RA Decrement Step %
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={0}
                  max={28}
                  value={gstPercent}
                  onChange={(e) => setGstPercent(Number(e.target.value))}
                  className="w-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={10}
                  value={raDecrementPercent}
                  onChange={(e) => setRaDecrementPercent(Number(e.target.value))}
                  className="w-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Confidential pricing & supplier assumptions..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
              />
            </div>

            {breakdown.belowMarginFloor && role === "leadership" && (
              <label className="flex items-center gap-2 rounded-lg border border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] p-2.5 text-xs text-[var(--status-nogo)] sm:col-span-2">
                <input
                  type="checkbox"
                  checked={leadershipOverride}
                  onChange={(e) => setLeadershipOverride(e.target.checked)}
                />
                <span>
                  Leadership Exception Override: Approve despite margin falling below floor (
                  {minMarginFloorPercent}%).
                </span>
              </label>
            )}

            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button disabled={saving} onClick={() => handleAction("save")}>
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Saving..." : "Save Sheet"}</span>
              </Button>
              <Button
                variant="secondary"
                disabled={saving || financeApproved}
                onClick={() => handleAction("approve_finance")}
              >
                <IndianRupee className="h-3.5 w-3.5" />
                <span>{financeApproved ? "Finance Approved" : "Sign Off (Finance)"}</span>
              </Button>
              <Button
                variant="secondary"
                disabled={saving || role !== "leadership" || leadershipApproved}
                onClick={() => handleAction("approve_leadership")}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {leadershipApproved ? "Leadership Approved" : "Final Sign Off (Leadership)"}
                </span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Reverse Auction Step-Down Ladder */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Gavel className="h-4 w-4 text-[var(--brand-blue)]" />
              RA Decrement Guide
            </CardTitle>
            <Button size="sm" variant="secondary" onClick={exportRaGuideCsv}>
              <Download className="h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-xs">
            <p className="text-[var(--text-secondary)]">
              Rule #1: Authorised human enters live Reverse Auction bids manually. Stop before
              crossing the walk-away floor below:
            </p>
            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {breakdown.raRounds.map((step) => (
                <div
                  key={step.round}
                  className="flex items-center justify-between px-3 py-2"
                >
                  <div>
                    <div className="font-semibold">Round {step.round}</div>
                    <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Margin: {step.resultingMarginPercent}%
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold">
                      {formatInrExact(step.decrementedInclGstUnitInr)}
                    </div>
                    <Badge variant={step.isSafeAboveFloor ? "go" : "nogo"}>
                      {step.isSafeAboveFloor ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      <span>{step.isSafeAboveFloor ? "SAFE" : "WALK AWAY"}</span>
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Historical Reference L1 Benchmarks */}
      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingDown className="h-4 w-4 text-[var(--brand-blue)]" />
              Historical Reference L1 Prices ({filteredBenchmarks.length} of {benchmarks.length})
            </CardTitle>
            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", "YD100", "YA100", "YW100", "YM100", "YT100"] as const).map((fam) => {
                const isSelected = fam === "ALL" ? benchmarkSearch === "" : benchmarkSearch.toUpperCase() === fam;
                return (
                  <Button
                    key={fam}
                    size="sm"
                    variant={isSelected ? "primary" : "ghost"}
                    onClick={() => setBenchmarkSearch(fam === "ALL" ? "" : fam)}
                  >
                    {fam === "ALL" ? "All Models" : fam}
                  </Button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
                <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={benchmarkSearch}
                  onChange={(e) => setBenchmarkSearch(e.target.value)}
                  placeholder="Filter model, buyer, L1 winner..."
                  className="bg-transparent text-xs focus:outline-none"
                />
              </div>
              <select
                value={benchmarkStateFilter}
                onChange={(e) => setBenchmarkStateFilter(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All States</option>
                {uniqueBenchmarkStates.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="secondary"
                disabled={filteredBenchmarks.length === 0}
                onClick={exportBenchmarksCsv}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export L1 CSV</span>
              </Button>
            </div>
          </div>

          <SavedViewsBar
            screenKey="pricing_benchmarks"
            currentFilter={{ benchmarkSearch, benchmarkStateFilter }}
            onApplyFilter={(f) => {
              setBenchmarkSearch(typeof f.benchmarkSearch === "string" ? f.benchmarkSearch : "");
              setBenchmarkStateFilter(
                typeof f.benchmarkStateFilter === "string" ? f.benchmarkStateFilter : "ALL"
              );
            }}
          />

          {marketSummary.sampleSize > 0 && (
            <div className="grid gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 sm:grid-cols-4">
              <div>
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Lowest Published L1 (n = {marketSummary.sampleSize})
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-[var(--text-primary)]">
                  {formatInrExact(marketSummary.lowestL1Inr)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Median / Avg L1
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-[var(--text-primary)]">
                  {formatInrExact(marketSummary.medianL1Inr)}
                </p>
                <p className="font-mono text-[10px] text-[var(--text-secondary)]">
                  Avg: {formatInrExact(marketSummary.avgL1Inr)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Quote vs Median L1
                </p>
                <div className="mt-0.5">
                  {marketSummary.quoteGapToMedianPct !== null ? (
                    <Badge
                      variant={
                        marketSummary.competitivenessTier === "BEATS_MEDIAN"
                          ? "go"
                          : marketSummary.competitivenessTier === "RA_CAN_BEAT"
                          ? "fix"
                          : "nogo"
                      }
                    >
                      <span>
                        {marketSummary.quoteGapToMedianPct > 0
                          ? `+${marketSummary.quoteGapToMedianPct}% vs median`
                          : `${marketSummary.quoteGapToMedianPct}% vs median`}
                      </span>
                    </Badge>
                  ) : (
                    <Badge variant="neutral">
                      <span>Enter BOM to score</span>
                    </Badge>
                  )}
                </div>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Benchmarks Beaten &amp; Max Cost Ceiling
                </p>
                <p className="mt-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                  Quote: {marketSummary.benchmarksBeatenByQuote}/{marketSummary.sampleSize} • RA:{" "}
                  {marketSummary.benchmarksBeatenByRaFloor}/{marketSummary.sampleSize}
                </p>
                {medianLandedCeiling && (
                  <p className="font-mono text-[10px] text-[var(--brand-blue)]">
                    Max Landed @ {minMarginFloorPercent}% floor:{" "}
                    {formatInrExact(medianLandedCeiling.maxLandedCostAtFloorInr)}
                  </p>
                )}
              </div>
            </div>
          )}
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {filteredBenchmarks.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={TrendingDown}
                title={
                  benchmarks.length === 0
                    ? "No Reference L1 Benchmarks Recorded Yet"
                    : "No Matching L1 Benchmarks"
                }
                description={
                  benchmarks.length === 0
                    ? "Import past GeM or CPPP published L1 awards in Rivals & Results to compare YURAPC's live quote against actual winning prices."
                    : "Clear or adjust the model/buyer filter above to view all imported L1 benchmarks."
                }
                actionLabel={benchmarks.length === 0 ? "Open Rivals & Results" : undefined}
                actionHref={benchmarks.length === 0 ? "/workspace/rivals" : undefined}
              />
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Source / Ref</th>
                  <th className="px-4 py-2.5">Model Family</th>
                  <th className="px-4 py-2.5">Buyer &amp; State</th>
                  <th className="px-4 py-2.5">L1 Unit Price (Incl. GST)</th>
                  <th className="px-4 py-2.5">Max Landed Cost (@ Floor)</th>
                  <th className="px-4 py-2.5">Our Quote vs L1</th>
                </tr>
              </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                {filteredBenchmarks.map((b) => {
                  const l1 = Number(b.l1_unit_price_incl_gst_inr);
                  const ceiling = computeMaxAllowedLandedCostFromL1({
                    l1UnitPriceInclGstInr: l1,
                    gstPercent,
                    minMarginFloorPercent,
                    targetMarginPercent,
                  });
                  const hasQuote = breakdown.quotedInclGstUnitInr > 0;
                  const diffPct =
                    l1 > 0 && hasQuote
                      ? Math.round(((breakdown.quotedInclGstUnitInr - l1) / l1) * 1000) / 10
                      : 0;
                  return (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold">
                          {b.portal_name} • {b.bid_reference}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          L1: {b.l1_winner_name}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-medium">{b.model_family}</td>
                      <td className="px-4 py-2.5 text-[var(--text-secondary)]">
                        {b.buyer_name} ({b.state_code || "IN"}){b.quantity ? ` • Qty ${b.quantity}` : ""}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-bold">{formatInrExact(l1)}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        {ceiling ? (
                          <div>
                            <div className="font-semibold text-[var(--text-primary)]">
                              {formatInrExact(ceiling.maxLandedCostAtFloorInr)}
                            </div>
                            <div className="text-[10px] text-[var(--text-secondary)]">
                              Target {targetMarginPercent}%:{" "}
                              {formatInrExact(ceiling.targetLandedCostAtTargetInr)}
                            </div>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {!hasQuote ? (
                          <Badge variant="neutral">
                            <span>Enter BOM to compare</span>
                          </Badge>
                        ) : (
                          <Badge variant={diffPct <= 0 ? "go" : diffPct <= 5 ? "fix" : "nogo"}>
                            <span>
                              {diffPct > 0 ? `+${diffPct}% above L1` : `${diffPct}% vs L1`}
                            </span>
                          </Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
