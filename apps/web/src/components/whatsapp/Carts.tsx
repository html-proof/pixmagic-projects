"use client";
import Link from "next/link";
import { useState } from "react";
import { waitLabel } from "@app/shared/whatsappMarketing";
import { Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Badge, Empty, type Tone } from "@/components/dashboard/Primitives";
import { FigureTile } from "@/components/PageKit";
import { Alert } from "@/components/ui";
import { fmtMoney, useApi } from "@/lib/api";
import { FactsLine, TableCard, TableHead, Th, ROW, TD } from "./MarketingKit";
import { fmtWhen, plural, usePagedList } from "./ListUi";
import { TimelineDrawer } from "./Timeline";
import type { WaCart, WaCartsResponse, WaOverview } from "./types";
import { fmtShare, waHref } from "./WaUi";

// Abandoned carts (docs/whatsapp.md, "Recovered carts and revenue"): the checkouts cart reminders saw,
// each with the reminders it got and what became of it. Recorded only while a cart automation is on;
// a checkout is "recovered" when it was finished after a reminder reached WhatsApp.

const STATUS: Record<WaCart["status"], { label: string; tone: Tone }> = {
  open: { label: "Not finished", tone: "warn" },
  recovered: { label: "Recovered", tone: "good" },
  completed: { label: "Bought before a reminder", tone: "neutral" },
};

const PERIODS = [7, 30, 90] as const;

export function Carts({ base, overview }: { base: string; overview: WaOverview }) {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [status, setStatus] = useState<"" | WaCart["status"]>("");
  const [timeline, setTimeline] = useState<string | null>(null);
  const q = new URLSearchParams({ days: String(days), ...(status ? { status } : {}) }).toString();
  const summary = useApi<WaCartsResponse>(`${base}/carts?days=${days}`);
  const list = usePagedList<WaCart>(`${base}/carts?${q}`, "carts");
  const tz = overview.store.timezone;
  const s = summary.data;
  const cur = s?.currency ?? "USD";

  return (
    <div className="space-y-4" data-testid="wa-carts">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FactsLine
          testId="wa-carts-facts"
          items={s ? [`${plural(s.totals.recovered, "cart")} recovered`, `${fmtMoney(s.totals.recoveredRevenue, cur)} recovered revenue`, `last ${days} days`] : []}
        />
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

      {s && !s.recording && (
        <Alert kind="info">
          Carts are recorded only while a cart reminder automation is on.{" "}
          <Link href={waHref("start", { recipe: "recover_carts" })} className="font-medium underline">
            Set up cart reminders
          </Link>{" "}
          to start recovering them.
        </Alert>
      )}

      {summary.error ? (
        <LoadError what="the carts" error={summary.error} onRetry={() => void summary.reload()} busy={summary.loading} />
      ) : !s ? (
        <Skeleton lines={2} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <FigureTile testId="wa-carts-left" title="Carts left" value={s.totals.carts} sub={`${s.totals.open} not finished, worth ${fmtMoney(s.totals.openValue, cur)}`} />
          <FigureTile testId="wa-carts-recovered" title="Recovered" value={s.totals.recovered} sub={`${fmtShare(s.totals.recoveryRate)} of the carts left`} help="Finished after a reminder reached WhatsApp. Bought before any reminder doesn't count." />
          <FigureTile testId="wa-carts-revenue" title="Recovered revenue" value={fmtMoney(s.totals.recoveredRevenue, cur)} sub={plural(s.totals.recoveredOrders, "order")} help="Orders that finished a checkout a reminder had reached; cancelled orders are taken out." />
          <FigureTile testId="wa-carts-clicks" title="Opened the link" value={s.totals.linkClicks} sub={overview.settings.trackLinks ? "Customers who opened a reminder's checkout link." : "Turn on link tracking in Settings to count these."} />
        </div>
      )}

      <TableCard
        id="wa-carts-list"
        title="Checkouts"
        aside="Newest first. A reminder that wasn't sent says why."
        actions={
          <select className="input h-9 w-auto py-1" aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">All</option>
            <option value="open">Not finished</option>
            <option value="recovered">Recovered</option>
            <option value="completed">Bought before a reminder</option>
          </select>
        }
      >
        {list.error ? (
          <div className="px-5 pb-5">
            <LoadError what="the checkouts" error={list.error} onRetry={() => void list.reload()} busy={list.loading} />
          </div>
        ) : !list.rows ? (
          <div className="px-5 pb-5">
            <Skeleton lines={3} />
          </div>
        ) : list.rows.length === 0 ? (
          <div className="px-5 pb-5 sm:px-6">
            <Empty>No checkouts in this period.</Empty>
          </div>
        ) : (
          <table className="w-full min-w-[44rem] text-sm">
            <TableHead>
              <Th>Customer</Th>
              <Th>Cart</Th>
              <Th>Reminders</Th>
              <Th>Status</Th>
            </TableHead>
            <tbody>
              {list.rows.map((k) => (
                <tr key={k.id} className={ROW}>
                  <td className={TD}>
                    <p className="font-medium">{k.phone ?? "No number given"}</p>
                    <p className="text-xs text-muted">Started {fmtWhen(k.startedAt, tz)}</p>
                    {k.contactId && overview.can.contacts && (
                      <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" onClick={() => setTimeline(k.contactId)}>
                        Timeline
                      </button>
                    )}
                  </td>
                  <td className={TD}>
                    <p>{k.items ?? plural(k.itemCount, "item")}</p>
                    <p className="text-xs text-muted">{k.total != null ? fmtMoney(k.total, k.currency) : "—"}</p>
                  </td>
                  <td className={TD}>
                    {k.reminders.length === 0 ? (
                      <span className="text-xs text-muted">None yet</span>
                    ) : (
                      <ul className="space-y-1">
                        {k.reminders.map((r) => (
                          <li key={`${r.automationId}-${r.at}`} className="text-xs">
                            <span className="font-medium">{r.automation ?? "Reminder"}</span>
                            {r.delayMinutes != null && <span className="text-muted"> · after {waitLabel(r.delayMinutes).toLowerCase()}</span>}
                            <span className="block text-muted">
                              {r.outcome === "skipped" ? `Not sent: ${r.reasonLabel ?? r.reason ?? "skipped"}` : (r.messageStatusLabel ?? "Queued")}
                              {r.testMode && " (test mode)"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {k.linkClickedAt && <p className="mt-1 text-xs text-good">Opened the link {fmtWhen(k.linkClickedAt, tz)}</p>}
                  </td>
                  <td className={TD}>
                    <Badge tone={STATUS[k.status].tone}>{STATUS[k.status].label}</Badge>
                    {k.order && (
                      <p className="mt-1 text-xs text-muted">
                        {k.order.name ?? "Order"}
                        {k.order.total != null && ` · ${fmtMoney(k.order.total, k.currency)}`}
                      </p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list.cursor && (
          <div className="border-t border-home-line px-5 py-3 sm:px-6">
            <button type="button" className="home-btn h-8" onClick={list.loadMore} disabled={list.loading}>
              {list.loading ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </TableCard>
      {timeline && <TimelineDrawer base={base} contactId={timeline} timeZone={tz} onClose={() => setTimeline(null)} />}
    </div>
  );
}
