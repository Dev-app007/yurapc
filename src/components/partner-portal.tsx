"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Handshake,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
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
import { formatIstDateTime } from "@/lib/formatters";
import { downloadCsvFile } from "@/lib/csv-download";
import type {
  SiDealRegistrationRecord,
  SiPartnerRecord,
} from "@/lib/partner-portal";

export function PartnerPortalWorkspace() {
  const { role } = useBidCommandShell();
  const isBlocked = role === "finance";
  const isSiPartner = role === "si_partner";
  const canApproveMaf = role === "admin" || role === "bid_manager" || role === "leadership";

  const [needsPhase3Sql, setNeedsPhase3Sql] = useState(false);
  const [partners, setPartners] = useState<SiPartnerRecord[]>([]);
  const [deals, setDeals] = useState<SiDealRegistrationRecord[]>([]);
  const [models, setModels] = useState<Array<{ model_code: string; family_name: string }>>([]);
  const [scopedPartnerId, setScopedPartnerId] = useState<number | null>(null);

  const [selectedPartnerId, setSelectedPartnerId] = useState<number>(1);
  const [portalName, setPortalName] = useState("GeM");
  const [bidNumber, setBidNumber] = useState("");
  const [tenderTitle, setTenderTitle] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [modelCode, setModelCode] = useState("YD100-TWR-INTEL");
  const [quantity, setQuantity] = useState(1);
  const [closingAt, setClosingAt] = useState("");
  const [requestMaf, setRequestMaf] = useState(true);

  const [newPartnerName, setNewPartnerName] = useState("");
  const [newPartnerGstin, setNewPartnerGstin] = useState("");
  const [newPartnerCity, setNewPartnerCity] = useState("");
  const [newPartnerState, setNewPartnerState] = useState("");
  const [showOnboardPartner, setShowOnboardPartner] = useState(false);

  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [dealSearch, setDealSearch] = useState("");
  const [dealStatusFilter, setDealStatusFilter] = useState("ALL");

  const filteredDeals = useMemo(() => {
    const q = dealSearch.trim().toLowerCase();
    return deals.filter((d) => {
      if (dealStatusFilter !== "ALL" && d.deal_status !== dealStatusFilter) return false;
      if (!q) return true;
      return (
        d.bid_number.toLowerCase().includes(q) ||
        d.tender_title.toLowerCase().includes(q) ||
        d.buyer_name.toLowerCase().includes(q) ||
        d.model_code.toLowerCase().includes(q) ||
        (d.partner_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [deals, dealSearch, dealStatusFilter]);

  const applyData = useCallback((data: Record<string, unknown>) => {
    setNeedsPhase3Sql(Boolean(data.needsPhase3Sql));
    const pList = (data.partners ?? []) as SiPartnerRecord[];
    setPartners(pList);
    if (pList.length > 0) {
      setSelectedPartnerId((prev) => (pList.some((p) => p.id === prev) ? prev : pList[0].id));
    }
    setDeals((data.deals ?? []) as SiDealRegistrationRecord[]);
    setModels((data.models ?? []) as Array<{ model_code: string; family_name: string }>);
    setScopedPartnerId(typeof data.scopedPartnerId === "number" ? data.scopedPartnerId : null);
  }, []);

  const refreshData = useCallback(async () => {
    const res = await fetch("/api/partner-portal");
    const json = await res.json().catch(() => null);
    if (res.ok && json) {
      applyData(json);
    }
  }, [applyData]);

  useEffect(() => {
    if (isBlocked) return;
    let cancelled = false;
    fetch("/api/partner-portal")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json) applyData(json);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isBlocked, role, applyData]);

  const handleRegisterDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      const res = await fetch("/api/partner-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "register_deal",
          partnerId: isSiPartner ? scopedPartnerId : selectedPartnerId,
          portalName,
          bidNumber,
          tenderTitle,
          buyerName,
          stateCode,
          modelCode,
          quantity,
          closingAt,
          requestMaf,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Deal registration rejected.");
        return;
      }
      if (json.deal && !json.savedToDatabase) {
        setDeals((prev) => [json.deal as SiDealRegistrationRecord, ...prev]);
      } else {
        await refreshData();
      }
      setStatusMessage(
        `Registered deal "${bidNumber}"${
          requestMaf ? " and queued OEM Authorisation (MAF) request with SLA timer." : "."
        }`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReviewMaf = async (
    deal: SiDealRegistrationRecord,
    decision: "MAF_APPROVED" | "DECLINED"
  ) => {
    if (!canApproveMaf) return;
    setErrorBanner(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      if (deal.id < 0 || needsPhase3Sql) {
        setDeals((prev) =>
          prev.map((d) =>
            d.id === deal.id
              ? {
                  ...d,
                  deal_status: decision,
                  maf_document_text:
                    decision === "MAF_APPROVED"
                      ? `YURAPC OEM MAF (Preview) issued to Partner #${d.partner_id} for ${d.bid_number} (${d.model_code} x ${d.quantity}).`
                      : null,
                }
              : d
          )
        );
        setStatusMessage(`Updated MAF preview status to ${decision}.`);
        return;
      }

      const res = await fetch("/api/partner-portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review_maf",
          dealId: deal.id,
          decision,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorBanner(json.error ?? "Could not update MAF decision.");
        return;
      }
      await refreshData();
      setStatusMessage(`MAF request ${decision === "MAF_APPROVED" ? "Approved & Generated" : "Declined"}.`);
    } finally {
      setSaving(false);
    }
  };

  if (isBlocked) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>Role Separation</span>
          </Badge>
          <h1 className="text-lg font-semibold">Partner Portal Not Assigned to Finance</h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Finance operates the restricted Pricing Desk. SI Partner deal registrations &amp; MAFs
            are managed by Bid Manager, Leadership, Admin, and Product teams.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHero
        eyebrow="Phase 3 • Partner Isolation & MAF Workflow"
        title="SI Partner Portal —"
        accentTitle="Deal Registration & MAF"
        subtitle={
          isSiPartner
            ? "Isolated SI Partner view: register deals and request YURAPC OEM Authorisation (MAF) with clear SLA deadlines."
            : "Review SI Partner deal registrations, monitor MAF SLA deadlines, and issue non-financial OEM Authorisation letters."
        }
        actions={
          <>
            <Badge variant="go">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                {isSiPartner
                  ? `Scoped to ${partners[0]?.company_name ?? "Your Organisation ONLY"}`
                  : "Rule #5: Zero Price Coordination"}
              </span>
            </Badge>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadCsvFile(
                  "bidcommand-si-deals.csv",
                  ["Portal", "Bid Number", "Title", "Buyer", "State", "Model", "Qty", "Status", "Closing (IST)"],
                  filteredDeals.map((d) => [
                    d.portal_name,
                    d.bid_number,
                    d.tender_title,
                    d.buyer_name,
                    d.state_code ?? "",
                    d.model_code,
                    d.quantity,
                    d.deal_status,
                    formatIstDateTime(d.closing_at),
                  ])
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
          </>
        }
      />

      {needsPhase3Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 3"
          description="Complete Phases 2–4 SQL setup in Admin to onboard SI Partners and persist isolated deal registrations in Supabase."
          showAdminAction={role !== "si_partner"}
        />
      )}

      {!isSiPartner && canApproveMaf && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Handshake className="h-4 w-4 text-[var(--brand-blue)]" />
              Authorised SI Partners ({partners.length})
            </CardTitle>
            <Button
              size="sm"
              variant="secondary"
              disabled={needsPhase3Sql}
              onClick={() => setShowOnboardPartner((v) => !v)}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showOnboardPartner ? "Close Form" : "Onboard SI Partner"}</span>
            </Button>
          </CardHeader>
          {showOnboardPartner && (
            <CardContent>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSaving(true);
                  setErrorBanner(null);
                  const res = await fetch("/api/partner-portal", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "create_partner",
                      companyName: newPartnerName,
                      gstin: newPartnerGstin,
                      city: newPartnerCity,
                      stateCode: newPartnerState,
                    }),
                  });
                  const json = await res.json().catch(() => ({}));
                  setSaving(false);
                  if (!res.ok) {
                    setErrorBanner(json.error ?? "Failed to onboard SI partner.");
                    return;
                  }
                  setNewPartnerName("");
                  setNewPartnerGstin("");
                  setNewPartnerCity("");
                  setNewPartnerState("");
                  setShowOnboardPartner(false);
                  setStatusMessage(`Onboarded SI Partner: ${json.partner?.company_name}`);
                  refreshData();
                }}
                className="grid gap-3 sm:grid-cols-4"
              >
                <input
                  type="text"
                  required
                  placeholder="SI Company Name"
                  value={newPartnerName}
                  onChange={(e) => setNewPartnerName(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm sm:col-span-2"
                />
                <input
                  type="text"
                  placeholder="GSTIN (optional)"
                  value={newPartnerGstin}
                  onChange={(e) => setNewPartnerGstin(e.target.value.toUpperCase())}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="State (MH)"
                    value={newPartnerState}
                    onChange={(e) => setNewPartnerState(e.target.value.toUpperCase())}
                    className="w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm"
                  />
                  <Button size="sm" type="submit" disabled={saving}>
                    Save
                  </Button>
                </div>
              </form>
            </CardContent>
          )}
        </Card>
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

      {/* Deal Registration & MAF Request Form */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Handshake className="h-4 w-4 text-[var(--brand-blue)]" />
            Register Deal &amp; Request OEM Authorisation (MAF)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRegisterDeal} className="grid gap-3 md:grid-cols-3">
            {!isSiPartner && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                  SI Partner Organisation
                </label>
                <select
                  value={selectedPartnerId}
                  onChange={(e) => setSelectedPartnerId(Number(e.target.value))}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                >
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.company_name} ({p.state_code || "IN"})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Portal
              </label>
              <input
                type="text"
                required
                value={portalName}
                onChange={(e) => setPortalName(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Bid / Tender Number
              </label>
              <input
                type="text"
                required
                placeholder="e.g. GEM/2026/B/1234567"
                value={bidNumber}
                onChange={(e) => setBidNumber(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Tender Title (Zero prices/discounts allowed — Rule #5)
              </label>
              <input
                type="text"
                required
                placeholder="Official buyer tender description"
                value={tenderTitle}
                onChange={(e) => setTenderTitle(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Buyer Organisation &amp; State
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  placeholder="Buyer office name"
                  value={buyerName}
                  onChange={(e) => setBuyerName(e.target.value)}
                  className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  maxLength={3}
                  value={stateCode}
                  onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                  className="w-16 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-2 text-center text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                YURAPC Model &amp; Quantity
              </label>
              <div className="flex gap-2">
                <select
                  value={modelCode}
                  onChange={(e) => setModelCode(e.target.value)}
                  className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm"
                >
                  {models.map((m) => (
                    <option key={m.model_code} value={m.model_code}>
                      {m.model_code}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                Closing Date &amp; Time (IST)
              </label>
              <input
                type="text"
                required
                value={closingAt}
                onChange={(e) => setClosingAt(e.target.value)}
                placeholder="YYYY-MM-DD HH:MM"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
              />
            </div>

            <div className="flex items-end justify-between gap-3 md:col-span-3">
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={requestMaf}
                  onChange={(e) => setRequestMaf(e.target.checked)}
                />
                <span>Immediately request YURAPC OEM Authorisation (MAF) with SLA deadline</span>
              </label>
              <Button type="submit" disabled={saving}>
                <Plus className="h-3.5 w-3.5" />
                <span>{saving ? "Submitting..." : "Submit Deal Registration"}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Registered Deals & MAF List */}
      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[var(--brand-blue)]" />
              {isSiPartner
                ? `Your Organisation's Registered Deals & MAFs (${filteredDeals.length} of ${deals.length})`
                : `All SI Partner Deal Registrations & MAF SLA Queue (${filteredDeals.length} of ${deals.length})`}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
                <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={dealSearch}
                  onChange={(e) => setDealSearch(e.target.value)}
                  placeholder="Filter bid, buyer, model..."
                  className="bg-transparent text-xs focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter deal status"
                value={dealStatusFilter}
                onChange={(e) => setDealStatusFilter(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="REGISTERED">REGISTERED</option>
                <option value="MAF_REQUESTED">MAF_REQUESTED</option>
                <option value="MAF_APPROVED">MAF_APPROVED</option>
                <option value="DECLINED">DECLINED</option>
              </select>
            </div>
          </div>
          <SavedViewsBar
            screenKey="partner_deals"
            currentFilter={{ dealSearch, dealStatusFilter }}
            onApplyFilter={(f) => {
              setDealSearch(typeof f.dealSearch === "string" ? f.dealSearch : "");
              setDealStatusFilter(
                typeof f.dealStatusFilter === "string" ? f.dealStatusFilter : "ALL"
              );
            }}
          />
        </CardHeader>
        <CardContent className="divide-y divide-[var(--border-subtle)] p-0">
          {filteredDeals.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={Handshake}
                title={
                  deals.length === 0
                    ? "No Partner Deals Registered Yet"
                    : "No Matching Partner Deals"
                }
                description={
                  deals.length === 0
                    ? "Register a deal above or onboard an authorised SI Partner to manage OEM Authorisation (MAF) SLAs with zero commercial price coordination."
                    : "Adjust or reset your search or status filter above to see all registered deals."
                }
              />
            </div>
          ) : (
            filteredDeals.map((deal) => (
              <div key={deal.id} className="flex flex-col gap-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">{deal.tender_title}</span>
                      <Badge variant="brand">
                        <span>
                          {deal.portal_name} • {deal.bid_number}
                        </span>
                      </Badge>
                      <Badge
                        variant={
                          deal.deal_status === "MAF_APPROVED"
                            ? "go"
                            : deal.deal_status === "DECLINED"
                            ? "nogo"
                            : deal.deal_status === "MAF_REQUESTED"
                            ? "fix"
                            : "gold"
                        }
                      >
                        {deal.deal_status === "MAF_APPROVED" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : deal.deal_status === "DECLINED" ? (
                          <XCircle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        <span>{deal.deal_status}</span>
                      </Badge>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Partner: <strong>{deal.partner_name || `Partner #${deal.partner_id}`}</strong> •
                      Buyer: {deal.buyer_name} ({deal.state_code || "IN"}) • Model:{" "}
                      <strong>{deal.model_code}</strong> × <strong>{deal.quantity}</strong> units
                    </div>
                    <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      <span>Tender Closes (IST): {formatIstDateTime(deal.closing_at)}</span>
                      {deal.maf_sla_due_at && (
                        <span>• MAF SLA Due (IST): {formatIstDateTime(deal.maf_sla_due_at)}</span>
                      )}
                    </div>
                  </div>

                  {canApproveMaf && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={saving || deal.deal_status === "MAF_APPROVED"}
                        onClick={() => handleReviewMaf(deal, "MAF_APPROVED")}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Approve &amp; Issue MAF</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={saving || deal.deal_status === "DECLINED"}
                        onClick={() => handleReviewMaf(deal, "DECLINED")}
                      >
                        <span>Decline</span>
                      </Button>
                    </div>
                  )}
                </div>

                {deal.maf_document_text && (
                  <div className="flex flex-col gap-2 rounded-lg border border-[var(--status-go)]/30 bg-[var(--bg-canvas)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--status-go)]">
                        Issued Manufacturer&apos;s Authorisation Form (MAF)
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const blob = new Blob([deal.maf_document_text ?? ""], {
                            type: "text/plain;charset=utf-8;",
                          });
                          const url = URL.createObjectURL(blob);
                          const link = document.createElement("a");
                          link.href = url;
                          link.download = `yurapc-maf-${deal.bid_number.replace(/[^A-Za-z0-9._-]/g, "_")}.txt`;
                          link.click();
                          URL.revokeObjectURL(url);
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download MAF Letter</span>
                      </Button>
                    </div>
                    <pre className="font-mono text-xs whitespace-pre-wrap">
                      {deal.maf_document_text}
                    </pre>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
