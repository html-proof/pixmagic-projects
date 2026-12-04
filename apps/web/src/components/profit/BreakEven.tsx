"use client";
import { useId, useState } from "react";
import { Calculator, ChartLine, Target } from "lucide-react";
import { fmtMoneyCompact } from "@/components/dashboard/format";
import { fmtMoney, fmtNum, fmtPct } from "@/lib/api";
import { whyNoProfit } from "./Overview";
import { MiniTile, MISSING, PlCard } from "./PlKit";
import type { StatementAnswer } from "./useStatement";

// ---------------------------------------------------------------------------
// The Break-Even tab of Profit & Loss: the sales at which these dates' contribution margin pays their
// fixed costs exactly (@app/shared/profit `breakEven`), the store's actual sales beside them, a chart of
// revenue and total costs as orders grow, and a "what if" that works out the profit at any number of
// orders. The figures are actual; the what-if is an estimate, and says so: it keeps these dates'
// average order, variable cost per order and fixed costs.
// ---------------------------------------------------------------------------

export function BreakEvenTab({ a }: { a: StatementAnswer }) {
  const t = a.total;
  const money = (n: number | null | undefined) => (n === null || n === undefined ? null : fmtMoney(n, a.currency));
  const be = t.breakEven;
  const p = t.perOrder;
  const why = whyNoProfit(t);
  const reached = be.revenue !== null && t.revenue !== null ? t.revenue >= be.revenue : null;
  return (
    <>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" aria-label="Break-even figures">
        <MiniTile label="Break-even revenue" value={money(be.revenue)} help="The revenue before tax at which these dates' contribution margin pays their fixed costs exactly: fixed costs ÷ contribution margin ratio." testid="pl-be-revenue" />
        <MiniTile label="Break-even orders" value={be.orders === null ? null : fmtNum(be.orders)} help="The orders needed at these dates' average order: break-even revenue ÷ revenue per order, rounded up." testid="pl-be-orders" />
        <MiniTile label="Fixed costs" value={money(t.fixedCosts)} help="These dates' share of the costs you pay whatever you sell." testid="pl-be-fixed" />
        <MiniTile label="Variable cost per order" value={money(p.variableCosts)} help="Product costs, advertising and your other variable costs, ÷ orders." testid="pl-be-variable-per-order" />
        <MiniTile label="Contribution per order" value={money(p.contribution)} signed={p.contribution} help="Revenue per order less variable cost per order: what each order adds towards the fixed costs." testid="pl-be-contribution-per-order" />
        <MiniTile
          label="Margin of safety"
          value={be.marginOfSafety === null ? null : fmtPct(be.marginOfSafety)}
          signed={be.marginOfSafety}
          help="How far revenue is above break-even, as a share of revenue. Below 0: sales are short of break-even by that much."
          testid="pl-be-safety"
        />
      </section>

      {be.reachable === false && (
        <div className="card border-danger/30 bg-danger/5 text-sm" data-testid="pl-be-unreachable">
          <p className="font-medium text-danger">No amount of sales breaks even at these costs</p>
          <p className="mt-0.5 text-muted">Each order costs more in product costs, advertising and other variable costs than it brings in, so selling more only grows the loss. Raise prices or lower the cost per order first.</p>
        </div>
      )}
      {be.reachable === null && why && (
        <div className="card border-warn/30 bg-warn/5 text-sm text-muted" data-testid="pl-be-missing">
          Break-even can&apos;t be worked out for these dates yet: {why}
        </div>
      )}

      {be.revenue !== null && t.revenue !== null && (
        <PlCard id="pl-be-progress" icon={<Target className="h-5 w-5" />} tone={reached ? "var(--good)" : "var(--warn)"} title="Actual Sales vs Break-Even" sub={reached ? "These dates' sales are past break-even: every order beyond it adds to profit." : "These dates' sales are short of break-even: the fixed costs aren't paid yet."}>
          <Progress actual={t.revenue} target={be.revenue} currency={a.currency} orders={t.orders} targetOrders={be.orders} />
        </PlCard>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <PlCard id="pl-be-chart" icon={<ChartLine className="h-5 w-5" />} tone="var(--viz-cat-1)" title="Break-Even Chart" sub="Revenue and total costs as orders grow: where the lines cross, the store breaks even." className="xl:col-span-2">
          {p.revenue !== null && p.variableCosts !== null && be.reachable ? (
            <Chart revenuePerOrder={p.revenue} variablePerOrder={p.variableCosts} fixed={t.fixedCosts} orders={t.orders ?? 0} breakEvenOrders={be.revenue! / p.revenue} currency={a.currency} />
          ) : (
            <p className="rounded-lg border border-dashed border-border px-3 py-10 text-center text-sm text-muted">{be.reachable === false ? "No crossing: costs grow faster than revenue with every order." : `${MISSING}: nothing to draw until break-even can be worked out.`}</p>
          )}
        </PlCard>
        <WhatIf a={a} />
      </div>
      <p className="px-1 text-xs text-muted">
        Break-even here is operating break-even: interest, income tax and depreciation come after it. It assumes these dates&apos; mix of sales and costs; a longer range gives a steadier figure.
      </p>
    </>
  );
}

function Progress({ actual, target, currency, orders, targetOrders }: { actual: number; target: number; currency: string; orders: number | null; targetOrders: number | null }) {
  const share = target > 0 ? Math.max(0, actual) / target : 1;
  return (
    <div data-testid="pl-be-progress-bar">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span>
          <b className="tabular-nums">{fmtMoney(actual, currency)}</b> <span className="text-muted">actual revenue{orders !== null ? ` · ${fmtNum(orders)} orders` : ""}</span>
        </span>
        <span className="text-muted">
          break-even <b className="text-text tabular-nums">{fmtMoney(target, currency)}</b>
          {targetOrders !== null ? ` · ${fmtNum(targetOrders)} orders` : ""}
        </span>
      </div>
      <div
        className="relative mt-2 h-3 overflow-hidden rounded-full bg-home-soft"
        role="meter"
        aria-label="Revenue as a share of break-even revenue"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(share, 1) * 100)}
        aria-valuetext={fmtPct(share)}
      >
        <div className="h-full rounded-full" style={{ width: `${Math.min(share, 1) * 100}%`, background: share >= 1 ? "var(--good)" : "var(--warn)" }} />
      </div>
      <p className="mt-1.5 text-xs text-muted">{fmtPct(share)} of break-even revenue.</p>
    </div>
  );
}

