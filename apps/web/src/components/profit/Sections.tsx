"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { BadgePercent, CalendarRange, ChartColumn, ChartLine, FolderCog, Scale, ShoppingBag, Sigma, Trophy, Undo2, Wallet } from "lucide-react";
import { categoryLabel, EXPENSE_SECTION_LABEL } from "@app/shared/expenses";
import type { ProfitLoss } from "@app/shared/profit";
import { useAction } from "@/components/AppUi";
import { BarRow } from "@/components/dashboard/Charts";
import { LineChart } from "@/components/dashboard/LineChart";
import { adsNotUsableWords } from "@/components/dashboard/profitFigures";
import { fmtDay, fmtMoneyCompact, fmtTimes, fmtWeekday, plural, weekdayNames } from "@/components/dashboard/format";
import { api, fmtMoney, fmtNum, fmtPct } from "@/lib/api";
import { InsightsCard, ProfitAnalysisCard, whyNoProfit, type Insight } from "./Overview";
import { MiniTile, MISSING, PlCard, Steps } from "./PlKit";
import { PLATFORM_NAME, revenuePeriods } from "./profitUi";
import { WaterfallCard } from "./Waterfall";
import { periodLabel } from "./Statement";
import type { StatementAnswer, StatementState } from "./useStatement";

// ---------------------------------------------------------------------------
// The Revenue, Expenses and Profit Analysis tabs of Profit & Loss: each takes one part of the
// statement and says it in plain words, with the sum it comes from a step a line (docs/kpis.md
// "Profit and loss"). The figures are the server's; this only lays them out.
// ---------------------------------------------------------------------------

const GRAIN_WORD = { day: "day", week: "week", month: "month", year: "year" } as const;

const periodsOf = (a: StatementAnswer) => (a.grain === "day" ? undefined : a.columns.map((c) => ({ tick: periodLabel(c, a.grain), long: periodLabel(c, a.grain) })));

// ---- Revenue ---------------------------------------------------------------------------------------------

/** A period's name in a sentence: "Thu 26 Nov" for a day, the column's own label for a week, month or year. */
const periodWords = (a: StatementAnswer, c: StatementAnswer["columns"][number]) => (a.grain === "day" ? `${fmtWeekday(c.from)} ${fmtDay(c.from, { year: false })}` : periodLabel(c, a.grain));

/** "1.9": a ratio to one decimal, for items an order. */
const oneDecimal = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });


/**
 * The Revenue tab (the owner's brief, 4 Dec 2026: understood in five seconds): how the store sold,
 * in figures the four cards above don't already give (orders, the average order, what was given
 * away in discounts and returns, the shipping charged); revenue over the dates with its best,
 * average and quietest period; full price to revenue a bar a step; and what it means, with what to
 * do about it. Every figure is the server's (docs/kpis.md "Profit and loss").
 */
