import * as React from "react";
import { cn } from "@/lib/utils";

interface WorkspaceHeroProps {
  title: string;
  accentTitle?: string;
  subtitle: React.ReactNode;
  eyebrow?: string;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Unified executive glass-surface header card shared across BidCommand workspaces.
 */
export function WorkspaceHero({
  title,
  accentTitle,
  subtitle,
  eyebrow,
  actions,
  className,
}: WorkspaceHeroProps) {
  return (
    <div
      className={cn(
        "relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-br from-[var(--bg-surface)] via-[var(--bg-surface)] to-[var(--brand-blue)]/[0.06] px-5 py-4.5 shadow-[var(--shadow-card)] dark:border-white/[0.08] sm:flex-row sm:items-center",
        className
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-radial from-[var(--brand-blue)]/15 via-transparent to-transparent blur-xl"
      />
      <div className="relative z-10 min-w-0">
        {eyebrow && (
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--brand-blue)]">
            {eyebrow}
          </p>
        )}
        <h1 className="text-reveal text-xl font-extrabold tracking-tight sm:text-2xl">
          <span>{title}</span>
          {accentTitle && (
            <>
              {" "}
              <span className="text-gradient-brand">{accentTitle}</span>
            </>
          )}
        </h1>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
          {subtitle}
        </p>
      </div>
      {actions && (
        <div className="relative z-10 flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
