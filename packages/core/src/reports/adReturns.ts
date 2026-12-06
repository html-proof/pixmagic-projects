import type { Store, Tx } from "@app/db";
import {
  adReturnFigures,
  analyzeAdReturns,
  eachDay,
  localDay,
  type AdImportPlatform,
  type AdReturnDay,
  type AdReturnGrain,
  type AdSpendProvider,
  type DateRange,
} from "@app/shared";
import { importedAdDays, importedCampaigns } from "../adCostImports.js";
import { adsModule } from "./ads.js";
import { importedData } from "./catalog.js";
import { r2 as round2, type Scope } from "./common.js";
import { profitStatement, type ProfitSees } from "./profit.js";
import { dailyRows } from "./sales.js";

/**
 * The dashboard's "Ad spend and returns" (docs/kpis.md "Advertising analytics"; the analysis itself
 * is @app/shared/adReturns): every ad source mapped into the same days, in the store's currency.
 *
 *  - Connected Meta Ads and Google Ads accounts: their stored days (the ads module's series by
 *    platform), counted only in the store's currency and never a demo's simulated spend; a day an
 *    account has no figures for is not reported by it.
 *  - Imported CSV files (adCostImports.ts): their days as profit counts them, so a day a connected
 *    account reports for the same account is never counted from the file as well. A day inside an
 *    import's first-to-last days without a row is a day nothing was spent on that platform.
 *  - The store's net sales (Shopify), and the profit and loss's net profit (every known cost, the
 *    imported ad costs included), when the member may see them (`sees.sales`).
 *
 * AdSense earnings are never among them: money the store earns from ads on its site, not spend.
 */

export interface AdReturnsSees extends ProfitSees {
  /** The store's sales and net profit (analytics.sales with finance.breakdown). */
  sales: boolean;
}

type PlatformDay = { spend: number | null; revenue: number | null; conversions: number | null; estimated: boolean };
const PLATFORMS: readonly AdSpendProvider[] = ["meta", "google"];
const add = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : round2(a + b));

