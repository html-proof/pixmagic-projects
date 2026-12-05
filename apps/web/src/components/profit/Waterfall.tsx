"use client";
import { ChartBarStacked } from "lucide-react";
import type { ProfitLoss } from "@app/shared/profit";
import { fmtMoney } from "@/lib/api";
import { whyNoProfit } from "./Overview";
import { MISSING, PlCard } from "./PlKit";

// ---------------------------------------------------------------------------
// The profit waterfall (Profit Analysis): from the price of what was sold to the net profit, each
// step a floating bar that starts where the one before ended. Every figure is the statement's
// (@app/shared/profit); the steps stop, with the reason, at the first figure that isn't known.
// ---------------------------------------------------------------------------

interface Step {
  key: string;
  label: string;
  /** A change (+/−) or, with `total`, where the running figure stands. */
  amount: number | null;
  total?: boolean;
  note?: string;
}

const c = (n: number) => Math.round(n * 100);

/** The waterfall's steps, in order: each total is the steps before it added up. */
export function waterfallSteps(t: ProfitLoss): Step[] {
  const off = (n: number | null) => (n === null ? null : -n);
  const discountsAndReturns = t.grossSales === null || t.netSales === null ? null : (c(t.grossSales) - c(t.netSales)) / 100;
  const productCosts = t.grossGaps.length ? null : t.productCosts;
  const steps: Step[] = [
    { key: "gross", label: "Full-price sales", amount: t.grossSales, total: true, note: "Before any discount" },
    { key: "discounts", label: "Discounts & returns", amount: off(discountsAndReturns) },
    { key: "net", label: "Sales after discounts", amount: t.netSales, total: true },
    { key: "shipping", label: "Shipping & fees charged", amount: t.shippingAndFees },
    { key: "revenue", label: "Revenue (before tax)", amount: t.revenue, total: true, note: "Without the tax you collected: that goes to the government" },
    { key: "products", label: "Product costs", amount: off(productCosts) },
    { key: "advertising", label: "Advertising", amount: off(t.advertising) },
    { key: "variable", label: "Other variable costs", amount: off(t.yours.bySection.variable), note: "Shipping, packaging, payment fees…" },
    { key: "contribution", label: "Left for fixed costs", amount: t.contributionMargin, total: true, note: "After the costs of selling" },
    { key: "fixed", label: "Fixed costs", amount: off(t.fixedCosts) },
    { key: "operating", label: "Profit before interest & tax", amount: t.operatingProfit, total: true },
    { key: "below", label: "Interest, tax & other", amount: off(t.belowOperating) },
    { key: "net_profit", label: "Profit (what you kept)", amount: t.netProfit, total: true },
  ];
  // Returns and shipping a member isn't shown still sit inside the totals; a step of 0 says nothing.
  return steps.filter((s) => s.total || s.amount === null || c(s.amount) !== 0);
}

export function WaterfallCard({ t, currency }: { t: ProfitLoss; currency: string }) {
  const steps = waterfallSteps(t);
  // Each bar's start and end, up to the first figure that isn't known.
  const bars: Array<Step & { from: number; to: number }> = [];
  let at = 0;
  for (const s of steps) {
    if (s.amount === null) break;
    const from = s.total ? 0 : at;
    const to = s.total ? s.amount : at + s.amount;
    bars.push({ ...s, from, to });
    at = to;
  }
  const missing = steps.slice(bars.length);
  const values = bars.flatMap((b) => [b.from, b.to]);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const pos = (n: number) => ((n - lo) / span) * 100;
  const why = whyNoProfit(t);
  return (
    <PlCard id="pl-waterfall" icon={<ChartBarStacked className="h-5 w-5" />} tone="var(--viz-cat-1)" title="From Sales to Profit" sub="How your sales turn into profit: each bar starts where the one before ends.">
      {bars.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-10 text-center text-sm text-muted">Nothing to draw yet: these dates&apos; sales aren&apos;t imported.</p>
      ) : (
        <ol className="space-y-1.5" data-testid="pl-waterfall-steps">
          {bars.map((b) => {
            const left = pos(Math.min(b.from, b.to));
            const width = Math.max(pos(Math.max(b.from, b.to)) - left, 0.6);
            const color = b.total ? (b.amount! < 0 ? "var(--danger)" : b.key === "net_profit" || b.key === "operating" ? "var(--good)" : "var(--viz-cat-1)") : b.amount! < 0 ? "var(--rose)" : "var(--good)";
            return (
              <li key={b.key} className="grid grid-cols-[minmax(7.5rem,11rem)_1fr_auto] items-center gap-3 text-sm" data-testid={`pl-waterfall-${b.key}`}>
                <span className={`min-w-0 ${b.total ? "font-semibold" : "text-muted"}`}>
                  <span className="block truncate" title={b.label}>
                    {b.label}
                  </span>
                  {b.note && <span className="hidden truncate text-xs font-normal text-muted sm:block">{b.note}</span>}
                </span>
                <span aria-hidden className="relative h-6 rounded bg-home-soft/60">
                  {lo < 0 && <span className="absolute inset-y-0 w-px bg-border" style={{ left: `${pos(0)}%` }} />}
                  <span className="absolute inset-y-1 rounded-sm" style={{ left: `${left}%`, width: `${width}%`, background: color, opacity: b.total ? 0.95 : 0.75 }} />
                </span>
                <span className={`text-right whitespace-nowrap tabular-nums ${b.total ? "font-semibold" : ""} ${b.total && b.amount! < 0 ? "text-danger" : ""}`}>
                  {!b.total && b.amount! > 0 ? "+" : ""}
                  {fmtMoney(b.amount!, currency)}
                </span>
              </li>
            );
          })}
          {missing.map((s) => (
            <li key={s.key} className="grid grid-cols-[minmax(7.5rem,11rem)_1fr_auto] items-center gap-3 text-sm text-muted">
              <span className={`truncate ${s.total ? "font-semibold" : ""}`}>{s.label}</span>
              <span aria-hidden className="h-6 rounded border border-dashed border-border" />
              <span className="text-xs font-medium text-warn">{MISSING}</span>
            </li>
          ))}
        </ol>
      )}
      {missing.length > 0 && why && <p className="mt-3 text-xs text-muted">{why}</p>}
    </PlCard>
  );
}
