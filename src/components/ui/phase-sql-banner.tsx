"use client";

import React from "react";
import Link from "next/link";
import { Database, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PhaseSqlBannerProps {
  phaseLabel: string;
  description: string;
  showAdminAction?: boolean;
  onRefresh?: () => void;
  refreshLabel?: string;
}

/**
 * Shared setup reminder banner shown while Phases 2–4 Postgres tables are still pending,
 * guiding non-technical admins directly to the one-click Copy SQL flow in Admin.
 */
export function PhaseSqlBanner({
  phaseLabel,
  description,
  showAdminAction = true,
  onRefresh,
  refreshLabel = "Refresh",
}: PhaseSqlBannerProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-fix)]/40 bg-[var(--status-fix-bg)] px-4 py-3 text-sm">
      <div className="flex items-start gap-2.5">
        <Database className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-fix)]" />
        <div>
          <span className="font-semibold">{phaseLabel} Database Tables Pending: </span>
          <span>{description}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onRefresh && (
          <Button size="sm" variant="secondary" onClick={onRefresh}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{refreshLabel}</span>
          </Button>
        )}
        {showAdminAction && (
          <Link href="/admin">
            <Button size="sm" variant="primary">
              Go to Admin → Copy Phases 2–4 SQL
            </Button>
          </Link>
        )}
      </div>
    </div>
  );
}