export function RevenueTab({ a }: { a: StatementAnswer }) {
  const t = a.total;
  const money = (n: number | null | undefined) => (n === null || n === undefined ? null : fmtMoney(n, a.currency));
  const word = GRAIN_WORD[a.grain];
  const empty = a.columns.every((x) => x.revenue === null);
  const p = revenuePeriods(a.columns, a.today);
  const itemsPerOrder = t.orders && t.units !== null ? t.units / t.orders : null;
  // What was taken off the full price: discounts, and returns when they are shown to this member.
  const showsReturns = t.returns !== undefined;
  const givenAway = t.discounts === null || (showsReturns && t.returns === null) ? null : Math.round((Math.abs(t.discounts) + Math.abs(t.returns ?? 0)) * 100) / 100;
  const ofGross = (n: number | null) => (n === null || !t.grossSales || t.grossSales <= 0 ? null : Math.abs(n) / t.grossSales);
  return (
    <>
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Revenue figures">
        <MiniTile label="Orders" value={t.orders === null ? null : fmtNum(t.orders)} note={t.units === null ? undefined : `${fmtNum(t.units)} items sold.`} testid="pl-rev-orders" />
        <MiniTile
          label="Average order"
          value={money(t.perOrder.revenue)}
          help="What an order brings in on average, before tax."
          note={itemsPerOrder === null ? undefined : `${oneDecimal(itemsPerOrder)} items an order.`}
          testid="pl-rev-aov"
        />
        <MiniTile
          label={showsReturns ? "Discounts & returns" : "Discounts given"}
          value={money(givenAway)}
          help="What came off the full price: discount codes and automatic discounts, and the sales refunded or returned."
          note={ofGross(givenAway) === null ? undefined : `${fmtPct(ofGross(givenAway)!)} of your full-price sales.`}
          testid="pl-rev-given"
        />
        <MiniTile label="Shipping & fees charged" value={money(t.shippingAndFees)} help="What customers paid you for shipping and other fees. It is part of your revenue." note="Counted in your revenue." testid="pl-rev-shipping" />
      </section>
      <div className="grid gap-4 xl:grid-cols-5">
        <PlCard id="pl-chart-revenue" icon={<ChartColumn className="h-5 w-5" />} tone="var(--viz-cat-1)" title="Revenue Trend" sub={`Revenue before tax, ${word} by ${word}.`} className="xl:col-span-3">
          {empty ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-10 text-center text-sm text-muted">Nothing to draw yet: these dates&apos; sales aren&apos;t imported.</p>
          ) : (
            <>
              <LineChart
                days={a.columns.map((x) => x.from)}
                periods={periodsOf(a)}
                series={[{ key: "revenue", label: "Revenue (before tax)", color: "var(--viz-cat-1)", values: a.columns.map((x) => x.revenue) }]}
                format={(n) => fmtMoney(n, a.currency)}
                fmtAxis={(v) => fmtMoneyCompact(v, a.currency)}
                label="Revenue before tax"
                today={a.today}
                bars
                height={260}
              />
              {a.columns.length > 1 && (
                <dl className="mt-4 grid grid-cols-1 gap-2 border-t border-home-line pt-4 text-sm sm:grid-cols-3" data-testid="pl-rev-periods">
                  <PeriodFigure label={`Best ${word}`} value={p.best ? money(p.best.revenue) : null} note={p.best ? periodWords(a, p.best) : undefined} tone="text-good" testid="pl-rev-best" />
                  <PeriodFigure label={`Average ${word}`} value={money(p.average)} note={p.average === null ? undefined : `Over the finished ${word}s.`} testid="pl-rev-average" />
                  <PeriodFigure label={`Quietest ${word}`} value={p.quietest ? money(p.quietest.revenue) : null} note={p.quietest ? periodWords(a, p.quietest) : undefined} testid="pl-rev-quietest" />
                </dl>
              )}
            </>
          )}
        </PlCard>
        <RevenueFlow a={a} className="xl:col-span-2" />
      </div>
      <InsightsCard id="pl-revenue-insights" sub="What your sales say, and what to do next." list={revenueInsights(a, p, itemsPerOrder)} wide />
    </>
  );
}

function PeriodFigure({ label, value, note, tone = "", testid }: { label: string; value: string | null; note?: string; tone?: string; testid: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-home-soft px-3 py-2.5" data-testid={testid}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`mt-0.5 font-semibold tabular-nums ${value ? tone : ""}`}>{value ?? <span className="text-muted">—</span>}</dd>
      {note && <dd className="truncate text-xs text-muted">{note}</dd>}
    </div>
  );
}

