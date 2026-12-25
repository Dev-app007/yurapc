"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Save,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DEFAULT_ELIGIBILITY_RULES, type EligibilityRuleRecord } from "@/lib/qualification";
import { ALL_INTERNAL_ROLES } from "@/lib/roles";

export function RulesWorkspace() {
  const { role } = useBidCommandShell();
  const isInternal = ALL_INTERNAL_ROLES.includes(role);
  const canEditRules = role === "admin" || role === "bid_manager" || role === "leadership";

  const [rules, setRules] = useState<EligibilityRuleRecord[]>(DEFAULT_ELIGIBILITY_RULES);
  const [needsPhase2Sql, setNeedsPhase2Sql] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [draftConfigs, setDraftConfigs] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const loadRules = useCallback(async () => {
    const res = await fetch("/api/eligibility-rules");
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) return;
    setNeedsPhase2Sql(Boolean(json.needsPhase2Sql));
    const list = (json.rules ?? DEFAULT_ELIGIBILITY_RULES) as EligibilityRuleRecord[];
    setRules(list);
    const nextDrafts: Record<string, string> = {};
    for (const r of list) {
      nextDrafts[r.rule_key] = JSON.stringify(r.rule_config ?? {}, null, 2);
    }
    setDraftConfigs(nextDrafts);
  }, []);

  useEffect(() => {
    if (!isInternal) return;
    let cancelled = false;
    fetch("/api/eligibility-rules")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setNeedsPhase2Sql(Boolean(json.needsPhase2Sql));
        const list = (json.rules ?? DEFAULT_ELIGIBILITY_RULES) as EligibilityRuleRecord[];
        setRules(list);
        const nextDrafts: Record<string, string> = {};
        for (const r of list) {
          nextDrafts[r.rule_key] = JSON.stringify(r.rule_config ?? {}, null, 2);
        }
        setDraftConfigs(nextDrafts);
      })
      .catch(() => {
        // Fallback to defaults
      });
    return () => {
      cancelled = true;
    };
  }, [isInternal]);

  const handleSaveRule = async (
    rule: EligibilityRuleRecord,
    overrides?: { isActive?: boolean; description?: string }
  ) => {
    if (!canEditRules) {
      setErrorBanner(`Role "${role}" is view-only here. Only Admin, Bid Manager, or Leadership can edit rules.`);
      return;
    }

    let parsedConfig: Record<string, unknown> = rule.rule_config;
    const draftJson = draftConfigs[rule.rule_key];
    if (draftJson) {
      try {
        parsedConfig = JSON.parse(draftJson) as Record<string, unknown>;
      } catch {
        setErrorBanner(`Rule "${rule.rule_name}" settings JSON is invalid.`);
        return;
      }
    }

    setErrorBanner(null);
    setStatusMessage(null);
    setSavingKey(rule.rule_key);

    const res = await fetch("/api/eligibility-rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ruleKey: rule.rule_key,
        description: overrides?.description ?? rule.description,
        isActive: overrides?.isActive ?? rule.is_active,
        ruleConfig: parsedConfig,
        missingDataOutcome: "FIX",
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSavingKey(null);
    if (!res.ok) {
      setErrorBanner(json.error ?? "Failed to save rule.");
      return;
    }

    setStatusMessage(`Saved "${rule.rule_name}" (v${json.rule.version_number}). Missing data stays locked to FIX.`);
    loadRules();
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
            Eligibility rules are strictly internal to YURAPC.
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
            Editable Eligibility Rules &amp; Compliance Guardrails
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Plain-English rules deciding every tender&apos;s GO / FIX / NO-GO Matrix.
          </p>
        </div>
        <Badge variant="gold">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Rule #4 Locked: Missing Data = FIX</span>
        </Badge>
      </div>

      {needsPhase2Sql && (
        <div className="rounded-xl border border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] px-4 py-3 text-sm">
          Showing default 9 rules in preview mode. Run{" "}
          <code>supabase/migrations/202612250002_phase2_qualify.sql</code> &amp;{" "}
          <code>supabase/seed_phase2_catalogue.sql</code> in Supabase SQL Editor to save rule edits permanently.
        </div>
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

      <div className="grid gap-4 md:grid-cols-2">
        {rules.map((rule) => (
          <Card key={rule.rule_key}>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Scale className="h-4 w-4 text-[var(--brand-blue)]" />
                  <span>{rule.rule_name}</span>
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  <Badge variant="brand">
                    <span>v{rule.version_number}</span>
                  </Badge>
                  <Badge variant="fix">
                    <Lock className="h-3 w-3" />
                    <span>Missing → {rule.missing_data_outcome}</span>
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-xs text-[var(--text-secondary)]">{rule.description}</p>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-[var(--text-secondary)]">
                  Rule Thresholds / Parameters (JSON)
                </label>
                <textarea
                  rows={3}
                  disabled={!canEditRules}
                  value={draftConfigs[rule.rule_key] ?? JSON.stringify(rule.rule_config, null, 2)}
                  onChange={(e) =>
                    setDraftConfigs((prev) => ({ ...prev, [rule.rule_key]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant={rule.is_active ? "go" : "neutral"}>
                  {rule.is_active ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      <span>Active</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3 w-3" />
                      <span>Paused</span>
                    </>
                  )}
                </Badge>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canEditRules || savingKey === rule.rule_key}
                    onClick={() => handleSaveRule(rule, { isActive: !rule.is_active })}
                  >
                    <span>{rule.is_active ? "Pause Rule" : "Activate Rule"}</span>
                  </Button>
                  <Button
                    size="sm"
                    disabled={!canEditRules || savingKey === rule.rule_key}
                    onClick={() => handleSaveRule(rule)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingKey === rule.rule_key ? "Saving..." : "Save v" + (rule.version_number + 1)}</span>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Disqualification &amp; Rejection Library (Phase 4 Link)
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--text-secondary)]">
          When published bid rejection reasons are imported in Phase 4, BidCommand will propose updates
          to the eligibility rules above—and <strong>never auto-apply any rule change without human sign-off</strong>.
        </CardContent>
      </Card>
    </div>
  );
}
