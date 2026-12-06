import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { systemDb, type Store } from "@app/db";
import { recomputeDays } from "@app/core";
import { clean, createStore, createWorkspace, setup, signIn, teardown, type TestCtx } from "./helpers.js";

// Product Analytics (GET …/analytics/product-reach, docs/product-reach.md): what the pixel records
// for it (list impressions, page views counted, the arrival's medium) and the report.

let ctx: TestCtx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => teardown(ctx));
beforeEach(async () => clean(ctx));

const SCOPES = ["read_orders", "read_products", "write_pixels", "read_customer_events"];
const DAY = "2026-10-01";
const qs = (extra = "") => `preset=custom&from=${DAY}&to=${DAY}${extra}`;

describe("pixel ingest for Product Analytics", () => {
  const at = (min: number) => new Date(Date.UTC(2026, 9, 1, 10, min)).toISOString();
  const post = (key: string, events: unknown[]) =>
    ctx.app.inject({ method: "POST", url: `/pixel/${key}`, headers: { "content-type": "text/plain" }, payload: JSON.stringify({ events }) });

  it("counts list impressions and page openings per visit, and keeps the arrival's medium", async () => {
    const u = await signIn(ctx, "u1", "a@x.com");
    const store = await createStore(await createWorkspace(ctx, u.headers), "a.myshopify.com", SCOPES, { pixelInstalled: true });
    const key = store.pixelIngestKey!;
    const ev = (id: string, name: string, min: number, path: string, extra: object = {}) => ({ id, name, clientId: "c1", timestamp: at(min), path, ...extra });
    const first = [
      ev("1", "page_viewed", 0, "/collections/summer", { arrival: { ref: "www.google.com", click: ["gclid"] } }),
      ev("2", "product_list_viewed", 0, "/collections/summer", { products: ["tee", "mug"] }),
      ev("3", "product_viewed", 1, "/products/tee"),
      ev("4", "product_viewed", 2, "/products/tee"),
    ];
    expect((await post(key, first)).json().accepted).toBe(4);
    // A redelivered event counts once; a second list later the same day adds to the count.
    expect((await post(key, [ev("2", "product_list_viewed", 0, "/collections/summer", { products: ["tee", "mug"] }), ev("5", "product_list_viewed", 3, "/search", { products: ["mug"] })])).json().accepted).toBe(1);

    const [visit] = await systemDb.funnelVisit.findMany({ where: { storeId: store.id } });
    // A list isn't a page view of its own, nor a step down the funnel.
    expect(visit).toMatchObject({ source: "google", medium: "paid", pageViews: 1, furthestStep: 1 });
    const products = await systemDb.funnelProductVisit.findMany({ where: { storeId: store.id }, orderBy: { handle: "asc" } });
    expect(products.map((p) => [p.handle, p.steps, p.views, p.listings])).toEqual([
      ["mug", 32, 0, 2],
      ["tee", 33, 2, 1],
    ]);
  });
});