/** Full price to revenue, a bar a step, each as a share of the full-price sales; the tax customers also paid under it. */
function RevenueFlow({ a, className = "" }: { a: StatementAnswer; className?: string }) {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const scale = t.grossSales !== null && t.grossSales > 0 ? Math.max(t.grossSales, t.revenue ?? 0) : null;
  const width = (n: number | null) => (scale === null || n === null ? 0 : Math.min(100, (Math.abs(n) / scale) * 100));
  const row = ({ sign, label, amount, color, strong, note, testid }: { sign?: string; label: string; amount: number | null; color: string; strong?: boolean; note?: string; testid: string }) => (
    <li key={testid} className={`grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2 ${strong ? "border-t border-home-line pt-3" : ""}`} data-testid={testid}>
      <span aria-hidden className="text-center text-base font-semibold text-muted">
        {sign}
      </span>
      <span className={`min-w-0 text-sm ${strong ? "font-semibold" : ""}`}>
        <span className="block truncate">{label}</span>
        {note && <span className="block truncate text-xs font-normal text-muted">{note}</span>}
      </span>
      <span className={`text-right tabular-nums ${strong ? "text-base font-bold" : "font-semibold"}`} data-testid={`${testid}-value`}>
        {amount === null ? <span className="text-xs font-medium text-warn">{MISSING}</span> : money(Math.abs(amount))}
      </span>
      <span aria-hidden className="col-start-2 col-end-4 h-2 overflow-hidden rounded-full bg-home-soft">
        <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${width(amount)}%`, background: color }} />
      </span>
    </li>
  );
  return (
    <PlCard id="pl-revenue-steps" icon={<Sigma className="h-5 w-5" />} tone="var(--good)" title="From Full Price to Revenue" sub="What you sold at full price, and what you kept of it." className={className}>
      <ol aria-label="How revenue is worked out" data-testid="pl-revenue-sum">
        {row({ label: "Full-price sales", note: "Before any discount", amount: t.grossSales, color: "var(--viz-cat-1)", testid: "pl-rev-gross" })}
        {row({ sign: "−", label: "Discounts", amount: t.discounts, color: "var(--rose)", testid: "pl-rev-discounts" })}
        {t.returns !== undefined && row({ sign: "−", label: "Returns and refunds", amount: t.returns, color: "var(--warn)", testid: "pl-rev-returns" })}
        {row({ sign: "+", label: "Shipping and fees charged", amount: t.shippingAndFees, color: "var(--viz-cat-1)", testid: "pl-rev-shipping-row" })}
        {row({ sign: "=", label: "Revenue", note: "Before tax: what profit is worked out from", amount: t.revenue, color: "var(--good)", strong: true, testid: "pl-rev-revenue" })}
      </ol>
      {t.taxes !== null && t.totalSales !== null && (
        <p className="mt-3 rounded-lg bg-home-soft p-3 text-xs text-muted" data-testid="pl-rev-tax-note">
          Customers also paid <b className="font-medium text-text tabular-nums">{money(t.taxes)}</b> of tax, passed on to the government: <b className="font-medium text-text tabular-nums">{money(t.totalSales)}</b> in all.
        </p>
      )}
    </PlCard>
  );
}

/** What the dates' sales say, a sentence a figure on the tab backs, and what to do where there is something worth doing. */
function revenueInsights(a: StatementAnswer, p: ReturnType<typeof revenuePeriods<StatementAnswer["columns"][number]>>, itemsPerOrder: number | null): Insight[] {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const word = GRAIN_WORD[a.grain];
  const gross = t.grossSales !== null && t.grossSales > 0 ? t.grossSales : null;
  const out: Insight[] = [];

  if (gross !== null && t.discounts !== null) {
    const share = Math.abs(t.discounts) / gross;
    out.push(
      share === 0
        ? { key: "discounts", tone: "var(--rose)", icon: <BadgePercent className="h-4 w-4" />, title: "No discounts given in these dates" }
        : {
            key: "discounts",
            tone: "var(--rose)",
            icon: <BadgePercent className="h-4 w-4" />,
            title: `You gave ${fmtPct(share)} of your full-price sales in discounts`,
            sub: `${money(Math.abs(t.discounts))} off ${money(gross)}.`,
            tip:
              share >= 0.1 ? (
                <>
                  That is a lot to give away. See which codes are used most on the{" "}
                  <Link href="/dashboard?view=discounts" className="font-medium text-accent hover:underline">
                    Discounts page
                  </Link>
                  , and end the ones that don&apos;t bring new customers.
                </>
              ) : undefined,
          },
    );
  }

  if (gross !== null && t.returns !== undefined && t.returns !== null && t.returns !== 0) {
    const share = Math.abs(t.returns) / gross;
    out.push({
      key: "returns",
      tone: "var(--warn)",
      icon: <Undo2 className="h-4 w-4" />,
      title: `${fmtPct(share)} of your sales came back as returns and refunds`,
      sub: `${money(Math.abs(t.returns))} in these dates.`,
      tip: share >= 0.05 ? "Check which products come back most: a clearer description, better photos or a size guide often cuts returns." : undefined,
    });
  }

  if (t.perOrder.revenue !== null)
    out.push({
      key: "aov",
      tone: "var(--info)",
      icon: <ShoppingBag className="h-4 w-4" />,
      title: `Your average order is ${money(t.perOrder.revenue)}`,
      sub: itemsPerOrder === null ? undefined : `${oneDecimal(itemsPerOrder)} items an order, over ${plural(t.orders ?? 0, "order")}.`,
      tip: "A free-shipping minimum or a bundle a little above this nudges customers to add one more item.",
    });

  if (p.best && a.columns.length > 1)
    out.push({
      key: "best",
      tone: "var(--good)",
      icon: <Trophy className="h-4 w-4" />,
      title: `Your best ${word} was ${periodWords(a, p.best)}`,
      sub: `${money(p.best.revenue)} of revenue${p.average !== null ? `, against ${money(p.average)} on an average ${word}` : ""}. Mark what happened then as a business event, to do it again.`,
    });
  return out;
}

// ---- Expenses --------------------------------------------------------------------------------------------

/** Each cost of the dates, biggest first: the synced ones (products, each ad platform) and the owner's by category. */
function costsRanked(a: StatementAnswer, t: ProfitLoss) {
  return [
    ...(t.productCosts !== null && !t.grossGaps.length && t.productCosts !== 0 ? [{ key: "products", label: "Product costs (Shopify)", sub: "Variable costs", amount: t.productCosts }] : []),
    ...Object.entries(t.adSpendBy)
      .filter(([, v]) => v !== null && v !== 0)
      .map(([p, v]) => ({ key: `ads-${p}`, label: `${PLATFORM_NAME[p] ?? p} ad spend`, sub: "Advertising (from your ad account)", amount: v! })),
    ...t.yours.byCategory.map((c) => ({ key: c.category, label: categoryLabel(c.category, a.categories), sub: EXPENSE_SECTION_LABEL[c.section], amount: c.amount })),
  ].sort((x, y) => y.amount - x.amount);
}

/** Why the connected accounts' spend is or isn't counted, in a line. */
function adsWords(a: StatementAnswer): string {
  const { setup } = a;
  if (setup.ads === "none") return "No ad account connected: add any ads you paid for as your own costs.";
  if (setup.ads === "hidden") return "The ad spend isn't shown to you.";
  if (setup.ads === "unusable") return adsNotUsableWords({ demo: setup.adsDemo, currency: setup.adsCurrency, leftOut: setup.adsLeftOut ?? [] }, a.currency);
  return "What your connected ad accounts spent, plus any ads you added yourself.";
}

/** The top of the Expenses tab: the kinds of cost, where the money went (the Overview's ring), and every cost biggest first. */
export function ExpensesSummary({ a, s, onCategories }: { a: StatementAnswer; s: StatementState; onCategories: () => void }) {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const orNull = (n: number | null) => (n === null ? null : money(n));
  const ranked = costsRanked(a, t);
  const top = Math.max(...ranked.map((r) => Math.abs(r.amount)), 0);
  // A platform whose spend isn't known for every day has no bar: it is named under the list instead.
  const adsMissing = Object.entries(t.adSpendBy)
    .filter(([, v]) => v === null)
    .map(([p]) => PLATFORM_NAME[p] ?? p);
  return (
    <>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Expense figures">
        <MiniTile label="Advertising" value={orNull(t.advertising)} help="Your connected ad accounts' spend, plus the advertising you added yourself." testid="pl-card-advertising" />
        <MiniTile label="Variable costs" value={orNull(t.variableExAds)} help="Costs that rise and fall with sales: what the items sold cost you, shipping, packaging, payment fees." testid="pl-card-variable" />
        <MiniTile label="Fixed costs" value={money(t.fixedCosts)} help="Costs you pay whatever you sell (rent, salaries, software). A monthly cost is spread over the month's days, so these dates include only their share." testid="pl-card-fixed" />
      </section>
      <div>
        <PlCard
          id="pl-cost-ranking-card"
          icon={<Wallet className="h-5 w-5" />}
          tone="var(--rose)"
          title="Every Cost, Biggest First"
          sub="Costs from Shopify and your ad accounts, and the ones you added, by category."
          actions={
            <button type="button" className="home-btn border border-home-line bg-surface" onClick={onCategories} disabled={!s.costs} data-testid="pl-categories-open">
              <FolderCog aria-hidden className="h-4 w-4" />
              Categories
            </button>
          }
        >
          {ranked.length ? (
            <ul className="space-y-3" data-testid="pl-cost-ranking">
              {ranked.slice(0, 10).map((r) => (
                <BarRow key={r.key} label={r.label} sub={r.sub} value={money(r.amount)} fraction={top > 0 ? Math.max(0, r.amount) / top : 0} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No costs in these dates yet.</p>
          )}
          <p className="mt-4 border-t border-home-line pt-3 text-xs text-muted" data-testid="pl-ads-breakdown">
            <b className="font-medium text-text">Advertising.</b> {adsWords(a)}
            {adsMissing.length > 0 && (
              <>
                {" "}
                {adsMissing.join(" and ")} ad spend: <span className="font-medium text-warn">{MISSING}</span> (an account has no figures for some of these days yet).
              </>
            )}
          </p>
        </PlCard>
      </div>
    </>
  );
}

/** How fixed costs are spread: over every calendar day, or only the weekdays the store is open. */
export function OperatingDays({ a, s }: { a: StatementAnswer; s: StatementState }) {
  const saved = a.setup.operatingWeekdays;
  const [picked, setPicked] = useState<number[] | null>(null);
  const { busy, run } = useAction();
  const days = picked ?? saved;
  const names = weekdayNames("short");
  const longNames = weekdayNames("long");
  const every = days.length === 0;
  const dirty = picked !== null && picked.join() !== saved.join();

  async function save() {
    if (!s.base || !picked) return;
    const ok = await run("days", "save the days the store is open", async () => {
      await api(`${s.base}/expenses/settings`, { method: "PUT", body: { operatingWeekdays: picked } });
      return picked.length ? "Fixed costs are now spread over the days the store is open." : "Fixed costs are now spread over every day.";
    });
    if (ok) {
      setPicked(null);
      await s.changed();
    }
  }

  return (
    <PlCard
      id="pl-operating-days"
      icon={<CalendarRange className="h-5 w-5" />}
      tone="var(--info)"
      title="How Fixed Costs Are Spread"
      sub={every ? "Each month's fixed costs are split evenly over all of its days." : "Each month's fixed costs are split over the days your store is open; a closed day gets none."}
    >
      {s.canManage ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Days the store is open" data-print-hide>
          <button type="button" aria-pressed={every} className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition ${every ? "border-accent bg-accent/12 text-accent" : "border-border text-muted hover:text-text"}`} onClick={() => setPicked([])}>
            Every day
          </button>
          {names.map((n, d) => {
            const on = !every && days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={longNames[d]}
                className={`h-8 min-w-10 rounded-lg border px-2 text-xs font-medium transition ${on ? "border-accent bg-accent/12 text-accent" : "border-border text-muted hover:text-text"}`}
                onClick={() => {
                  const from = every ? [0, 1, 2, 3, 4, 5, 6] : days;
                  const next = from.includes(d) ? from.filter((x) => x !== d) : [...from, d].sort();
                  // None open isn't a choice; all seven is every day.
                  if (next.length) setPicked(next.length === 7 ? [] : next);
                }}
              >
                {n}
              </button>
            );
          })}
          <button type="button" className="btn-secondary ml-1 h-8 px-3 text-xs" disabled={!dirty || busy === "days"} onClick={save} data-testid="pl-operating-save">
            {busy === "days" ? "Saving…" : "Save"}
          </button>
        </div>
      ) : (
        !every && <p className="text-xs text-muted">Open: {days.map((d) => longNames[d]).join(", ")}.</p>
      )}
    </PlCard>
  );
}

