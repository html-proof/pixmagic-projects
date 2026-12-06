/**
 * Product Analytics (/product-analytics, docs/product-reach.md): how far each product reaches
 * shoppers and what they do with it, from the storefront pixel's tracked visits, with each product's
 * sales from the store's Shopify orders beside them. Pure: the API works the figures out with these,
 * and the page labels them with the same words.
 *
 * Every visit figure counts tracked visits (one shopper's browser on one store-local day, with
 * analytics consent) or tracked browsers; nothing is estimated or scaled up to "people". Orders,
 * units and sales come from Shopify's orders and are never divided by visits.
 */
import { proportionZ, Z_95 } from "./funnel";
import type { TrafficMedium, TrafficSource } from "./traffic";

// ---- Where visits and orders came from ----------------------------------------------------------

/**
 * The sources the page groups visits and orders by: the traffic source word with its medium (paid
 * or not) read together, so ads are told apart from posts and search results.
 * `google`, `facebook` and `instagram` are their unpaid visits, and, for visits recorded before the
 * pixel sent the medium (`mediumFrom`), every visit from them, ads included.
 */
export const REACH_CHANNELS = [
  "google_ads",
  "meta_ads",
  "other_ads",
  "google",
  "bing",
  "facebook",
  "instagram",
  "social",
  "email",
  "whatsapp",
  "direct",
  "referral",
  "unknown",
] as const;
export type ReachChannel = (typeof REACH_CHANNELS)[number];

export const REACH_CHANNEL_LABEL: Record<ReachChannel, string> = {
  google_ads: "Google Ads",
  meta_ads: "Meta ads (Facebook & Instagram)",
  other_ads: "Other ads",
  google: "Google Search",
  bing: "Bing",
  facebook: "Facebook",
  instagram: "Instagram",
  social: "Other social media",
  email: "Email campaigns",
  whatsapp: "WhatsApp",
  direct: "Direct (typed or bookmarked)",
  referral: "Other websites",
  unknown: "Not recorded",
};

/** Whether a channel is paid advertising (its visits arrived on a link tagged as an ad). */
export const PAID_CHANNELS: ReadonlySet<ReachChannel> = new Set(["google_ads", "meta_ads", "other_ads"]);

/** The channel of a visit's or an order's source and medium (null medium: not recorded, read as not paid). */
export function reachChannel(source: string | null | undefined, medium: TrafficMedium | string | null | undefined): ReachChannel {
  const s = (source ?? "unknown") as TrafficSource;
  if (medium === "paid") {
    if (s === "facebook" || s === "instagram") return "meta_ads";
    if (s === "google" || s === "youtube") return "google_ads";
    return "other_ads";
  }
  switch (s) {
    case "google":
      return "google";
    case "bing":
      return "bing";
    case "facebook":
      return "facebook";
    case "instagram":
      return "instagram";
    case "youtube":
    case "tiktok":
    case "pinterest":
    case "x":
      return "social";
    case "email":
      return "email";
    case "whatsapp":
      return "whatsapp";
    case "direct":
      return "direct";
    case "other":
      return "referral";
    default:
      return "unknown";
  }
}

// ---- Sorting ----------------------------------------------------------------------------------

/** What the product table can be ordered by (descending; ties by title, then handle). */
export const PRODUCT_REACH_SORTS = ["reach", "views", "listed", "added", "abandoned", "purchased", "conversion", "revenue", "units"] as const;
export type ProductReachSort = (typeof PRODUCT_REACH_SORTS)[number];

// ---- Rates ------------------------------------------------------------------------------------

/** a ÷ b, or null when b is 0 or either isn't known. */
export const rateOf = (a: number | null | undefined, b: number | null | undefined): number | null => (a == null || b == null || b <= 0 ? null : a / b);

// ---- Trend within the dates -------------------------------------------------------------------

/** Days a trend needs, and viewing visits across them, before one is read. */
export const MIN_TREND_DAYS = 6;
export const MIN_TREND_VISITS = 30;

export type ReachTrend = "rising" | "falling" | "steady";

/**
 * Whether interest in a product grew or shrank over the dates themselves (never against other
 * dates): its viewing visits in the second half of the days against the first half (a middle day of
 * an odd number is left out). Under a steady interest the second half's share of both halves is one
 * half; it is read as rising or falling only when it is beyond chance (|z| ≥ 1.96) with at least
 * MIN_TREND_VISITS visits over at least MIN_TREND_DAYS days. Null when it can't be read; a day not
 * recorded (null) makes the whole series unreadable.
 */