/** Four visits on 1 Oct and products they met; a visit on another day; two orders. */
async function seedStore(store: Store) {
  const ws = store.workspaceId;
  const visit = (day: string, visitor: string, step: number, v: { device?: string; country?: string; source?: string; medium?: string; entryPath?: string; exitPath?: string; pageViews?: number } = {}) =>
    systemDb.funnelVisit.create({
      data: { workspaceId: ws, storeId: store.id, day, visitor, furthestStep: step, device: v.device ?? "desktop", country: v.country ?? "AU", source: v.source ?? "direct", medium: v.medium ?? "direct", entrySection: "home", entryPath: v.entryPath ?? "/", exitPath: v.exitPath ?? "/", pageViews: v.pageViews ?? 3, enteredAt: new Date(`${day}T10:00:00Z`), exitedAt: new Date(`${day}T10:30:00Z`) },
    });
  await visit(DAY, "c1", 4, { source: "facebook", medium: "paid", device: "mobile" });
  await visit(DAY, "c2", 2, { entryPath: "/products/tee", exitPath: "/products/tee", pageViews: 1 });
  await visit(DAY, "c3", 1, { country: "US", exitPath: "/products/mug" });
  await visit(DAY, "c4", 0);
  await visit("2026-09-30", "c1", 1);
  const product = (visitor: string, handle: string, steps: number, views = 0, listings = 0, day = DAY) => systemDb.funnelProductVisit.create({ data: { workspaceId: ws, storeId: store.id, day, visitor, handle, steps, views, listings } });
  // c1 saw the tee in a list, opened it twice, added and bought it; c2 opened and added it, didn't buy; c3 saw both, opened the mug.
  await product("c1", "tee", 32 | 1 | 2 | 8 | 16, 2, 1);
  await product("c2", "tee", 1 | 2, 1, 0);
  await product("c3", "tee", 32, 0, 1);
  await product("c3", "mug", 32 | 1, 1, 1);
  await product("c4", "mug", 32, 0, 3);
  await product("c1", "tee", 1, 1, 0, "2026-09-30");
  for (const [id, handle, title, collections] of [
    ["101", "tee", "Linen Tee", [{ id: "9", title: "Summer" }]],
    ["102", "mug", "Mug", [{ id: "8", title: "Kitchen" }]],
    ["103", "cap", "Cap", []],
  ] as const) {
    await systemDb.product.create({ data: { workspaceId: ws, storeId: store.id, shopifyId: id, handle, title, collections: collections as unknown as object[], shopifyUpdatedAt: new Date() } });
    await systemDb.productVariant.create({ data: { workspaceId: ws, storeId: store.id, productShopifyId: id, shopifyId: `${id}1`, title: "Default", sku: `SKU-${handle}`, price: 20, shopifyUpdatedAt: new Date() } });
  }
  const created = new Date(`${DAY}T11:00:00Z`);
  for (const [id, productId, qty, price, source, medium, campaign] of [
    ["O1", "101", 2, 20, "facebook", "paid", "spring"],
    ["O2", "103", 1, 15, "google", "unpaid", null],
  ] as const) {
    await systemDb.order.create({
      data: {
        workspaceId: ws,
        storeId: store.id,
        shopifyId: id,
        name: `#${id}`,
        currency: "USD",
        localDay: DAY,
        shopifyCreatedAt: created,
        shopifyUpdatedAt: created,
        financialStatus: "paid",
        subtotal: qty * price,
        totalDiscounts: 0,
        totalTax: 0,
        totalShipping: 0,
        totalPrice: qty * price,
        trafficSource: source,
        trafficMedium: medium,
        trafficCampaign: campaign,
        lineItems: { create: [{ workspaceId: ws, storeId: store.id, shopifyId: `${id}-0`, productShopifyId: productId, title: "Item", quantity: qty, price, discount: 0 }] },
        salesUpdatedAt: created,
        sales: { create: [{ workspaceId: ws, storeId: store.id, shopifyId: `${id}-sale`, localDay: DAY, happenedAt: created, actionType: "order", lineType: "product", lineItemShopifyId: `${id}-0`, quantity: qty, amount: qty * price, discount: 0, tax: 0 }] },
      },
    });
  }
  await recomputeDays(store, [DAY]);
}