// ---- Profit analysis -------------------------------------------------------------------------------------

export function AnalysisTab({ a, report }: { a: StatementAnswer; /** The link to the detailed report. */ report: ReactNode }) {
  const t = a.total;
  const money = (n: number | null) => (n === null ? null : fmtMoney(n, a.currency));
  const pct = (n: number | null) => (n === null ? null : fmtPct(n));
  const none = a.daily.every((d) => d.netProfit === null);
  const why = whyNoProfit(t);
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfitAnalysisCard a={a} />
        <PlCard id="pl-profit-steps" icon={<Scale className="h-5 w-5" />} tone="var(--good)" title="Profit & Loss, Step by Step" sub="Revenue less each kind of cost, with the profit at each step.">
          <Steps
            testid="pl-profit-sum"
            steps={[
              { label: "Revenue before tax", value: money(t.revenue), note: "Sales after discounts, plus shipping and fees charged" },
              { sign: "−", label: "Advertising", value: money(t.advertising) },
              { sign: "−", label: "Variable costs", value: money(t.variableExAds), note: "Product costs and your other variable costs" },
              { sign: "=", label: "Left for fixed costs", value: money(t.contributionMargin), strong: true, signed: t.contributionMargin, note: "What your sales leave to pay your fixed costs" },
              { sign: "−", label: "Fixed costs", value: money(t.fixedCosts), note: "These dates' share" },
              { sign: "=", label: "Profit before interest & tax", value: money(t.operatingProfit), strong: true, signed: t.operatingProfit },
              { sign: "−", label: "Interest, tax and other", value: money(t.belowOperating) },
              { sign: "=", label: "Profit (what you kept)", value: money(t.netProfit), strong: true, signed: t.netProfit },
            ]}
          />
          {why && (
            <div className="mt-3 rounded-lg border border-warn/30 bg-warn/8 p-3 text-xs text-muted" data-testid="pl-profit-gaps">
              {t.afterKnownCosts !== null && (
                <p className="text-sm text-text">
                  Left after the costs we know about: <b className="tabular-nums">{fmtMoney(t.afterKnownCosts, a.currency)}</b>. It isn&apos;t your profit yet, because:
                </p>
              )}
              <p className="mt-1">{why}</p>
            </div>
          )}
        </PlCard>
      </div>
      <WaterfallCard t={t} currency={a.currency} />
      <section aria-labelledby="pl-margins-h">
        <h2 id="pl-margins-h" className="home-h2 mb-3">
          How Much You Keep
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <MiniTile label="Gross margin" value={pct(t.grossMargin)} signed={t.grossMargin} help="Out of every 100 of sales (after discounts), what's left after the cost of the products you sold." note={money(t.grossProfit) ?? undefined} testid="pl-margin-gross" />
          <MiniTile label="After selling costs" value={pct(t.contributionRatio)} signed={t.contributionRatio} help="Out of every 100 of revenue, what's left after every cost that grows with sales (products, ads, shipping, packaging, fees). This is what pays your fixed costs." note={money(t.contributionMargin) ?? undefined} testid="pl-margin-contribution" />
          <MiniTile label="Before interest & tax" value={pct(t.operatingMargin)} signed={t.operatingMargin} help="Out of every 100 of revenue, what's left after your fixed costs too, before interest and income tax." note={money(t.operatingProfit) ?? undefined} testid="pl-margin-operating" />
          <MiniTile label="Profit margin" value={pct(t.netMargin)} signed={t.netMargin} help="Out of every 100 of revenue, what you kept after every cost." note={money(t.netProfit) ?? undefined} testid="pl-margin-net" />
          <MiniTile label="EBITDA" value={money(t.ebitda)} signed={t.ebitda} help="A figure lenders and buyers often ask for: your profit before interest, income tax and depreciation (the wear on equipment) are taken off." testid="pl-ebitda" />
          <MiniTile label="Profit per order" value={money(t.perOrder.netProfit)} signed={t.perOrder.netProfit} help="What you kept from an average order." note={t.perOrder.revenue === null ? undefined : `Revenue per order ${fmtMoney(t.perOrder.revenue, a.currency)}`} testid="pl-profit-per-order" />
        </div>
      </section>
      <PlCard id="pl-chart-daily" icon={<ChartLine className="h-5 w-5" />} tone="var(--good)" title="Daily Profit or Loss" sub="Each day's profit: its revenue less its costs and its share of the fixed costs. Green is a profit, red a loss.">
        {none ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-10 text-center text-sm text-muted">Nothing to draw until your profit can be worked out.</p>
        ) : (
          <LineChart
            days={a.daily.map((d) => d.day)}
            series={[{ key: "profit", label: "Profit", color: "var(--good)", negativeColor: "var(--danger)", values: a.daily.map((d) => d.netProfit) }]}
            format={(n) => fmtMoney(n, a.currency)}
            fmtAxis={(v) => fmtMoneyCompact(v, a.currency)}
            label="Profit day by day"
            today={a.today}
            bars
            height={240}
          />
        )}
      </PlCard>
      <section aria-labelledby="pl-ratios-h">
        <h2 id="pl-ratios-h" className="home-h2 mb-3">
          More Ratios
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <MiniTile label="Ad spend share" value={pct(t.mer)} note="How much of your sales (tax included) went on advertising. Lower is better." testid="pl-card-mer" />
          <MiniTile label="Return on ads" value={t.roas === null ? null : fmtTimes(t.roas)} note="Your sales (tax included) for every 1 spent on advertising. Higher is better." testid="pl-card-roas" />
          <MiniTile label="Selling costs share" value={pct(t.vcr)} note="How much of your revenue (before tax) went on costs that grow with sales." testid="pl-card-vcr" />
          <MiniTile label="Fixed costs share" value={pct(t.fcr)} note="How much of your revenue (before tax) went on fixed costs." testid="pl-card-fcr" />
        </div>
      </section>
      {report}
      <p className="px-1 text-xs text-muted" data-testid="pl-cash-flow">
        <b className="font-medium text-text">Cash flow: Not connected.</b> Cash flow is the money in and out of your bank account (payouts, bills paid, stock bought), which bizinsights doesn&apos;t read. It isn&apos;t the profit above.
      </p>
    </>
  );
}
