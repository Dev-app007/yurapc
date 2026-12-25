"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Lock,
  Mail,
  Radio,
  ShieldAlert,
  Upload,
} from "lucide-react";
import { parseAlertEmail, parseTenderCsv } from "@/lib/ingestion";
import { formatInrLakhCrore, formatIstDateTime } from "@/lib/formatters";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type IntakeTab = "csv" | "email" | "pdf" | "feed";

interface LiveTenderRow {
  id: number;
  portal_name: string;
  bid_number: string;
  title: string;
  buyer_name: string;
  state_code: string | null;
  category: string | null;
  estimated_value_inr: number | null;
  closing_at: string;
  stage: string;
  is_sample_data: boolean;
  created_at: string;
}

interface LiveIntakeRunRow {
  id: number;
  started_at: string;
  status: string;
  received_count: number;
  matched_count: number;
  duplicate_count: number;
  ignored_count: number;
  failed_count: number;
  tender_sources?: { source_key: string; display_name: string } | null;
}

const SAMPLE_CSV_WITH_DUPLICATE = [
  "portal_name,bid_number,title,buyer_name,state,category,estimated_value,emd_amount,closing_date,is_sample",
  'Sample GeM,SAMPLE-GEM-2026-001,"[SAMPLE DATA] Supply of 80 YD100 Desktops (Tower)",Maharashtra Higher Education Dept,MH,Desktop Computers,48.50 L,97000,30-12-2026 17:00,true',
  'Sample CPPP,SAMPLE-CPPP-2026-014,"[SAMPLE DATA] YW100 Workstations for Engineering Lab",Sample PSU R&D Centre,KA,Workstations,1.65 Cr,330000,04-01-2027 15:00,true',
  'Sample GeM,SAMPLE-GEM-2026-001,"[SAMPLE DATA] Duplicate Row Should Be Blocked",Maharashtra Higher Education Dept,MH,Desktop Computers,48.50 L,97000,30-12-2026 17:00,true',
].join("\n");

const SAMPLE_EMAIL_SUBJECT = "[SAMPLE DATA] Tender Alert: GeM Bid SAMPLE-EMAIL-2026-088";
const SAMPLE_EMAIL_BODY = `Portal: Sample GeM
Bid Number: SAMPLE-EMAIL-2026-088
Title: [SAMPLE DATA] Supply of 60 YA100 All-in-One PCs for District Courts
Buyer: Sample State Judicial Academy
State: MH
Category: All-in-One PC
Estimated Value: 42.00 L
EMD: 84,000
Closing Date: 05-01-2027 17:30`;