/** `platform`: one ad platform's spend only (the panel's filter); the store's sales and profit stay whole. */
export async function adReturns(tx: Tx, store: Store, range: DateRange, grain: AdReturnGrain, now: Date, sees: AdReturnsSees, platform: AdSpendProvider | null = null) {
  const shown = platform ? [platform] : PLATFORMS;
  const scope: Scope = { ws: store.workspaceId, storeId: store.id };
  const [ads, imported, campaignsImported, rows, data, profit] = await Promise.all([
    adsModule(tx, scope, range, store.currency, null, { timeZone: store.timezone, now, allCampaigns: true }),
    importedAdDays(tx, scope, store.timezone, now),
    importedCampaigns(tx, scope, store.timezone, now, range),
    sees.sales ? dailyRows(tx, scope.ws, scope.storeId, range) : Promise.resolve(null),
    sees.sales ? importedData(tx, scope, store) : Promise.resolve(null),
    sees.sales ? profitStatement(tx, store, range, now, sees) : Promise.resolve(null),
  ]);

  // Connected accounts count only in the store's currency, and never the demo's simulated figures.
  const connectedWhy = !ads ? null : ads.demo ? "demo" : ads.currency !== store.currency ? "other_currency" : null;
  const connected = ads && !connectedWhy ? ads : null;

  // Each platform's days: connected first, then the imported spend (which already leaves out the days
  // a connected account reports for the same account), then the imports' coverage of days with no row.
  const byPlatform = new Map<AdSpendProvider, Map<string, PlatformDay>>(PLATFORMS.map((p) => [p, new Map()]));
  const at = (p: AdSpendProvider, day: string) => {
    const m = byPlatform.get(p)!;
    const was = m.get(day) ?? { spend: null, revenue: null, conversions: null, estimated: false };
    m.set(day, was);
    return was;
  };
  for (const s of connected?.seriesByProvider ?? []) {
    for (const d of s.series) {
      if (d.spend === null || d.spend === undefined) continue;
      const x = at(s.provider, d.day);
      x.spend = add(x.spend, d.spend);
      // Purchases where the platform reports them, else every conversion it counts.
      const value = d.purchaseValue ?? d.conversionValue;
      const count = d.purchases ?? d.conversions;
      if (value !== null && value !== undefined) x.revenue = add(x.revenue, value);
      if (count !== null && count !== undefined) x.conversions = add(x.conversions, count);
    }
  }
  for (const d of imported.days) {
    if (d.day < range.from || d.day > range.to) continue;
    const x = at(d.platform as AdImportPlatform, d.day);
    x.spend = add(x.spend, d.cents / 100);
    if (d.revenueKnown) x.revenue = add(x.revenue, d.revenueCents / 100);
    if (d.conversionsKnown) x.conversions = add(x.conversions, d.conversions / 100);
    x.estimated ||= d.estimated;
  }
  for (const c of imported.coverage) {
    const from = c.from > range.from ? c.from : range.from;
    const to = c.to < range.to ? c.to : range.to;
    if (from > to) continue;
    for (const day of eachDay(from, to)) {
      const x = at(c.platform, day);
      x.spend ??= 0;
    }
  }

  const sales = new Map((rows ?? []).map((r) => [r.day, round2(r.grossSales - r.discounts - r.refunds)]));
  const netProfit = new Map((profit?.daily ?? []).map((d) => [d.day, d.netProfit]));
  const salesKnownFrom = data?.historyFrom ?? null;
  const days: AdReturnDay[] = eachDay(range.from, range.to).map((day) => {
    let spend: number | null = null;
    let revenue: number | null = null;
    let conversions: number | null = null;
    let estimated = false;
    for (const p of shown) {
      const x = byPlatform.get(p)!.get(day);
      if (!x || x.spend === null) continue;
      spend = add(spend, x.spend);
      revenue = add(revenue, x.revenue);
      conversions = add(conversions, x.conversions);
      estimated ||= x.estimated;
    }
    const salesKnown = sees.sales && salesKnownFrom !== null && day >= salesKnownFrom;
    return {
      day,
      spend,
      revenue,
      conversions,
      ...(estimated ? { estimated } : {}),
      sales: salesKnown ? (sales.get(day) ?? 0) : null,
      netProfit: netProfit.get(day) ?? null,
    };
  });

  const analysis = analyzeAdReturns(days, range, grain);

  const platforms = shown.map((p) => {
    const m = byPlatform.get(p)!;
    const f = adReturnFigures([...m.entries()].map(([day, x]) => ({ day, spend: x.spend, revenue: x.revenue, conversions: x.conversions, sales: null, netProfit: null })));
    return { platform: p, spend: f.spend, revenue: f.revenue, conversions: f.conversions, roas: f.roas, contribution: f.contribution, reportedDays: f.reportedDays };
  }).filter((p) => p.reportedDays > 0);

  // Campaigns: the connected accounts' and the imported files', biggest spend first.
  const campaigns = [
    ...(connected?.campaigns ?? []).map((c) => ({
      platform: c.provider as AdSpendProvider,
      source: "connected" as const,
      name: c.name,
      spend: c.spend,
      revenue: c.purchaseValue ?? c.conversionValue,
      conversions: c.purchases ?? c.conversions,
    })),
    ...campaignsImported.map((c) => ({ platform: c.platform as AdSpendProvider, source: "imported" as const, name: c.name, spend: c.spend, revenue: c.revenue, conversions: c.conversions })),
  ]
    .filter((c) => c.spend > 0 && shown.includes(c.platform))
    .map((c) => ({ ...c, roas: c.revenue === null || c.spend === 0 ? null : Math.round((c.revenue / c.spend) * 100) / 100 }))
    .sort((a, b) => b.spend - a.spend);

  return {
    currency: store.currency,
    today: localDay(now, store.timezone),
    range,
    grain,
    platform,
    sources: {
      /** The connected accounts counted here (their platform), and when they last synced. */
      connected: connected ? connected.byProvider.map((b) => ({ platform: b.provider, accounts: b.accounts.length, from: b.coverage.from, through: b.coverage.through })) : [],
      /** Why connected accounts aren't counted here: a demo's figures, or spend in another currency. */
      connectedLeftOut: connectedWhy,
      connectedUpdatedAt: connected?.updatedAt ?? null,
      /** The imported files' days by platform, and the latest import. */
      imported: imported.coverage,
      lastImportAt: imported.lastImportAt,
    },
    /** Both platforms carry revenue: each may credit the same order, so their sum can count one twice. */
    attributionOverlap: platforms.filter((p) => p.revenue !== null).length > 1,
    /** The store's sales and net profit are in the figures (the member may see them). */
    showsSales: sees.sales,
    analysis,
    platforms,
    campaigns: campaigns.slice(0, 25),
    campaignCount: campaigns.length,
    averagePerCampaign: campaigns.length ? round2(campaigns.reduce((a, c) => a + c.spend, 0) / campaigns.length) : null,
  };
}

export type AdReturns = Awaited<ReturnType<typeof adReturns>>;