export function reachTrend(daily: ReadonlyArray<number | null>): ReachTrend | null {
  if (daily.length < MIN_TREND_DAYS || daily.some((d) => d === null)) return null;
  const half = Math.floor(daily.length / 2);
  const first = (daily.slice(0, half) as number[]).reduce((a, b) => a + b, 0);
  const second = (daily.slice(daily.length - half) as number[]).reduce((a, b) => a + b, 0);
  const n = first + second;
  if (n < MIN_TREND_VISITS) return null;
  const z = (second - first) / Math.sqrt(n);
  return z >= Z_95 ? "rising" : z <= -Z_95 ? "falling" : "steady";
}

// ---- Insights ---------------------------------------------------------------------------------

/** What the insights read of one product (a row of the API's answer). */
export interface ReachInsightInput {
  handle: string;
  title: string | null;
  /** Visits that saw it in a collection or search list (null: not recorded for these dates). */
  listed: number | null;
  /** Of those, visits that opened its page. */
  listedThenViewed: number | null;
  /** Visits that viewed its page. */
  viewed: number;
  /** Visits that added it to cart (on its page, or a quick add where recorded). */
  added: number;
  /** Visits that completed a checkout holding it (null: not recorded for these dates). */
  purchased: number | null;
  trend: ReachTrend | null;
  /** Its product sales from the store's orders, when the member sees them: all, and from paid ads. */
  revenue?: number;
  paidRevenue?: number;
  orders?: number;
}

export type ReachInsight =
  | { kind: "looked_not_added"; handle: string; title: string | null; viewed: number; added: number; storeRate: number }
  | { kind: "added_not_bought"; handle: string; title: string | null; added: number; purchased: number }
  | { kind: "listed_not_opened"; handle: string; title: string | null; listed: number; opened: number; storeRate: number }
  | { kind: "rising"; handle: string; title: string | null; viewed: number }
  | { kind: "falling"; handle: string; title: string | null; viewed: number }
  | { kind: "paid_sales"; handle: string; title: string | null; revenue: number; paidShare: number }
  | { kind: "organic_sales"; handle: string; title: string | null; revenue: number; paidShare: number };

/** Visits a product needs before its rates are compared with the store's other products. */
export const MIN_INSIGHT_VISITS = 20;
/** Adds to cart before "added but not bought" is said. */
export const MIN_ADDS = 10;
/** Orders before a product's sales are called paid-led or organic. */
export const MIN_INSIGHT_ORDERS = 5;
export const MAX_REACH_INSIGHTS = 8;

/**
 * What stands out in these dates, largest first, at most MAX_REACH_INSIGHTS. Each is something the
 * numbers measure, set against the store's other products in the same dates and visits (the pooled
 * z-test, `proportionZ`), never against other dates or a benchmark:
 *
 * - `looked_not_added`: visits that view its page add it to cart less often than visits that view
 *   the store's other products.
 * - `added_not_bought`: added to cart by MIN_ADDS visits or more, and bought by none of them or by
 *   fewer than the store's other products' adds (tracked checkouts only).
 * - `listed_not_opened`: seen in lists and opened less often than the store's other listed products.
 * - `rising` / `falling`: its viewing visits grew or shrank over the dates (`reachTrend`).
 * - `paid_sales` / `organic_sales`: at least MIN_INSIGHT_ORDERS orders, and 60% or more of its
 *   product sales came from orders whose customer last arrived on an ad (paid), or 80% or more from
 *   anything else.
 */