/** Revenue and total costs as straight lines over orders, with break-even and the actual orders marked. */
function Chart({ revenuePerOrder, variablePerOrder, fixed, orders, breakEvenOrders, currency }: { revenuePerOrder: number; variablePerOrder: number; fixed: number; orders: number; breakEvenOrders: number; currency: string }) {
  const W = 640;
  const H = 280;
  const pad = { l: 64, r: 16, t: 16, b: 36 };
  const xMax = Math.max(1, Math.ceil(Math.max(breakEvenOrders, orders) * 1.5));
  const yMax = Math.max(revenuePerOrder * xMax, fixed + variablePerOrder * xMax, 1);
  const x = (o: number) => pad.l + (o / xMax) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / yMax) * (H - pad.t - pad.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const beY = revenuePerOrder * breakEvenOrders;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Break-even at about ${fmtNum(Math.ceil(breakEvenOrders))} orders and ${fmtMoney(beY, currency)} of revenue`} data-testid="pl-be-svg">
        {ticks.map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={y(yMax * f)} y2={y(yMax * f)} stroke="var(--border)" strokeWidth={1} />
            <text x={pad.l - 8} y={y(yMax * f) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">
              {fmtMoneyCompact(yMax * f, currency)}
            </text>
            <text x={x(xMax * f)} y={H - pad.b + 18} textAnchor="middle" fontSize={11} fill="var(--muted)">
              {fmtNum(Math.round(xMax * f))}
            </text>
          </g>
        ))}
        <text x={(W + pad.l) / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="var(--muted)">
          Orders
        </text>
        {/* Loss before the crossing, profit after it. */}
        <polygon points={`${x(0)},${y(0)} ${x(0)},${y(fixed)} ${x(breakEvenOrders)},${y(beY)}`} fill="var(--danger)" opacity={0.08} />
        <polygon points={`${x(breakEvenOrders)},${y(beY)} ${x(xMax)},${y(revenuePerOrder * xMax)} ${x(xMax)},${y(fixed + variablePerOrder * xMax)}`} fill="var(--good)" opacity={0.1} />
        <line x1={x(0)} x2={x(xMax)} y1={y(fixed)} y2={y(fixed)} stroke="var(--rose)" strokeWidth={1.5} strokeDasharray="5 4" />
        <line x1={x(0)} x2={x(xMax)} y1={y(fixed)} y2={y(fixed + variablePerOrder * xMax)} stroke="var(--danger)" strokeWidth={2.5} />
        <line x1={x(0)} x2={x(xMax)} y1={y(0)} y2={y(revenuePerOrder * xMax)} stroke="var(--good)" strokeWidth={2.5} />
        <line x1={x(breakEvenOrders)} x2={x(breakEvenOrders)} y1={y(0)} y2={y(beY)} stroke="var(--muted)" strokeDasharray="3 3" />
        <circle cx={x(breakEvenOrders)} cy={y(beY)} r={5} fill="var(--surface)" stroke="var(--text)" strokeWidth={2} />
        {orders > 0 && (
          <g>
            <line x1={x(orders)} x2={x(orders)} y1={pad.t} y2={H - pad.b} stroke="var(--viz-cat-1)" strokeWidth={1.5} />
            <text x={x(orders) + (x(orders) > W - 120 ? -6 : 6)} y={pad.t + 12} textAnchor={x(orders) > W - 120 ? "end" : "start"} fontSize={11} fill="var(--viz-cat-1)" fontWeight={600}>
              Actual: {fmtNum(orders)} orders
            </text>
          </g>
        )}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <Key color="var(--good)">Revenue</Key>
        <Key color="var(--danger)">Total costs</Key>
        <Key color="var(--rose)" dashed>
          Fixed costs
        </Key>
        <span>
          ○ Break-even: about {fmtNum(Math.ceil(breakEvenOrders))} orders, {fmtMoney(beY, currency)}
        </span>
      </figcaption>
    </figure>
  );
}

function Key({ color, dashed, children }: { color: string; dashed?: boolean; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-block w-4" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />
      {children}
    </span>
  );
}

/** Profit at any number of orders, these dates' averages kept: an estimate, never the store's figures. */
function WhatIf({ a }: { a: StatementAnswer }) {
  const t = a.total;
  const p = t.perOrder;
  const id = useId();
  const actual = t.orders ?? 0;
  const max = Math.max(10, Math.ceil(Math.max(actual, t.breakEven.orders ?? 0) * 2));
  const [orders, setOrders] = useState(actual);
  const usable = p.revenue !== null && p.variableCosts !== null;
  const revenue = usable ? orders * p.revenue! : null;
  const variable = usable ? orders * p.variableCosts! : null;
  const profit = revenue !== null && variable !== null ? revenue - variable - t.fixedCosts : null;
  const money = (n: number | null) => (n === null ? MISSING : fmtMoney(n, a.currency));
  return (
    <PlCard id="pl-be-whatif" icon={<Calculator className="h-5 w-5" />} tone="var(--violet)" title="What If: Profit Forecast" sub={<>Estimate · the profit at another number of orders, with these dates&apos; average order and costs.</>}>
      {usable ? (
        <div className="space-y-3 text-sm">
          <label htmlFor={id} className="flex items-center justify-between gap-2 font-medium">
            Orders
            <input type="number" min={0} className="input h-8 w-24 py-0 text-right" value={orders} onChange={(e) => setOrders(Math.max(0, Math.round(Number(e.target.value) || 0)))} aria-label="Orders (number)" data-testid="pl-be-whatif-input" />
          </label>
          <input id={id} type="range" min={0} max={max} step={1} value={Math.min(orders, max)} onChange={(e) => setOrders(Number(e.target.value))} className="w-full accent-[var(--accent)]" data-testid="pl-be-whatif-range" />
          <dl className="space-y-1.5">
            <Row label="Revenue (before tax)" value={money(revenue)} />
            <Row label="− Variable costs" value={money(variable)} />
            <Row label="− Fixed costs" value={money(t.fixedCosts)} />
            <div className="flex justify-between border-t border-home-line pt-1.5 font-semibold">
              <dt>= Operating profit</dt>
              <dd className={`tabular-nums ${profit !== null && profit < 0 ? "text-danger" : "text-good"}`} data-testid="pl-be-whatif-profit">
                {money(profit === null ? null : Math.round(profit * 100) / 100)}
              </dd>
            </div>
          </dl>
          <button type="button" className="text-xs text-accent underline-offset-2 hover:underline" onClick={() => setOrders(actual)}>
            Back to the actual {fmtNum(actual)} orders
          </button>
        </div>
      ) : (
        <p className="text-sm text-muted">{MISSING}: the forecast needs these dates&apos; orders and every cost per order.</p>
      )}
    </PlCard>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
