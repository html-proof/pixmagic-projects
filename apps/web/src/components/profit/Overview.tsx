"use client";
import type { ReactNode } from "react";
import { ArrowRight, CalendarPlus, ChartColumn, Lightbulb, Megaphone, PieChart, ReceiptText, Scale, ShoppingCart, TrendingDown, TrendingUp, Trophy } from "lucide-react";
import { categoryLabel } from "@app/shared/expenses";
import { PROFIT_LOSS_GAP_WORDS, type ProfitLoss } from "@app/shared/profit";
import { Donut } from "@/components/dashboard/Charts";
import { LineChart } from "@/components/dashboard/LineChart";
import { fmtDay, fmtMoneyCompact, fmtWeekday, plural } from "@/components/dashboard/format";
import { HelpTip } from "@/components/PageKit";
import { fmtMoney, fmtPct } from "@/lib/api";
import { IconTile, MISSING, PlCard } from "./PlKit";
import { costGroups, knownCostsOf, marginHealth, profitDays, toneOf, TONE_TEXT } from "./profitUi";
import { periodLabel } from "./Statement";
import type { StatementAnswer } from "./useStatement";

// ---------------------------------------------------------------------------
// The Overview tab of Profit & Loss (the owner's brief, 4 Dec 2026: "a simple business assistant
// rather than an accounting application"): how profit is worked out, a step a line; revenue and
// profit over the dates in one chart; where the money went; what the figures say and what to do
// about it; and the latest expenses. The four figures above the tabs are the only tiles: nothing
// here repeats them. Every figure is the server's (docs/kpis.md "Profit and loss").
// ---------------------------------------------------------------------------

const GRAIN_WORD = { day: "day", week: "week", month: "month", year: "year" } as const;

/** "Tue 3 Nov". */
const dayWords = (day: string) => `${fmtWeekday(day)} ${fmtDay(day, { year: false })}`;

/** Why profit can't be given for the dates, in a sentence; null when it can. */
export const whyNoProfit = (t: ProfitLoss): string | null => (t.gaps.length ? PROFIT_LOSS_GAP_WORDS[t.gaps[0]!] : null);

/** An amount that is only part of its costs (some products sold have no cost per item): marked "so far", linked to the checklist. */
function SoFar({ partial, children }: { partial?: boolean; children: ReactNode }) {
  if (!partial) return <>{children}</>;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      {children}
      <a href="#pl-checklist" className="text-[11px] font-medium text-warn hover:underline" title="Some products you sold have no cost per item in Shopify, so this is only part of the cost" data-testid="pl-so-far">
        so far
      </a>
    </span>
  );
}

/** The four kinds of cost the owner asked for, always; interest, tax and other only when there is some. */
const shownGroups = (t: ProfitLoss) => costGroups(t).filter((g) => g.key !== "other" || g.amount !== 0);

// ---- How profit is worked out ----------------------------------------------------------------------------

