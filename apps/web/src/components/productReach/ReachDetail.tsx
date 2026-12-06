"use client";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { FUNNEL_DEVICE_LABEL, type FunnelDevice } from "@app/shared/funnel";
import { FigureTile, ShareRow } from "@/components/PageKit";
import { fmtDay } from "@/components/dashboard/format";
import { countryName, FunnelSection } from "@/components/funnel/FunnelUi";
import { fmtMoney, fmtNum } from "@/lib/api";
import { ReachJourney, ReachSources } from "./ReachOverview";
import { nameOf, num, pct, Thumb, TrendWord } from "./ReachUi";
import type { ProductReachAnswer, ReachCounts } from "./useProductReach";

/** Bars of one figure day by day (a gap where the day wasn't recorded), with the day under the mouse named. */
function DayBars({ days, label }: { days: Array<{ day: string; value: number | null }>; label: string }) {
  const max = Math.max(1, ...days.map((d) => d.value ?? 0));
  return (
    <div>
      <div className="flex h-36 items-end gap-px" role="img" aria-label={label}>
        {days.map((d) => (
          <div key={d.day} className="group relative flex h-full flex-1 items-end" title={`${fmtDay(d.day)}: ${d.value === null ? "not recorded" : fmtNum(d.value)}`}>
            <div className={`w-full rounded-t ${d.value === null ? "bg-transparent" : "bg-accent/80 group-hover:bg-accent"}`} style={{ height: `${d.value === null ? 0 : Math.max(2, (d.value / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      {days.length > 0 && (
        <div className="mt-1 flex justify-between text-xs text-muted">
          <span>{fmtDay(days[0]!.day)}</span>
          <span>{fmtDay(days[days.length - 1]!.day)}</span>
        </div>
      )}
    </div>
  );
}

function Breakdown({ title, rows, label }: { title: string; rows: ReachCounts[]; label: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.viewed));
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length ? (
        <ul className="mt-2 space-y-3">
          {rows.map((r) => (
            <ShareRow key={r.key} label={label(r.key)} value={`${fmtNum(r.viewed)} viewed`} fraction={r.viewed / max} sub={`${fmtNum(r.added)} added to cart${r.purchased !== null ? ` · ${fmtNum(r.purchased)} bought` : ""}`} />
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">No tracked visits.</p>
      )}
    </div>
  );
}

/** One product's own analytics: its figures, journey, days, devices, countries and sources. */
export function ReachDetail({ d, onBack }: { d: ProductReachAnswer; onBack: () => void }) {
  const det = d.detail!;
  const p = det.product;
  const cur = d.store.currency;
  return (
    <div className="space-y-5" data-testid="reach-detail">
      <button type="button" className="inline-flex items-center gap-1 text-sm text-accent hover:underline" onClick={onBack} data-print-hide>
        <ArrowLeft aria-hidden className="h-4 w-4" /> All products
      </button>
      <section className="card flex flex-wrap items-center gap-4">
        <Thumb p={p} size={72} />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">{nameOf(p)}</h2>
          <p className="mt-1 text-sm text-muted">
            {[p.sku ? `SKU ${p.sku}${p.skuCount > 1 ? ` +${p.skuCount - 1} more` : ""}` : null, p.price ? (p.price.min === p.price.max ? fmtMoney(p.price.min, cur) : `${fmtMoney(p.price.min, cur)} – ${fmtMoney(p.price.max, cur)}`) : null, p.collections.map((c) => c.title).join(", ") || null]
              .filter(Boolean)
              .join(" · ") || (p.productId ? "" : "Not in your Shopify catalog any more")}
          </p>
          <p className="mt-1 flex flex-wrap gap-3 text-sm">
            <TrendWord trend={p.trend} />
            {p.url && (
              <a className="inline-flex items-center gap-1 text-accent underline underline-offset-2" href={p.url} target="_blank" rel="noreferrer">
                View in your store <ExternalLink aria-hidden className="h-3.5 w-3.5" />
              </a>
            )}
            {p.productId && (
              <a className="inline-flex items-center gap-1 text-accent underline underline-offset-2" href={`https://${d.store.shopDomain}/admin/products/${p.productId}`} target="_blank" rel="noreferrer">
                Open in Shopify <ExternalLink aria-hidden className="h-3.5 w-3.5" />
              </a>
            )}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <FigureTile title="Shoppers reached" value={fmtNum(p.reach)} sub={`${fmtNum(p.returningViewers)} came back to it on another day`} help="Different tracked browsers that saw it in a list or opened its page." />
        <FigureTile title="Page views" value={fmtNum(p.views ?? p.viewed)} sub={`in ${fmtNum(p.viewed)} visits`} />
        <FigureTile title="Opened from lists" value={pct(p.clickThrough)} sub={p.listed === null ? "lists not recorded yet" : `of ${fmtNum(p.listed)} visits that saw it in a list`} help="Of the visits that saw it on a collection page or in search results, the share that opened it." />
        <FigureTile title="Engaged" value={pct(p.engagement)} sub="of viewing visits did more: added it or browsed on" help="Visits that opened its page and then added it to the cart, went to checkout, or went on to another page of your store." />
        <FigureTile title="Left from its page" value={pct(p.exitRate)} sub={`bounce ${pct(p.bounceRate)} of ${fmtNum(p.landed)} landings`} help="Exit: viewing visits whose last page was this one, without buying. Bounce: visits that landed on it and left without seeing another page." />
        {p.revenue !== undefined ? (
          <FigureTile title="Sales" value={fmtMoney(p.revenue, cur)} sub={`${fmtNum(p.orders ?? 0)} orders · ${fmtNum(p.units ?? 0)} items${p.paidRevenue !== undefined && p.revenue > 0 ? ` · ${pct(p.paidRevenue / p.revenue)} from ads` : ""}`} help="From your Shopify orders: net sales after discounts and returns, before tax." />
        ) : (
          <FigureTile title="Bought (tracked)" value={num(p.purchased)} sub={`conversion ${pct(p.conversion)}`} />
        )}
      </div>

      <ReachJourney d={{ summary: { listed: p.listed, viewed: p.viewed, added: p.added, checkouts: p.checkouts, purchased: p.purchased } }} title="This product's customer journey" />

      <FunnelSection id="days" title="Day by day" sub="Visits that opened its page each day. Hover a bar for the day.">
        <DayBars days={det.daily.map((x) => ({ day: x.day, value: x.viewed }))} label={`Visits that viewed ${nameOf(p)}, day by day`} />
      </FunnelSection>

      <FunnelSection id="who" title="Who looks at it" sub="Tracked visits that opened, added and bought it, by device and country.">
        <div className="grid gap-6 md:grid-cols-2">
          <Breakdown title="Device" rows={det.devices} label={(k) => (k === "not_recorded" ? "Not recorded" : (FUNNEL_DEVICE_LABEL[k as FunnelDevice] ?? k))} />
          <Breakdown title="Country" rows={det.countries} label={(k) => (k === "not_recorded" ? "Not recorded" : k === "unknown" ? "Country unknown" : countryName(k))} />
        </div>
      </FunnelSection>

      <ReachSources d={d} />
    </div>
  );
}
