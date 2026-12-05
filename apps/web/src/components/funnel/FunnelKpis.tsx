"use client";
import type { ReactNode } from "react";
import { Eye, Percent, ShoppingBag, ShoppingCart, Store, Wallet, type LucideIcon } from "lucide-react";
import { FUNNEL_STEPS, type FunnelStep } from "@app/shared/journey";
import { sumDays, TileBars, tileTrendOf, type TileTrend } from "@/components/dashboard/TileBars";
import type { FunnelPageModule, Overview } from "@/components/dashboard/types";
import { fmtNum, fmtPct } from "@/lib/api";
import { InfoTip } from "./FunnelUi";
import { FORMULAS, STAGES } from "./stageGuide";

/** One headline figure: its value, a plain question it answers, how it's counted, and its stage's details on a click. */
function Kpi({
  title,
  icon: Icon,
  value,
  question,
  measure,
  tip,
  trend,
  onOpen,
  testId,
}: {
  title: string;
  icon: LucideIcon;
  value: ReactNode;
  question: string;
  measure: ReactNode;
  tip: ReactNode;
  /** The figure over the dates as a small bar chart (`tileTrendOf`). */
  trend?: TileTrend;
  onOpen: () => void;
  testId: string;
}) {
  return (
    <div className="lift animate-rise relative flex min-w-0 flex-col rounded-lg border border-transparent bg-surface shadow-[var(--shadow)]" data-testid={testId}>
      {/* The tip sits beside the card's button, not inside it: a button can't hold another. */}
      <span className="absolute right-2 top-2 z-10">
        <InfoTip label={`How ${title.toLowerCase()} is counted`}>{tip}</InfoTip>
      </span>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 flex-col rounded-2xl p-4 pr-9 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <span className="flex items-center gap-2 text-sm font-medium text-muted">
          <Icon aria-hidden className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate">{title}</span>
        </span>
        <span className="mt-2 text-2xl font-bold tabular-nums tracking-tight">{value}</span>
        <span className="mt-2 text-xs text-muted">{measure}</span>
        <span className="mt-2 text-xs text-text/80">{question}</span>
        {/* Pushed to the tile's foot, so the bars line up along a row whatever the questions' lengths. */}
        {trend && (
          <span className="mt-auto block w-full">
            <TileBars trend={trend} ink="text-accent" className="mt-3" />
          </span>
        )}
        <span className="sr-only"> – open the stage&apos;s details</span>
      </button>
    </div>
  );
}

const ICON: Record<FunnelStep, LucideIcon> = { visited: Store, viewed_product: Eye, added_to_cart: ShoppingCart, started_checkout: Wallet, purchased: ShoppingBag };
const QUESTION: Record<FunnelStep, string> = {
  visited: "How many times shoppers came to your store.",
  viewed_product: "How many of those visits looked at a product.",
  added_to_cart: "How many put something in their cart.",
  started_checkout: "How many went to the checkout page.",
  purchased: "How many paid for an order.",
};
const TITLE: Record<FunnelStep, string> = { visited: "Visits", viewed_product: "Looked at a product", added_to_cart: "Added to cart", started_checkout: "Went to checkout", purchased: "Bought" };

/**
 * The six headline figures over the funnel: visits reaching each stage, then the conversion rate.
 * All are tracked visits (one rate can't divide one source by another); the store's orders are named
 * beside the purchases as what they are.
 */
export function FunnelKpis({ f, ov, onOpen }: { f: FunnelPageModule; ov: Overview; onOpen: (step: FunnelStep) => void }) {
  const orders = ov.modules.sales_overview?.current.orders;
  // Visits over the dates as bars: each adds up the days visits were counted on (a day before
  // that adds nothing, and a week or month with none is a gap).
  type Day = FunnelPageModule["daily"][number];
  const counted = (d: Day) => d.reached !== null;
  const reached = (days: Day[], k: number) => sumDays(days, (d) => d.reached?.[k] ?? 0);
  const bars = (value: (days: Day[]) => number | null, format: (n: number) => string) => tileTrendOf(f.daily, ov.range, ov.today, counted, value, format);
  return (
    <section aria-label="Funnel summary" className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
      {FUNNEL_STEPS.map((step, k) => {
        const s = f.steps[k]!;
        const guide = STAGES[step];
        return (
          <Kpi
            key={step}
            testId={`funnel-kpi-${step}`}
            title={TITLE[step]}
            icon={ICON[step]}
            value={fmtNum(s.reached)}
            question={QUESTION[step]}
            trend={bars((days) => reached(days, k), fmtNum)}
            onOpen={() => onOpen(step)}
            measure={
              k === 0 ? (
                <>From about {fmtNum(f.browsers)} {f.browsers === 1 ? "shopper" : "different shoppers"}</>
              ) : step === "purchased" && orders !== undefined ? (
                <>
                  {fmtPct(s.shareOfVisits)} of visits · {fmtNum(orders)} {orders === 1 ? "order" : "orders"} in Shopify in all
                </>
              ) : (
                <>{fmtPct(s.shareOfVisits)} of all visits</>
              )
            }
            tip={
              <>
                <p className="font-medium">{guide.name}</p>
                <p className="mt-1">{guide.counted}</p>
                {k > 0 && <p className="mt-1 text-muted">The percent is out of all visits: {FORMULAS.share}.</p>}
                {step === "purchased" && orders !== undefined && (
                  <p className="mt-1 text-muted">
                    Shopify&apos;s order count includes every order in these dates, also from shoppers we couldn&apos;t count (they said no to tracking) and from other sales channels, so it is usually higher.
                  </p>
                )}
              </>
            }
          />
        );
      })}
      <Kpi
        testId="funnel-kpi-conversion"
        title="Visits that bought"
        icon={Percent}
        value={fmtPct(f.conversionRate)}
        question="Out of every 100 visits, how many paid. Higher is better."
        // Of a bar's visits, the share that bought: never an average of the days' own rates. No visits, no bar.
        trend={bars((days) => (reached(days, 0) > 0 ? reached(days, 4) / reached(days, 0) : null), (n) => fmtPct(n))}
        onOpen={() => onOpen("purchased")}
        measure={<>{fmtNum(f.purchases)} of {fmtNum(f.visits)} visits bought</>}
        tip={
          <>
            <p className="font-medium">Visits that bought (your conversion rate)</p>
            <p className="mt-1">{FORMULAS.conversion}.</p>
            <p className="mt-1 text-muted">Shopify counts visits its own way, so its rate can differ a little.</p>
          </>
        }
      />
    </section>
  );
}
