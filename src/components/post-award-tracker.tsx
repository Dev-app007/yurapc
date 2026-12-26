"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  IndianRupee,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import {
  formatInrExact,
  formatInrLakhCrore,
  formatIstDateTime,
  sanitizeCsvCell,
} from "@/lib/formatters";
import {
  evaluatePostAwardContractHealth,
  summarizePostAwardPortfolio,
  type DeliveryStatus,
  type EmdRefundStatus,
  type EpbgStatus,
  type PostAwardContractRecord,
} from "@/lib/post-award-rejections";

export function PostAwardTracker() {
  const { role } = useBidCommandShell();
  const hasViewAccess = ["admin", "leadership", "bid_manager", "bid_executive", "finance"].includes(
    role
  );
  const canEdit = ["admin", "leadership", "bid_manager", "finance"].includes(role);

  const [needsPhase4Sql, setNeedsPhase4Sql] = useState(false);
  const [contracts, setContracts] = useState<PostAwardContractRecord[]>([]);
  const [refundRefs, setRefundRefs] = useState<Record<number, string>>({});

  const [newContractRef, setNewContractRef] = useState("");
  const [newBuyerName, setNewBuyerName] = useState("");
  const [newContractVal, setNewContractVal] = useState("");
  const [newEpbgAmount, setNewEpbgAmount] = useState("");
  const [newEmdAmount, setNewEmdAmount] = useState("");

  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [contractSearch, setContractSearch] = useState("");
  const [emdFilter, setEmdFilter] = useState("ALL");

  const refreshContracts = useCallback(async () => {
    const res = await fetch("/api/post-award");
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) return;
    setNeedsPhase4Sql(Boolean(json.needsPhase4Sql));
    setContracts((json.contracts ?? []) as PostAwardContractRecord[]);
  }, []);

  useEffect(() => {
    if (!hasViewAccess) return;
    let cancelled = false;
    fetch("/api/post-award")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setNeedsPhase4Sql(Boolean(json.needsPhase4Sql));
        setContracts((json.contracts ?? []) as PostAwardContractRecord[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasViewAccess, role]);

  const portfolio = useMemo(() => summarizePostAwardPortfolio(contracts), [contracts]);

  const filteredContracts = useMemo(() => {
    const q = contractSearch.trim().toLowerCase();
    return contracts.filter((c) => {
      if (emdFilter !== "ALL" && c.emd_status !== emdFilter) return false;
      if (!q) return true;
      return (
        c.contract_ref.toLowerCase().includes(q) ||
        c.buyer_name.toLowerCase().includes(q) ||
        (c.epbg_number ?? "").toLowerCase().includes(q)
      );
    });
  }, [contracts, contractSearch, emdFilter]);

  const handleUpdateContract = async (
    contract: PostAwardContractRecord,
    updates: {
      epbgStatus?: EpbgStatus;
      deliveryStatus?: DeliveryStatus;
      emdStatus?: EmdRefundStatus;
    }
  ) => {
    if (!canEdit) return;
    setErrorBanner(null);
    setStatusMessage(null);
    const refundRef = refundRefs[contract.id] ?? contract.emd_refund_ref ?? "";

    if (updates.emdStatus === "REFUNDED" && !refundRef.trim()) {
      setErrorBanner(
        "Enter the bank UTR / refund receipt reference beside the contract before marking EMD Refunded."
      );
      return;
    }

    setSavingId(String(contract.id));
    try {
      if (needsPhase4Sql || contract.id < 0) {
        setContracts((prev) =>
          prev.map((c) =>
            c.id === contract.id
              ? {
                  ...c,
                  epbg_status: updates.epbgStatus ?? c.epbg_status,
                  delivery_status: updates.deliveryStatus ?? c.delivery_status,
                  emd_status: updates.emdStatus ?? c.emd_status,
                  emd_refund_ref: refundRef || c.emd_refund_ref,
                }
              : c
          )
        );
        setStatusMessage(`Updated contract ${contract.contract_ref} in preview mode.`);
        return;
      }

      const res = await fetch("/api/post-award", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          contractId: contract.id,
          ...updates,
          emdRefundRef: refundRef,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Failed to update contract.");
        return;
      }
      await refreshContracts();
      setStatusMessage(`Updated ${contract.contract_ref} cleanly.`);
    } finally {
      setSavingId(null);
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setErrorBanner(null);
    setStatusMessage(null);
    setSavingId("new");
    try {
      const res = await fetch("/api/post-award", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          contractRef: newContractRef,
          buyerName: newBuyerName,
          contractValueInr: newContractVal,
          epbgAmountInr: newEpbgAmount,
          emdAmountInr: newEmdAmount,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Could not add contract.");
        return;
      }
      if (json.needsPhase4Sql && json.contract) {
        setContracts((prev) => [json.contract as PostAwardContractRecord, ...prev]);
      } else {
        await refreshContracts();
      }
      setStatusMessage(`Added won contract ${newContractRef} to Post-Award tracker.`);
    } finally {
      setSavingId(null);
    }
  };

  const exportCsv = () => {
    const header = [
      "Contract Ref",
      "Buyer",
      "Contract Value INR",
      "ePBG INR",
      "ePBG Status",
      "Delivery Status",
      "Penalties INR",
      "Invoiced INR",
      "Received INR",
      "EMD INR",
      "EMD Status",
    ];
    const rows = contracts.map((c) => [
      sanitizeCsvCell(c.contract_ref),
      sanitizeCsvCell(c.buyer_name),
      sanitizeCsvCell(String(c.contract_value_inr)),
      sanitizeCsvCell(String(c.epbg_amount_inr)),
      sanitizeCsvCell(c.epbg_status),
      sanitizeCsvCell(c.delivery_status),
      sanitizeCsvCell(String(c.penalty_deducted_inr)),
      sanitizeCsvCell(String(c.invoice_total_inr)),
      sanitizeCsvCell(String(c.payment_received_inr)),
      sanitizeCsvCell(String(c.emd_amount_inr)),
      sanitizeCsvCell(c.emd_status),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bidcommand-post-award-emd.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!hasViewAccess) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Access Restricted</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            Post-Award &amp; EMD Refund tracking is restricted to Finance, Leadership, Bid
            Management, and Admin.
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
            Post-Award: ePBG, Delivery, Penalties, Payments &amp; EMD Refunds (Step 4.2)
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Track active performance security (ePBG), deliveries, liquidated damages, invoice
            collections, and recoverable EMD funds in INR.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={exportCsv}>
          <Download className="h-3.5 w-3.5" />
          <span>Export Post-Award CSV</span>
        </Button>
      </div>

      {needsPhase4Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 4"
          description="Phases 2–4 tables are not initialized in Supabase yet. Complete setup in Admin to track ePBG instruments, delivery milestones, and EMD refunds in Supabase."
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

      {/* Portfolio KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Won Contracts Value</div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight">
              {formatInrLakhCrore(portfolio.totalContractValueInr)}
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Across {portfolio.totalContracts} contract(s)
            </div>
          </CardContent>
        </Card>

        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Active ePBG Exposure</div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight text-[var(--status-fix)]">
              {formatInrLakhCrore(portfolio.activeEpbgExposureInr)}
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              {formatInrExact(portfolio.activeEpbgExposureInr)} locked in BGs/FDRs
            </div>
          </CardContent>
        </Card>

        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Balance Payment Receivable</div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight text-[var(--brand-blue)]">
              {formatInrLakhCrore(portfolio.balanceReceivableInr)}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
              <div
                className="h-full rounded-full bg-[var(--brand-blue)] transition-all duration-300"
                style={{
                  width: `${
                    portfolio.totalInvoicedInr > 0
                      ? Math.min(100, Math.round((portfolio.totalReceivedInr / portfolio.totalInvoicedInr) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Penalties Deducted: {formatInrExact(portfolio.totalPenaltiesInr)}
            </div>
          </CardContent>
        </Card>

        <Card className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]">
          <CardContent className="pt-4">
            <div className="text-xs font-medium text-[var(--text-secondary)]">Pending EMD Refunds</div>
            <div className="mt-1.5 tabular-nums text-xl font-bold tracking-tight text-[var(--status-nogo)]">
              {formatInrLakhCrore(portfolio.pendingEmdRefundsInr)}
            </div>
            <div className="mt-1 tabular-nums text-xs text-[var(--text-secondary)]">
              Recovered: {formatInrExact(portfolio.refundedEmdInr)}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Add Won Contract Form */}
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="h-4 w-4 text-[var(--brand-blue)]" />
              Add Won Contract / Performance Security Record
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateContract} className="grid gap-3 md:grid-cols-5">
              <input
                type="text"
                required
                placeholder="Contract / PO No."
                value={newContractRef}
                onChange={(e) => setNewContractRef(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                placeholder="Buyer Name"
                value={newBuyerName}
                onChange={(e) => setNewBuyerName(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Contract Value (e.g. 45 L)"
                value={newContractVal}
                onChange={(e) => setNewContractVal(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="ePBG Amount (e.g. 2.25 L)"
                value={newEpbgAmount}
                onChange={(e) => setNewEpbgAmount(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="EMD ₹"
                  value={newEmdAmount}
                  onChange={(e) => setNewEmdAmount(e.target.value)}
                  className="w-28 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm"
                />
                <Button type="submit" disabled={savingId === "new"} className="flex-1">
                  Add
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Contracts Filter & Saved Views */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm">
            <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <input
              type="text"
              value={contractSearch}
              onChange={(e) => setContractSearch(e.target.value)}
              placeholder="Filter contract, buyer, ePBG..."
              className="bg-transparent text-xs focus:outline-none"
            />
          </div>
          <select
            value={emdFilter}
            onChange={(e) => setEmdFilter(e.target.value)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All EMD States</option>
            <option value="HELD">EMD: HELD</option>
            <option value="REFUND_REQUESTED">EMD: REFUND_REQUESTED</option>
            <option value="REFUNDED">EMD: REFUNDED</option>
            <option value="NOT_APPLICABLE">EMD: NOT_APPLICABLE</option>
          </select>
        </div>
        <span className="text-xs text-[var(--text-secondary)]">
          Showing {filteredContracts.length} of {contracts.length} contract(s)
        </span>
      </div>

      <SavedViewsBar
        screenKey="post_award_contracts"
        currentFilter={{ contractSearch, emdFilter }}
        onApplyFilter={(f) => {
          setContractSearch(typeof f.contractSearch === "string" ? f.contractSearch : "");
          setEmdFilter(typeof f.emdFilter === "string" ? f.emdFilter : "ALL");
        }}
      />

      {/* Contracts Ledger */}
      <div className="flex flex-col gap-4">
        {filteredContracts.length === 0 && (
          <EmptyState
            icon={Truck}
            title="No Post-Award Contracts Tracked Yet"
            description="Add a won GeM contract or PSU PO above to track ePBG validity, delivery milestones, liquidated-damage penalties, payments, and EMD refunds."
          />
        )}
        {filteredContracts.map((c) => {
          const health = evaluatePostAwardContractHealth(c);
          return (
            <Card key={c.id}>
              <CardContent className="flex flex-col gap-3 pt-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold">{c.contract_ref}</span>
                      <span className="text-sm font-semibold">{c.buyer_name}</span>
                      {c.is_sample_data && (
                        <Badge variant="gold">
                          <span>[SAMPLE DATA]</span>
                        </Badge>
                      )}
                      {health.deliveryOverdue && (
                        <Badge variant="nogo">
                          <AlertTriangle className="h-3 w-3" />
                          <span>Delivery Overdue</span>
                        </Badge>
                      )}
                      {health.epbgExpiringSoon && (
                        <Badge variant="fix">
                          <span>ePBG Renewal Due (&lt;60d)</span>
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-[var(--text-secondary)]">
                      Contract: <strong>{formatInrLakhCrore(c.contract_value_inr)}</strong> •
                      Invoiced: {formatInrExact(c.invoice_total_inr)} • Received:{" "}
                      {formatInrExact(c.payment_received_inr)} • Balance Due:{" "}
                      <strong>{formatInrExact(health.balanceReceivableInr)}</strong>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant={c.delivery_status === "DELIVERED" ? "go" : "fix"}>
                      <Truck className="h-3 w-3" />
                      <span>Delivery: {c.delivery_status}</span>
                    </Badge>
                    <Badge variant={c.epbg_status === "RELEASED" ? "go" : "brand"}>
                      <ShieldCheck className="h-3 w-3" />
                      <span>
                        ePBG: {c.epbg_status} ({formatInrExact(c.epbg_amount_inr)})
                      </span>
                    </Badge>
                    <Badge variant={c.emd_status === "REFUNDED" ? "go" : "nogo"}>
                      <IndianRupee className="h-3 w-3" />
                      <span>
                        EMD: {c.emd_status} ({formatInrExact(c.emd_amount_inr)})
                      </span>
                    </Badge>
                  </div>
                </div>

                {c.delivery_due_at && (
                  <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                    Delivery Due (IST): {formatIstDateTime(c.delivery_due_at)}
                    {c.epbg_expires_at && ` • ePBG Expiry (IST): ${formatIstDateTime(c.epbg_expires_at)}`}
                  </div>
                )}

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                    {c.delivery_status !== "DELIVERED" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={savingId === String(c.id)}
                        onClick={() => handleUpdateContract(c, { deliveryStatus: "DELIVERED" })}
                      >
                        Mark Delivered
                      </Button>
                    )}
                    {c.epbg_status !== "RELEASED" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={savingId === String(c.id)}
                        onClick={() => handleUpdateContract(c, { epbgStatus: "RELEASED" })}
                      >
                        Mark ePBG Released
                      </Button>
                    )}
                    {c.emd_status === "HELD" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={savingId === String(c.id)}
                        onClick={() => handleUpdateContract(c, { emdStatus: "REFUND_REQUESTED" })}
                      >
                        Request EMD Refund
                      </Button>
                    )}
                    {(c.emd_status === "HELD" || c.emd_status === "REFUND_REQUESTED") && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="Bank UTR / Refund Ref"
                          value={refundRefs[c.id] ?? c.emd_refund_ref ?? ""}
                          onChange={(e) =>
                            setRefundRefs((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                        />
                        <Button
                          size="sm"
                          disabled={savingId === String(c.id)}
                          onClick={() => handleUpdateContract(c, { emdStatus: "REFUNDED" })}
                        >
                          Confirm EMD Refunded
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
