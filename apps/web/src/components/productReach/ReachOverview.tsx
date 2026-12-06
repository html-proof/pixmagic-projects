"use client";
import { useState } from "react";
import { Lightbulb } from "lucide-react";
import { REACH_CHANNEL_LABEL, REACH_LEADER_LABEL, REACH_LEADERS, reachLeaders, type ReachInsight, type ReachLeader } from "@app/shared/productReach";
import { FigureTile, ShareRow } from "@/components/PageKit";
import { fmtDay } from "@/components/dashboard/format";
import { FunnelSection, InfoTip } from "@/components/funnel/FunnelUi";
import { fmtMoney, fmtNum, fmtPct } from "@/lib/api";
import { nameOf, num, pct, Thumb } from "./ReachUi";
import type { ProductReachAnswer, ReachProduct } from "./useProductReach";

/** The headline numbers for the products asked about. */
export function ReachSummary({ d }: { d: ProductReachAnswer }) {
  const s = d.summary;
  const cur = d.store.currency;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="reach-summary">
      <FigureTile title="Shoppers reached" value={fmtNum(s.reach)} sub={`of ${fmtNum(s.browsers)} tracked shoppers`} help="Different browsers that saw a product in a list or opened its page. One person on two devices counts twice; shoppers who decline tracking aren't counted." />
      <FigureTile title="Product page views" value={s.views === null ? fmtNum(s.viewed) : fmtNum(s.views)} sub={s.views === null ? "visits that opened a product (each opening not recorded)" : `in ${fmtNum(s.viewed)} visits`} help="How many times product pages were opened by tracked shoppers." />
      <FigureTile title="Seen in lists" value={num(s.impressions)} sub={s.listed === null ? "collection and search impressions start once the updated tracking is live" : `in ${fmtNum(s.listed)} visits`} help="How many times products were shown on a collection page or in search results." />
      <FigureTile title="Added to cart" value={fmtNum(s.added)} sub={s.abandoned === null ? "visits" : `visits · ${fmtNum(s.abandoned)} left without buying`} help="Visits that added a product to the cart, from its page or straight from a list." />
      <FigureTile title="Bought (tracked)" value={num(s.purchased)} sub={s.purchased !== null && s.viewed ? `${fmtPct(s.purchased / s.viewed)} of visits that viewed a product` : "visits that completed a checkout"} help="Tracked visits that completed a checkout holding a product. Your orders below count every order, tracked or not." />
      {s.revenue !== undefined ? (
        <FigureTile title="Product sales" value={fmtMoney(s.revenue, cur)} sub={s.orders !== undefined ? `${fmtNum(s.orders)} orders · ${fmtNum(s.units ?? 0)} items` : `${fmtNum(s.units ?? 0)} items`} help="Net sales of these products from your Shopify orders (after discounts and returns, before tax and shipping)." />
      ) : (
        <FigureTile title="Visits" value={fmtNum(s.visits)} sub="tracked visits to your store" />
      )}
    </div>
  );
}