export function reachInsights(rows: readonly ReachInsightInput[]): ReachInsight[] {
  const total = rows.reduce(
    (t, r) => ({
      viewed: t.viewed + r.viewed,
      added: t.added + r.added,
      listed: t.listed + (r.listed ?? 0),
      opened: t.opened + (r.listedThenViewed ?? 0),
      cartAdded: t.cartAdded + (r.purchased !== null ? r.added : 0),
      cartBought: t.cartBought + (r.purchased ?? 0),
    }),
    { viewed: 0, added: 0, listed: 0, opened: 0, cartAdded: 0, cartBought: 0 },
  );
  const out: Array<{ weight: number; insight: ReachInsight }> = [];
  for (const r of rows) {
    const base = { handle: r.handle, title: r.title };
    if (r.viewed >= MIN_INSIGHT_VISITS) {
      const othersViewed = total.viewed - r.viewed;
      const othersAdded = total.added - r.added;
      const z = proportionZ(r.added, r.viewed, othersAdded, othersViewed);
      if (z !== null && z <= -Z_95) out.push({ weight: r.viewed, insight: { kind: "looked_not_added", ...base, viewed: r.viewed, added: r.added, storeRate: othersAdded / othersViewed } });
    }
    if (r.purchased !== null && r.added >= MIN_ADDS) {
      // Bought by none, or by fewer of the visits that added it than the store's other products'.
      const othersAdded = total.cartAdded - r.added;
      const othersBought = total.cartBought - r.purchased;
      const z = proportionZ(r.purchased, r.added, othersBought, othersAdded);
      if (r.purchased === 0 || (z !== null && z <= -Z_95)) out.push({ weight: r.added, insight: { kind: "added_not_bought", ...base, added: r.added, purchased: r.purchased } });
    }
    if (r.listed !== null && r.listedThenViewed !== null && r.listed >= MIN_INSIGHT_VISITS) {
      const othersListed = total.listed - r.listed;
      const othersOpened = total.opened - r.listedThenViewed;
      const z = proportionZ(r.listedThenViewed, r.listed, othersOpened, othersListed);
      if (z !== null && z <= -Z_95) out.push({ weight: r.listed, insight: { kind: "listed_not_opened", ...base, listed: r.listed, opened: r.listedThenViewed, storeRate: othersOpened / othersListed } });
    }
    if (r.trend === "rising" || r.trend === "falling") out.push({ weight: r.viewed, insight: { kind: r.trend, ...base, viewed: r.viewed } });
    if (r.revenue !== undefined && r.paidRevenue !== undefined && (r.orders ?? 0) >= MIN_INSIGHT_ORDERS && r.revenue > 0) {
      const paidShare = Math.max(0, Math.min(1, r.paidRevenue / r.revenue));
      if (paidShare >= 0.6) out.push({ weight: r.revenue, insight: { kind: "paid_sales", ...base, revenue: r.revenue, paidShare } });
      else if (paidShare <= 0.2) out.push({ weight: r.revenue, insight: { kind: "organic_sales", ...base, revenue: r.revenue, paidShare } });
    }
  }
  // The problems first (they need acting on), then the good news; within a kind, the largest first.
  const order: Record<ReachInsight["kind"], number> = { looked_not_added: 0, added_not_bought: 1, listed_not_opened: 2, falling: 3, rising: 4, paid_sales: 5, organic_sales: 6 };
  return out
    .sort((a, b) => order[a.insight.kind] - order[b.insight.kind] || b.weight - a.weight || a.insight.handle.localeCompare(b.insight.handle))
    .slice(0, MAX_REACH_INSIGHTS)
    .map((x) => x.insight);
}

// ---- Comparing products --------------------------------------------------------------------------

/** The page's lists of products that stand out, each answering one question about these dates. */
export const REACH_LEADERS = ["reach", "viewed", "conversion", "revenue", "looked_not_bought", "rising", "falling", "abandoned"] as const;
export type ReachLeader = (typeof REACH_LEADERS)[number];

export const REACH_LEADER_LABEL: Record<ReachLeader, string> = {
  reach: "Reach the most shoppers",
  viewed: "Most viewed",
  conversion: "Best at turning views into sales",
  revenue: "Most sales",
  looked_not_bought: "Viewed a lot, bought little",
  rising: "Growing interest",
  falling: "Falling interest",
  abandoned: "Left in carts most",
};

/** What a list reads of one product. */
export interface LeaderInput {
  handle: string;
  reach: number;
  viewed: number;
  added: number;
  purchased: number | null;
  abandoned: number | null;
  conversion: number | null;
  trend: ReachTrend | null;
  revenue?: number;
  orders?: number;
}

/**
 * Up to `n` products per list, best first (ties by handle). A rate is only ranked for products with
 * at least MIN_INSIGHT_VISITS viewing visits, so one visit that bought doesn't top "best at turning
 * views into sales". "Viewed a lot, bought little": at least MIN_INSIGHT_VISITS viewing visits and
 * under 2% of them bought it (or, when tracked purchases aren't recorded, no order held it), most
 * viewed first. A list that needs what isn't known (sales without the permission, trends of long
 * dates) is empty.
 */
export function reachLeaders<T extends LeaderInput>(rows: readonly T[], n = 5): Record<ReachLeader, T[]> {
  const top = (keep: (r: T) => boolean, score: (r: T) => number) =>
    rows
      .filter(keep)
      .sort((a, b) => score(b) - score(a) || a.handle.localeCompare(b.handle))
      .slice(0, n);
  const enough = (r: T) => r.viewed >= MIN_INSIGHT_VISITS;
  return {
    reach: top((r) => r.reach > 0, (r) => r.reach),
    viewed: top((r) => r.viewed > 0, (r) => r.viewed),
    conversion: top((r) => enough(r) && r.conversion !== null && r.conversion > 0, (r) => r.conversion ?? 0),
    revenue: top((r) => (r.revenue ?? 0) > 0, (r) => r.revenue ?? 0),
    looked_not_bought: top((r) => enough(r) && (r.purchased !== null ? r.purchased / r.viewed < 0.02 : r.orders === 0), (r) => r.viewed),
    rising: top((r) => r.trend === "rising", (r) => r.viewed),
    falling: top((r) => r.trend === "falling", (r) => r.viewed),
    abandoned: top((r) => (r.abandoned ?? 0) > 0, (r) => r.abandoned ?? 0),
  };
}
