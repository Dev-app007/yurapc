"use client";

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileCheck2,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { formatInrLakhCrore, formatIstDateOnly } from "@/lib/formatters";
import { downloadCsvFile } from "@/lib/csv-download";
import {
  evaluateCertificateStatus,
  evaluateMsmeEligibility,
  INITIAL_COMPANY_PROFILE,
  INITIAL_YURAPC_CERTIFICATES,
  INITIAL_YURAPC_PRODUCTS,
  type CertificateRecord,
  type CompanyComplianceRecord,
  type MsmeCategory,
  type ProductRecord,
} from "@/lib/vault";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PhaseSqlBanner } from "@/components/ui/phase-sql-banner";
import { SavedViewsBar } from "@/components/ui/saved-views-bar";
import { WorkspaceHero } from "@/components/ui/workspace-hero";

function subscribeMinute(onChange: () => void) {
  const timer = window.setInterval(onChange, 60_000);
  const immediate = window.setTimeout(onChange, 0);
  return () => {
    window.clearInterval(timer);
    window.clearTimeout(immediate);
  };
}

export function CatalogueVaultWorkspace() {
  const { role, liveUser } = useBidCommandShell();
  const [activeTab, setActiveTab] = useState<"vault" | "catalogue">("vault");
  const [needsPhase2Sql, setNeedsPhase2Sql] = useState(false);

  const [company, setCompany] = useState<CompanyComplianceRecord>(INITIAL_COMPANY_PROFILE);
  const [products, setProducts] = useState<ProductRecord[]>(INITIAL_YURAPC_PRODUCTS);
  const [certificates, setCertificates] = useState<CertificateRecord[]>(
    INITIAL_YURAPC_CERTIFICATES
  );

  // MSME / Turnover form controls
  const [msmeCategory, setMsmeCategory] = useState<MsmeCategory>("UNCONFIRMED");
  const [udyamNumber, setUdyamNumber] = useState("");
  const [msmeVerified, setMsmeVerified] = useState(false);
  const [turnoverFy1, setTurnoverFy1] = useState("");
  const [turnoverFy2, setTurnoverFy2] = useState("");
  const [turnoverFy3, setTurnoverFy3] = useState("");
  const [turnoverVerified, setTurnoverVerified] = useState(false);
  const [miiVerified, setMiiVerified] = useState(false);

  // Certificate upload drawer state
  const [verifyingCert, setVerifyingCert] = useState<CertificateRecord | null>(null);
  const [certNumber, setCertNumber] = useState("");
  const [certIssuer, setCertIssuer] = useState("");
  const [certExpiry, setCertExpiry] = useState("");
  const [certFile, setCertFile] = useState<File | null>(null);

  // Product spec edit drawer state
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
  const [prodNotes, setProdNotes] = useState("");
  const [prodCpu, setProdCpu] = useState("");
  const [prodRam, setProdRam] = useState("");
  const [prodStorage, setProdStorage] = useState("");
  const [prodLocalPct, setProdLocalPct] = useState("");
  const [prodLocalVerified, setProdLocalVerified] = useState(false);
  const [prodSpecStatus, setProdSpecStatus] = useState<"DRAFT" | "VERIFIED">("DRAFT");

  const [familyFilter, setFamilyFilter] = useState<string>("All");
  const [productSearch, setProductSearch] = useState("");
  const [miiFilter, setMiiFilter] = useState<"ALL" | "MII_ONLY" | "NON_MII">("ALL");
  const [certSearch, setCertSearch] = useState("");
  const [certStatusFilter, setCertStatusFilter] = useState<
    "ALL" | "VERIFIED" | "UNVERIFIED" | "EXPIRING"
  >("ALL");
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ tone: "go" | "nogo"; text: string } | null>(null);

  const minuteTick = useSyncExternalStore<number>(
    subscribeMinute,
    () => Math.floor(Date.now() / 60_000),
    () => 0
  );
  const nowDate = useMemo(
    () => (minuteTick > 0 ? new Date(minuteTick * 60_000) : new Date("2026-12-25T11:30:00Z")),
    [minuteTick]
  );

  const loadVault = useCallback(() => {
    if (!liveUser) return;
    fetch("/api/catalogue-vault")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setNeedsPhase2Sql(Boolean(data.needsPhase2Sql));
        if (data.companyProfile) {
          const cp = data.companyProfile as CompanyComplianceRecord;
          setCompany(cp);
          setMsmeCategory(cp.msme_category);
          setUdyamNumber(cp.udyam_number ?? "");
          setMsmeVerified(cp.msme_verified);
          setTurnoverFy1(
            cp.annual_turnover_fy1_inr ? String(cp.annual_turnover_fy1_inr) : ""
          );
          setTurnoverFy2(
            cp.annual_turnover_fy2_inr ? String(cp.annual_turnover_fy2_inr) : ""
          );
          setTurnoverFy3(
            cp.annual_turnover_fy3_inr ? String(cp.annual_turnover_fy3_inr) : ""
          );
          setTurnoverVerified(cp.turnover_verified);
          setMiiVerified(cp.mii_declaration_verified);
        }
        if (Array.isArray(data.products)) setProducts(data.products);
        if (Array.isArray(data.certificates)) setCertificates(data.certificates);
      })
      .catch(() => {});
  }, [liveUser]);

  useEffect(() => {
    loadVault();
  }, [loadVault]);

  const msmeEval = useMemo(() => evaluateMsmeEligibility(company), [company]);

  const certEvaluations = useMemo(
    () =>
      certificates.map((c) => ({
        cert: c,
        eval: evaluateCertificateStatus(c, nowDate),
      })),
    [certificates, nowDate]
  );

  const families = useMemo(
    () => ["All", ...Array.from(new Set(products.map((p) => p.family_name)))],
    [products]
  );

  const filteredCertificates = useMemo(() => {
    const q = certSearch.trim().toLowerCase();
    return certEvaluations.filter(({ cert, eval: ev }) => {
      if (certStatusFilter === "VERIFIED" && ev.effectiveStatus !== "VERIFIED") return false;
      if (certStatusFilter === "UNVERIFIED" && ev.effectiveStatus === "VERIFIED") return false;
      if (
        certStatusFilter === "EXPIRING" &&
        ev.warningLevel !== "expiring_30d" &&
        ev.warningLevel !== "expiring_60d" &&
        ev.effectiveStatus !== "EXPIRED"
      ) {
        return false;
      }
      if (!q) return true;
      return (
        cert.cert_name.toLowerCase().includes(q) ||
        cert.cert_code.toLowerCase().includes(q) ||
        (cert.issuing_body ?? "").toLowerCase().includes(q)
      );
    });
  }, [certEvaluations, certSearch, certStatusFilter]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (familyFilter !== "All" && p.family_name !== familyFilter) return false;
      if (miiFilter === "MII_ONLY" && !p.make_in_india_claimed) return false;
      if (miiFilter === "NON_MII" && p.make_in_india_claimed) return false;
      if (!q) return true;
      return (
        p.model_code.toLowerCase().includes(q) ||
        p.family_name.toLowerCase().includes(q) ||
        (p.cpu_platform ?? "").toLowerCase().includes(q) ||
        (p.form_factor ?? "").toLowerCase().includes(q)
      );
    });
  }, [products, familyFilter, productSearch, miiFilter]);

  if (role === "si_partner") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            Internal YURAPC compliance certificates and draft product datasheets are restricted to
            internal staff.
          </p>
        </CardContent>
      </Card>
    );
  }

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    const res = await fetch("/api/catalogue-vault/company", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        msmeCategory,
        udyamNumber,
        msmeVerified,
        turnoverFy1,
        turnoverFy2,
        turnoverFy3,
        turnoverVerified,
        miiDeclarationVerified: miiVerified,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setBanner({ tone: "nogo", text: data.error ?? "Failed to update company profile." });
      return;
    }
    setBanner({ tone: "go", text: "Company MSME & turnover compliance saved to Supabase." });
    loadVault();
  };

  const handleVerifyCertSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingCert) return;
    setBusy(true);
    setBanner(null);

    const formData = new FormData();
    formData.append("certCode", verifyingCert.cert_code);
    formData.append("certificateNumber", certNumber);
    formData.append("issuingBody", certIssuer);
    formData.append("expiresAt", certExpiry);
    if (certFile) formData.append("file", certFile);

    const res = await fetch("/api/catalogue-vault/certificates", {
      method: "POST",
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setBanner({ tone: "nogo", text: data.error ?? "Could not verify certificate." });
      return;
    }
    setBanner({
      tone: "go",
      text: `${verifyingCert.cert_name} verified and uploaded to private Compliance Vault!`,
    });
    setVerifyingCert(null);
    setCertNumber("");
    setCertIssuer("");
    setCertExpiry("");
    setCertFile(null);
    loadVault();
  };

  const startEditingProduct = (prod: ProductRecord) => {
    setEditingProduct(prod);
    setProdNotes(String(prod.specs_json?.notes ?? ""));
    setProdCpu(String(prod.specs_json?.cpu ?? ""));
    setProdRam(String(prod.specs_json?.ram ?? ""));
    setProdStorage(String(prod.specs_json?.storage ?? ""));
    setProdLocalPct(
      prod.local_content_percent !== null && prod.local_content_percent !== undefined
        ? String(prod.local_content_percent)
        : ""
    );
    setProdLocalVerified(prod.local_content_verified);
    setProdSpecStatus(prod.spec_status);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    setBusy(true);
    setBanner(null);

    const pct = prodLocalPct.trim() ? Number(prodLocalPct.trim()) : null;
    const res = await fetch("/api/catalogue-vault/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editingProduct.id,
        makeInIndiaClaimed: editingProduct.make_in_india_claimed,
        localContentPercent: pct !== null && Number.isFinite(pct) ? pct : null,
        localContentVerified: prodLocalVerified,
        specStatus: prodSpecStatus,
        specsJson: {
          ...editingProduct.specs_json,
          cpu: prodCpu.trim() || undefined,
          ram: prodRam.trim() || undefined,
          storage: prodStorage.trim() || undefined,
          notes: prodNotes.trim() || undefined,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setBanner({ tone: "nogo", text: data.error ?? "Failed to update product specs." });
      return;
    }
    setBanner({ tone: "go", text: `Saved specifications for ${editingProduct.model_code}.` });
    setEditingProduct(null);
    loadVault();
  };

  const verifiedCount = certEvaluations.filter(
    (item) => item.eval.effectiveStatus === "VERIFIED"
  ).length;

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <WorkspaceHero
        eyebrow="Phase 2 • Hardware Catalogue & Compliance Vault"
        title="YURAPC"
        accentTitle="Product Catalogue & Document Vault"
        subtitle={
          <>
            Every certificate starts <strong>UNVERIFIED</strong> and MSME starts{" "}
            <strong>UNCONFIRMED</strong> until real documents, numbers, and expiry dates are saved.
          </>
        }
        actions={
          <>
            <Button
              size="sm"
              variant={activeTab === "vault" ? "primary" : "secondary"}
              onClick={() => setActiveTab("vault")}
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Certificate Vault ({verifiedCount}/{certificates.length})</span>
            </Button>
            <Button
              size="sm"
              variant={activeTab === "catalogue" ? "primary" : "secondary"}
              onClick={() => setActiveTab("catalogue")}
            >
              <Cpu className="h-4 w-4" />
              <span>Product Catalogue ({products.length})</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                activeTab === "vault"
                  ? downloadCsvFile(
                      "yurapc-certificate-vault.csv",
                      ["Code", "Certificate", "Status", "Cert Number", "Issuer", "Expiry (IST)", "File"],
                      certEvaluations.map(({ cert, eval: ev }) => [
                        cert.cert_code,
                        cert.cert_name,
                        ev.effectiveStatus,
                        cert.certificate_number ?? "",
                        cert.issuing_body ?? "",
                        cert.expires_at ? formatIstDateOnly(cert.expires_at) : "",
                        cert.document_file_name ?? "",
                      ])
                    )
                  : downloadCsvFile(
                      "yurapc-product-catalogue.csv",
                      ["Model", "Family", "Category", "Form Factor", "CPU", "Make in India", "Local Content %", "Spec Status"],
                      products.map((p) => [
                        p.model_code,
                        p.family_name,
                        p.category,
                        p.form_factor ?? "",
                        p.cpu_platform ?? "",
                        p.make_in_india_claimed ? "Yes" : "No",
                        p.local_content_percent ?? "",
                        p.spec_status,
                      ])
                    )
              }
            >
              <Download className="h-4 w-4" />
              <span>Export CSV</span>
            </Button>
          </>
        }
      />

      {/* Phase 2 SQL Pending Notice */}
      {needsPhase2Sql && (
        <PhaseSqlBanner
          phaseLabel="Phase 2"
          description="You are viewing safe defaults. Complete the one-click Phases 2–4 SQL setup in Admin to save uploaded certificates, MSME status, and product specs permanently."
          onRefresh={loadVault}
          refreshLabel="Refresh Vault"
        />
      )}

      {banner && (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            banner.tone === "go"
              ? "border-[var(--status-go)]/40 bg-[var(--status-go-bg)] text-[var(--status-go)]"
              : "border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] text-[var(--status-nogo)]"
          }`}
        >
          {banner.tone === "go" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {activeTab === "vault" ? (
        <div className="flex flex-col gap-6">
          {/* Company MSME & Turnover Card */}
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[var(--brand-blue)]" />
                  Company Compliance: Yuratech Global Private Limited (YURAPC)
                </span>
                <Badge
                  variant={
                    msmeEval.outcome === "GO"
                      ? "go"
                      : msmeEval.outcome === "FIX"
                      ? "fix"
                      : "nogo"
                  }
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>
                    MSME Rule Status: {msmeEval.outcome} ({company.msme_category})
                  </span>
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-4 text-xs text-[var(--text-secondary)]">{msmeEval.message}</p>
              <form onSubmit={handleSaveCompany} className="grid gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">MSME / Udyam Category</span>
                  <select
                    value={msmeCategory}
                    onChange={(e) => setMsmeCategory(e.target.value as MsmeCategory)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  >
                    <option value="UNCONFIRMED">UNCONFIRMED (Returns FIX)</option>
                    <option value="Micro">Micro Enterprise</option>
                    <option value="Small">Small Enterprise</option>
                    <option value="Medium">Medium Enterprise</option>
                    <option value="Not Applicable">Not Applicable / Non-MSME</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">Udyam Registration Number</span>
                  <input
                    type="text"
                    value={udyamNumber}
                    onChange={(e) => setUdyamNumber(e.target.value)}
                    placeholder="e.g. UDYAM-MH-19-0000000"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>

                <div className="flex flex-col justify-end gap-2 text-xs">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={msmeVerified}
                      onChange={(e) => setMsmeVerified(e.target.checked)}
                    />
                    <span className="font-medium">MSME Certificate Verified</span>
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={miiVerified}
                      onChange={(e) => setMiiVerified(e.target.checked)}
                    />
                    <span className="font-medium">MII Self-Certification on File</span>
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">
                    Turnover FY1 ({formatInrLakhCrore(company.annual_turnover_fy1_inr)})
                  </span>
                  <input
                    type="text"
                    value={turnoverFy1}
                    onChange={(e) => setTurnoverFy1(e.target.value)}
                    placeholder="Optional — e.g. 12.5 Cr"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">
                    Turnover FY2 ({formatInrLakhCrore(company.annual_turnover_fy2_inr)})
                  </span>
                  <input
                    type="text"
                    value={turnoverFy2}
                    onChange={(e) => setTurnoverFy2(e.target.value)}
                    placeholder="Optional"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">
                    Turnover FY3 ({formatInrLakhCrore(company.annual_turnover_fy3_inr)})
                  </span>
                  <input
                    type="text"
                    value={turnoverFy3}
                    onChange={(e) => setTurnoverFy3(e.target.value)}
                    placeholder="Optional"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>

                <div className="col-span-full flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={turnoverVerified}
                      onChange={(e) => setTurnoverVerified(e.target.checked)}
                    />
                    <span>CA Audited Turnover Certificate Verified</span>
                  </label>
                  <Button size="sm" type="submit" disabled={busy || needsPhase2Sql}>
                    {busy ? "Saving..." : "Save Company Compliance"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* 10 Compliance Certificates Grid */}
          <Card>
            <CardHeader className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle>
                  Compliance Certificates ({verifiedCount}/{certificates.length} Verified)
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-sm">
                    <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <input
                      type="text"
                      value={certSearch}
                      onChange={(e) => setCertSearch(e.target.value)}
                      placeholder="Filter certificate, BIS, ISO..."
                      className="bg-transparent text-xs focus:outline-none"
                    />
                  </div>
                  <select
                    aria-label="Filter certificate status"
                    value={certStatusFilter}
                    onChange={(e) =>
                      setCertStatusFilter(
                        e.target.value as "ALL" | "VERIFIED" | "UNVERIFIED" | "EXPIRING"
                      )
                    }
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="VERIFIED">Verified Only</option>
                    <option value="UNVERIFIED">Unverified / Pending</option>
                    <option value="EXPIRING">Expiring &lt;60d / Expired</option>
                  </select>
                  <div className="flex items-center gap-2 pl-1">
                    <div className="h-2 w-28 overflow-hidden rounded-full bg-[var(--bg-muted)]">
                      <div
                        className="h-full rounded-full bg-[var(--status-go)] transition-all duration-500"
                        style={{
                          width: `${
                            certificates.length > 0
                              ? Math.round((verifiedCount / certificates.length) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <span className="tabular-nums font-mono text-xs font-semibold text-[var(--text-secondary)]">
                      {certificates.length > 0
                        ? Math.round((verifiedCount / certificates.length) * 100)
                        : 0}
                      %
                    </span>
                  </div>
                </div>
              </div>
              <SavedViewsBar
                screenKey="vault_certificates"
                currentFilter={{ certSearch, certStatusFilter }}
                onApplyFilter={(f) => {
                  setCertSearch(typeof f.certSearch === "string" ? f.certSearch : "");
                  setCertStatusFilter(
                    f.certStatusFilter === "VERIFIED" ||
                      f.certStatusFilter === "UNVERIFIED" ||
                      f.certStatusFilter === "EXPIRING"
                      ? f.certStatusFilter
                      : "ALL"
                  );
                }}
              />
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2">
              {filteredCertificates.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--text-secondary)] md:col-span-2">
                  No certificates match the active filter.
                </p>
              ) : null}
              {filteredCertificates.map(({ cert, eval: ev }) => (
                <div
                  key={cert.cert_code}
                  className={`flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] border-l-4 bg-[var(--bg-canvas)] p-4 transition-all duration-150 hover:shadow-[var(--shadow-card)] ${
                    ev.effectiveStatus === "VERIFIED"
                      ? ev.warningLevel === "expiring_30d" || ev.warningLevel === "expiring_60d"
                        ? "border-l-[var(--brand-gold)]"
                        : "border-l-[var(--status-go)]"
                      : ev.effectiveStatus === "EXPIRED"
                      ? "border-l-[var(--status-nogo)]"
                      : "border-l-[var(--status-fix)]"
                  }`}
                >
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{cert.cert_name}</span>
                      <Badge
                        variant={
                          ev.effectiveStatus === "VERIFIED"
                            ? ev.warningLevel === "expiring_30d" || ev.warningLevel === "expiring_60d"
                              ? "gold"
                              : "go"
                            : ev.effectiveStatus === "EXPIRED"
                            ? "nogo"
                            : "fix"
                        }
                      >
                        {ev.effectiveStatus === "VERIFIED" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        <span>
                          {ev.effectiveStatus} → {ev.eligibilityOutcome}
                        </span>
                      </Badge>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">{ev.message}</p>
                    {cert.certificate_number && (
                      <p className="font-mono text-xs">
                        No: <strong>{cert.certificate_number}</strong> • Expires:{" "}
                        <strong>
                          {cert.expires_at ? formatIstDateOnly(cert.expires_at) : "—"}
                        </strong>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                    <span className="truncate text-[11px] text-[var(--text-secondary)]">
                      {cert.document_file_name ?? "No file uploaded yet"}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {cert.document_storage_path && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const res = await fetch(
                              `/api/storage/signed-url?bucket=compliance-vault&path=${encodeURIComponent(
                                cert.document_storage_path!
                              )}`
                            );
                            const json = (await res.json().catch(() => ({}))) as {
                              signedUrl?: string;
                              error?: string;
                            };
                            if (res.ok && json.signedUrl) {
                              window.open(json.signedUrl, "_blank", "noopener,noreferrer");
                            } else {
                              setBanner({
                                tone: "nogo",
                                text: json.error ?? "Unable to generate download link.",
                              });
                            }
                          }}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>View PDF</span>
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={needsPhase2Sql}
                        onClick={() => {
                          setVerifyingCert(cert);
                          setCertNumber(cert.certificate_number ?? "");
                          setCertIssuer(cert.issuing_body ?? "");
                          setCertExpiry(
                            cert.expires_at ? cert.expires_at.slice(0, 10) : ""
                          );
                          setCertFile(null);
                        }}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{ev.effectiveStatus === "VERIFIED" ? "Renew / Update" : "Upload & Verify"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Upload & Verify Certificate Modal */}
          {verifyingCert && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
            >
              <Card className="w-full max-w-md">
                <CardHeader>
                  <CardTitle>Verify: {verifyingCert.cert_name}</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleVerifyCertSubmit} className="flex flex-col gap-3">
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Certificate PDF or Scan (Required)</span>
                      <input
                        type="file"
                        required
                        accept=".pdf,image/*"
                        onChange={(e) => setCertFile(e.target.files?.[0] ?? null)}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Certificate Number (Required)</span>
                      <input
                        type="text"
                        required
                        value={certNumber}
                        onChange={(e) => setCertNumber(e.target.value)}
                        placeholder="Enter exact number printed on certificate"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Issuing Body</span>
                      <input
                        type="text"
                        value={certIssuer}
                        onChange={(e) => setCertIssuer(e.target.value)}
                        placeholder="e.g. BIS / TUV / BSI"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Expiry Date (Required)</span>
                      <input
                        type="date"
                        required
                        value={certExpiry}
                        onChange={(e) => setCertExpiry(e.target.value)}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setVerifyingCert(null)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={busy}>
                        {busy ? "Uploading..." : "Save & Mark Verified"}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      ) : (
        /* Product Catalogue Tab */
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {families.map((fam) => (
                <Button
                  key={fam}
                  size="sm"
                  variant={familyFilter === fam ? "primary" : "secondary"}
                  onClick={() => setFamilyFilter(fam)}
                >
                  {fam}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-sm">
                <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Search model, CPU, form factor..."
                  className="bg-transparent text-xs focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter Make in India status"
                value={miiFilter}
                onChange={(e) =>
                  setMiiFilter(e.target.value as "ALL" | "MII_ONLY" | "NON_MII")
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All MII Statuses</option>
                <option value="MII_ONLY">Make in India Claimed</option>
                <option value="NON_MII">Non-MII (e.g. YT100)</option>
              </select>
            </div>
          </div>

          <SavedViewsBar
            screenKey="vault_catalogue"
            currentFilter={{ familyFilter, productSearch, miiFilter }}
            onApplyFilter={(f) => {
              setFamilyFilter(typeof f.familyFilter === "string" ? f.familyFilter : "All");
              setProductSearch(typeof f.productSearch === "string" ? f.productSearch : "");
              setMiiFilter(
                f.miiFilter === "MII_ONLY" || f.miiFilter === "NON_MII" ? f.miiFilter : "ALL"
              );
            }}
          />

          {filteredProducts.length === 0 && (
            <p className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-secondary)]">
              No YURAPC models match the active search/filter.
            </p>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {filteredProducts.map((prod) => (
              <Card
                key={prod.model_code}
                className="hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)]"
              >
                <CardContent className="flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-sm font-bold text-[var(--brand-blue)]">
                        {prod.model_code}
                      </p>
                      <p className="text-xs font-semibold">
                        {prod.family_name} • {prod.form_factor ?? "Standard"}{" "}
                        {prod.cpu_platform ? `(${prod.cpu_platform})` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant={prod.make_in_india_claimed ? "go" : "nogo"}>
                        <span>
                          {prod.make_in_india_claimed
                            ? "Make in India: Claimed"
                            : "Make in India: No"}
                        </span>
                      </Badge>
                      <Badge variant={prod.spec_status === "VERIFIED" ? "go" : "fix"}>
                        <FileCheck2 className="h-3 w-3" />
                        <span>Specs: {prod.spec_status}</span>
                      </Badge>
                    </div>
                  </div>

                  <p className="text-xs text-[var(--text-secondary)]">
                    {String(prod.specs_json?.notes ?? "Confirm specs from datasheet.")}
                  </p>

                  {Boolean(prod.specs_json?.cpu || prod.specs_json?.ram || prod.specs_json?.storage) && (
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {Boolean(prod.specs_json?.cpu) && (
                        <Badge variant="neutral">
                          <span>CPU: {String(prod.specs_json?.cpu)}</span>
                        </Badge>
                      )}
                      {Boolean(prod.specs_json?.ram) && (
                        <Badge variant="neutral">
                          <span>RAM: {String(prod.specs_json?.ram)}</span>
                        </Badge>
                      )}
                      {Boolean(prod.specs_json?.storage) && (
                        <Badge variant="neutral">
                          <span>Storage: {String(prod.specs_json?.storage)}</span>
                        </Badge>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-xs">
                    <span>
                      Local Content:{" "}
                      <strong>
                        {prod.local_content_percent !== null
                          ? `${prod.local_content_percent}% (${
                              prod.local_content_verified ? "Verified" : "Unverified"
                            })`
                          : "Unverified (FIX for MII tenders)"}
                      </strong>
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={needsPhase2Sql}
                      onClick={() => startEditingProduct(prod)}
                    >
                      Edit Specs
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {editingProduct && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
            >
              <Card className="w-full max-w-lg">
                <CardHeader>
                  <CardTitle>Edit Specs: {editingProduct.model_code}</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveProduct} className="grid gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Supported CPUs</span>
                      <input
                        type="text"
                        value={prodCpu}
                        onChange={(e) => setProdCpu(e.target.value)}
                        placeholder="e.g. Intel Core i5 / i7 13th-14th Gen"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">RAM Support</span>
                      <input
                        type="text"
                        value={prodRam}
                        onChange={(e) => setProdRam(e.target.value)}
                        placeholder="e.g. Up to 64 GB DDR4/DDR5"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Storage Options</span>
                      <input
                        type="text"
                        value={prodStorage}
                        onChange={(e) => setProdStorage(e.target.value)}
                        placeholder="e.g. NVMe SSD + HDD"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Local Content % (MII)</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={prodLocalPct}
                        onChange={(e) => setProdLocalPct(e.target.value)}
                        placeholder="e.g. 52"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="col-span-full flex flex-col gap-1 text-xs">
                      <span className="font-semibold">Datasheet Notes / Ports / Display</span>
                      <textarea
                        rows={2}
                        value={prodNotes}
                        onChange={(e) => setProdNotes(e.target.value)}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={prodLocalVerified}
                        onChange={(e) => setProdLocalVerified(e.target.checked)}
                      />
                      <span>Local Content % Verified</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <span className="font-semibold">Spec Status:</span>
                      <select
                        value={prodSpecStatus}
                        onChange={(e) =>
                          setProdSpecStatus(e.target.value as "DRAFT" | "VERIFIED")
                        }
                        className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs"
                      >
                        <option value="DRAFT">DRAFT</option>
                        <option value="VERIFIED">VERIFIED</option>
                      </select>
                    </label>
                    <div className="col-span-full flex justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingProduct(null)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={busy}>
                        {busy ? "Saving..." : "Save Product Specs"}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
