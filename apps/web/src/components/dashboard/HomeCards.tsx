"use client";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { TileBars, type TileTrend } from "./TileBars";
import { FitAmount } from "@/components/FitAmount";

// ---------------------------------------------------------------------------
// The top of the dashboard: the headline numbers (refunds on a tile of their own, the owner 2026-12-06), each on a tinted tile with a small bar chart
// of it over the dates picked (TileBars.tsx; the panels under them are HomePanels.tsx). Each opens
// the details behind it, like every card on the page.
// ---------------------------------------------------------------------------

/**
 * One tint per headline number, so the four read apart at a glance (the owner's design): a soft
 * wash of it on the tile, a solid disc for the icon, and the ink of its bars.
 */
const TINT = {
  green: {
    disc: "bg-emerald-600 dark:bg-emerald-500",
    ink: "text-emerald-600 dark:text-emerald-400",
  },
  blue: {
    disc: "bg-sky-600 dark:bg-sky-500",
    ink: "text-sky-600 dark:text-sky-400",
  },
  violet: {
    disc: "bg-violet-600 dark:bg-violet-500",
    ink: "text-violet-600 dark:text-violet-400",
  },
  amber: {
    disc: "bg-orange-500 dark:bg-orange-500",
    ink: "text-orange-600 dark:text-orange-400",
  },
  rose: {
    disc: "bg-rose-600 dark:bg-rose-500",
    ink: "text-rose-600 dark:text-rose-400",
  },
} as const;
export type Tint = keyof typeof TINT;

/** One headline number. Tapping it opens the full details behind it. */
export function KpiCard({
  title,
  value,
  icon: IconCmp,
  tint,
  trend,
  i = 0,
  extra,
  onClick,
}: {
  title: string;
  value: ReactNode;
  icon: LucideIcon;
  tint: Tint;
  /** The figure over the dates picked, for the small bar chart (`tileTrend`). */
  trend?: TileTrend;
  i?: number;
  /** One more line under the figure, such as the store's Custom sales beside Shopify's figure. */
  extra?: ReactNode;
  onClick: () => void;
}) {
  const t = TINT[tint];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`lift animate-rise flex min-w-0 flex-col rounded-lg bg-surface p-4 text-left shadow-[var(--shadow)] sm:p-5`}
      style={{ ["--i" as string]: i }}
      data-testid={`metric-${title}`}
    >
      <span className="flex min-w-0 items-start gap-3">
        <span aria-hidden className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-sm sm:h-11 sm:w-11 ${t.disc}`}>
          <IconCmp className="h-5 w-5" strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-text/80">{title}</span>
          <FitAmount as="span" className="mt-0.5 block text-xl font-bold tracking-tight sm:text-[1.65rem] sm:leading-9">{value}</FitAmount>
        </span>
      </span>
      {trend && <TileBars trend={trend} ink={t.ink} />}
      {extra && <span className="mt-2 block min-w-0 text-xs text-muted">{extra}</span>}
      {/* No aria-label: it would replace the figure; screen readers read the tile, then this. */}
      <span className="sr-only"> – open details</span>
    </button>
  );
}
