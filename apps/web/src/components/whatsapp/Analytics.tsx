"use client";
import { useState } from "react";
import { Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Badge, Empty } from "@/components/dashboard/Primitives";
import { Card, FigureTile } from "@/components/PageKit";
import { fmtMoney, fmtNum, useApi } from "@/lib/api";
import { Chip, TableCard, TableHead, Th, ROW, TD } from "./MarketingKit";
import type { WaAnalytics } from "./types";
import { CAMPAIGN_DISPLAY_TONE, fmtShare } from "./WaUi";

// WhatsApp analytics (docs/whatsapp.md, "Analytics"): what was sent and what came of it, from the
// message records and the orders credited to a message. Orders credited by a discount code or a
// tracked link are the figures bizinsights stands behind; orders placed after a message, nothing
// more, are always shown apart and never added in.

const PERIODS = [7, 30, 90, 365] as const;

export function Analytics({ base }: { base: string }) {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const a = useApi<WaAnalytics>(`${base}/analytics?days=${days}`);
  const d = a.data;
  const cur = d?.currency ?? "USD";
  const peak = d ? Math.max(1, ...d.daily.map((x) => x.sent + x.failed)) : 1;

  return (
    <div className="space-y-4" data-testid="wa-analytics">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{d ? `${d.from} to ${d.to}` : ""}</p>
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
      {a.error ? (
        <LoadError what="the analytics" error={a.error} onRetry={() => void a.reload()} busy={a.loading} />
      ) : !d ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <FigureTile testId="wa-an-sent" title="Reached WhatsApp" value={fmtNum(d.messages.sent + d.messages.delivered + d.messages.read)} sub={`${fmtShare(d.messages.deliveryRate)} delivered · ${fmtShare(d.messages.readRate)} read`} />
            <FigureTile testId="wa-an-failed" title="Failed" value={fmtNum(d.messages.failed)} sub={`${fmtNum(d.messages.notSent)} not sent (each with its reason)`} />
            <FigureTile testId="wa-an-replies" title="Replies" value={fmtNum(d.messages.received)} sub={`${fmtNum(d.messages.optOuts)} opted out`} />
            <FigureTile
              testId="wa-an-revenue"
              title="Revenue from WhatsApp"
              value={fmtMoney(d.revenue.confident.revenue, cur)}
              sub={`${fmtNum(d.revenue.confident.orders)} orders by a code or a tracked link`}
              help="Only orders that used a campaign's discount code, or came after the customer opened a tracked link in a message. Cancelled orders are taken out."
            />
          </div>

          <Card id="wa-an-attribution" title="Orders credited to WhatsApp" aside={`Within ${d.revenue.windowDays} days of a message`}>
            <ul className="grid gap-2 sm:grid-cols-3">
              {d.revenue.kinds.map((k) => (
                <li key={k.attribution} className="rounded bg-home-soft px-3 py-2.5" data-testid={`wa-an-${k.attribution}`}>
                  <p className="text-xs text-muted">{k.label}</p>
                  {!k.confident && (
                    <p className="mt-1">
                      <Chip tone="warn">Not counted as WhatsApp revenue</Chip>
                    </p>
                  )}
                  <p className="mt-0.5 text-lg font-semibold tabular-nums">{fmtMoney(k.revenue, cur)}</p>
                  <p className="text-xs text-muted">
                    {fmtNum(k.orders)} order{k.orders === 1 ? "" : "s"} · {k.help}
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm">
              Recovered carts: <span className="font-semibold">{fmtNum(d.revenue.recoveredCarts.orders)}</span> orders, <span className="font-semibold">{fmtMoney(d.revenue.recoveredCarts.revenue, cur)}</span>
            </p>
          </Card>

          <Card id="wa-an-daily" title="Day by day" aside="Bars: messages that reached WhatsApp (dark) and failed (red). Replies below.">
            {d.daily.every((x) => x.sent + x.failed + x.replies === 0) ? (
              <Empty>No messages in this period.</Empty>
            ) : (
              <div className="flex h-36 items-end gap-px overflow-x-auto" role="img" aria-label="Messages per day">
                {d.daily.map((x) => (
                  <div key={x.day} className="flex h-full min-w-[6px] flex-1 flex-col justify-end" title={`${x.day}: ${x.sent} sent, ${x.delivered} delivered, ${x.read} read, ${x.failed} failed, ${x.replies} replies`}>
                    {x.failed > 0 && <div className="bg-danger" style={{ height: `${(x.failed / peak) * 100}%` }} />}
                    <div className="rounded-t-sm bg-accent" style={{ height: `${(x.sent / peak) * 100}%` }} />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <TableCard id="wa-an-campaigns" title="Campaigns" aside="Revenue counts orders that used the campaign's code or opened its tracked link.">
            {d.campaigns.length === 0 ? (
              <div className="px-5 pb-5 sm:px-6">
                <Empty>No campaigns sent in this period.</Empty>
              </div>
            ) : (
              <table className="w-full min-w-[52rem] text-sm">
                <TableHead>
                  <Th>Campaign</Th>
                  <Th right>Sent</Th>
                  <Th right>Delivered</Th>
                  <Th right>Read</Th>
                  <Th right>Failed</Th>
                  <Th right>Revenue</Th>
                  <Th right>After a message</Th>
                  <Th right>Cost</Th>
                  <Th right>Return</Th>
                </TableHead>
                <tbody>
                  {d.campaigns.map((c) => (
                    <tr key={c.id} className={ROW}>
                      <td className={TD}>
                        <p className="font-medium">{c.name}</p>
                        <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
                          <Badge tone={CAMPAIGN_DISPLAY_TONE[c.display] ?? "neutral"}>{c.displayLabel}</Badge> {c.objectiveLabel}
                        </p>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(c.sent)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(c.delivered)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtShare(c.readRate)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(c.failed)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtMoney(c.revenue.confident.revenue, cur)}</td>
                      <td className={`${TD} text-right text-muted tabular-nums`}>{fmtMoney(c.revenue.byAttribution.after_message.revenue, cur)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{c.cost == null ? "—" : fmtMoney(c.cost, cur)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{c.returnOnSpend == null ? "—" : `${c.returnOnSpend.toFixed(1)}×`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TableCard>

          <TableCard id="wa-an-automations" title="Automations">
            {d.automations.length === 0 ? (
              <div className="px-5 pb-5 sm:px-6">
                <Empty>No automations yet.</Empty>
              </div>
            ) : (
              <table className="w-full min-w-[48rem] text-sm">
                <TableHead>
                  <Th>Automation</Th>
                  <Th right>Triggered</Th>
                  <Th right>Skipped</Th>
                  <Th right>Reached WhatsApp</Th>
                  <Th right>Read</Th>
                  <Th right>Failed</Th>
                  <Th right>Revenue</Th>
                  <Th right>Recovered carts</Th>
                </TableHead>
                <tbody>
                  {d.automations.map((x) => (
                    <tr key={x.id} className={ROW}>
                      <td className={TD}>
                        <p className="font-medium">{x.name}</p>
                        <p className="text-xs text-muted">
                          {x.triggerLabel}
                          {x.testMode && " · test mode"}
                        </p>
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(x.runs)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(x.skipped)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(x.sent)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(x.read)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtNum(x.failed)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{fmtMoney(x.revenue.confident.revenue, cur)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{x.revenue.recoveredCarts.orders ? `${fmtNum(x.revenue.recoveredCarts.orders)} · ${fmtMoney(x.revenue.recoveredCarts.revenue, cur)}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TableCard>
        </>
      )}
    </div>
  );
}
