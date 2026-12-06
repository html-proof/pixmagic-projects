"use client";
import { COUNTRY_CODE, FUNNEL_DEVICES, VISITOR_KINDS, type FunnelDevice, type FunnelFilter, type VisitorKind } from "@app/shared/funnel";
import type { ReachChannel, ReachInsight, ReachTrend } from "@app/shared/productReach";
import { TRAFFIC_SOURCES, type TrafficSource } from "@app/shared/traffic";
import { useApp } from "@/components/AppContext";
import { useQueryParam } from "@/components/advertising/useAdvertising";
import { useDateRange, type Shown } from "@/components/dashboard/DateRange";
import { useLiveApi } from "@/lib/api";

// ---------------------------------------------------------------------------
// What Product Analytics asks (GET …/analytics/product-reach, apps/api/src/routes/productReach.ts):
// the dashboard's dates, the visit filter, a collection, a campaign and one product, all in the
// address (?device=&visitor=&country=&source=&collection=&campaign=&product=) so a link reproduces
// the view. Every figure is worked out by the API.
// ---------------------------------------------------------------------------

/** Visits arrive within seconds of a shopper browsing; the page looks again every 30 seconds. */
const LIVE_EVERY_MS = 30_000;

export interface ReachProduct {
  handle: string;
  productId: string | null;
  title: string | null;
  imageUrl: string | null;
  url: string | null;
  status: string | null;
  sku: string | null;
  skuCount: number;
  price: { min: number; max: number } | null;
  collections: Array<{ id: string; title: string }>;
  reach: number;
  viewers: number;
  returningViewers: number;
  listed: number | null;
  impressions: number | null;
  listedThenViewed: number | null;
  clickThrough: number | null;
  viewed: number;
  views: number | null;
  added: number;
  addedOnPage: number;
  checkouts: number | null;
  purchased: number | null;
  abandoned: number | null;
  conversion: number | null;
  viewToCart: number | null;
  engagement: number | null;
  exitRate: number | null;
  landed: number;
  bounceRate: number | null;
  daily: Array<number | null> | null;
  trend: ReachTrend | null;
  orders?: number;
  units?: number;
  revenue?: number;
  paidRevenue?: number;
}

export interface ReachSource {
  channel: ReachChannel;
  visits: number;
  listed: number | null;
  viewed: number;
  added: number;
  purchased: number | null;
  orders?: number;
  units?: number;
  revenue?: number;
}

export interface ReachCounts {
  key: string;
  viewed: number;
  added: number;
  purchased: number | null;
}

export interface ProductReachAnswer {
  store: { id: string; currency: string; timezone: string; shopDomain: string; status: string; pixelInstalled: boolean };
  tracking: boolean;
  range: { from: string; to: string };
  filter: FunnelFilter;
  collectionId: string | null;
  product: string | null;
  campaign: string | null;
  productSales: boolean;
  history: { visitsFrom: string | null; viewsFrom: string | null; listedFrom: string | null; cartsFrom: string | null; mediumFrom: string | null; lastEventAt: string | null; ordersSyncedAt: string | null };
  known: { visits: boolean; views: boolean; listed: boolean; carts: boolean; medium: boolean };
  summary: {
    visits: number;
    browsers: number;
    reach: number;
    listed: number | null;
    impressions: number | null;
    viewed: number;
    views: number | null;
    added: number;
    checkouts: number | null;
    purchased: number | null;
    abandoned: number | null;
    orders?: number;
    units?: number;
    revenue?: number;
  };
  total: number;
  products: ReachProduct[];
  days: string[] | null;
  sources: ReachSource[] | null;
  campaigns: string[] | null;
  collections: Array<{ id: string; title: string }>;
  insights: ReachInsight[];
  detail: null | {
    handle: string;
    product: ReachProduct;
    daily: Array<{ day: string; reach: number | null; listed: number | null; viewed: number | null; added: number | null; checkouts: number | null; purchased: number | null }>;
    devices: ReachCounts[];
    countries: ReachCounts[];
  };
}

const isDevice = (v: string): v is FunnelDevice => (FUNNEL_DEVICES as readonly string[]).includes(v);
const isVisitor = (v: string): v is VisitorKind => (VISITOR_KINDS as readonly string[]).includes(v);
const isCountry = (v: string): v is string => COUNTRY_CODE.test(v);
const isSource = (v: string): v is TrafficSource => (TRAFFIC_SOURCES as readonly string[]).includes(v);
const isCollection = (v: string): v is string => /^\d{1,20}$/.test(v);
const isCampaign = (v: string): v is string => v.length > 0 && v.length <= 120;
const isHandle = (v: string): v is string => /^[^\s/?#]{1,200}$/.test(v);

export type ReachFilterKey = "device" | "visitor" | "country" | "source" | "collection" | "campaign";

export function useProductReach() {
  const { workspace, store } = useApp();
  const dates = useDateRange(store?.timezone ?? "UTC", { day: store?.startDay ?? null, created: !!store?.shopCreatedAt });
  const [device, setDevice] = useQueryParam("device", isDevice);
  const [visitor, setVisitor] = useQueryParam("visitor", isVisitor);
  const [country, setCountry] = useQueryParam("country", isCountry);
  const [source, setSource] = useQueryParam("source", isSource);
  const [collection, setCollection] = useQueryParam("collection", isCollection);
  const [campaign, setCampaign] = useQueryParam("campaign", isCampaign);
  const [product, setProduct] = useQueryParam("product", isHandle);
  const values: Record<ReachFilterKey, string | null> = { device, visitor, country, source, collection, campaign };
  const setFilter = (key: ReachFilterKey, value: string | null) => {
    if (key === "device") setDevice(value && isDevice(value) ? value : null);
    if (key === "visitor") setVisitor(value && isVisitor(value) ? value : null);
    if (key === "country") setCountry(value && isCountry(value) ? value : null);
    if (key === "source") setSource(value && isSource(value) ? value : null);
    if (key === "collection") setCollection(value && isCollection(value) ? value : null);
    if (key === "campaign") setCampaign(value && isCampaign(value) ? value : null);
  };
  const clearFilter = () => (["device", "visitor", "country", "source", "collection", "campaign"] as const).forEach((k) => setFilter(k, null));
  const filterQs = (Object.entries(values) as Array<[string, string | null]>)
    .filter(([, v]) => v)
    .map(([k, v]) => `&${k}=${encodeURIComponent(v!)}`)
    .join("");
  const query = dates.asking ? `${dates.asking.qs}${filterQs}${product ? `&product=${encodeURIComponent(product)}` : ""}` : null;
  const path = store && query ? `/workspaces/${workspace.id}/stores/${store.id}/analytics/product-reach?${query}` : null;
  const live = useLiveApi<ProductReachAnswer>(path, LIVE_EVERY_MS);
  // Never one store's figures under another store's name while switching.
  const data = live.data && store && live.data.store.id === store.id ? live.data : null;
  const shown: Shown = data && { range: data.range, timezone: data.store.timezone };
  return {
    dates,
    values,
    filtered: filterQs !== "",
    setFilter,
    clearFilter,
    product,
    openProduct: (handle: string | null) => {
      setProduct(handle);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    data,
    shown,
    error: live.error,
    loading: live.loading,
    checkedAt: live.checkedAt,
    /** The figures on screen are still for the question asked before (new dates loading, or failing to). */
    older: data !== null && live.dataPath !== path,
    refresh: () => window.dispatchEvent(new Event("insights:retry")),
  };
}

export type ProductReachState = ReturnType<typeof useProductReach>;
