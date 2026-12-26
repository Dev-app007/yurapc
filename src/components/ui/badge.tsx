import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight whitespace-nowrap transition-colors duration-150",
  {
    variants: {
      variant: {
        neutral:
          "border-[var(--border-subtle)] bg-[var(--bg-muted)] text-[var(--text-secondary)]",
        brand:
          "border-[var(--brand-blue)]/25 bg-[var(--brand-blue)]/10 text-[var(--brand-blue)]",
        go: "border-[var(--status-go)]/25 bg-[var(--status-go-bg)] text-[var(--status-go)]",
        fix: "border-[var(--status-fix)]/30 bg-[var(--status-fix-bg)] text-[var(--status-fix)]",
        nogo: "border-[var(--status-nogo)]/30 bg-[var(--status-nogo-bg)] text-[var(--status-nogo)]",
        gold: "border-[var(--brand-gold)]/30 bg-[var(--brand-gold-bg)] text-[var(--brand-gold)]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

/** Status badge built to always pair icons and text for WCAG AA accessibility. */
export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
