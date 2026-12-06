import { Prisma, type Store, type Tx } from "@app/db";
import {
  eachDay,
  FUNNEL_DEVICES,
  PAID_CHANNELS,
  PURCHASED_STEP,
  rateOf,
  REACH_CHANNELS,
  reachChannel,
  reachInsights,
  reachTrend,
  visitsHistoryStart,
  type DateRange,
  type FunnelFilter,
  type ReachChannel,
  type ReachTrend,
} from "@app/shared";
import { r2, SALE_UNITS, SALE_VALUE, type Scope } from "./common.js";

// ---------------------------------------------------------------------------
// Product Analytics (docs/product-reach.md): how far each product reaches shoppers and what they do
// with it, from the pixel's visits (funnel_visits, funnel_product_visits), with its sales from the
// store's orders beside them. The maths and the words are in packages/shared/src/productReach.ts.
// ---------------------------------------------------------------------------

/** What the page asks beyond the dates, for the member asking. */
export interface ProductReachView {
  /** Narrows every visit figure (the Shopping Funnel's filter: device, visitor, country, source). */
  filter: FunnelFilter;
  /** Only the products in this Shopify collection (numeric id, as products.collections holds it). */
  collectionId?: string;
  /** One product, by its storefront handle: its own page (`detail`), and every figure narrowed to it. */
  product?: string;
  /** Only orders whose customer last arrived on a link with this utm_campaign (orders only: visits carry none). */
  campaign?: string;
  /** The member sees product sales (the top products permission). */
  productSales: boolean;
  /** The member sees where visitors and customers came from (the traffic sources permission). */
  sources: boolean;
  /** The member sees UTM campaigns (conversion attribution). */
  campaigns: boolean;
}

/** Products listed at most (by reach, then sales); the answer's `total` says how many there were. */
export const REACH_PRODUCT_LIMIT = 500;
/** Best sellers no tracked visit saw that are listed beside them. */
const UNSEEN_SOLD = 50;
/** Days at most drawn day by day for each product; a longer range has no per-product line or trend. */
export const REACH_DAILY_MAX_DAYS = 92;

const handleOf = (h: string) => h.toLowerCase();

/** The filter's condition on funnel_visits `v`, as an `AND …` (the Shopping Funnel's, with the same meaning). */
function filterSql(ws: string, f: FunnelFilter): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (f.device) parts.push(Prisma.sql`v.device = ${f.device}`);
  if (f.country) parts.push(Prisma.sql`v.country = ${f.country}`);
  if (f.landing) parts.push(Prisma.sql`v.entry_section = ${f.landing}`);
  if (f.source) parts.push(Prisma.sql`v.source = ${f.source}`);
  if (f.visitor) {
    const earlier = Prisma.sql`EXISTS (SELECT 1 FROM funnel_visits e WHERE e.workspace_id = ${ws} AND e.store_id = v.store_id AND e.visitor = v.visitor AND e.day < v.day)`;
    parts.push(f.visitor === "returning" ? earlier : Prisma.sql`NOT ${earlier}`);
  }
  return parts.length ? Prisma.sql`AND ${Prisma.join(parts, " AND ")}` : Prisma.empty;
}

interface ProductAgg {
  handle: string;
  listed: number;
  listed_viewed: number;
  listings: string;
  viewed: number;
  views: string;
  added: number;
  added_on_page: number;
  checkouts: number;
  purchased: number;
  abandoned: number;
  exits: number;
  landed: number;
  bounces: number;
  engaged: number;
  reach: number;
  viewers: number;
  returning: number;
}

interface CountsBy {
  viewed: number;
  added: number;
  purchased: number;
}

/**
 * Everything the Product Analytics page shows for the store, dates and filter. Visit figures are
 * counted from when each was recorded (the answer's `history`), and are null for dates before that,
 * never 0: product page views and list impressions from the release that counts them, quick adds,
 * checkouts and purchases from the one that names products, paid or not from the one that keeps the
 * medium.
 */