/** Revenue, each kind of cost taken off it, and what is left: a bar a line, each as a share of revenue. */
export function ProfitCalculation({ a, className = "" }: { a: StatementAnswer; className?: string }) {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const scale = t.revenue !== null && t.revenue > 0 ? t.revenue : null;
  const width = (n: number | null) => (scale === null || n === null ? 0 : Math.min(100, (Math.abs(n) / scale) * 100));
  const profitTone = toneOf(t.netProfit);
  const why = whyNoProfit(t);
  const row = ({ sign, label, amount, partial, color, strong, testid, help }: { sign?: string; label: string; amount: number | null; partial?: boolean; color: string; strong?: boolean; testid: string; help?: string }) => (
    <li key={testid} className={`grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-2 ${strong ? "border-t border-home-line pt-3" : ""}`} data-testid={testid}>
      <span aria-hidden className="text-center text-base font-semibold text-muted">
        {sign}
      </span>
      <span className={`flex min-w-0 items-center gap-1 text-sm ${strong ? "font-semibold" : ""}`}>
        <span className="truncate">{label}</span>
        {help && <HelpTip label={label}>{help}</HelpTip>}
      </span>
      <span className={`text-right tabular-nums ${strong ? "text-base font-bold" : "font-semibold"} ${strong && profitTone ? (TONE_TEXT[profitTone] ?? "") : ""}`} data-testid={`${testid}-value`}>
        {amount === null ? <span className="text-xs font-medium text-warn">{MISSING}</span> : <SoFar partial={partial}>{money(amount)}</SoFar>}
      </span>
      <span aria-hidden className="col-start-2 col-end-4 h-2 overflow-hidden rounded-full bg-home-soft">
        <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${width(amount)}%`, background: color }} />
      </span>
    </li>
  );
  return (
    <PlCard id="pl-calculation" icon={<Scale className="h-5 w-5" />} tone="var(--good)" title="How Your Profit Is Worked Out" sub="What came in, less what went out." className={className}>
      <ol className="space-y-0.5" aria-label="Profit calculation">
        {row({ label: "Revenue", amount: t.revenue, color: "var(--good)", testid: "pl-calc-revenue", help: "Your sales after discounts and returns, plus the shipping you charged, without the tax you collected." })}
        {shownGroups(t).map((g) => (
          row({ sign: "−", label: g.label, amount: g.amount, partial: g.partial, color: g.color, testid: `pl-calc-${g.key}`, help: g.help })
        ))}
        {row({ sign: "=", label: t.netProfit !== null && t.netProfit < 0 ? "What you lost" : "What you kept", amount: t.netProfit, color: t.netProfit !== null && t.netProfit < 0 ? "var(--danger)" : "var(--good)", strong: true, testid: "pl-calc-profit" })}
      </ol>
      {why && (
        <p className="mt-3 rounded-lg border border-warn/30 bg-warn/8 p-3 text-xs text-muted" data-testid="pl-calc-gap">
          {t.afterKnownCosts !== null && (
            <>
              Left after the costs known so far: <b className="text-text tabular-nums">{money(t.afterKnownCosts)}</b>.{" "}
            </>
          )}
          {why} <a href="#pl-checklist" className="font-medium text-accent hover:underline">How to fix it</a>
        </p>
      )}
    </PlCard>
  );
}

// ---- Revenue and profit over the dates -------------------------------------------------------------------

/** The one chart of the Overview: revenue as columns and profit as a line, a period each. */
export function PerformanceChart({ a, className = "" }: { a: StatementAnswer; className?: string }) {
  const cols = a.columns;
  const word = GRAIN_WORD[a.grain];
  const periods = a.grain === "day" ? undefined : cols.map((c) => ({ tick: periodLabel(c, a.grain), long: periodLabel(c, a.grain) }));
  const empty = cols.every((c) => c.revenue === null);
  const noProfit = !empty && cols.every((c) => c.netProfit === null);
  return (
    <PlCard id="pl-chart-trend" icon={<ChartColumn className="h-5 w-5" />} tone="var(--violet)" title="Revenue & Profit" sub={`How much came in and how much you kept, ${word} by ${word}.`} className={className}>
      {empty ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-10 text-center text-sm text-muted">Nothing to draw yet: these dates&apos; sales aren&apos;t imported.</p>
      ) : (
        <LineChart
          days={cols.map((c) => c.from)}
          periods={periods}
          series={[
            { key: "revenue", label: "Revenue", color: "var(--viz-cat-1)", values: cols.map((c) => c.revenue) },
            ...(noProfit ? [] : [{ key: "profit", label: "Profit", color: "var(--good)", negativeColor: "var(--danger)", values: cols.map((c) => c.netProfit), line: true }]),
          ]}
          format={(n) => fmtMoney(n, a.currency)}
          fmtAxis={(v) => fmtMoneyCompact(v, a.currency)}
          label="Revenue and profit"
          today={a.today}
          bars
          height={300}
        />
      )}
      {noProfit && <p className="mt-2 text-xs text-muted">The profit line appears once profit can be worked out (see the checklist).</p>}
    </PlCard>
  );
}

// ---- Where the money went --------------------------------------------------------------------------------

/** Where the money went: product costs, advertising, other variable costs and fixed costs, as a ring and a list. */
export function ExpenseDonut({ a }: { a: StatementAnswer }) {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const groups = shownGroups(t);
  // The costs known so far, as on the Expenses card: a group only partly known counts its known part
  // (product costs show it "so far"; ad spend in another currency shows as missing).
  const known = knownCostsOf(t) ?? groups.reduce((n, g) => n + Math.round((g.amount ?? 0) * 100), 0) / 100;
  const total = t.totalExpenses;
  const whole = total ?? known;
  const share = (n: number) => (whole > 0 ? fmtPct(n / whole) : "—");
  return (
    <PlCard id="pl-expense-breakdown" icon={<PieChart className="h-5 w-5" />} tone="var(--rose)" title="Where Your Money Went" sub={total === null ? `${money(known)} of costs known so far.` : `${money(total)} in total.`}>
      <div className="@container">
        <div className="flex flex-col items-center gap-6 @[26rem]:flex-row">
          <Donut slices={groups.map((g) => ({ key: g.key, label: g.label, value: g.amount ?? 0, color: g.color }))} label={`Expenses: ${groups.map((g) => `${g.label} ${g.amount === null ? MISSING : money(g.amount)}`).join(", ")}`} size={164} thickness={22}>
            <span className="text-lg font-bold tracking-tight tabular-nums">{whole > 0 || total !== null ? money(whole) : "—"}</span>
            <span className="text-[11px] leading-tight text-muted">{total === null ? "Known so far" : "Expenses"}</span>
          </Donut>
          <ul className="w-full min-w-0 flex-1 divide-y divide-home-line text-sm" data-testid="pl-cost-groups">
            {groups.map((g) => (
              <li key={g.key} className="flex items-center gap-2 py-2">
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: g.color }} />
                <span className="flex min-w-0 flex-1 items-center gap-1">
                  <span className="truncate">{g.label}</span>
                  <HelpTip label={g.label}>{g.help}</HelpTip>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{g.amount === null ? <a href="#pl-checklist" className="text-xs font-medium text-warn hover:underline">{MISSING}</a> : <SoFar partial={g.partial}>{money(g.amount)}</SoFar>}</span>
                <span className="w-12 shrink-0 text-right text-xs text-muted tabular-nums">{g.amount === null ? "" : share(g.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </PlCard>
  );
}

// ---- What the figures say --------------------------------------------------------------------------------

export interface Insight {
  key: string;
  tone: string;
  icon: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  /** What to do about it, when there is something worth doing. */
  tip?: ReactNode;
}

const LARGEST_TIP: Record<string, string> = {
  products: "Check what your best sellers cost you to buy or make: a better supplier price or a small price rise goes straight to profit.",
  advertising: "See which campaigns bring sales on the Advertising page, and move spend from the ones that don't.",
  variable: "Shipping, packaging and payment fees are paid on every order: compare carriers, or set a free-shipping minimum.",
  fixed: "Fixed costs stay the same however much you sell: more sales spread them thinner, so growth lifts your margin.",
  other: "Interest and tax are worth a talk with your accountant.",
};

/** What stands out in the dates, a sentence a figure on the page backs, and what to do where there is something to do. */
function insightsOf(a: StatementAnswer, events: number | null, addEvent: ReactNode): Insight[] {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const out: Insight[] = [];

  if (t.netProfit !== null) {
    const loss = t.netProfit < 0;
    const health = marginHealth(t.netMargin);
    out.push({
      key: "profit",
      tone: loss ? "var(--danger)" : "var(--good)",
      icon: loss ? <TrendingDown className="h-4 w-4" /> : <TrendingUp className="h-4 w-4" />,
      title: loss ? `You made a loss of ${money(Math.abs(t.netProfit))}` : t.netProfit === 0 ? "You broke even" : `You made a profit of ${money(t.netProfit)}`,
      sub: t.netMargin === null ? undefined : `You kept ${fmtPct(t.netMargin)} of your revenue${health === "healthy" ? ", which is healthy." : "."}`,
      tip: loss ? "Your costs were more than your revenue. Start with the largest expense below." : health === "thin" ? "You keep less than 10% of your revenue: a small saving on your largest cost makes a big difference." : undefined,
    });
  }

  const known = knownCostsOf(t);
  const biggest = costGroups(t)
    .filter((g): g is typeof g & { amount: number } => g.amount !== null && g.amount > 0)
    .sort((x, y) => y.amount - x.amount)[0];
  if (t.totalExpenses === null) {
    // Some costs are missing: naming a largest one, or saying there are none, could be wrong.
    out.push({
      key: "largest",
      tone: "var(--warn)",
      icon: <ShoppingCart className="h-4 w-4" />,
      title: "Some of your costs are still missing",
      sub: known !== null ? `${money(known)} of costs known so far. ${whyNoProfit(t) ?? ""}`.trim() : (whyNoProfit(t) ?? undefined),
      tip: (
        <>
          Finish the steps in{" "}
          <a href="#pl-checklist" className="font-medium text-accent hover:underline">
            Finish Setting Up Your Profit
          </a>{" "}
          to see where your money goes.
        </>
      ),
    });
  } else if (biggest) {
    const ofRevenue = t.revenue && t.revenue > 0 ? ` That is ${fmtPct(biggest.amount / t.revenue)} of your revenue.` : "";
    out.push({ key: "largest", tone: "var(--rose)", icon: <ShoppingCart className="h-4 w-4" />, title: `${biggest.label} ${biggest.key === "advertising" ? "is" : "are"} your largest expense`, sub: `${money(biggest.amount)}.${ofRevenue}`, tip: LARGEST_TIP[biggest.key] });
  } else {
    out.push({ key: "largest", tone: "var(--rose)", icon: <ShoppingCart className="h-4 w-4" />, title: "No expenses in these dates yet", tip: "Add your running costs (rent, software, shipping) under Expenses, so your profit is real." });
  }

  if (t.advertising === 0) out.push({ key: "ads", tone: "var(--info)", icon: <Megaphone className="h-4 w-4" />, title: "No advertising spend in this period." });
  else if (t.advertising !== null)
    out.push({
      key: "ads",
      tone: "var(--info)",
      icon: <Megaphone className="h-4 w-4" />,
      title: `You spent ${money(t.advertising)} on advertising`,
      sub: t.roas === null ? undefined : `Every ${money(1)} of ads came with ${money(t.roas)} of sales.`,
      tip: t.mer !== null && t.mer > 0.3 ? `Advertising takes ${fmtPct(t.mer)} of your sales: that leaves little for everything else.` : undefined,
    });

  const days = profitDays(a.daily, t.netProfit);
  if (days.best && a.daily.length > 1 && days.best.netProfit > 0) out.push({ key: "best", tone: "var(--violet)", icon: <Trophy className="h-4 w-4" />, title: `Your best day was ${dayWords(days.best.day)}`, sub: `${money(days.best.netProfit)} of profit.` });

  if (events === 0) out.push({ key: "events", tone: "var(--info)", icon: <CalendarPlus className="h-4 w-4" />, title: "Mark your sales and campaigns as business events", sub: <>to see which ones paid off. {addEvent}</> });
  else if (events) out.push({ key: "events", tone: "var(--info)", icon: <CalendarPlus className="h-4 w-4" />, title: `${plural(events, "business event")} in these dates`, sub: "The detailed report compares those days with your other days." });
  return out;
}

export function KeyInsights({ a, events, onAddEvent }: { a: StatementAnswer; /** Business events in the dates; null while not known. */ events: number | null; onAddEvent: (() => void) | null }) {
  const add = onAddEvent && (
    <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={onAddEvent} data-print-hide>
      Add one
    </button>
  );
  return <InsightsCard id="pl-insights" sub="Your figures in plain words, and what to do next." list={insightsOf(a, events, add)} />;
}

/** "What This Means": a sentence a figure on the page backs, each with what to do where there is something to do. */
export function InsightsCard({ id, sub, list, wide = false, className = "" }: { id: string; sub: string; list: Insight[]; /** Full width: two columns on a wide screen. */ wide?: boolean; className?: string }) {
  return (
    <PlCard id={id} icon={<Lightbulb className="h-5 w-5" />} tone="var(--violet)" title="What This Means" sub={sub} className={className}>
      <ul className={wide ? "grid gap-2.5 lg:grid-cols-2" : "space-y-2.5"}>
        {list.map((i) => (
          <li key={i.key} className="flex items-start gap-3 rounded-lg border border-home-line p-3" data-testid={`pl-insight-${i.key}`}>
            <IconTile tone={i.tone} size="sm">
              {i.icon}
            </IconTile>
            <div className="min-w-0 text-sm">
              <p className="font-semibold">{i.title}</p>
              {i.sub && <p className="mt-0.5 text-xs text-muted">{i.sub}</p>}
              {i.tip && (
                <p className="mt-1.5 flex gap-1.5 text-xs text-text" data-testid={`pl-tip-${i.key}`}>
                  <ArrowRight aria-hidden className="mt-0.5 h-3 w-3 shrink-0 text-accent" />
                  <span className="min-w-0">{i.tip}</span>
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </PlCard>
  );
}

// ---- The latest expenses ---------------------------------------------------------------------------------

/** The latest of the owner's own costs in the dates, five at most, with the way to all of them. */
export function RecentExpenses({ a, onViewAll, onAdd }: { a: StatementAnswer; onViewAll: () => void; onAdd: (() => void) | null }) {
  const lines = a.lines
    .filter((l) => l.status !== "skipped")
    .slice()
    .sort((x, y) => (x.date === y.date ? y.amount - x.amount : x.date < y.date ? 1 : -1));
  const recent = lines.slice(0, 5);
  return (
    <PlCard
      id="pl-recent-expenses"
      flush
      icon={<ReceiptText className="h-5 w-5" />}
      tone="var(--rose)"
      title="Recent Expenses"
      sub={lines.length ? `${plural(lines.length, "expense")} of your own in these dates.` : "The costs you add yourself show here."}
      actions={
        <button type="button" className="home-btn border border-home-line bg-surface" onClick={onViewAll} data-testid="pl-expenses-view-all">
          View all
          <ArrowRight aria-hidden className="h-4 w-4" />
        </button>
      }
    >
      {recent.length ? (
        <div className="overflow-x-auto border-t border-home-line" role="region" aria-label="Recent expenses" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-home-soft text-xs text-muted">
                <th scope="col" className="px-5 py-2 text-left font-medium sm:px-6">Date</th>
                <th scope="col" className="px-3 py-2 text-left font-medium">Expense</th>
                <th scope="col" className="hidden px-3 py-2 text-left font-medium sm:table-cell">Category</th>
                <th scope="col" className="px-5 py-2 text-right font-medium sm:px-6">Amount</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((l) => (
                <tr key={l.key} className="border-t border-home-line" data-testid="pl-recent-row">
                  <td className="px-5 py-2.5 whitespace-nowrap text-muted sm:px-6">{fmtDay(l.date, { year: false })}</td>
                  <td className="max-w-[14rem] truncate px-3 py-2.5 font-medium">{l.name}</td>
                  <td className="hidden px-3 py-2.5 text-muted sm:table-cell">{categoryLabel(l.category, a.categories)}</td>
                  <td className="px-5 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums sm:px-6">{fmtMoney(l.amount, a.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="border-t border-home-line px-5 py-6 text-center text-sm text-muted sm:px-6">
          No expenses of your own in these dates.
          {onAdd && (
            <>
              {" "}
              <button type="button" className="font-medium text-accent hover:underline" onClick={onAdd}>
                Add your first one
              </button>
            </>
          )}
        </div>
      )}
    </PlCard>
  );
}

// ---- Profit day by day (the Profit & Loss tab) -----------------------------------------------------------

/** The dates' profit a day: its average, its best and worst day, and the whole. */
export function ProfitAnalysisCard({ a }: { a: StatementAnswer }) {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const d = profitDays(a.daily, t.netProfit);
  const row = (label: string, value: number | null, opts: { note?: string; strong?: boolean; plain?: boolean; testid: string }) => {
    const tone = opts.plain ? undefined : toneOf(value);
    return (
      <div className="flex items-baseline justify-between gap-3 border-b border-home-line py-3 last:border-b-0" data-testid={opts.testid}>
        <dt className="min-w-0 text-sm">
          {label}
          {opts.note && <span className="ml-2 text-xs text-muted">{opts.note}</span>}
        </dt>
        <dd className={`shrink-0 tabular-nums ${opts.strong ? "text-base font-bold" : "font-semibold"} ${tone ? (TONE_TEXT[tone] ?? "") : ""}`}>{value === null ? <span className="text-xs font-medium text-warn">{MISSING}</span> : money(value)}</dd>
      </div>
    );
  };
  return (
    <PlCard id="pl-profit-analysis" icon={<ChartColumn className="h-5 w-5" />} tone="var(--violet)" title="Your Days" sub={`Each day's profit after its own costs and its share of the fixed costs, over ${plural(a.daily.length, "day")}.`}>
      <dl className="rounded-lg border border-home-line px-4">
        {row("Average a day", d.average, { plain: true, testid: "pl-analysis-average" })}
        {row("Best day", d.best?.netProfit ?? null, { note: d.best ? dayWords(d.best.day) : undefined, testid: "pl-analysis-best" })}
        {row("Weakest day", d.worst?.netProfit ?? null, { note: d.worst ? dayWords(d.worst.day) : undefined, testid: "pl-analysis-worst" })}
      </dl>
    </PlCard>
  );
}

export function OverviewTab({ a, events, onAddEvent, onAddExpense, onViewExpenses, checklist }: { a: StatementAnswer; events: number | null; onAddEvent: (() => void) | null; onAddExpense: (() => void) | null; onViewExpenses: () => void; checklist: ReactNode }) {
  return (
    <>
      {checklist}
      <div className="grid gap-4 xl:grid-cols-5">
        <ProfitCalculation a={a} className="xl:col-span-2" />
        <PerformanceChart a={a} className="xl:col-span-3" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ExpenseDonut a={a} />
        <KeyInsights a={a} events={events} onAddEvent={onAddEvent} />
      </div>
      <RecentExpenses a={a} onViewAll={onViewExpenses} onAdd={onAddExpense} />
    </>
  );
}
