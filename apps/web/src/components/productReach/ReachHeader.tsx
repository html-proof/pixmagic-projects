"use client";
import { useEffect, useState } from "react";
import { PackageSearch, Printer, RefreshCw, X } from "lucide-react";
import { FUNNEL_DEVICES, FUNNEL_DEVICE_LABEL, VISITOR_KINDS, VISITOR_KIND_LABEL } from "@app/shared/funnel";
import { TRAFFIC_LABEL, TRAFFIC_SOURCES } from "@app/shared/traffic";
import { useApp } from "@/components/AppContext";
import { CustomDates, DateRangeSelect } from "@/components/dashboard/DateRange";
import { fmtRange, fmtRelative } from "@/components/dashboard/format";
import { countryName } from "@/components/funnel/FunnelUi";
import type { ProductReachState, ReachFilterKey } from "./useProductReach";

/** The page's title and its question: store, dates, filters; how current the figures are. */
export function ReachHeader({ s }: { s: ProductReachState }) {
  const { stores, store, setStoreId } = useApp();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const d = s.data;
  const lastVisit = fmtRelative(d?.history.lastEventAt, now);
  const ordersAsOf = fmtRelative(d?.history.ordersSyncedAt, now);
  const checked = s.checkedAt ? fmtRelative(new Date(s.checkedAt).toISOString(), now) : null;
  const countries = [...new Set([...(d?.detail?.countries.map((c) => c.key) ?? []), ...(s.values.country ? [s.values.country] : [])])].filter((k) => /^[A-Z]{2}$/.test(k));

  const select = (key: ReachFilterKey, label: string, options: Array<[string, string]>, all: string) => (
    <label className="flex min-w-0 items-center gap-2 text-xs text-muted">
      <span className="shrink-0">{label}</span>
      <select className="input h-9 w-auto max-w-[12rem] py-0 text-sm" aria-label={label} value={s.values[key] ?? ""} onChange={(e) => s.setFilter(key, e.target.value || null)} data-testid={`reach-filter-${key}`}>
        <option value="">{all}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <header className="animate-rise">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="page-title flex items-center gap-2">
            <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-accent/12 text-accent">
              <PackageSearch className="h-[18px] w-[18px]" />
            </span>
            Product Analytics
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">How many shoppers each product reaches, what they do with it, and which products turn interest into sales.</p>
          {s.shown && (
            <p className="mt-1 hidden text-sm print:block">
              {store?.name ?? store?.shopDomain} · {fmtRange(s.shown.range.from, s.shown.range.to)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2" data-print-hide>
          <button type="button" className="btn-secondary h-9 gap-2 px-3 text-sm" onClick={s.refresh} disabled={s.loading} data-testid="reach-refresh">
            <RefreshCw aria-hidden className={`h-4 w-4 ${s.loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button type="button" className="btn-secondary h-9 gap-2 px-3 text-sm" onClick={() => window.print()}>
            <Printer aria-hidden className="h-4 w-4" />
            Print or save as PDF
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2" data-print-hide>
        {stores.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-muted">
            Store
            <select className="input h-9 w-auto max-w-[14rem] py-0 text-sm" aria-label="Store" value={store?.id ?? ""} onChange={(e) => setStoreId(e.target.value)}>
              {stores.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name ?? x.shopDomain}
                </option>
              ))}
            </select>
          </label>
        )}
        <DateRangeSelect r={s.dates} shown={s.shown} id="reach-dates" label="Dates" size="sm" />
      </div>
      <div className="mt-2 flex flex-wrap gap-2 empty:hidden" data-print-hide>
        <CustomDates r={s.dates} />
      </div>

      {d && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3" role="group" aria-label="Filter" data-print-hide>
          {d.collections.length > 0 && select("collection", "Collection", d.collections.map((c) => [c.id, c.title]), "All collections")}
          {d.sources !== null && select("source", "Traffic source", TRAFFIC_SOURCES.filter((x) => x !== "unknown").map((x) => [x, TRAFFIC_LABEL[x]]), "All sources")}
          {select("device", "Device", FUNNEL_DEVICES.map((x) => [x, FUNNEL_DEVICE_LABEL[x]]), "All devices")}
          {select("visitor", "Visitors", VISITOR_KINDS.map((v) => [v, VISITOR_KIND_LABEL[v]]), "New and returning")}
          <label className="flex min-w-0 items-center gap-2 text-xs text-muted">
            <span className="shrink-0">Country</span>
            <input
              key={s.values.country ?? ""}
              className="input h-9 w-20 py-0 text-sm uppercase"
              aria-label="Country code"
              placeholder="Any"
              maxLength={2}
              list="reach-countries"
              defaultValue={s.values.country ?? ""}
              onBlur={(e) => s.setFilter("country", /^[A-Za-z]{2}$/.test(e.target.value) ? e.target.value.toUpperCase() : null)}
              data-testid="reach-filter-country"
            />
            <datalist id="reach-countries">
              {countries.map((c) => (
                <option key={c} value={c}>
                  {countryName(c)}
                </option>
              ))}
            </datalist>
          </label>
          {d.campaigns && d.campaigns.length > 0 && select("campaign", "Campaign", d.campaigns.map((c) => [c, c]), "All campaigns")}
          {s.filtered && (
            <button type="button" className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm text-muted hover:bg-bg hover:text-text" onClick={s.clearFilter} data-testid="reach-clear-filter">
              <X aria-hidden className="h-4 w-4" />
              Clear filters
            </button>
          )}
        </div>
      )}

      <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted" data-testid="reach-freshness">
        {lastVisit && <span>Last tracked visit {lastVisit}</span>}
        {ordersAsOf && <span>Orders synced from Shopify {ordersAsOf}</span>}
        {checked && <span>Updated {checked} · updates by itself</span>}
      </p>
    </header>
  );
}
