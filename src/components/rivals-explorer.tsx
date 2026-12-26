"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Award,
  CheckCircle2,
  Download,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  Trophy,
  Upload,
  XCircle,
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
import { formatInrExact, sanitizeCsvCell } from "@/lib/formatters";
import {
  aggregateBrandInsights,
  aggregateBuyerInsights,
  aggregateRivalProfiles,
  isYurapcSelfBidder,
  type BrandInsightSummary,
  type BuyerInsightSummary,
  type PublishedResultRecord,
  type RivalProfileSummary,
} from "@/lib/rivals";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";

export function RivalsExplorer() {
  const { role } = useBidCommandShell();
  const isInternal = ALL_INTERNAL_ROLES.includes(role);
  const canImport = ["admin", "leadership", "bid_manager", "bid_executive"].includes(role);

  const [needsPhase4Sql, setNeedsPhase4Sql] = useState(false);
  const [results, setResults] = useState<PublishedResultRecord[]>([]);
  const [searchFilter, setSearchFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("ALL");

  const [importMode, setImportMode] = useState<"single" | "csv">("single");
  const [csvText, setCsvText] = useState("");
  const [portalName, setPortalName] = useState("GeM");
  const [bidNumber, setBidNumber] = useState("");
  const [tenderTitle, setTenderTitle] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [modelFamily, setModelFamily] = useState("YD100 Desktop");
  const [bidderName, setBidderName] = useState("");
  const [technicalQualified, setTechnicalQualified] = useState(true);
  const [unitPrice, setUnitPrice] = useState("");
  const [l1Price, setL1Price] = useState("");
  const [wonContract, setWonContract] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");

  const [saving, setSaving] = useState(false);
  const [showAllProfiles, setShowAllProfiles] = useState(false);
  const [showAllBuyers, setShowAllBuyers] = useState(false);
  const [showAllBrands, setShowAllBrands] = useState(false);
  const [showAllLedger, setShowAllLedger] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    const res = await fetch("/api/rivals");
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) return;
    setNeedsPhase4Sql(Boolean(json.needsPhase4Sql));
    setResults((json.results ?? []) as PublishedResultRecord[]);
  }, []);

  useEffect(() => {
    if (!isInternal) return;
    let cancelled = false;
    fetch("/api/rivals")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setNeedsPhase4Sql(Boolean(json.needsPhase4Sql));
        setResults((json.results ?? []) as PublishedResultRecord[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isInternal]);

  const filteredResults = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return results.filter((row) => {
      if (stateFilter !== "ALL" && row.state_code !== stateFilter) return false;
      if (!q) return true;
      return (
        row.bidder_name.toLowerCase().includes(q) ||
        row.bid_number.toLowerCase().includes(q) ||
        row.buyer_name.toLowerCase().includes(q) ||
        (row.model_family ?? "").toLowerCase().includes(q)
      );
    });
  }, [results, searchFilter, stateFilter]);

  const rivalProfiles: RivalProfileSummary[] = useMemo(
    () => aggregateRivalProfiles(filteredResults),
    [filteredResults]
  );

  const buyerInsights: BuyerInsightSummary[] = useMemo(
    () => aggregateBuyerInsights(filteredResults),
    [filteredResults]
  );

  const brandInsights: BrandInsightSummary[] = useMemo(
    () => aggregateBrandInsights(filteredResults),
    [filteredResults]
  );

  const yurapcSelfSummaries = useMemo(
    () => rivalProfiles.filter((p) => isYurapcSelfBidder(p.bidderName)),
    [rivalProfiles]
  );

  const uniqueStates = useMemo(
    () =>
      Array.from(
        new Set(results.map((r) => r.state_code).filter((s): s is string => Boolean(s)))
      ).sort(),
    [results]
  );

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canImport) return;
    setErrorBanner(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      const payload =
        importMode === "csv"
          ? { mode: "csv", csvText }
          : {
              mode: "single",
              portalName,
              bidNumber,
              tenderTitle,
              buyerName,
              stateCode,
              modelFamily,
              bidderName,
              technicalQualified,
              unitPriceInr: unitPrice || null,
              l1PriceInr: l1Price || null,
              wonContract,
              rejectionReason: technicalQualified ? "" : rejectionReason,
            };

      const res = await fetch("/api/rivals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Could not import published result.");
        return;
      }

      if (json.needsPhase4Sql && Array.isArray(json.insertedRows)) {
        setResults((prev) => [...(json.insertedRows as PublishedResultRecord[]), ...prev]);
      } else {
        await refreshData();
      }
      setStatusMessage(
        `Imported ${json.importedCount ?? 1} published result row(s) and updated Rival Profiles.`
      );
    } finally {
      setSaving(false);
    }
  };

  const exportRivalsCsv = () => {
    const header = [
      "Bidder Name",
      "Bids (n)",
      "Technical Pass Rate",
      "Win Rate",
      "Avg Gap to L1",
      "States",
      "Models",
      "Rejection Reasons",
    ];
    const rows = rivalProfiles.map((r) => [
      sanitizeCsvCell(r.bidderName),
      sanitizeCsvCell(String(r.totalBids)),
      sanitizeCsvCell(r.technicalPassDisplay),
      sanitizeCsvCell(r.winRateDisplay),
      sanitizeCsvCell(r.avgGapDisplay),
      sanitizeCsvCell(r.states.join("; ")),
      sanitizeCsvCell(r.models.join("; ")),
      sanitizeCsvCell(r.rejectionReasons.join("; ")),
    ]);
    const csv = [header.join(","), ...rows.map((row) => row.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bidcommand-rival-profiles.csv";
    a.click();
    URL.revokeObjectURL(url);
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
            Competitor bid intelligence is strictly restricted to internal YURAPC roles.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 4 • Market & Competitor Analytics"
        title="Rivals &"
        accentTitle="Published Bid Intelligence"
        subtitle={
          <>
            Track rival pass rates, wins, % gap to L1, buyers, states, models, and disqualification
            causes. Sample size <strong>(n = X)</strong> always displays beside every percentage.
          </>
        }
        actions={
          <Badge variant="gold">
            <Trophy className="h-3.5 w-3.5" />
            <span>{results.length} Published Result Rows Loaded</span>
          </Badge>
        }
      />

      {needsPhase4Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 4"
          description="Phases 2–4 tables are not initialized in Supabase yet. Complete setup in Admin to persist published tender outcomes and compute live rival win rates."
        />
      )}

      <SavedViewsBar
        screenKey="rivals_results"
        currentFilter={{ searchFilter, stateFilter }}
        onApplyFilter={(f) => {
          setSearchFilter(typeof f.searchFilter === "string" ? f.searchFilter : "");
          setStateFilter(typeof f.stateFilter === "string" ? f.stateFilter : "ALL");
        }}
      />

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

      {/* YURAPC Self Benchmark Banner (matched by YURATECH / YURAPC) */}
      {yurapcSelfSummaries.length > 0 && (
        <Card className="border-[var(--brand-blue)]/35 bg-gradient-to-r from-[var(--brand-blue)]/[0.06] via-[var(--bg-surface)] to-[var(--bg-surface)] shadow-[var(--shadow-card)]">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Award className="h-4 w-4 text-[var(--brand-blue)]" />
              YURAPC / Yuratech Published Benchmark
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-4">
            {yurapcSelfSummaries.map((self) => (
              <React.Fragment key={self.bidderName}>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">Bidder Record</p>
                  <p className="mt-0.5 text-xs font-bold">{self.bidderName}</p>
                  <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                    Total Bids: n = {self.totalBids}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">Technical Pass Rate</p>
                  <Badge
                    className="mt-1"
                    variant={
                      (self.technicalPassRatePct ?? 0) >= 75
                        ? "go"
                        : (self.technicalPassRatePct ?? 0) >= 40
                        ? "fix"
                        : "nogo"
                    }
                  >
                    <span>{self.technicalPassDisplay}</span>
                  </Badge>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">Win Rate</p>
                  <Badge className="mt-1" variant={self.wins > 0 ? "go" : "neutral"}>
                    <span>{self.winRateDisplay}</span>
                  </Badge>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">States &amp; Buyers</p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {self.states.join(", ") || "—"} • {self.buyers.length} buyer(s)
                  </p>
                </div>
              </React.Fragment>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Rival Profiles Summary Grid */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[var(--brand-blue)]" />
            Rival Profiles ({rivalProfiles.length} Bidders Tracked)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
              <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter bidder, buyer, model..."
                className="bg-transparent text-xs focus:outline-none"
              />
            </div>
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All States</option>
              {uniqueStates.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <Button size="sm" variant="secondary" onClick={exportRivalsCsv}>
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
            {rivalProfiles.length > 25 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowAllProfiles((v) => !v)}
              >
                {showAllProfiles ? "Top 25" : `All ${rivalProfiles.length} Profiles`}
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-2.5">Bidder</th>
                <th className="px-4 py-2.5">Bids (n)</th>
                <th className="px-4 py-2.5">Tech Pass Rate</th>
                <th className="px-4 py-2.5">Win Rate</th>
                <th className="px-4 py-2.5">Avg Gap to L1</th>
                <th className="px-4 py-2.5">States, Buyers &amp; Rejection Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
              {rivalProfiles.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6">
                    <EmptyState
                      icon={Trophy}
                      title="No Published Rival Results Imported Yet"
                      description="Import published GeM or CPPP bid results below (single outcome or CSV export) to measure competitor technical pass rates, win rates, and L1 pricing gaps."
                    />
                  </td>
                </tr>
              )}
              {(showAllProfiles ? rivalProfiles : rivalProfiles.slice(0, 25)).map((profile) => (
                <tr key={profile.bidderName} className="align-top hover:bg-[var(--bg-muted)]/30">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-[var(--text-primary)]">
                      <button
                        type="button"
                        onClick={() => setSearchFilter(profile.bidderName)}
                        className="text-left hover:text-[var(--brand-blue)] hover:underline"
                        title="Filter ledger by this bidder"
                      >
                        {profile.bidderName}
                      </button>
                      {isYurapcSelfBidder(profile.bidderName) && (
                        <Badge variant="brand">
                          <span>Our Bid</span>
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {profile.models.map((m) => (
                        <Badge key={m} variant="brand">
                          <span>{m}</span>
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono font-bold">n = {profile.totalBids}</td>
                  <td className="px-4 py-3">
                    <Badge
                      variant={
                        (profile.technicalPassRatePct ?? 0) >= 75
                          ? "go"
                          : (profile.technicalPassRatePct ?? 0) >= 40
                          ? "fix"
                          : "nogo"
                      }
                    >
                      <span>{profile.technicalPassDisplay}</span>
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={profile.wins > 0 ? "gold" : "neutral"}>
                      <span>{profile.winRateDisplay}</span>
                    </Badge>
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold">{profile.avgGapDisplay}</td>
                  <td className="px-4 py-3">
                    <div>
                      <strong>States:</strong> {profile.states.join(", ") || "—"} •{" "}
                      <strong>Buyers:</strong> {profile.buyers.join(", ")}
                    </div>
                    {profile.rejectionReasons.length > 0 && (
                      <div className="mt-1 text-[var(--status-nogo)]">
                        Rejections: {profile.rejectionReasons.join(" | ")}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Buyer & State L1 Strategy Matrix */}
      {buyerInsights.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              Buyer &amp; State L1 Strategy ({buyerInsights.length} Buyer-State Markets)
            </CardTitle>
            {buyerInsights.length > 12 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowAllBuyers((prev) => !prev)}
              >
                {showAllBuyers ? "Show Top 12" : `Show All ${buyerInsights.length} Buyers`}
              </Button>
            )}
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Buyer / State</th>
                  <th className="px-4 py-2.5">Tenders / Bids</th>
                  <th className="px-4 py-2.5">Tech Pass Rate</th>
                  <th className="px-4 py-2.5">Top Winner</th>
                  <th className="px-4 py-2.5">L1 Low / Median (INR)</th>
                  <th className="px-4 py-2.5">Common Rejection Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                {(showAllBuyers ? buyerInsights : buyerInsights.slice(0, 12)).map((b) => (
                  <tr key={b.buyerKey} className="align-top hover:bg-[var(--bg-muted)]/30">
                    <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                      <button
                        type="button"
                        onClick={() => setSearchFilter(b.buyerName)}
                        className="text-left hover:text-[var(--brand-blue)] hover:underline"
                        title="Filter ledger & rivals by this buyer"
                      >
                        {b.buyerName}
                      </button>
                      <span className="ml-1.5 rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                        {b.stateCode}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {b.distinctTenders} bid(s) • n = {b.totalSubmissions}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={(b.technicalPassRatePct ?? 0) >= 60 ? "go" : "fix"}>
                        <span>{b.technicalPassDisplay}</span>
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      {b.topWinnerName ? (
                        <span>
                          <strong>{b.topWinnerName}</strong> ({b.topWinnerWins} win{b.topWinnerWins > 1 ? "s" : ""})
                        </span>
                      ) : (
                        <span className="text-[var(--text-secondary)]">No winner recorded</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {b.l1SampleSize > 0 ? (
                        <span>
                          {formatInrExact(b.lowestL1Inr)} / {formatInrExact(b.medianL1Inr)}{" "}
                          <span className="text-[var(--text-secondary)]">(n = {b.l1SampleSize})</span>
                        </span>
                      ) : (
                        <span className="text-[var(--text-secondary)]">N/A (n = 0)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">
                      {b.commonRejections.length > 0 ? b.commonRejections.join(" | ") : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* OEM Brand Leaderboard */}
      {brandInsights.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              OEM Brand / Model Family Presence ({brandInsights.length} Brands Tracked)
            </CardTitle>
            {brandInsights.length > 10 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowAllBrands((prev) => !prev)}
              >
                {showAllBrands ? "Show Top 10" : `Show All ${brandInsights.length} Brands`}
              </Button>
            )}
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">OEM Brand / Family</th>
                  <th className="px-4 py-2.5">Bids (n)</th>
                  <th className="px-4 py-2.5">Tech Pass Rate</th>
                  <th className="px-4 py-2.5">Win Rate</th>
                  <th className="px-4 py-2.5">Median Quote (INR)</th>
                  <th className="px-4 py-2.5">Top Bidding Partner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                {(showAllBrands ? brandInsights : brandInsights.slice(0, 10)).map((br) => (
                  <tr key={br.brandName} className="align-top hover:bg-[var(--bg-muted)]/30">
                    <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                      <button
                        type="button"
                        onClick={() => setSearchFilter(br.brandName)}
                        className="text-left hover:text-[var(--brand-blue)] hover:underline cursor-pointer"
                        title="Filter ledger & rivals by this OEM brand"
                      >
                        {br.brandName}
                      </button>
                      {isYurapcSelfBidder(br.brandName) && (
                        <Badge variant="brand" className="ml-1.5">
                          <span>Our Brand</span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold">n = {br.totalBids}</td>
                    <td className="px-4 py-3">
                      <Badge variant={(br.technicalPassRatePct ?? 0) >= 60 ? "go" : "fix"}>
                        <span>{br.technicalPassDisplay}</span>
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={br.wins > 0 ? "gold" : "neutral"}>
                        <span>{br.winRateDisplay}</span>
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {br.quoteSampleSize > 0 ? (
                        <span>
                          {formatInrExact(br.medianQuoteInr)}{" "}
                          <span className="text-[var(--text-secondary)]">(n = {br.quoteSampleSize})</span>
                        </span>
                      ) : (
                        <span className="text-[var(--text-secondary)]">N/A (n = 0)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">
                      {br.topResellerName ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Import Published Result Form */}
      {canImport && (
        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <Upload className="h-4 w-4 text-[var(--brand-blue)]" />
              Import Published Tender Outcomes (Updates Rejection Library Pending Human Review)
            </CardTitle>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={importMode === "single" ? "primary" : "secondary"}
                onClick={() => setImportMode("single")}
              >
                Single Result Form
              </Button>
              <Button
                size="sm"
                variant={importMode === "csv" ? "primary" : "secondary"}
                onClick={() => setImportMode("csv")}
              >
                Bulk CSV Paste
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleImport} className="flex flex-col gap-3">
              {importMode === "csv" ? (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)]">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Choose Published Results .csv File</span>
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) setCsvText(await file.text());
                        }}
                        className="hidden"
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        downloadCsvFile(
                          "bidcommand-published-results-template.csv",
                          [
                            "portal_name",
                            "bid_number",
                            "tender_title",
                            "buyer_name",
                            "state_code",
                            "model_family",
                            "bidder_name",
                            "technical_qualified",
                            "rank_position",
                            "unit_price",
                            "l1_price",
                            "won_contract",
                            "rejection_reason",
                            "result_date",
                          ],
                          []
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download Empty CSV Template</span>
                    </Button>
                  </div>
                  <textarea
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    placeholder="portal_name,bid_number,tender_title,buyer_name,state_code,model_family,bidder_name,technical_qualified,rank_position,unit_price,l1_price,won_contract,rejection_reason,result_date"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs"
                  />
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-4">
                  <input
                    type="text"
                    placeholder="Portal"
                    value={portalName}
                    onChange={(e) => setPortalName(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Bid Number"
                    value={bidNumber}
                    onChange={(e) => setBidNumber(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Bidder Name"
                    value={bidderName}
                    onChange={(e) => setBidderName(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Buyer & Title"
                    value={tenderTitle}
                    onChange={(e) => setTenderTitle(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Buyer Name"
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="State (MH, DL)"
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Model Family"
                    value={modelFamily}
                    onChange={(e) => setModelFamily(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Bidder Price ₹"
                      value={unitPrice}
                      onChange={(e) => setUnitPrice(e.target.value)}
                      className="w-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="L1 Price ₹"
                      value={l1Price}
                      onChange={(e) => setL1Price(e.target.value)}
                      className="w-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs md:col-span-2">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={technicalQualified}
                        onChange={(e) => setTechnicalQualified(e.target.checked)}
                      />
                      <span>Passed Technical Evaluation</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={wonContract}
                        onChange={(e) => setWonContract(e.target.checked)}
                      />
                      <span>Won Contract (L1)</span>
                    </label>
                  </div>
                  {!technicalQualified && (
                    <input
                      type="text"
                      placeholder="Technical Rejection Reason (adds to Rejection Library for human review)"
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      className="rounded-lg border border-[var(--status-nogo)]/40 bg-[var(--bg-surface)] px-3 py-2 text-sm md:col-span-2"
                    />
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <Button type="submit" disabled={saving}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>{saving ? "Importing..." : "Import Published Result"}</span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Raw Published Result Ledger */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Imported Published Results Ledger ({filteredResults.length})
          </CardTitle>
          <div className="flex items-center gap-2">
            {searchFilter && (
              <Button size="sm" variant="ghost" onClick={() => setSearchFilter("")}>
                Clear Bidder Filter ({searchFilter})
              </Button>
            )}
            {filteredResults.length > 40 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowAllLedger((prev) => !prev)}
              >
                {showAllLedger ? "Show Top 40" : `Show All ${filteredResults.length} Rows`}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-[var(--border-subtle)] p-0 text-xs">
          {(showAllLedger ? filteredResults : filteredResults.slice(0, 40)).map((row) => (
            <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{row.bidder_name}</span>
                  <Badge variant="brand">
                    <span>
                      {row.portal_name} • {row.bid_number}
                    </span>
                  </Badge>
                  <Badge variant={row.technical_qualified ? "go" : "nogo"}>
                    {row.technical_qualified ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <XCircle className="h-3 w-3" />
                    )}
                    <span>{row.technical_qualified ? "Tech Pass" : "Disqualified"}</span>
                  </Badge>
                  {row.won_contract && (
                    <Badge variant="gold">
                      <span>L1 Winner</span>
                    </Badge>
                  )}
                </div>
                <div className="mt-1 text-[var(--text-secondary)]">
                  {row.tender_title} • {row.buyer_name} ({row.state_code || "IN"})
                  {row.rejection_reason && (
                    <span className="ml-2 text-[var(--status-nogo)]">
                      — {row.rejection_reason}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right font-mono">
                <div>
                  Quote: {formatInrExact(row.unit_price_incl_gst_inr)} | L1:{" "}
                  {formatInrExact(row.l1_unit_price_incl_gst_inr)}
                </div>
                {row.gap_to_l1_percent !== null && (
                  <div className="text-[var(--text-secondary)]">
                    Gap to L1: {row.gap_to_l1_percent > 0 ? `+${row.gap_to_l1_percent}%` : `${row.gap_to_l1_percent}%`}
                  </div>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
