"use client";
import Link from "next/link";
import { useState } from "react";
import { FUNNEL_STEP_LABEL } from "@app/shared/funnel";
import { useApp } from "@/components/AppContext";
import { Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Empty } from "@/components/dashboard/Primitives";
import { Card, FigureTile, ShareRow } from "@/components/PageKit";
import { Alert } from "@/components/ui";
import { fmtNum, fmtPct, useApi } from "@/lib/api";
import { TableCard, TableHead, Th, ROW, TD } from "./MarketingKit";
import type { WaVisitors } from "./types";
import { waHref } from "./WaUi";

// Website visitors (docs/whatsapp.md, "Website visitors"): the Shopping Funnel's anonymous counts, read
// here for what WhatsApp can do with them. A visitor is never a person bizinsights can message: only
// shoppers who give their number at checkout (Abandoned carts) or write to the store become contacts.

const PERIODS = [7, 30, 90] as const;

export function Visitors({ base }: { base: string }) {
  const { allowed } = useApp();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const may = allowed("analytics.conversion");
  const v = useApi<WaVisitors>(may ? `${base}/visitors?days=${days}` : null);

  if (!may) return <Alert kind="info">Seeing the store&apos;s visitors needs the &ldquo;View conversion&rdquo; permission. Ask the workspace&apos;s owner for it.</Alert>;
  const d = v.data;
  const top = d ? Math.max(1, ...d.steps.map((s) => s.reached)) : 1;
  return (
    <div className="space-y-4" data-testid="wa-visitors">
      <Alert kind="info">{d?.note ?? "Visitors are anonymous: they can't be messaged."}</Alert>
      <div className="flex justify-end">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Period</span>
          <select className="input h-9 w-auto py-1" value={days} onChange={(e) => setDays(Number(e.target.value) as (typeof PERIODS)[number])}>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                Last {p} days
              </option>
            ))}
          </select>
        </label>
      </div>
      {v.error ? (
        <LoadError what="the visitors" error={v.error} onRetry={() => void v.reload()} busy={v.loading} />
      ) : !d ? (
        <Skeleton lines={4} />
      ) : !d.pixel.installed && d.visits === 0 ? (
        <Alert kind="info">The store&apos;s visitors are counted by bizinsights&apos; Shopify pixel, which isn&apos;t in place yet. Reconnect the store from Settings to add it.</Alert>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <FigureTile testId="wa-visits" title="Visits" value={fmtNum(d.visits)} sub={`${fmtNum(d.visitors)} browsers, ${fmtNum(d.returningVisitors)} came back`} help="One browser on one day, as the Shopping Funnel counts them. Only shoppers who allowed analytics are counted." />
            <FigureTile testId="wa-purchases" title="Bought" value={fmtNum(d.purchases)} sub={`${fmtPct(d.conversionRate)} of visits`} />
            <FigureTile testId="wa-checkouts-left" title="Left at checkout" value={d.checkouts ? fmtNum(d.checkouts.left) : "—"} sub={d.checkouts ? `of ${fmtNum(d.checkouts.started)} who started one` : "Not counted for this period yet."} />
            <FigureTile
              testId="wa-reachable"
              title="Reachable on WhatsApp"
              value={fmtNum(d.reachable.withNumber)}
              sub={d.reachable.recording ? "Checkouts that left a WhatsApp number (a reminder still needs their consent)." : "Turn on cart reminders to see these."}
              help="Only a shopper who types their number at checkout can get a cart reminder, and only if they agreed to messages. Everyone else stays anonymous."
            />
          </div>
          <Card id="wa-visitor-steps" title="How far visits got" aside={d.pixel.historyFrom ? `Counted from ${d.pixel.historyFrom}` : undefined}>
            <ul className="space-y-3">
              {d.steps.map((s) => (
                <ShareRow key={s.step} label={FUNNEL_STEP_LABEL[s.step as keyof typeof FUNNEL_STEP_LABEL] ?? s.step} value={fmtNum(s.reached)} fraction={s.reached / top} sub={s.shareOfVisits != null ? `${fmtPct(s.shareOfVisits)} of visits` : undefined} />
              ))}
            </ul>
            <Link href="/funnel" className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
              Open the Shopping Funnel
            </Link>
          </Card>
          <TableCard id="wa-cart-products" title="Added to cart, not bought" aside="Products shoppers put in a cart more often than they bought: ideas for a campaign.">
            {d.cartProducts.length === 0 ? (
              <div className="px-5 pb-5 sm:px-6">
                <Empty>Nothing left in carts in this period.</Empty>
              </div>
            ) : (
              <table className="w-full min-w-[32rem] text-sm">
                <TableHead>
                  <Th>Product</Th>
                  <Th right>Viewed</Th>
                  <Th right>Added</Th>
                  <Th right>At checkout</Th>
                  <Th right>Bought</Th>
                </TableHead>
                <tbody>
                  {d.cartProducts.map((p) => (
                    <tr key={p.handle} className={ROW}>
                      <td className={`${TD} font-medium`}>{p.handle.replace(/-/g, " ")}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(p.viewed)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(p.added)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(p.checkout)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(p.bought)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TableCard>
          <p className="text-xs text-muted">
            To reach shoppers who left, use{" "}
            <Link href={waHref("carts")} className="font-medium text-accent hover:underline">
              Abandoned carts
            </Link>{" "}
            (those who gave their number) or a{" "}
            <Link href={waHref("campaigns")} className="font-medium text-accent hover:underline">
              campaign
            </Link>{" "}
            to customers who agreed to marketing.
          </p>
        </>
      )}
    </div>
  );
}