async function reachStore() {
  const u = await signIn(ctx, "ur", "r@x.com");
  const ws = await createWorkspace(ctx, u.headers, "R");
  const store = await createStore(ws, "r.myshopify.com", SCOPES, { pixelInstalled: true, pixelInstalledAt: new Date("2026-09-01T00:00:00Z"), ordersHistoryFrom: new Date(0) });
  await seedStore(store);
  const get = async (extra = "", headers = u.headers) => {
    const res = await ctx.app.inject({ method: "GET", url: `/workspaces/${ws}/stores/${store.id}/analytics/product-reach?${qs(extra)}`, headers });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  return { u, ws, store, get };
}

describe("the Product Analytics report", () => {
  it("gives each product's reach, views, adds, purchases and sales, measured only", async () => {
    const { get } = await reachStore();
    const body = await get();
    expect(body.summary).toMatchObject({ visits: 4, browsers: 4, reach: 4, listed: 3, impressions: 6, viewed: 3, views: 4, added: 2, purchased: 1, abandoned: 1, orders: 2, units: 3, revenue: 55 });
    const tee = body.products.find((p: { handle: string }) => p.handle === "tee");
    expect(tee).toMatchObject({
      title: "Linen Tee",
      sku: "SKU-tee",
      price: { min: 20, max: 20 },
      collections: [{ id: "9", title: "Summer" }],
      reach: 3,
      viewers: 2,
      listed: 2,
      impressions: 2,
      listedThenViewed: 1,
      clickThrough: 0.5,
      viewed: 2,
      views: 3,
      added: 2,
      purchased: 1,
      abandoned: 1,
      conversion: 0.5,
      landed: 1,
      bounceRate: 1,
      exitRate: 0.5,
      orders: 1,
      units: 2,
      revenue: 40,
      paidRevenue: 40,
    });
    // Sold with no tracked visit: listed beside the others.
    expect(body.products.find((p: { handle: string }) => p.handle === "cap")).toMatchObject({ reach: 0, viewed: 0, orders: 1, revenue: 15 });
    // The visit of the day before is in no figure.
    expect(body.products.find((p: { handle: string }) => p.handle === "tee").returningViewers).toBe(0);
    const channels = Object.fromEntries(body.sources.map((s: { channel: string; visits: number; orders: number }) => [s.channel, [s.visits, s.orders]]));
    expect(channels).toEqual({ meta_ads: [1, 1], direct: [3, 0], google: [0, 1] });
    expect(body.campaigns).toEqual(["spring"]);
    expect(body.collections.map((c: { title: string }) => c.title)).toEqual(["Kitchen", "Summer"]);
  });

  it("narrows to a collection, a campaign, a filter, and opens one product", async () => {
    const { get } = await reachStore();
    expect((await get("&collection=8")).products.map((p: { handle: string }) => p.handle)).toEqual(["mug"]);
    expect((await get("&campaign=spring")).summary).toMatchObject({ orders: 1, revenue: 40 });
    expect((await get("&device=mobile")).summary).toMatchObject({ visits: 1, viewed: 1 });
    const one = await get("&product=tee");
    expect(one.detail.product).toMatchObject({ handle: "tee", viewed: 2 });
    expect(one.detail.daily).toEqual([{ day: DAY, reach: 3, listed: 2, viewed: 2, added: 2, checkouts: 1, purchased: 1 }]);
    expect(one.detail.devices.map((d: { key: string; viewed: number }) => [d.key, d.viewed])).toEqual([
      ["desktop", 1],
      ["mobile", 1],
    ]);
    expect(one.summary).toMatchObject({ reach: 3, orders: 1 });
  });

  it("leaves out sales, sources and campaigns for members who may not see them, and refuses others", async () => {
    const { ws, store } = await reachStore();
    const member = await signIn(ctx, "um", "m@x.com");
    await systemDb.membership.create({ data: { workspaceId: ws, userId: member.user.id, role: "custom", permissions: ["analytics.conversion"] } });
    const res = await ctx.app.inject({ method: "GET", url: `/workspaces/${ws}/stores/${store.id}/analytics/product-reach?${qs("&source=facebook&campaign=spring")}`, headers: member.headers });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.productSales).toBe(false);
    expect(body.sources).toBeNull();
    expect(body.campaigns).toBeNull();
    expect(body.campaign).toBeNull();
    expect(body.filter).toEqual({});
    expect(body.summary).not.toHaveProperty("revenue");
    expect(body.products[0]).not.toHaveProperty("revenue");

    const none = await signIn(ctx, "un", "n@x.com");
    await systemDb.membership.create({ data: { workspaceId: ws, userId: none.user.id, role: "custom", permissions: ["products.performance"] } });
    expect((await ctx.app.inject({ method: "GET", url: `/workspaces/${ws}/stores/${store.id}/analytics/product-reach?${qs()}`, headers: none.headers })).statusCode).toBe(403);

    const other = await signIn(ctx, "uo", "o@x.com");
    const otherWs = await createWorkspace(ctx, other.headers, "O");
    expect((await ctx.app.inject({ method: "GET", url: `/workspaces/${otherWs}/stores/${store.id}/analytics/product-reach?${qs()}`, headers: other.headers })).statusCode).toBe(404);
  });

  it("says when impressions and view counts weren't recorded, rather than 0", async () => {
    const { store, get } = await reachStore();
    await systemDb.funnelProductVisit.updateMany({ where: { storeId: store.id }, data: { views: 0, listings: 0, steps: 1 } });
    const body = await get();
    expect(body.known).toMatchObject({ views: false, listed: false });
    expect(body.summary).toMatchObject({ views: null, impressions: null, listed: null });
  });

  it("refuses a malformed question", async () => {
    const { u, ws, store } = await reachStore();
    for (const bad of ["&collection=abc", "&product=a/b", "&country=australia"]) {
      expect((await ctx.app.inject({ method: "GET", url: `/workspaces/${ws}/stores/${store.id}/analytics/product-reach?${qs(bad)}`, headers: u.headers })).statusCode, bad).toBe(400);
    }
  });
});

