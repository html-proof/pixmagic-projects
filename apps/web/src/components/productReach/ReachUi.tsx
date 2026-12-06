"use client";
import { Package, TrendingDown, TrendingUp, Minus } from "lucide-react";
import type { ReachTrend } from "@app/shared/productReach";
import { fmtNum, fmtPct } from "@/lib/api";
import type { ReachProduct } from "./useProductReach";

/** A product's picture, or a box when it has none. */
export function Thumb({ p, size = 40 }: { p: Pick<ReachProduct, "imageUrl">; size?: number }) {
  return p.imageUrl ? (
    <img src={p.imageUrl} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" style={{ width: size, height: size }} className="shrink-0 rounded-lg border border-border bg-white object-cover" />
  ) : (
    <span aria-hidden style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-lg border border-border bg-bg text-muted">
      <Package className="h-4 w-4" />
    </span>
  );
}

export const nameOf = (p: Pick<ReachProduct, "title" | "handle">) => p.title ?? p.handle;

/** A count that may not have been recorded for these dates. */
export const num = (n: number | null | undefined) => (n === null || n === undefined ? "Not recorded" : fmtNum(n));
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : fmtPct(n));

/** A small line of a product's viewing visits day by day (gaps where a day wasn't recorded). */
export function Sparkline({ values, label }: { values: Array<number | null>; label: string }) {
  const w = 96;
  const h = 28;
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const step = values.length > 1 ? w / (values.length - 1) : w;
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    const x = i * step;
    const y = h - 2 - (v / max) * (h - 4);
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
    pen = true;
  });
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="text-accent">
      <path d={d.trim()} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const TREND: Record<ReachTrend, { word: string; icon: typeof TrendingUp; tone: string }> = {
  rising: { word: "Growing", icon: TrendingUp, tone: "text-emerald-600 dark:text-emerald-400" },
  falling: { word: "Falling", icon: TrendingDown, tone: "text-rose-600 dark:text-rose-400" },
  steady: { word: "Steady", icon: Minus, tone: "text-muted" },
};

/** Whether interest grew or fell over these dates (reachTrend), as a word with an arrow. */
export function TrendWord({ trend }: { trend: ReachTrend | null }) {
  if (!trend) return <span className="text-xs text-muted">Too few visits</span>;
  const t = TREND[trend];
  const Icon = t.icon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${t.tone}`}>
      <Icon aria-hidden className="h-3.5 w-3.5" />
      {t.word}
    </span>
  );
}
