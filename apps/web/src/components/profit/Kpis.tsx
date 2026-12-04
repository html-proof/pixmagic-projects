"use client";
import type { ReactNode } from "react";
import { Coins, Percent, ShoppingCart, Wallet } from "lucide-react";
import { HelpTip } from "@/components/PageKit";
import { fmtMoney, fmtPct } from "@/lib/api";
import { IconTile } from "./PlKit";
import { marginHealth, toneOf, TONE_TEXT } from "./profitUi";
import type { StatementAnswer } from "./useStatement";

// ---------------------------------------------------------------------------
// The four figures at the top of Profit & Loss (the owner's brief, 4 Dec 2026: "how much money they
// made, how much they spent, and whether the business is healthy within 5 seconds"): Revenue,
// Expenses, Net Profit and Profit Margin, each with one plain line under it. These are the page's
// one source for each figure; no other card on the Overview repeats them as a tile. A figure that
// can't be given says what is missing and points at the checklist, never a 0.
// ---------------------------------------------------------------------------

/** Where a figure that can't be given sends the reader: the checklist that says what to fix. */
function NeedsAttention({ what }: { what: string }) {
  return (
    <span className="text-base font-medium text-warn">
      <a href="#pl-checklist" className="underline-offset-2 hover:underline" data-print-hide>
        {what}
      </a>
    </span>
  );
}

function Kpi({ tone, icon, label, help, value, valueTone, badge, note, testid }: { tone: string; icon: ReactNode; label: string; help: ReactNode; value: ReactNode; valueTone?: string; badge?: ReactNode; note?: ReactNode; testid: string }) {
  return (
    <div className="home-card animate-rise flex min-w-0 items-start gap-3 p-4 sm:p-5" style={{ backgroundImage: `linear-gradient(135deg, color-mix(in oklab, ${tone} 8%, var(--surface)) 0%, var(--surface) 70%)` }} data-testid={testid}>
      <IconTile tone={tone} size="lg">
        {icon}
      </IconTile>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 text-sm text-muted">
          <span className="truncate">{label}</span>
          <HelpTip label={label}>{help}</HelpTip>
          {badge}
        </p>
        <p className={`mt-1 truncate text-[1.7rem] leading-9 font-semibold tracking-[-0.02em] tabular-nums ${valueTone ?? ""}`} data-testid={`${testid}-value`}>
          {value}
        </p>
        {note && <p className="mt-1 text-xs text-muted">{note}</p>}
      </div>
    </div>
  );
}

const HEALTH_STYLE = { healthy: "bg-good/12 text-good", ok: "bg-info/12 text-info", thin: "bg-warn/15 text-warn", loss: "bg-danger/12 text-danger" } as const;
const HEALTH_WORD = { healthy: "Healthy", ok: "OK", thin: "Thin", loss: "Loss" } as const;

export function KpiCards({ a }: { a: StatementAnswer }) {
  const t = a.total;
  const money = (n: number) => fmtMoney(n, a.currency);
  const profitTone = toneOf(t.netProfit);
  const health = marginHealth(t.netMargin);
  return (
    <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Profit overview" data-testid="pl-overview">
      <Kpi
        tone="var(--good)"
        icon={<Wallet className="h-5 w-5" />}
        label="Revenue"
        help="What you kept from your sales before any cost: your sales after discounts and returns, plus the shipping you charged. The sales tax you collected (GST or VAT) isn't yours, so it is left out."
        value={t.revenue === null ? <NeedsAttention what="Sales missing" /> : money(t.revenue)}
        note={
          t.totalSales !== null && t.taxes !== null ? (
            <>
              Customers paid <span className="font-medium text-text tabular-nums" data-testid="pl-card-total-sales-value">{money(t.totalSales)}</span>, of which {money(t.taxes)} was tax.
            </>
          ) : undefined
        }
        testid="pl-card-revenue"
      />
      <Kpi
        tone="var(--rose)"
        icon={<ShoppingCart className="h-5 w-5" />}
        label="Expenses"
        help="Everything you spent in these dates, each counted once: what your products cost you, advertising, your other costs and your fixed costs' share."
        value={t.totalExpenses === null ? <NeedsAttention what="A cost is missing" /> : money(t.totalExpenses)}
        note={t.totalExpenses === null && t.afterKnownCosts !== null && t.revenue !== null ? `${money(Math.max(0, Math.round((t.revenue - t.afterKnownCosts) * 100) / 100))} of costs known so far.` : "Product costs, advertising and your own costs."}
        testid="pl-card-expenses"
      />
      <Kpi
        tone="var(--violet)"
        icon={<Coins className="h-5 w-5" />}
        label="Net Profit"
        help="What is left for you: revenue less expenses."
        value={t.netProfit === null ? <NeedsAttention what="Can't work out yet" /> : money(t.netProfit)}
        valueTone={profitTone ? TONE_TEXT[profitTone] : undefined}
        note={
          t.netProfit === null ? (
            t.afterKnownCosts !== null ? (
              // The server's "left after the costs known so far": the most the profit can be, never called profit.
              <span data-testid="pl-card-profit-known">
                <span className="font-medium text-text tabular-nums">{money(t.afterKnownCosts)}</span> left after the costs known so far.
              </span>
            ) : (
              "The checklist below says what is missing."
            )
          ) : t.netProfit < 0 ? (
            "You spent more than you made."
          ) : t.netProfit === 0 ? (
            "You broke even."
          ) : (
            "What you kept after every cost."
          )
        }
        testid="pl-card-profit"
      />
      <Kpi
        tone="var(--info)"
        icon={<Percent className="h-5 w-5" />}
        label="Profit Margin"
        help="Of every 100 of revenue, how much is profit. Above 20% is healthy for most online stores; under 10% is thin."
        value={t.netMargin === null ? <span className="text-muted">—</span> : fmtPct(t.netMargin)}
        valueTone={profitTone ? TONE_TEXT[profitTone] : undefined}
        badge={
          health && (
            <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold ${HEALTH_STYLE[health]}`} data-testid="pl-health">
              {HEALTH_WORD[health]}
            </span>
          )
        }
        note={
          t.netMargin === null
            ? "Shown once net profit is known."
            : `You ${t.netMargin < 0 ? "lose" : "keep"} ${fmtMoney(Math.abs(t.netMargin * 100), a.currency)} of every ${fmtMoney(100, a.currency)} of revenue.`
        }
        testid="pl-card-margin"
      />
    </section>
  );
}
