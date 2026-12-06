"use client";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { fmtDay } from "@/components/dashboard/format";
import { FunnelSection } from "@/components/funnel/FunnelUi";
import { fmtMoney, fmtNum } from "@/lib/api";
import { nameOf, num, pct, Sparkline, Thumb, TrendWord } from "./ReachUi";
import type { ProductReachAnswer, ReachProduct } from "./useProductReach";

export type ReachSortKey = "title" | "reach" | "views" | "listed" | "added" | "abandoned" | "purchased" | "conversion" | "orders" | "revenue";

const valueOf = (p: ReachProduct, k: ReachSortKey): number | string => {
  switch (k) {
    case "title":
      return nameOf(p).toLowerCase();
    case "views":
      return p.views ?? p.viewed;
    default:
      return (p[k] as number | null | undefined) ?? -1;
  }
};

const PAGE = 25;
/** Products compared side by side at most. */
export const MAX_COMPARED = 4;

/** Every product, sortable and searchable; a click opens its own page, ticks pick products to compare. */
export function ReachTable({ d, sort, setSort, onOpen, compared, setCompared }: { d: ProductReachAnswer; sort: { key: ReachSortKey; desc: boolean }; setSort: (s: { key: ReachSortKey; desc: boolean }) => void; onOpen: (handle: string) => void; compared: string[]; setCompared: (h: string[]) => void }) {
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const cur = d.store.currency;
  const sales = d.productSales;
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? d.products.filter((p) => nameOf(p).toLowerCase().includes(q) || p.handle.includes(q) || (p.sku ?? "").toLowerCase().includes(q)) : d.products;
    return [...list].sort((a, b) => {
      const x = valueOf(a, sort.key);
      const y = valueOf(b, sort.key);
      const c = typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : (x as number) - (y as number);
      return (sort.desc ? -c : c) || a.handle.localeCompare(b.handle);
    });
  }, [d.products, search, sort]);

  const head = (key: ReachSortKey, label: string, right = true) => {
    const on = sort.key === key;
    return (
      <th className={`py-2 pr-3 font-medium ${right ? "text-right" : ""}`} aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button type="button" className={`inline-flex items-center gap-1 hover:text-text ${on ? "text-text" : ""}`} onClick={() => setSort({ key, desc: on ? !sort.desc : key !== "title" })}>
          {label}
          {on && (sort.desc ? <ArrowDown aria-hidden className="h-3 w-3" /> : <ArrowUp aria-hidden className="h-3 w-3" />)}
        </button>
      </th>
    );
  };
  const toggle = (h: string) => setCompared(compared.includes(h) ? compared.filter((x) => x !== h) : compared.length >= MAX_COMPARED ? compared : [...compared, h]);

  return (
    <FunnelSection
      id="products"
      title="Every product"
      sub={`${fmtNum(d.total)} products had a tracked visit${sales ? " or a sale" : ""} in these dates${d.total > d.products.length ? `; the ${fmtNum(d.products.length)} reaching the most shoppers are listed` : ""}. Click a product for its own analytics; tick up to ${MAX_COMPARED} to compare them.`}
      aside={
        <label className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted" />
          <input className="input h-9 w-56 pl-8 text-sm" placeholder="Search name or SKU" value={search} onChange={(e) => (setSearch(e.target.value), setShown(PAGE))} aria-label="Search products" data-testid="reach-search" />
        </label>
      }
    >
      {compared.length > 0 && (
        <p className="mb-2 flex items-center gap-2 text-xs text-muted">
          Comparing {compared.length} {compared.length === 1 ? "product" : "products"} below the table.
          <button type="button" className="inline-flex items-center gap-1 text-accent" onClick={() => setCompared([])}>
            <X aria-hidden className="h-3 w-3" /> Clear
          </button>
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] text-sm" data-testid="reach-table">
          <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
            <tr>
              <th className="w-8 py-2 pr-2 font-medium">
                <span className="sr-only">Compare</span>
              </th>
              {head("title", "Product", false)}
              <th className="py-2 pr-3 font-medium">Collection · price</th>
              {head("reach", "Shoppers reached")}
              {head("listed", "Seen in lists")}
              {head("views", "Page views")}
              {head("added", "Added to cart")}
              {head("abandoned", "Left in cart")}
              {head("purchased", "Bought")}
              {head("conversion", "Conversion")}
              {sales && head("orders", "Orders")}
              {sales && head("revenue", "Sales")}
              <th className="py-2 font-medium">Trend in these dates</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.slice(0, shown).map((p) => (
              <tr key={p.handle} className="hover:bg-bg">
                <td className="py-2 pr-2">
                  <input type="checkbox" className="h-4 w-4" aria-label={`Compare ${nameOf(p)}`} checked={compared.includes(p.handle)} disabled={!compared.includes(p.handle) && compared.length >= MAX_COMPARED} onChange={() => toggle(p.handle)} />
                </td>
                <td className="py-2 pr-3">
                  <button type="button" className="flex min-w-[14rem] items-center gap-2 text-left" onClick={() => onOpen(p.handle)} data-testid="reach-open-product">
                    <Thumb p={p} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium hover:underline">{nameOf(p)}</span>
                      <span className="block truncate text-xs text-muted">{p.sku ? `SKU ${p.sku}${p.skuCount > 1 ? ` +${p.skuCount - 1}` : ""}` : p.productId ? "No SKU" : "Not in your catalog"}</span>
                    </span>
                  </button>
                </td>
                <td className="max-w-[12rem] py-2 pr-3 text-xs text-muted">
                  <span className="block truncate">{p.collections.map((c) => c.title).join(", ") || "—"}</span>
                  <span className="block">{p.price ? (p.price.min === p.price.max ? fmtMoney(p.price.min, cur) : `${fmtMoney(p.price.min, cur)} – ${fmtMoney(p.price.max, cur)}`) : ""}</span>
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(p.reach)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{p.impressions === null ? "—" : fmtNum(p.impressions)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(p.views ?? p.viewed)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(p.added)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{p.abandoned === null ? "—" : fmtNum(p.abandoned)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{p.purchased === null ? "—" : fmtNum(p.purchased)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{pct(p.conversion)}</td>
                {sales && <td className="py-2 pr-3 text-right tabular-nums">{fmtNum(p.orders ?? 0)}</td>}
                {sales && <td className="py-2 pr-3 text-right tabular-nums">{fmtMoney(p.revenue ?? 0, cur)}</td>}
                <td className="py-2">
                  <span className="flex items-center gap-2">
                    {p.daily && <Sparkline values={p.daily} label={`Visits that viewed ${nameOf(p)}, day by day`} />}
                    <TrendWord trend={p.trend} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="py-6 text-center text-sm text-muted">No product matches.</p>}
      {rows.length > shown && (
        <button type="button" className="btn-secondary mt-3 h-9 px-3 text-sm" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, rows.length - shown)} more of {fmtNum(rows.length - shown)}
        </button>
      )}
      <p className="mt-3 text-xs text-muted">
        Page views count every opening{d.history.viewsFrom ? ` from ${fmtDay(d.history.viewsFrom)}` : ""}; before that, visits that opened the product. &quot;—&quot; means not recorded for these dates. Conversion is tracked visits that bought it ÷ visits that viewed it.
      </p>
    </FunnelSection>
  );
}

/** The products ticked in the table, side by side on each figure. */
export function ReachCompare({ d, handles, onOpen }: { d: ProductReachAnswer; handles: string[]; onOpen: (h: string) => void }) {
  const products = handles.map((h) => d.products.find((p) => p.handle === h)).filter((p): p is ReachProduct => !!p);
  if (products.length < 1) return null;
  const cur = d.store.currency;
  const figures: Array<{ label: string; value: (p: ReachProduct) => number | null; show: (n: number | null) => string }> = [
    { label: "Shoppers reached", value: (p) => p.reach, show: (n) => num(n) },
    { label: "Seen in lists", value: (p) => p.impressions, show: (n) => num(n) },
    { label: "Page views", value: (p) => p.views ?? p.viewed, show: (n) => num(n) },
    { label: "Added to cart", value: (p) => p.added, show: (n) => num(n) },
    { label: "Bought (tracked)", value: (p) => p.purchased, show: (n) => num(n) },
    { label: "Conversion", value: (p) => p.conversion, show: (n) => pct(n) },
    { label: "Opened from a list", value: (p) => p.clickThrough, show: (n) => pct(n) },
    { label: "Left the store from its page", value: (p) => p.exitRate, show: (n) => pct(n) },
    ...(d.productSales ? [{ label: "Sales", value: (p: ReachProduct) => p.revenue ?? 0, show: (n: number | null) => fmtMoney(n ?? 0, cur) }] : []),
  ];
  const COLORS = ["bg-accent", "bg-sky-500", "bg-amber-500", "bg-violet-500"];
  return (
    <FunnelSection id="compare" title="Side by side" sub="The products you ticked, on each figure.">
      <ul className="mb-4 flex flex-wrap gap-3 text-sm">
        {products.map((p, i) => (
          <li key={p.handle} className="flex items-center gap-2">
            <span aria-hidden className={`h-3 w-3 rounded-sm ${COLORS[i]}`} />
            <button type="button" className="hover:underline" onClick={() => onOpen(p.handle)}>
              {nameOf(p)}
            </button>
          </li>
        ))}
      </ul>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="reach-compare">
        {figures.map((f) => {
          const max = Math.max(0, ...products.map((p) => f.value(p) ?? 0));
          return (
            <div key={f.label}>
              <h3 className="text-xs font-semibold tracking-wider text-muted uppercase">{f.label}</h3>
              <ul className="mt-2 space-y-1.5">
                {products.map((p, i) => {
                  const v = f.value(p);
                  return (
                    <li key={p.handle} className="flex items-center gap-2 text-sm">
                      <div aria-hidden className="h-2.5 flex-1 overflow-hidden rounded-full bg-home-soft">
                        <div className={`h-full rounded-full ${COLORS[i]}`} style={{ width: `${max > 0 ? ((v ?? 0) / max) * 100 : 0}%` }} />
                      </div>
                      <span className="w-24 shrink-0 text-right tabular-nums">{f.show(v)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </FunnelSection>
  );
}
