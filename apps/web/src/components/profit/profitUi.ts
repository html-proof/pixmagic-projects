import { outcomeOf, type ProfitLoss } from "@app/shared/profit";
import type { Tone } from "@/components/dashboard/Primitives";

// ---------------------------------------------------------------------------
// Small pieces the Profit & Loss page's sections share.
// ---------------------------------------------------------------------------

/** An ad platform by name, for its spend's row. */
export const PLATFORM_NAME: Record<string, string> = { meta: "Meta", google: "Google" };

/** A profit's tone: good above 0, danger below, none at 0 or when not known. */
export const toneOf = (n: number | null | undefined): Tone | undefined => {
  const o = outcomeOf(n);
  return o === "profit" ? "good" : o === "loss" ? "danger" : undefined;
};

export const TONE_TEXT: Partial<Record<Tone, string>> = { good: "text-good", danger: "text-danger" };

/** A group of costs as the page's ring and tiles show it: the same five everywhere, each its own colour. */
export interface CostGroup {
  key: "products" | "variable" | "fixed" | "advertising" | "other";
  label: string;
  /** null when the figure isn't known (the statement's gaps say why). */
  amount: number | null;
  /** The amount is only part of the group's costs (products sold with no cost per item): shown as "so far", never as the whole. */
  partial?: boolean;
  color: string;
  /** What the group holds, in plain words. */
  help: string;
}

/**
 * The product costs as far as they are known: the whole when every product sold has its cost, the
 * recorded part when only some lack one (`uncosted_sales`, the same part the Expenses card and
 * "left after the costs known so far" count), and null when none can be given.
 */
export function productCostsKnown(t: ProfitLoss): { amount: number | null; partial: boolean } {
  if (!t.grossGaps.length) return { amount: t.productCosts, partial: false };
  if (t.productCosts !== null && t.productCosts > 0 && t.grossGaps.every((g) => g === "uncosted_sales")) return { amount: t.productCosts, partial: true };
  return { amount: null, partial: false };
}

/**
 * Every cost of the dates in five groups that add up to total expenses (`profitAndLoss`): product
 * costs and the other variable costs (together the statement's variable costs), fixed costs,
 * advertising, and what sits below operating profit.
 */
export function costGroups(t: ProfitLoss): CostGroup[] {
  const products = productCostsKnown(t);
  return [
    { key: "products", label: "Product costs", amount: products.amount, partial: products.partial, color: "var(--violet)", help: "What the items you sold cost you: each item at its cost per item in Shopify." },
    { key: "variable", label: "Other variable costs", amount: t.yours.bySection.variable, color: "var(--viz-day-strong)", help: "Costs that go up when you sell more: shipping, packaging, payment fees and the like." },
    { key: "fixed", label: "Fixed costs", amount: t.fixedCosts, color: "var(--rose)", help: "Costs you pay however much you sell (rent, salaries, software), spread over the days." },
    { key: "advertising", label: "Advertising", amount: t.advertising, color: "var(--viz-day)", help: "Your connected ad accounts' spend, plus the advertising you added yourself." },
    { key: "other", label: "Interest, tax and other", amount: t.belowOperating, color: "var(--muted)", help: "Loan interest, income tax, and the yearly wear on equipment you own (depreciation)." },
  ];
}

/** How healthy a profit margin is, in a word: 20% and over healthy, 10% ok, above 0 thin, below 0 a loss. */
export type MarginHealth = "healthy" | "ok" | "thin" | "loss";
export function marginHealth(margin: number | null): MarginHealth | null {
  if (margin === null || !Number.isFinite(margin)) return null;
  if (margin < 0) return "loss";
  if (margin < 0.1) return "thin";
  return margin < 0.2 ? "ok" : "healthy";
}

/**
 * The costs known so far: what the backend's afterKnownCosts leaves out of revenue, so a group only partly known
 * (some products without a cost, ad spend in another currency) still counts the part that is known. Null when the
 * whole is known (use totalExpenses) or nothing can be said.
 */
export function knownCostsOf(t: { revenue: number | null; afterKnownCosts: number | null; totalExpenses: number | null }): number | null {
  if (t.totalExpenses !== null || t.afterKnownCosts === null || t.revenue === null) return null;
  return Math.max(0, Math.round((t.revenue - t.afterKnownCosts) * 100) / 100);
}

/** The best and the worst day of the dates by profit, and the average a day; null where a day's profit isn't known. */
export function profitDays(daily: ReadonlyArray<{ day: string; netProfit: number | null }>, total: number | null) {
  const known = daily.filter((d): d is { day: string; netProfit: number } => d.netProfit !== null);
  if (!daily.length || known.length !== daily.length) return { average: null, best: null, worst: null };
  const best = known.reduce((a, d) => (d.netProfit > a.netProfit ? d : a));
  const worst = known.reduce((a, d) => (d.netProfit < a.netProfit ? d : a));
  return { average: total === null ? null : Math.round((total / daily.length) * 100) / 100, best, worst };
}

/**
 * The dates' periods by revenue: the best one, the quietest finished one (the period holding today
 * isn't over, so it is never called quiet) and the average of the finished ones. Null where no
 * period's revenue is known.
 */
export function revenuePeriods<C extends { revenue: number | null; to: string }>(columns: readonly C[], today: string) {
  const known = columns.filter((c): c is C & { revenue: number } => c.revenue !== null);
  const done = known.filter((c) => c.to < today);
  const best = known.length ? known.reduce((x, c) => (c.revenue > x.revenue ? c : x)) : null;
  const quietest = done.length > 1 ? done.reduce((x, c) => (c.revenue < x.revenue ? c : x)) : null;
  const average = done.length ? Math.round((done.reduce((n, c) => n + Math.round(c.revenue * 100), 0) / done.length)) / 100 : null;
  return { best, quietest, average };
}