export function IntakeCenter() {
  const { role, liveUser } = useBidCommandShell();
  const [activeTab, setActiveTab] = useState<IntakeTab>("csv");

  const [csvText, setCsvText] = useState(SAMPLE_CSV_WITH_DUPLICATE);
  const [emailSubject, setEmailSubject] = useState(SAMPLE_EMAIL_SUBJECT);
  const [emailBody, setEmailBody] = useState(SAMPLE_EMAIL_BODY);
  const [emailBidOverride, setEmailBidOverride] = useState("");
  const [emailClosingOverride, setEmailClosingOverride] = useState("");

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfPortal, setPdfPortal] = useState("Sample GeM");
  const [pdfBidNo, setPdfBidNo] = useState("SAMPLE-PDF-2026-051");
  const [pdfTitle, setPdfTitle] = useState("[SAMPLE DATA] Supply of YM100 24-inch Monitors");
  const [pdfBuyer, setPdfBuyer] = useState("Sample Municipal Corporation");
  const [pdfState, setPdfState] = useState("MH");
  const [pdfValue, setPdfValue] = useState("18.50 L");
  const [pdfClosing, setPdfClosing] = useState("2027-01-08 17:00");

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "go" | "fix" | "nogo";
    title: string;
    details: string[];
  } | null>(null);

  const [tenders, setTenders] = useState<LiveTenderRow[]>([]);
  const [intakeRuns, setIntakeRuns] = useState<LiveIntakeRunRow[]>([]);

  const loadLiveTenders = useCallback(() => {
    if (!liveUser) return;
    fetch("/api/tenders")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setTenders(data.tenders ?? []);
        setIntakeRuns(data.intakeRuns ?? []);
      })
      .catch(() => {
        // Silent fallback
      });
  }, [liveUser]);

  useEffect(() => {
    loadLiveTenders();
  }, [loadLiveTenders]);

  const csvPreview = useMemo(() => parseTenderCsv(csvText), [csvText]);
  const emailPreview = useMemo(
    () => parseAlertEmail(emailSubject, emailBody),
    [emailSubject, emailBody]
  );

  if (role === "si_partner") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <Badge variant="nogo">
            <Lock className="h-3.5 w-3.5" />
            <span>SI Partner Isolation Active</span>
          </Badge>
          <p className="text-sm text-[var(--text-secondary)]">
            Tender intake tools are available only to YURAPC internal staff.
          </p>
        </CardContent>
      </Card>
    );
  }

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  };

  const runCsvImport = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvText }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "CSV import blocked",
        details: (data.rowErrors ?? []).map(
          (err: { rowNumber: number; reason: string }) => `Row ${err.rowNumber}: ${err.reason}`
        ),
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `CSV Imported: ${data.insertedCount} added, ${data.duplicateCount} duplicate(s) blocked`,
      details: (data.duplicatesSkipped ?? []).map(
        (d: { reason: string }) => d.reason
      ),
    });
    loadLiveTenders();
  };

  const runEmailImport = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: emailSubject,
        body: emailBody,
        overrideBidNumber: emailBidOverride || undefined,
        overrideClosingIst: emailClosingOverride || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Email alert import blocked",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: data.duplicateCount > 0 ? "fix" : "go",
      title:
        data.duplicateCount > 0
          ? "Duplicate blocked: this Portal + Bid Number already exists"
          : `Alert Email Imported (${data.insertedCount} new tender added)`,
      details: (data.duplicatesSkipped ?? []).map((d: { reason: string }) => d.reason),
    });
    loadLiveTenders();
  };

  const runPdfImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfFile) {
      setFeedback({
        tone: "nogo",
        title: "Please pick a PDF file from your Mac first.",
        details: [],
      });
      return;
    }
    setBusy(true);
    setFeedback(null);

    const formData = new FormData();
    formData.append("file", pdfFile);
    formData.append("portalName", pdfPortal);
    formData.append("bidNumber", pdfBidNo);
    formData.append("title", pdfTitle);
    formData.append("buyerName", pdfBuyer);
    formData.append("stateCode", pdfState);
    formData.append("estimatedValue", pdfValue);
    formData.append("closingAt", pdfClosing);

    const res = await fetch("/api/intake/pdf", {
      method: "POST",
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "PDF upload failed",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `PDF saved to Private Storage & linked (${data.insertedCount} new, ${data.duplicateCount} already existed)`,
      details: [],
    });
    loadLiveTenders();
  };

  const runFeedSync = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await fetch("/api/intake/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dryRunSample: true }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        tone: "nogo",
        title: data.error ?? "Licensed feed blocked",
        details: [],
      });
      return;
    }

    setFeedback({
      tone: "go",
      title: `Licensed Feed Dry-Run: ${data.insertedCount} new, ${data.duplicateCount} duplicate(s) skipped`,
      details: (data.duplicatesSkipped ?? []).map((d: { reason: string }) => d.reason),
    });
    loadLiveTenders();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">
            Tender Intake Center &amp; Duplicate Blocker
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Import tenders via CSV, PDF, forwarded alert emails, or a licensed feed. Duplicates are
            automatically blocked by <strong>Portal + Bid Number</strong>.
          </p>
        </div>
        <Badge variant="gold">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>Phase 1 • Step 1.2 Live</span>
        </Badge>
      </div>

      {!liveUser && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] px-4 py-3 text-sm">
          <span>
            You can preview CSV &amp; email parsing right here, and{" "}
            <strong>sign in as demo5@arthafinai.com</strong> to save imports directly into your
            Mumbai Supabase database.
          </span>
          <Link href="/login">
            <Button size="sm">Sign In at /login</Button>
          </Link>
        </div>
      )}

      {feedback && (
        <div
          role="alert"
          className={`flex flex-col gap-1 rounded-xl border px-4 py-3 text-sm ${
            feedback.tone === "go"
              ? "border-[var(--status-go)]/40 bg-[var(--status-go-bg)] text-[var(--status-go)]"
              : feedback.tone === "fix"
              ? "border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] text-[var(--status-fix)]"
              : "border-[var(--status-nogo)]/40 bg-[var(--status-nogo-bg)] text-[var(--status-nogo)]"
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {feedback.tone === "go" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.title}</span>
          </div>
          {feedback.details.map((line, i) => (
            <p key={i} className="pl-6 text-xs">
              • {line}
            </p>
          ))}
        </div>
      )}

      {/* Source Tabs */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={activeTab === "csv" ? "primary" : "secondary"}
            onClick={() => setActiveTab("csv")}
          >
            <FileSpreadsheet className="h-4 w-4" />
            CSV Spreadsheet
          </Button>
          <Button
            size="sm"
            variant={activeTab === "email" ? "primary" : "secondary"}
            onClick={() => setActiveTab("email")}
          >
            <Mail className="h-4 w-4" />
            Forwarded Alert Email
          </Button>
          <Button
            size="sm"
            variant={activeTab === "pdf" ? "primary" : "secondary"}
            onClick={() => setActiveTab("pdf")}
          >
            <FileText className="h-4 w-4" />
            PDF Upload
          </Button>
          <Button
            size="sm"
            variant={activeTab === "feed" ? "primary" : "secondary"}
            onClick={() => setActiveTab("feed")}
          >
            <Radio className="h-4 w-4" />
            Licensed Feed Adapter
          </Button>
        </CardHeader>

        <CardContent>
          {activeTab === "csv" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-muted)]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Choose .csv file from Mac</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvFileUpload}
                    className="hidden"
                  />
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCsvText(SAMPLE_CSV_WITH_DUPLICATE)}
                >
                  Load [SAMPLE DATA] CSV (includes 1 duplicate)
                </Button>
              </div>

              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--bg-muted)]/60 p-3 text-xs">
                <span>
                  Live Preview: <strong>{csvPreview.validRows.length}</strong> valid row(s),{" "}
                  <strong>{csvPreview.errors.length}</strong> row error(s).
                </span>
                <Button size="sm" disabled={busy || !liveUser} onClick={runCsvImport}>
                  {busy ? "Importing..." : "Import CSV to Supabase"}
                </Button>
              </div>
            </div>
          )}

          {activeTab === "email" && (
            <div className="flex flex-col gap-4">
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEmailSubject(SAMPLE_EMAIL_SUBJECT);
                    setEmailBody(SAMPLE_EMAIL_BODY);
                  }}
                >
                  Load [SAMPLE DATA] Alert Email
                </Button>
              </div>
              <input
                type="text"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Forwarded email subject"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <textarea
                rows={7}
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Paste forwarded tender alert email body..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs"
              />
              <div className="grid gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-semibold text-[var(--brand-blue)]">Auto-Extracted Fields</p>
                  <p className="mt-1">Portal: <strong>{emailPreview.portalName}</strong></p>
                  <p>Bid No: <strong>{emailPreview.bidNumber || "Not detected"}</strong></p>
                  <p>Value: <strong>{formatInrLakhCrore(emailPreview.estimatedValueInr)}</strong></p>
                  <p>
                    Closes:{" "}
                    <strong>
                      {emailPreview.closingAt
                        ? formatIstDateTime(emailPreview.closingAt)
                        : "Missing"}
                    </strong>
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <input
                    type="text"
                    value={emailBidOverride}
                    onChange={(e) => setEmailBidOverride(e.target.value)}
                    placeholder="Override Bid Number (if not auto-detected)"
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={emailClosingOverride}
                    onChange={(e) => setEmailClosingOverride(e.target.value)}
                    placeholder="Override IST Closing (e.g. 05-01-2027 17:30)"
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  />
                  <Button size="sm" disabled={busy || !liveUser} onClick={runEmailImport}>
                    {busy ? "Importing..." : "Import Alert Email"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "pdf" && (
            <form onSubmit={runPdfImport} className="grid gap-3 sm:grid-cols-2">
              <label className="col-span-full flex flex-col gap-1 text-xs">
                <span className="font-semibold">Attach Bid PDF (saved to Private Storage)</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-xs"
                />
              </label>
              <input
                type="text"
                required
                value={pdfPortal}
                onChange={(e) => setPdfPortal(e.target.value)}
                placeholder="Portal (e.g. GeM, CPPP)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfBidNo}
                onChange={(e) => setPdfBidNo(e.target.value)}
                placeholder="Bid Number"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfTitle}
                onChange={(e) => setPdfTitle(e.target.value)}
                placeholder="Tender Title"
                className="col-span-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfBuyer}
                onChange={(e) => setPdfBuyer(e.target.value)}
                placeholder="Buyer / Organization"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={pdfState}
                onChange={(e) => setPdfState(e.target.value)}
                placeholder="State (e.g. MH)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={pdfValue}
                onChange={(e) => setPdfValue(e.target.value)}
                placeholder="Estimated Value (e.g. 18.50 L)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                value={pdfClosing}
                onChange={(e) => setPdfClosing(e.target.value)}
                placeholder="Closing Date IST (YYYY-MM-DD HH:mm)"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <div className="col-span-full flex justify-end">
                <Button type="submit" disabled={busy || !liveUser}>
                  {busy ? "Uploading..." : "Upload PDF & Save Tender"}
                </Button>
              </div>
            </form>
          )}

          {activeTab === "feed" && (
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-[var(--text-secondary)]">
                Commercial tender feeds plug directly into BidCommand&apos;s{" "}
                <code className="font-mono">LicensedFeedAdapter</code> interface. Remember: in{" "}
                <strong>Admin → Approved Tender Sources</strong>,{" "}
                <em>Licensed Tender Feed Connector</em> starts <strong>Disabled</strong> by
                default — testing it while Disabled proves the source lock blocks intake cleanly!
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy || !liveUser} onClick={runFeedSync}>
                  {busy ? "Running..." : "Test Sample Dry-Run Feed"}
                </Button>
                <Link href="/admin">
                  <Button size="sm" variant="secondary">
                    Manage Source Switch in Admin
                  </Button>
                </Link>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Live Imported Tenders Table */}
      <Card>
        <CardHeader>
          <CardTitle>Imported Tenders in Supabase ({tenders.length})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {tenders.length === 0 ? (
            <div className="flex items-center gap-2 p-5 text-sm text-[var(--text-secondary)]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                No tenders in Supabase yet. Sign in at /login and import the sample CSV or Alert
                Email above to test live deduplication!
              </span>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-xs uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2.5">Portal &amp; Bid Number</th>
                  <th className="px-4 py-2.5">Title &amp; Buyer</th>
                  <th className="px-4 py-2.5">Est. Value</th>
                  <th className="px-4 py-2.5">Closing (IST)</th>
                  <th className="px-4 py-2.5">Stage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {tenders.map((t) => (
                  <tr key={t.id} className="hover:bg-[var(--bg-muted)]/40">
                    <td className="px-4 py-2.5 text-xs">
                      <p className="font-semibold">{t.portal_name}</p>
                      <p className="font-mono text-[var(--text-secondary)]">{t.bid_number}</p>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold">{t.title}</span>
                        {t.is_sample_data && <Badge variant="gold">[SAMPLE DATA]</Badge>}
                      </div>
                      <p className="text-[var(--text-secondary)]">
                        {t.buyer_name} {t.state_code ? `• ${t.state_code}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                      {formatInrLakhCrore(t.estimated_value_inr)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                      {formatIstDateTime(t.closing_at)}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant="brand">{t.stage}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Intake Runs Summary */}
      {intakeRuns.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Intake Runs ({intakeRuns.length})</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] uppercase text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-2">When (IST)</th>
                  <th className="px-4 py-2">Source</th>
                  <th className="px-4 py-2">Received</th>
                  <th className="px-4 py-2">Added</th>
                  <th className="px-4 py-2">Duplicates Blocked</th>
                  <th className="px-4 py-2">Ignored</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {intakeRuns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2 font-mono">{formatIstDateTime(r.started_at)}</td>
                    <td className="px-4 py-2 font-semibold">
                      {r.tender_sources?.display_name ?? "Intake"}
                    </td>
                    <td className="px-4 py-2">{r.received_count}</td>
                    <td className="px-4 py-2 font-semibold text-[var(--status-go)]">
                      {r.matched_count}
                    </td>
                    <td className="px-4 py-2 font-semibold text-[var(--status-fix)]">
                      {r.duplicate_count}
                    </td>
                    <td className="px-4 py-2">{r.ignored_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