export async function productReach(tx: Tx, scope: Scope, range: DateRange, store: Pick<Store, "timezone" | "pixelInstalledAt" | "lastSyncedAt">, view: ProductReachView) {
  const { ws, storeId } = scope;
  const only = filterSql(ws, view.filter);

  // ---- When each figure began to be recorded, and how current the visits are ----
  const [first] = await tx.$queryRaw<Array<{ day: string | null }>>`
    SELECT MIN(day) AS day FROM funnel_visits WHERE workspace_id = ${ws} AND store_id = ${storeId}`;
  const visitsFrom = visitsHistoryStart(store.pixelInstalledAt, store.timezone, first?.day ?? null);
  const firstDay = async (sql: Prisma.Sql) => (await tx.$queryRaw<Array<{ day: string }>>(sql))[0]?.day ?? null;
  const viewsFrom = await firstDay(Prisma.sql`SELECT day FROM funnel_product_visits WHERE workspace_id = ${ws} AND store_id = ${storeId} AND views > 0 ORDER BY day LIMIT 1`);
  const listedFrom = await firstDay(Prisma.sql`SELECT day FROM funnel_product_visits WHERE workspace_id = ${ws} AND store_id = ${storeId} AND steps & 32 <> 0 ORDER BY day LIMIT 1`);
  const cartsFrom = await firstDay(Prisma.sql`SELECT day FROM funnel_visits WHERE workspace_id = ${ws} AND store_id = ${storeId} AND source IS NOT NULL ORDER BY day LIMIT 1`);
  const mediumFrom = await firstDay(Prisma.sql`SELECT day FROM funnel_visits WHERE workspace_id = ${ws} AND store_id = ${storeId} AND medium IS NOT NULL ORDER BY day LIMIT 1`);
  const [last] = await tx.$queryRaw<Array<{ at: Date | null }>>`
    SELECT MAX(exited_at) AS at FROM funnel_visits
    WHERE workspace_id = ${ws} AND store_id = ${storeId} AND day = (SELECT MAX(day) FROM funnel_visits WHERE workspace_id = ${ws} AND store_id = ${storeId})`;
  // A figure is shown for these dates once it was recorded on any of them; the page says from which day.
  const known = (from: string | null) => !!from && range.to >= from;
  const viewsKnown = known(viewsFrom);
  const listedKnown = known(listedFrom);
  const cartsKnown = known(cartsFrom);
  const visitsKnown = known(visitsFrom);

  // ---- Which products are asked about: a collection's, one product ----
  let handles: string[] | null = null;
  let productIds: string[] | null = null;
  if (view.collectionId || view.product) {
    const rows = await tx.$queryRaw<Array<{ handle: string | null; shopify_id: string }>>`
      SELECT handle, shopify_id FROM products
      WHERE workspace_id = ${ws} AND store_id = ${storeId}
        ${view.collectionId ? Prisma.sql`AND jsonb_typeof(collections) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(collections) c WHERE c->>'id' = ${view.collectionId})` : Prisma.empty}
        ${view.product ? Prisma.sql`AND lower(handle) = ${handleOf(view.product)}` : Prisma.empty}`;
    handles = rows.map((r) => r.handle && handleOf(r.handle)).filter((h): h is string => !!h);
    // A product page tracked under a handle no longer in the catalog can still be asked for by its handle.
    if (view.product && !view.collectionId && !handles.includes(handleOf(view.product))) handles.push(handleOf(view.product));
    productIds = rows.map((r) => r.shopify_id);
  }
  const handleSql = handles ? Prisma.sql`AND p.handle = ANY(${handles}::text[])` : Prisma.empty;
  const pvFrom = Prisma.sql`
    FROM funnel_product_visits p
    JOIN funnel_visits v ON v.store_id = p.store_id AND v.day = p.day AND v.visitor = p.visitor
    WHERE p.workspace_id = ${ws} AND p.store_id = ${storeId} AND p.day BETWEEN ${range.from} AND ${range.to}
      AND v.workspace_id = ${ws} ${only} ${handleSql}`;

  // ---- Each product's visits ----
  const aggs = await tx.$queryRaw<ProductAgg[]>`
    WITH pv AS (
      SELECT p.handle, p.visitor, p.day, p.steps, p.views, p.listings, v.entry_path, v.exit_path, v.furthest_step, v.page_views ${pvFrom}
    ),
    ret AS (
      SELECT handle, COUNT(*)::int AS n FROM (
        SELECT handle, visitor FROM pv WHERE steps & 1 <> 0 GROUP BY handle, visitor HAVING COUNT(DISTINCT day) >= 2
      ) b GROUP BY handle
    ),
    a AS (
      SELECT pv.handle,
        COUNT(*) FILTER (WHERE steps & 32 <> 0)::int AS listed,
        COUNT(*) FILTER (WHERE steps & 32 <> 0 AND steps & 1 <> 0)::int AS listed_viewed,
        COALESCE(SUM(listings), 0)::text AS listings,
        COUNT(*) FILTER (WHERE steps & 1 <> 0)::int AS viewed,
        COALESCE(SUM(views), 0)::text AS views,
        COUNT(*) FILTER (WHERE steps & 6 <> 0)::int AS added,
        COUNT(*) FILTER (WHERE steps & 2 <> 0)::int AS added_on_page,
        COUNT(*) FILTER (WHERE steps & 8 <> 0)::int AS checkouts,
        COUNT(*) FILTER (WHERE steps & 16 <> 0)::int AS purchased,
        COUNT(*) FILTER (WHERE steps & 6 <> 0 AND steps & 16 = 0)::int AS abandoned,
        COUNT(*) FILTER (WHERE steps & 1 <> 0 AND exit_path = '/products/' || pv.handle AND furthest_step < ${PURCHASED_STEP})::int AS exits,
        COUNT(*) FILTER (WHERE entry_path = '/products/' || pv.handle)::int AS landed,
        COUNT(*) FILTER (WHERE entry_path = '/products/' || pv.handle AND exit_path = entry_path AND page_views <= 1 AND furthest_step < ${PURCHASED_STEP})::int AS bounces,
        COUNT(*) FILTER (WHERE steps & 1 <> 0 AND (steps & 14 <> 0 OR exit_path IS DISTINCT FROM '/products/' || pv.handle))::int AS engaged,
        COUNT(DISTINCT visitor)::int AS reach,
        (COUNT(DISTINCT visitor) FILTER (WHERE steps & 1 <> 0))::int AS viewers
      FROM pv GROUP BY pv.handle
    )
    SELECT a.*, COALESCE(ret.n, 0) AS returning FROM a LEFT JOIN ret ON ret.handle = a.handle`;

  // ---- Day by day: each product's viewing visits (its line and trend), and the store's ----
  const days = eachDay(range.from, range.to);
  const drawDaily = days.length <= REACH_DAILY_MAX_DAYS;
  const dailyRows = drawDaily
    ? await tx.$queryRaw<Array<{ handle: string; day: string; viewed: number; listed: number; added: number; purchased: number }>>`
        SELECT p.handle, p.day, COUNT(*) FILTER (WHERE p.steps & 1 <> 0)::int AS viewed, COUNT(*) FILTER (WHERE p.steps & 32 <> 0)::int AS listed,
               COUNT(*) FILTER (WHERE p.steps & 6 <> 0)::int AS added, COUNT(*) FILTER (WHERE p.steps & 16 <> 0)::int AS purchased
        ${pvFrom} GROUP BY p.handle, p.day`
    : [];
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  // A day before visits were counted is null, which isn't the same as none.
  const blankDays = () => days.map((d) => (visitsFrom && d >= visitsFrom ? 0 : null)) as Array<number | null>;
  const dailyOf = new Map<string, Array<number | null>>();
  for (const r of dailyRows) {
    const line = dailyOf.get(r.handle) ?? blankDays();
    const i = dayIndex.get(r.day);
    if (i !== undefined) line[i] = (line[i] ?? 0) + r.viewed;
    dailyOf.set(r.handle, line);
  }

  // ---- The store's visits, and those that met the products asked about ----
  const [totals] = await tx.$queryRaw<
    Array<{ visits: number; browsers: number; listed: number; viewed: number; reach: number; added: number; checkouts: number; purchased: number; abandoned: number; views: string; listings: string }>
  >`
    WITH x AS (
      SELECT p.day, p.visitor, bit_or(p.steps) AS s, SUM(p.views) AS views, SUM(p.listings) AS listings ${pvFrom} GROUP BY p.day, p.visitor
    )
    SELECT COUNT(*)::int AS visits, COUNT(DISTINCT v.visitor)::int AS browsers,
      COUNT(*) FILTER (WHERE x.s & 32 <> 0)::int AS listed,
      COUNT(*) FILTER (WHERE x.s & 1 <> 0)::int AS viewed,
      (COUNT(DISTINCT v.visitor) FILTER (WHERE x.s & 33 <> 0))::int AS reach,
      COUNT(*) FILTER (WHERE x.s & 6 <> 0)::int AS added,
      COUNT(*) FILTER (WHERE x.s & 8 <> 0)::int AS checkouts,
      COUNT(*) FILTER (WHERE x.s & 16 <> 0)::int AS purchased,
      COUNT(*) FILTER (WHERE x.s & 6 <> 0 AND x.s & 16 = 0)::int AS abandoned,
      COALESCE(SUM(x.views), 0)::text AS views, COALESCE(SUM(x.listings), 0)::text AS listings
    FROM funnel_visits v LEFT JOIN x ON x.day = v.day AND x.visitor = v.visitor
    WHERE v.workspace_id = ${ws} AND v.store_id = ${storeId} AND v.day BETWEEN ${range.from} AND ${range.to} ${only}`;

  // ---- Where the visits that met the products came from (traffic sources permission) ----
  const sourceRows = view.sources
    ? await tx.$queryRaw<Array<{ source: string | null; medium: string | null; visits: number; listed: number; viewed: number; added: number; purchased: number }>>`
        WITH x AS (SELECT p.day, p.visitor, bit_or(p.steps) AS s ${pvFrom} GROUP BY p.day, p.visitor)
        SELECT v.source, v.medium, COUNT(*)::int AS visits, COUNT(*) FILTER (WHERE x.s & 32 <> 0)::int AS listed, COUNT(*) FILTER (WHERE x.s & 1 <> 0)::int AS viewed,
               COUNT(*) FILTER (WHERE x.s & 6 <> 0)::int AS added, COUNT(*) FILTER (WHERE x.s & 16 <> 0)::int AS purchased
        FROM funnel_visits v JOIN x ON x.day = v.day AND x.visitor = v.visitor
        WHERE v.workspace_id = ${ws} AND v.store_id = ${storeId} AND v.day BETWEEN ${range.from} AND ${range.to} ${only}
        GROUP BY v.source, v.medium`
    : [];

  // ---- Each product's sales from the store's orders (top products permission) ----
  const campaignSql = view.campaign && view.campaigns ? Prisma.sql`AND o.traffic_campaign = ${view.campaign}` : Prisma.empty;
  const sold = view.productSales
    ? await tx.$queryRaw<Array<{ product_id: string; traffic_source: string | null; traffic_medium: string | null; orders: number; units: string; net_sales: string }>>`
        SELECT li.product_shopify_id AS product_id, o.traffic_source, o.traffic_medium,
          (COUNT(DISTINCT s.order_id) FILTER (WHERE s.action_type = 'order'))::int AS orders,
          COALESCE(SUM(${SALE_UNITS}), 0)::text AS units,
          COALESCE(SUM(${SALE_VALUE}), 0)::text AS net_sales
        FROM order_sales s
        JOIN orders o ON o.id = s.order_id
        JOIN LATERAL (
          SELECT li.product_shopify_id FROM order_line_items li
          WHERE li.workspace_id = ${ws} AND li.store_id = ${storeId} AND li.shopify_id = s.line_item_shopify_id AND li.order_id = s.order_id LIMIT 1
        ) li ON TRUE
        WHERE s.workspace_id = ${ws} AND s.store_id = ${storeId} AND s.line_type = 'product'
          AND s.local_day BETWEEN ${range.from} AND ${range.to} AND li.product_shopify_id IS NOT NULL
          ${productIds ? Prisma.sql`AND li.product_shopify_id = ANY(${productIds}::text[])` : Prisma.empty}
          ${campaignSql}
        GROUP BY li.product_shopify_id, o.traffic_source, o.traffic_medium`
    : [];
  const salesOf = new Map<string, { orders: number; units: number; revenue: number; paidRevenue: number }>();
  const salesByChannel = new Map<ReachChannel, { orders: number; units: number; revenue: number }>();
  for (const r of sold) {
    const units = Number(r.units);
    const revenue = Number(r.net_sales);
    const channel = reachChannel(r.traffic_source, r.traffic_medium);
    const p = salesOf.get(r.product_id) ?? { orders: 0, units: 0, revenue: 0, paidRevenue: 0 };
    // An order has one source, so its orders add up across the groups without counting one twice.
    p.orders += r.orders;
    p.units += units;
    p.revenue += revenue;
    if (PAID_CHANNELS.has(channel)) p.paidRevenue += revenue;
    salesOf.set(r.product_id, p);
    const c = salesByChannel.get(channel) ?? { orders: 0, units: 0, revenue: 0 };
    c.units += units;
    c.revenue += revenue;
    salesByChannel.set(channel, c);
  }
  // Orders counted once each (an order holding two products is one order), by channel.
  let ordersTotal = 0;
  if (view.productSales) {
    const orderRows = await tx.$queryRaw<Array<{ traffic_source: string | null; traffic_medium: string | null; orders: number }>>`
      SELECT o.traffic_source, o.traffic_medium, COUNT(DISTINCT s.order_id)::int AS orders
      FROM order_sales s JOIN orders o ON o.id = s.order_id
      WHERE s.workspace_id = ${ws} AND s.store_id = ${storeId} AND s.line_type = 'product' AND s.action_type = 'order'
        AND s.local_day BETWEEN ${range.from} AND ${range.to}
        ${productIds ? Prisma.sql`AND EXISTS (SELECT 1 FROM order_line_items li WHERE li.workspace_id = ${ws} AND li.store_id = ${storeId} AND li.shopify_id = s.line_item_shopify_id AND li.order_id = s.order_id AND li.product_shopify_id = ANY(${productIds}::text[]))` : Prisma.empty}
        ${campaignSql}
      GROUP BY o.traffic_source, o.traffic_medium`;
    for (const c of salesByChannel.values()) c.orders = 0;
    for (const r of orderRows) {
      ordersTotal += r.orders;
      const channel = reachChannel(r.traffic_source, r.traffic_medium);
      const c = salesByChannel.get(channel) ?? { orders: 0, units: 0, revenue: 0 };
      c.orders += r.orders;
      salesByChannel.set(channel, c);
    }
  }

  // The campaigns there are orders from in these dates, to pick one (conversion attribution).
  const campaigns = view.campaigns && view.productSales
    ? (
        await tx.$queryRaw<Array<{ campaign: string }>>`
          SELECT o.traffic_campaign AS campaign FROM orders o
          WHERE o.workspace_id = ${ws} AND o.store_id = ${storeId} AND o.traffic_campaign IS NOT NULL
            AND EXISTS (SELECT 1 FROM order_sales s WHERE s.order_id = o.id AND s.local_day BETWEEN ${range.from} AND ${range.to})
          GROUP BY o.traffic_campaign ORDER BY COUNT(*) DESC, o.traffic_campaign LIMIT 50`
      ).map((r) => r.campaign)
    : null;

  // ---- The catalog: names, pictures, SKUs, prices, collections ----
  const topSold = [...salesOf.entries()].sort((a, b) => b[1].revenue - a[1].revenue || b[1].units - a[1].units).map(([id]) => id);
  const catalog = await tx.product.findMany({
    where: { workspaceId: ws, storeId, OR: [{ handle: { in: aggs.map((r) => r.handle), mode: "insensitive" } }, { shopifyId: { in: topSold.slice(0, UNSEEN_SOLD + aggs.length) } }] },
    select: { shopifyId: true, handle: true, title: true, imageUrl: true, onlineStoreUrl: true, collections: true, status: true },
  });
  const variants = catalog.length
    ? await tx.productVariant.findMany({ where: { workspaceId: ws, storeId, productShopifyId: { in: catalog.map((p) => p.shopifyId) } }, select: { productShopifyId: true, sku: true, price: true }, orderBy: { position: "asc" } })
    : [];
  const variantsOf = new Map<string, Array<{ sku: string | null; price: number }>>();
  for (const v of variants) variantsOf.set(v.productShopifyId, [...(variantsOf.get(v.productShopifyId) ?? []), { sku: v.sku, price: Number(v.price) }]);
  const byHandle = new Map(catalog.filter((p) => p.handle).map((p) => [handleOf(p.handle!), p]));
  const collectionsOf = (c: unknown): Array<{ id: string; title: string }> =>
    Array.isArray(c) ? c.flatMap((x) => (x && typeof x === "object" && "id" in x && "title" in x ? [{ id: String((x as { id: unknown }).id), title: String((x as { title: unknown }).title) }] : [])) : [];

  const productOf = (handle: string, a: ProductAgg | null, p: (typeof catalog)[number] | undefined) => {
    const vs = (p && variantsOf.get(p.shopifyId)) ?? [];
    const skus = [...new Set(vs.map((v) => v.sku).filter((s): s is string => !!s))];
    const prices = vs.map((v) => v.price);
    const sales = p ? salesOf.get(p.shopifyId) : undefined;
    const daily = drawDaily ? (dailyOf.get(handle) ?? blankDays()) : null;
    const viewed = a?.viewed ?? 0;
    const added = a?.added ?? 0;
    const purchased = cartsKnown ? (a?.purchased ?? 0) : null;
    return {
      handle,
      productId: p?.shopifyId ?? null,
      title: p?.title ?? null,
      imageUrl: p?.imageUrl ?? null,
      url: p?.onlineStoreUrl ?? null,
      status: p?.status ?? null,
      /** The first SKU, and how many the product's variants have. */
      sku: skus[0] ?? null,
      skuCount: skus.length,
      price: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
      collections: p ? collectionsOf(p.collections) : [],
      /** Distinct browsers that saw it in a list or on its page (tracked browsers, not people). */
      reach: a?.reach ?? 0,
      /** Distinct browsers that opened its page. */
      viewers: a?.viewers ?? 0,
      /** Of them, browsers that opened it on two days or more in these dates. */
      returningViewers: a?.returning ?? 0,
      /** Visits that saw it in a collection or search list, and how many lists in all (impressions). */
      listed: listedKnown ? (a?.listed ?? 0) : null,
      impressions: listedKnown ? Number(a?.listings ?? 0) : null,
      /** Of the visits that saw it in a list, those that opened its page. */
      listedThenViewed: listedKnown ? (a?.listed_viewed ?? 0) : null,
      clickThrough: listedKnown ? rateOf(a?.listed_viewed ?? 0, a?.listed ?? 0) : null,
      /** Visits that opened its page, and its page views in all. */
      viewed,
      views: viewsKnown ? Number(a?.views ?? 0) : null,
      /** Visits that added it to cart: on its page, and (from cartsFrom) quick adds elsewhere. */
      added,
      addedOnPage: a?.added_on_page ?? 0,
      checkouts: cartsKnown ? (a?.checkouts ?? 0) : null,
      purchased,
      /** Visits that added it to cart and didn't complete a checkout holding it. */
      abandoned: cartsKnown ? (a?.abandoned ?? 0) : null,
      /** Visits that bought it ÷ visits that viewed it (tracked visits only). */
      conversion: rateOf(purchased, viewed),
      viewToCart: rateOf(a?.added_on_page ?? 0, viewed),
      /** Visits that opened its page and did more: added it, went to checkout, or went on to another page. */
      engagement: rateOf(a?.engaged ?? 0, viewed),
      /** Visits whose last page was its page, without buying, ÷ visits that viewed it. */
      exitRate: rateOf(a?.exits ?? 0, viewed),
      /** Visits that landed on its page and left from it without another page ÷ visits that landed on it. */
      landed: a?.landed ?? 0,
      bounceRate: rateOf(a?.bounces ?? 0, a?.landed ?? 0),
      daily,
      trend: daily ? reachTrend(daily) : (null as ReachTrend | null),
      ...(view.productSales ? { orders: sales?.orders ?? 0, units: sales?.units ?? 0, revenue: r2(sales?.revenue ?? 0), ...(view.sources ? { paidRevenue: r2(sales?.paidRevenue ?? 0) } : {}) } : {}),
    };
  };

  const products = aggs.map((a) => productOf(a.handle, a, byHandle.get(a.handle)));
  // Products that sold with no tracked visit to them (a link to checkout, shoppers who declined tracking, other channels).
  const seen = new Set(products.map((p) => p.productId).filter(Boolean));
  for (const id of topSold.slice(0, UNSEEN_SOLD)) {
    const p = catalog.find((c) => c.shopifyId === id);
    if (!p || seen.has(id)) continue;
    products.push(productOf(p.handle ? handleOf(p.handle) : `product-${id}`, null, p));
  }
  products.sort((a, b) => b.reach - a.reach || (b.revenue ?? 0) - (a.revenue ?? 0) || (a.title ?? a.handle).localeCompare(b.title ?? b.handle));
  const listed = products.slice(0, REACH_PRODUCT_LIMIT);

  // ---- Sources ----
  const visitsByChannel = new Map<ReachChannel, { visits: number; listed: number; viewed: number; added: number; purchased: number }>();
  for (const r of sourceRows) {
    const channel = reachChannel(r.source, r.medium);
    const c = visitsByChannel.get(channel) ?? { visits: 0, listed: 0, viewed: 0, added: 0, purchased: 0 };
    c.visits += r.visits;
    c.listed += r.listed;
    c.viewed += r.viewed;
    c.added += r.added;
    c.purchased += r.purchased;
    visitsByChannel.set(channel, c);
  }
  const sources = view.sources
    ? REACH_CHANNELS.flatMap((channel) => {
        const v = visitsByChannel.get(channel);
        const s = salesByChannel.get(channel);
        if (!v && !s) return [];
        return [
          {
            channel,
            visits: v?.visits ?? 0,
            listed: listedKnown ? (v?.listed ?? 0) : null,
            viewed: v?.viewed ?? 0,
            added: v?.added ?? 0,
            purchased: cartsKnown ? (v?.purchased ?? 0) : null,
            ...(view.productSales ? { orders: s?.orders ?? 0, units: s?.units ?? 0, revenue: r2(s?.revenue ?? 0) } : {}),
          },
        ];
      }).sort((a, b) => b.visits - a.visits || (b.revenue ?? 0) - (a.revenue ?? 0))
    : null;

  // ---- One product's own page ----
  let detail = null;
  if (view.product) {
    const handle = handleOf(view.product);
    const one = Prisma.sql`AND p.handle = ${handle}`;
    const byDay = await tx.$queryRaw<Array<{ day: string; listed: number; viewed: number; added: number; checkouts: number; purchased: number; reach: number }>>`
      SELECT p.day, COUNT(*) FILTER (WHERE p.steps & 32 <> 0)::int AS listed, COUNT(*) FILTER (WHERE p.steps & 1 <> 0)::int AS viewed,
             COUNT(*) FILTER (WHERE p.steps & 6 <> 0)::int AS added, COUNT(*) FILTER (WHERE p.steps & 8 <> 0)::int AS checkouts,
             COUNT(*) FILTER (WHERE p.steps & 16 <> 0)::int AS purchased, COUNT(DISTINCT p.visitor)::int AS reach
      ${pvFrom} ${one} GROUP BY p.day`;
    const groups = await tx.$queryRaw<Array<{ kind: "device" | "country"; key: string | null; recorded: boolean; viewed: number; added: number; purchased: number }>>`
      SELECT 'device' AS kind, v.device AS key, v.device IS NOT NULL AS recorded, COUNT(*) FILTER (WHERE p.steps & 1 <> 0)::int AS viewed,
             COUNT(*) FILTER (WHERE p.steps & 6 <> 0)::int AS added, COUNT(*) FILTER (WHERE p.steps & 16 <> 0)::int AS purchased
      ${pvFrom} ${one} GROUP BY v.device
      UNION ALL
      SELECT 'country', v.country, v.device IS NOT NULL, COUNT(*) FILTER (WHERE p.steps & 1 <> 0)::int,
             COUNT(*) FILTER (WHERE p.steps & 6 <> 0)::int, COUNT(*) FILTER (WHERE p.steps & 16 <> 0)::int
      ${pvFrom} ${one} GROUP BY v.country, v.device IS NOT NULL`;
    const by = new Map(byDay.map((r) => [r.day, r]));
    const recorded = (d: string) => !!visitsFrom && d >= visitsFrom;
    const countsOf = (kind: "device" | "country") => {
      const m = new Map<string, CountsBy>();
      for (const g of groups.filter((x) => x.kind === kind)) {
        const key = !g.recorded ? "not_recorded" : kind === "device" ? ((FUNNEL_DEVICES as readonly string[]).includes(g.key ?? "") ? g.key! : "unknown") : (g.key ?? "unknown");
        const c = m.get(key) ?? { viewed: 0, added: 0, purchased: 0 };
        c.viewed += g.viewed;
        c.added += g.added;
        c.purchased += g.purchased;
        m.set(key, c);
      }
      return [...m.entries()].map(([key, c]) => ({ key, ...c, purchased: cartsKnown ? c.purchased : null })).sort((a, b) => b.viewed - a.viewed || a.key.localeCompare(b.key));
    };
    detail = {
      handle,
      product: listed.find((p) => p.handle === handle) ?? productOf(handle, aggs.find((a) => a.handle === handle) ?? null, byHandle.get(handle)),
      /** Day by day (null on a day before visits were counted). */
      daily: days.map((day) => {
        const r = by.get(day);
        return recorded(day)
          ? { day, reach: r?.reach ?? 0, listed: listedKnown ? (r?.listed ?? 0) : null, viewed: r?.viewed ?? 0, added: r?.added ?? 0, checkouts: cartsKnown ? (r?.checkouts ?? 0) : null, purchased: cartsKnown ? (r?.purchased ?? 0) : null }
          : { day, reach: null, listed: null, viewed: null, added: null, checkouts: null, purchased: null };
      }),
      devices: countsOf("device"),
      countries: countsOf("country").slice(0, 15),
    };
  }

  const insightRows = listed.map((p) => ({
    handle: p.handle,
    title: p.title,
    listed: p.listed,
    listedThenViewed: p.listedThenViewed,
    viewed: p.viewed,
    added: p.added,
    purchased: p.purchased,
    trend: p.trend,
    ...(p.revenue !== undefined ? { revenue: p.revenue, orders: p.orders } : {}),
    ...(p.paidRevenue !== undefined ? { paidRevenue: p.paidRevenue } : {}),
  }));

  return {
    range,
    filter: view.filter,
    collectionId: view.collectionId ?? null,
    product: view.product ? handleOf(view.product) : null,
    campaign: view.campaign && view.campaigns ? view.campaign : null,
    productSales: view.productSales,
    history: {
      /** The first day every visit was counted (null: none yet). */
      visitsFrom,
      /** Product page views counted (each opening, not only visits) from this day. */
      viewsFrom,
      /** Collection and search impressions recorded from this day. */
      listedFrom,
      /** Quick adds, checkouts and purchases per product, and traffic sources, recorded from this day. */
      cartsFrom,
      /** Ad visits told from unpaid ones from this day. */
      mediumFrom,
      /** When the latest tracked visit was last seen. */
      lastEventAt: last?.at ? last.at.toISOString() : null,
      /** When the store's orders were last read from Shopify. */
      ordersSyncedAt: store.lastSyncedAt ? store.lastSyncedAt.toISOString() : null,
    },
    known: { visits: visitsKnown, views: viewsKnown, listed: listedKnown, carts: cartsKnown, medium: known(mediumFrom) },
    summary: {
      visits: totals?.visits ?? 0,
      browsers: totals?.browsers ?? 0,
      reach: totals?.reach ?? 0,
      listed: listedKnown ? (totals?.listed ?? 0) : null,
      impressions: listedKnown ? Number(totals?.listings ?? 0) : null,
      viewed: totals?.viewed ?? 0,
      views: viewsKnown ? Number(totals?.views ?? 0) : null,
      added: totals?.added ?? 0,
      checkouts: cartsKnown ? (totals?.checkouts ?? 0) : null,
      purchased: cartsKnown ? (totals?.purchased ?? 0) : null,
      abandoned: cartsKnown ? (totals?.abandoned ?? 0) : null,
      ...(view.productSales ? { orders: ordersTotal, units: [...salesOf.values()].reduce((t, x) => t + x.units, 0), revenue: r2([...salesOf.values()].reduce((t, x) => t + x.revenue, 0)) } : {}),
    },
    /** How many products there were before the list was cut at REACH_PRODUCT_LIMIT. */
    total: products.length,
    products: listed,
    /** Each product's line is drawn for dates of up to REACH_DAILY_MAX_DAYS days. */
    days: drawDaily ? days : null,
    sources,
    campaigns,
    collections: await storeCollections(tx, scope),
    insights: reachInsights(insightRows),
    detail,
  };
}

/** The store's collections that hold a product, by title, to pick one from (at most 300). */
async function storeCollections(tx: Tx, { ws, storeId }: Scope) {
  return tx.$queryRaw<Array<{ id: string; title: string }>>`
    SELECT c->>'id' AS id, MIN(c->>'title') AS title
    FROM products p CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.collections) = 'array' THEN p.collections ELSE '[]'::jsonb END) c
    WHERE p.workspace_id = ${ws} AND p.store_id = ${storeId} AND c->>'id' IS NOT NULL
    GROUP BY c->>'id' ORDER BY MIN(c->>'title'), c->>'id' LIMIT 300`;
}

export type ProductReachReport = Awaited<ReturnType<typeof productReach>>;