/** The journey: seen in a list → opened → added to cart → checkout → bought, with where visits drop off. */
export function ReachJourney({ d, title = "How shoppers move through your products", onPick }: { d: { summary: Pick<ProductReachAnswer["summary"], "listed" | "viewed" | "added" | "checkouts" | "purchased"> }; title?: string; onPick?: (key: string) => void }) {
  const s = d.summary;
  const steps: Array<{ key: string; label: string; value: number | null; help: string }> = [
    { key: "listed", label: "Saw it in a list", value: s.listed, help: "Visits that saw the product on a collection page or in search results." },
    { key: "views", label: "Opened the product", value: s.viewed, help: "Visits that opened the product's page." },
    { key: "added", label: "Added to cart", value: s.added, help: "Visits that added it to the cart (on its page, or a quick add from a list)." },
    { key: "checkouts", label: "Started checkout", value: s.checkouts, help: "Visits that started a checkout holding it." },
    { key: "purchased", label: "Bought", value: s.purchased, help: "Visits that completed that checkout." },
  ];
  const max = Math.max(1, ...steps.map((x) => x.value ?? 0));
  const [open, setOpen] = useState<string | null>(null);
  return (
    <FunnelSection id="journey" title={title} sub={`Each bar is tracked visits. Click a step to see what it means${onPick ? " and sort the products by it" : ""}.`}>
      <ol className="space-y-2" data-testid="reach-journey">
        {steps.map((x, i) => {
          const prev = i > 0 ? steps[i - 1]!.value : null;
          // A share of the step before only where the step is part of it (quick adds skip opening the page).
          const share = prev !== null && x.value !== null && prev > 0 && x.value <= prev ? x.value / prev : null;
          const lost = prev !== null && x.value !== null && x.value <= prev ? prev - x.value : null;
          return (
            <li key={x.key}>
              <button
                type="button"
                className={`w-full rounded-lg px-2 py-1.5 text-left hover:bg-bg ${open === x.key ? "bg-bg" : ""}`}
                onClick={() => {
                  setOpen(open === x.key ? null : x.key);
                  onPick?.(x.key);
                }}
                aria-expanded={open === x.key}
              >
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">{x.label}</span>
                  <span className="tabular-nums">
                    {num(x.value)}
                    {share !== null && <span className="ml-2 text-xs text-muted">{fmtPct(share)} of the step before</span>}
                  </span>
                </div>
                <div aria-hidden className="mt-1 h-3 overflow-hidden rounded-full bg-home-soft">
                  <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${((x.value ?? 0) / max) * 100}%` }} />
                </div>
                {lost !== null && lost > 0 && <p className="mt-1 text-xs text-muted">{fmtNum(lost)} visits stopped before this step</p>}
              </button>
              {open === x.key && <p className="mx-2 mt-1 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">{x.help}</p>}
            </li>
          );
        })}
      </ol>
    </FunnelSection>
  );
}

function insightText(i: ReachInsight, currency: string): { title: string; body: string; tip: string } {
  const n = i.title ?? i.handle;
  switch (i.kind) {
    case "looked_not_added":
      return { title: `${n}: lots of looks, few add to cart`, body: `${fmtPct(i.added / i.viewed)} of the ${fmtNum(i.viewed)} visits that opened it added it to the cart, against ${fmtPct(i.storeRate)} for your other products.`, tip: "Check its price, photos, description, sizes and delivery information." };
    case "added_not_bought":
      return { title: `${n}: added to carts but rarely bought`, body: `${fmtNum(i.added)} visits added it to the cart and ${fmtNum(i.purchased)} of them bought it.`, tip: "Look at shipping costs and delivery times at checkout, stock of its variants, and a reminder for shoppers who leave." };
    case "listed_not_opened":
      return { title: `${n}: shown often, opened rarely`, body: `Seen in lists by ${fmtNum(i.listed)} visits; ${fmtPct(i.opened / i.listed)} opened it, against ${fmtPct(i.storeRate)} for your other products.`, tip: "Try a clearer main photo, a more descriptive name, or showing its price or a badge in the list." };
    case "rising":
      return { title: `${n}: growing interest`, body: `More visits opened it in the second half of these dates than the first (${fmtNum(i.viewed)} in all).`, tip: "Make sure it's in stock and consider featuring it on your home page or in ads." };
    case "falling":
      return { title: `${n}: interest is falling`, body: `Fewer visits opened it in the second half of these dates than the first (${fmtNum(i.viewed)} in all).`, tip: "Check whether an ad or link that sent shoppers to it stopped, or whether it moved down in its collection." };
    case "paid_sales":
      return { title: `${n}: sells mostly through ads`, body: `${fmtPct(i.paidShare)} of its ${fmtMoney(i.revenue, currency)} sales came from customers who arrived on an ad.`, tip: "Its ads are working; keep an eye on what they cost against these sales on the Advertising page." };
    case "organic_sales":
      return { title: `${n}: sells well without ads`, body: `${fmtPct(1 - i.paidShare)} of its ${fmtMoney(i.revenue, currency)} sales came from customers who didn't arrive on an ad.`, tip: "A good candidate to promote: shoppers already find and buy it on their own." };
  }
}

/** What stands out, in plain words, with what to try. */
export function ReachInsights({ d, onOpen }: { d: ProductReachAnswer; onOpen: (handle: string) => void }) {
  if (!d.insights.length) return null;
  return (
    <FunnelSection id="insights" title="What stands out" sub="Compared with your other products in the same dates. Suggestions are things to check, not proven causes.">
      <ul className="grid gap-3 md:grid-cols-2" data-testid="reach-insights">
        {d.insights.map((i, k) => {
          const t = insightText(i, d.store.currency);
          return (
            <li key={`${i.kind}-${i.handle}-${k}`} className="rounded-lg border border-border bg-surface p-3">
              <button type="button" className="text-left text-sm font-medium hover:underline" onClick={() => onOpen(i.handle)}>
                {t.title}
              </button>
              <p className="mt-1 text-sm text-muted">{t.body}</p>
              <p className="mt-2 flex gap-1.5 text-xs">
                <Lightbulb aria-hidden className="h-3.5 w-3.5 shrink-0 text-accent" />
                {t.tip}
              </p>
            </li>
          );
        })}
      </ul>
    </FunnelSection>
  );
}

const leaderValue = (l: ReachLeader, p: ReachProduct, currency: string) => {
  switch (l) {
    case "reach":
      return `${fmtNum(p.reach)} shoppers`;
    case "viewed":
    case "looked_not_bought":
    case "rising":
    case "falling":
      return `${fmtNum(p.viewed)} visits viewed`;
    case "conversion":
      return `${pct(p.conversion)} bought`;
    case "revenue":
      return fmtMoney(p.revenue ?? 0, currency);
    case "abandoned":
      return `${fmtNum(p.abandoned ?? 0)} carts left`;
  }
};

/** The products that stand out on each question, side by side. */
export function ReachLeaders({ d, onOpen }: { d: ProductReachAnswer; onOpen: (handle: string) => void }) {
  const lists = reachLeaders(d.products);
  const shown = REACH_LEADERS.filter((l) => lists[l].length > 0);
  if (!shown.length) return null;
  return (
    <FunnelSection id="leaders" title="Products compared" sub="The products that stand out in these dates. Rates are ranked only for products with 20 or more viewing visits.">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="reach-leaders">
        {shown.map((l) => (
          <div key={l} className="rounded-lg border border-border bg-surface p-3">
            <h3 className="text-sm font-semibold">{REACH_LEADER_LABEL[l]}</h3>
            <ol className="mt-2 space-y-1.5">
              {lists[l].map((p) => (
                <li key={p.handle}>
                  <button type="button" className="flex w-full items-center gap-2 text-left text-sm hover:underline" onClick={() => onOpen(p.handle)}>
                    <Thumb p={p} size={24} />
                    <span className="min-w-0 flex-1 truncate">{nameOf(p)}</span>
                    <span className="shrink-0 text-xs text-muted tabular-nums">{leaderValue(l, p, d.store.currency)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </FunnelSection>
  );
}

/** Where the visits that met the products came from, and the products' sales by where the customer came from. */
export function ReachSources({ d }: { d: ProductReachAnswer }) {
  if (!d.sources || !d.sources.length) return null;
  const maxVisits = Math.max(1, ...d.sources.map((x) => x.visits));
  const sales = d.productSales;
  return (
    <FunnelSection
      id="sources"
      title="Where product shoppers come from"
      sub="Visits come from storefront tracking; orders and sales from Shopify's record of how each customer last arrived before ordering. Each is counted on its own, never divided by the other."
      aside={
        <InfoTip label="About sources">
          Ads are visits and orders whose link was tagged as an ad (a UTM medium such as cpc, or a Google or Microsoft click id). {d.history.mediumFrom ? `Visits are told apart as ads from ${fmtDay(d.history.mediumFrom)}; before that, Google, Facebook and Instagram visits include their ad clicks.` : "Visits will be told apart as ads once the updated tracking is live; until then, Google, Facebook and Instagram visits include their ad clicks."}
        </InfoTip>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm" data-testid="reach-sources">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-2 pr-3 font-medium">Source</th>
              <th className="py-2 pr-3 font-medium">Visits that met a product</th>
              <th className="py-2 pr-3 text-right font-medium">Viewed</th>
              <th className="py-2 pr-3 text-right font-medium">Added</th>
              <th className="py-2 pr-3 text-right font-medium">Bought (tracked)</th>
              {sales && <th className="py-2 pr-3 text-right font-medium">Orders</th>}
              {sales && <th className="py-2 text-right font-medium">Product sales</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {d.sources.map((x) => (
              <tr key={x.channel}>
                <td className="py-2 pr-3">{REACH_CHANNEL_LABEL[x.channel]}</td>
                <td className="w-1/4 py-2 pr-3">
                  <ul>
                    <ShareRow label="" value={fmtNum(x.visits)} fraction={x.visits / maxVisits} />
                  </ul>
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(x.viewed)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(x.added)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{num(x.purchased)}</td>
                {sales && <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(x.orders ?? 0)}</td>}
                {sales && <td className="py-2 text-right tabular-nums">{fmtMoney(x.revenue ?? 0, d.store.currency)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FunnelSection>
  );
}
