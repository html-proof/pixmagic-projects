import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { systemDb, type Store } from "@app/db";
import { customerKey, dispatchCampaign, processWebhookEvent, sendQueuedMessage, waEncrypt, whatsappOnShopifyEvent } from "@app/core";
import { EVOLUTION_ENV, evolutionFake, type EvolutionFake } from "../../../test-support/evolutionFake.js";
import { clean, createStore, createWorkspace, setup, signIn, teardown, type TestCtx } from "./helpers.js";

/**
 * WhatsApp marketing (apps/api/src/routes/whatsappMarketing.ts, the campaign pause/resume routes in
 * whatsapp.ts; packages/core/src/whatsapp/{links,attribution,marketing}.ts): tracked links, credit for
 * purchases by how sure it is (a campaign's code, a tracked link, or only "after a message"), the
 * abandoned carts list and what recovers a cart, pausing and resuming a campaign, segments, the
 * festival calendar, the customer timeline, and who may see what. The setup steps are
 * whatsapp.test.ts's (Evolution API is test-support/evolutionFake.ts).
 */

let ctx: TestCtx;
let evo: EvolutionFake;
const TEST_PHONE = "+61400111222";
const CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  ctx.setEnv({ EVOLUTION_API_URL: "", EVOLUTION_API_KEY: "", EVOLUTION_WEBHOOK_URL: "" });
  await teardown(ctx);
});
beforeEach(async () => {
  await clean(ctx);
  evo = evolutionFake();
  ctx.setFetch(evo.fetch);
  ctx.setEnv({ ...EVOLUTION_ENV, EVOLUTION_WEBHOOK_URL: "https://bizinsights.test/api" });
});

type Method = "GET" | "POST" | "PUT" | "DELETE";

async function owner(uid = "u1", email = "o@shop.test") {
  const s = await signIn(ctx, uid, email);
  const ws = await createWorkspace(ctx, s.headers);
  const store = await createStore(ws, `${uid}.myshopify.com`, ["read_orders", "read_customers"], { name: "Green Leaf", currency: "AUD" });
  const base = `/workspaces/${ws}/stores/${store.id}/whatsapp`;
  const call = (method: Method, path = "", payload?: unknown, headers = s.headers) => ctx.app.inject({ method, url: `${base}${path}`, headers, ...(payload === undefined ? {} : { payload }) });
  return { ...s, ws, store, base, call };
}
type Owner = Awaited<ReturnType<typeof owner>>;

function ok<T = any>(res: { statusCode: number; body: string; json(): any }, status = 200): T { // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(res.statusCode, res.body).toBe(status);
  return res.json();
}

const deliver = (w: { url: string; headers: Record<string, string>; body: string }) => ctx.app.inject({ method: "POST", url: w.url, headers: w.headers, payload: w.body });

/** The worker, in-process (as in whatsapp.test.ts): sends, webhook events and campaign batches until nothing is due. */
async function drain(): Promise<string[]> {
  const out: string[] = [];
  for (let round = 0; round < 20; round++) {
    const sent = ctx.deps.queues.sent.whatsapp.splice(0);
    const opts = ctx.deps.queues.sentOpts.whatsapp.splice(0);
    const jobs = sent.filter((_, i) => (opts[i]?.delaySeconds ?? 0) <= 10);
    if (!jobs.length) break;
    for (const j of jobs) {
      if (j.kind === "wapp_send") {
        for (const c of await systemDb.wappConnection.findMany({ select: { id: true } })) await ctx.deps.coord.release(`wapp:pace:${c.id}`);
        out.push(await sendQueuedMessage(ctx.deps, j.messageId));
      } else if (j.kind === "wapp_event") out.push(await processWebhookEvent(ctx.deps, j.eventId));
      else out.push(await dispatchCampaign(ctx.deps, j.campaignId));
    }
  }
  return out;
}

/** A campaign's messages still waiting for the linked phone's pace (seconds apart), sent now. */
async function sendPaced(campaignId: string): Promise<string[]> {
  const out: string[] = [];
  for (const m of await systemDb.wappMessage.findMany({ where: { campaignId, status: "queued" }, orderBy: { sendAfter: "asc" }, select: { id: true } })) {
    await systemDb.wappMessage.update({ where: { id: m.id }, data: { sendAfter: new Date() } });
    for (const c of await systemDb.wappConnection.findMany({ select: { id: true } })) await ctx.deps.coord.release(`wapp:pace:${c.id}`);
    out.push(await sendQueuedMessage(ctx.deps, m.id));
  }
  return out;
}

/** Steps 1-4 of the setup: a linked phone, the settings (clicks counted), the verified test number and its test message. */
async function ready(o: Owner, settings: Record<string, unknown> = {}) {
  ok(await o.call("POST", "/connection", { method: "qr" }), 201);
  const name = (await systemDb.wappConnection.findUniqueOrThrow({ where: { storeId: o.store.id } })).instanceName!;
  evo.open(name, "61400000099", "Green Leaf");
  await deliver(evo.webhook(name, "connection.update", { instance: name, wuid: "61400000099@s.whatsapp.net", profileName: "Green Leaf", state: "open", statusReason: 200 }));
  ok(
    await o.call("PUT", "/settings", {
      businessName: "Green Leaf",
      orderUpdates: "checkout_notice",
      marketingEnabled: true,
      shopifySmsConsent: false,
      sendWindow: { start: 0, end: 24 },
      timeZone: "UTC",
      dailyLimit: 200,
      perCustomerDailyLimit: 3,
      retentionDays: 90,
      trackLinks: true,
      ...settings,
    }),
  );
  ok(await o.call("POST", "/test-number", { phone: TEST_PHONE }));
  await drain();
  const code = /is (\d{6})\./.exec(String(evo.sends.at(-1)!.body.text))![1];
  ok(await o.call("POST", "/test-number/verify", { code }));
  ok(await o.call("POST", "/test-message", {}), 201);
  await drain();
  const sent = evo.sends.at(-1)!;
  await deliver(evo.webhook(sent.instance, "messages.update", { keyId: sent.id, remoteJid: `${sent.body.number}@s.whatsapp.net`, fromMe: true, status: "SERVER_ACK" }));
  await drain();
  evo.sends.length = 0;
  return name;
}

const storeRow = async (o: Owner) => (await systemDb.store.findUniqueOrThrow({ where: { id: o.store.id } })) as Store;

/** A customer who agreed to marketing at the counter. */
async function customer(o: Owner, phone: string) {
  return ok(await o.call("POST", "/contacts/consent", { phone, scope: "marketing", status: "opted_in", note: "Asked at the counter" })).contact as { id: string };
}

const ORDER = (id: number, phone: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `#${id}`,
  created_at: new Date().toISOString(),
  processed_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  currency: "AUD",
  total_price: "50.00",
  phone,
  customer: { id: id + 500, first_name: "Pat", orders_count: 1 },
  shipping_address: { first_name: "Pat", country_code: "AU", phone },
  line_items: [{ product_id: 1, title: "Linen shirt", quantity: 1, price: "50.00" }],
  ...extra,
});

const CHECKOUT = (token: string, phone: string, extra: Record<string, unknown> = {}) => ({
  token,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  phone,
  currency: "AUD",
  total_price: "80.00",
  abandoned_checkout_url: `https://u1.myshopify.com/123/checkouts/${token}/recover?key=k`,
  customer: { id: 901, first_name: "Robin" },
  shipping_address: { first_name: "Robin", country_code: "AU", phone },
  line_items: [{ product_id: 2, title: "Canvas tote", quantity: 2, price: "40.00" }],
  ...extra,
});

/** The tracked link in a message's text (its token). */
const tokenIn = (text: unknown) => /\/l\/([A-Za-z0-9_-]{16,64})/.exec(String(text))?.[1] ?? null;
const open = (token: string, ua: string | null = CHROME) => ctx.app.inject({ method: "GET", url: `/l/${token}`, headers: ua ? { "user-agent": ua } : {} });

describe("tracked links and credit for purchases", () => {
  it("forwards to the store, counts people not previews, and credits orders by code, then link, then 'after a message'", async () => {
    const o = await owner();
    await ready(o);
    const [sam, alex, kim] = [await customer(o, "+61412000001"), await customer(o, "+61412000002"), await customer(o, "+61412000003")];
    const tpl = ok(await o.call("POST", "/templates", { name: "Sale", category: "marketing", body: "Our sale is on at {{store_name}}: {{campaign_link}} Use {{discount_code}}. Reply STOP to unsubscribe." }), 201).template;
    // A link that isn't the store's page, and a campaign without the code its template needs, are refused.
    expect(ok(await o.call("POST", "/campaigns", { name: "Bad", templateId: tpl.id, audience: {}, link: "javascript:alert(1)", discountCode: "XMAS20" }), 400).error).toBe("invalid_link");
    const c = ok(await o.call("POST", "/campaigns", { name: "Christmas", templateId: tpl.id, audience: {}, objective: "festival", occasion: "christmas", link: "https://greenleaf.example/collections/sale", discountCode: "XMAS20", cost: 20 }), 201).campaign;
    expect(c).toMatchObject({ objective: "festival", occasion: "christmas", discountCode: "XMAS20", linkUrl: "https://u1.myshopify.com/collections/sale", display: "draft" });
    ok(await o.call("POST", `/campaigns/${c.id}/launch`, { confirmRecipients: 3 }));
    await drain();
    await sendPaced(c.id);
    expect(evo.sends).toHaveLength(3);

    // Each customer has their own link; the store's own address never appears in the text.
    const byNumber = new Map(evo.sends.map((s) => [String(s.body.number), s.body.text]));
    for (const text of byNumber.values()) {
      expect(text).toMatch(/^Our sale is on at Green Leaf: http:\/\/localhost:4000\/l\/[A-Za-z0-9_-]{22} Use XMAS20\. Reply STOP/);
      expect(text).not.toContain("collections/sale");
    }
    const alexToken = tokenIn(byNumber.get("61412000002"))!;
    expect(new Set([...byNumber.values()].map(tokenIn)).size).toBe(3);

    // WhatsApp's link preview is forwarded but not counted; a person is.
    const preview = await open(alexToken, "WhatsApp/2.23.20.0 A");
    expect(preview.statusCode).toBe(302);
    expect(preview.headers.location).toBe("https://u1.myshopify.com/collections/sale");
    expect(await systemDb.wappLink.count({ where: { storeId: o.store.id, clicks: { gt: 0 } } })).toBe(0);
    const click = await open(alexToken);
    expect(click.statusCode).toBe(302);
    expect(click.headers).toMatchObject({ location: "https://u1.myshopify.com/collections/sale", "cache-control": "no-store", "referrer-policy": "no-referrer" });
    expect(await systemDb.wappLink.findMany({ where: { storeId: o.store.id, clicks: { gt: 0 } }, select: { clicks: true, kind: true } })).toEqual([{ clicks: 1, kind: "campaign" }]);
    // Unknown, malformed and expired links say so, and forward nowhere.
    expect((await open("A".repeat(22))).statusCode).toBe(404);
    expect((await open("short")).statusCode).toBe(404);
    const expiring = tokenIn(byNumber.get("61412000003"))!;
    await systemDb.wappLink.updateMany({ where: { storeId: o.store.id, clicks: 0 }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const gone = await open(expiring);
    expect(gone.statusCode).toBe(410);
    expect(gone.headers.location).toBeUndefined();
    expect(gone.body).toContain("This link has expired");

    // Sam orders with the code (any case), Alex after the link, Kim with neither.
    const store = await storeRow(o);
    await whatsappOnShopifyEvent(store, "orders/create", ORDER(3001, "+61412000001", { discount_codes: [{ code: "xmas20" }] }), ctx.deps);
    await whatsappOnShopifyEvent(store, "orders/create", ORDER(3001, "+61412000001", { discount_codes: [{ code: "xmas20" }] }), ctx.deps); // a retry: credited once
    await whatsappOnShopifyEvent(store, "orders/create", ORDER(3002, "+61412000002", { total_price: "70.00" }), ctx.deps);
    await whatsappOnShopifyEvent(store, "orders/create", ORDER(3003, "+61412000003", { total_price: "30.00" }), ctx.deps);
    const credit = await systemDb.wappConversion.findMany({ where: { storeId: o.store.id }, orderBy: { orderShopifyId: "asc" }, select: { orderShopifyId: true, attribution: true, contactId: true, campaignId: true } });
    expect(credit).toEqual([
      { orderShopifyId: "3001", attribution: "discount_code", contactId: sam.id, campaignId: c.id },
      { orderShopifyId: "3002", attribution: "tracked_link", contactId: alex.id, campaignId: c.id },
      { orderShopifyId: "3003", attribution: "after_message", contactId: kim.id, campaignId: c.id },
    ]);

    // The figures keep "after a message" apart from what bizinsights can stand behind.
    const report = ok(await o.call("GET", `/campaigns/${c.id}`)).campaign;
    expect(report.revenue).toMatchObject({ confident: { orders: 2, revenue: 120 }, total: { orders: 3, revenue: 150 } });
    expect(report.returnOnSpend).toBe(6);
    const a = ok(await o.call("GET", "/analytics?days=30"));
    expect(a.revenue).toMatchObject({ confident: { orders: 2, revenue: 120 }, total: { orders: 3, revenue: 150 }, windowDays: 7 });
    expect(a.revenue.kinds.map((k: { attribution: string; orders: number; confident: boolean }) => [k.attribution, k.orders, k.confident])).toEqual([
      ["discount_code", 1, true],
      ["tracked_link", 1, true],
      ["after_message", 1, false],
    ]);
    expect(a.campaigns).toEqual([expect.objectContaining({ id: c.id, sent: 3, returnOnSpend: 6 })]);

    // A cancelled order leaves the figures.
    await whatsappOnShopifyEvent(store, "orders/cancelled", ORDER(3002, "+61412000002", { cancelled_at: new Date().toISOString() }), ctx.deps);
    expect(ok(await o.call("GET", "/analytics?days=30")).revenue).toMatchObject({ confident: { orders: 1, revenue: 50 }, total: { orders: 2, revenue: 80 } });

    // The customer's timeline tells the story in order, for those who may see contact details.
    const t = ok(await o.call("GET", `/contacts/${alex.id}/timeline`));
    expect(t.contact).toMatchObject({ id: alex.id, phone: expect.not.stringContaining("12000002") });
    expect(t.items.map((i: { kind: string }) => i.kind)).toEqual(expect.arrayContaining(["consent", "message_out", "link_click", "order"]));
  });

  it("counts nothing for a store that doesn't track clicks: the link in the message is the store's own", async () => {
    const o = await owner();
    await ready(o, { trackLinks: false });
    await customer(o, "+61412000001");
    const tpl = ok(await o.call("POST", "/templates", { name: "Sale", category: "marketing", body: "New in at {{store_name}}: {{campaign_link}} Reply STOP to unsubscribe." }), 201).template;
    const c = ok(await o.call("POST", "/campaigns", { name: "New", templateId: tpl.id, audience: {}, link: "/products/tote" }), 201).campaign;
    ok(await o.call("POST", `/campaigns/${c.id}/launch`, { confirmRecipients: 1 }));
    await drain();
    expect(evo.sends.map((s) => s.body.text)).toEqual(["New in at Green Leaf: https://u1.myshopify.com/products/tote Reply STOP to unsubscribe."]);
    expect(await systemDb.wappLink.count()).toBe(0);
  });
});

describe("abandoned carts", () => {
  it("lists a cart while a cart reminder runs, and counts it recovered only when the reminder reached them first", async () => {
    const o = await owner();
    await ready(o);
    const robin = await customer(o, "+61412000009");
    const tpl = ok(await o.call("POST", "/templates", { name: "Cart", category: "marketing", body: "You left something at {{store_name}}: {{checkout_url}} Reply STOP to unsubscribe." }), 201).template;
    const auto = ok(await o.call("POST", "/automations", { name: "Cart reminder", trigger: "checkout_abandoned", templateId: tpl.id, delayMinutes: 0 }), 201).automation;
    const store = await storeRow(o);

    // Before a cart reminder is on, nothing is recorded.
    await whatsappOnShopifyEvent(store, "checkouts/create", CHECKOUT("ck-early", "+61412000009"), ctx.deps);
    expect(ok(await o.call("GET", "/carts")).recording).toBe(false);
    expect(await systemDb.wappCart.count()).toBe(0);

    ok(await o.call("PUT", `/automations/${auto.id}`, { name: auto.name, trigger: auto.trigger, templateId: auto.templateId, conditions: [], recipient: auto.recipient, delayMinutes: 0, sendWindow: null, testMode: false, description: null }));
    ok(await o.call("POST", `/automations/${auto.id}/activate`));
    await whatsappOnShopifyEvent(store, "checkouts/create", CHECKOUT("ck-1", "+61412000009"), ctx.deps);
    await whatsappOnShopifyEvent(store, "checkouts/update", CHECKOUT("ck-1", "+61412000009"), ctx.deps); // a second delivery: still one cart, one reminder
    let carts = ok(await o.call("GET", "/carts"));
    expect(carts).toMatchObject({ recording: true, totals: { carts: 1, open: 1, openValue: 80, recovered: 0 } });
    expect(carts.carts[0]).toMatchObject({ status: "open", items: "Canvas tote ×2", itemCount: 2, total: 80, contactId: robin.id });
    expect(await drain()).toEqual(["accepted"]);
    const reminder = evo.sends.at(-1)!;
    expect(reminder.body.number).toBe("61412000009");
    const token = tokenIn(reminder.body.text)!;
    expect(token).not.toBeNull();
    expect(String(reminder.body.text)).not.toContain("recover?key");

    // They open the link and buy: the cart is recovered, with its revenue, credited to the link.
    const clicked = await open(token);
    expect(clicked.headers.location).toBe("https://u1.myshopify.com/123/checkouts/ck-1/recover?key=k");
    await whatsappOnShopifyEvent(store, "orders/create", ORDER(4001, "+61412000009", { checkout_token: "ck-1", total_price: "80.00" }), ctx.deps);
    carts = ok(await o.call("GET", "/carts"));
    expect(carts.totals).toMatchObject({ carts: 1, open: 0, recovered: 1, recoveredRevenue: 80, linkClicks: 1 });
    expect(carts.carts[0]).toMatchObject({ status: "recovered", reminders: [expect.objectContaining({ automation: "Cart reminder", outcome: "queued", testMode: false })] });
    expect(await systemDb.wappConversion.findFirst({ where: { orderShopifyId: "4001" }, select: { attribution: true, recoveredCart: true, automationId: true } })).toEqual({ attribution: "tracked_link", recoveredCart: true, automationId: auto.id });

    // A cart finished before any reminder went isn't counted as recovered.
    ok(await o.call("PUT", `/automations/${auto.id}`, { name: auto.name, trigger: auto.trigger, templateId: auto.templateId, conditions: [], recipient: auto.recipient, delayMinutes: 60, sendWindow: null, testMode: false, description: null }));
    await whatsappOnShopifyEvent(store, "checkouts/create", CHECKOUT("ck-2", "+61412000009", { total_price: "25.00" }), ctx.deps);
    await whatsappOnShopifyEvent(store, "checkouts/update", CHECKOUT("ck-2", "+61412000009", { completed_at: new Date().toISOString() }), ctx.deps);
    carts = ok(await o.call("GET", "/carts?status=completed"));
    expect(carts.carts.map((k: { status: string }) => k.status)).toEqual(["completed"]);
    expect(ok(await o.call("GET", "/carts")).totals).toMatchObject({ carts: 2, recovered: 1, completedWithoutReminder: 1 });
    expect(await drain()).toEqual([]);
  });
});

describe("pausing a campaign", () => {
  it("holds what hasn't gone, sends it on resume, and refuses the wrong state", async () => {
    const o = await owner();
    await ready(o);
    await customer(o, "+61412000001");
    await customer(o, "+61412000002");
    const tpl = ok(await o.call("POST", "/templates", { name: "News", category: "marketing", body: "News from {{store_name}}. Reply STOP to unsubscribe." }), 201).template;
    const c = ok(await o.call("POST", "/campaigns", { name: "News", templateId: tpl.id, audience: {} }), 201).campaign;
    expect(ok(await o.call("POST", `/campaigns/${c.id}/pause`), 409).error).toBe("not_running");
    ok(await o.call("POST", `/campaigns/${c.id}/launch`, { confirmRecipients: 2 }));
    expect(await dispatchCampaign(ctx.deps, c.id)).toBe("materialized");

    const paused = ok(await o.call("POST", `/campaigns/${c.id}/pause`));
    expect(paused).toMatchObject({ held: 2, campaign: { status: "paused", display: "paused" } });
    expect(ok(await o.call("POST", `/campaigns/${c.id}/pause`), 409).error).toBe("not_running");
    await drain();
    expect(evo.sends).toHaveLength(0);
    expect(await systemDb.wappMessage.count({ where: { campaignId: c.id, status: "queued", reason: "campaign_paused" } })).toBe(2);
    expect(await systemDb.auditLog.count({ where: { action: "whatsapp.campaign_paused", targetId: c.id } })).toBe(1);

    expect(ok(await o.call("POST", `/campaigns/${c.id}/resume`)).campaign).toMatchObject({ status: "sending", pausedAt: null });
    expect(ok(await o.call("POST", `/campaigns/${c.id}/resume`), 409).error).toBe("not_paused");
    await drain();
    expect(evo.sends.map((s) => s.body.number).sort()).toEqual(["61412000001", "61412000002"]);
  });
});

describe("segments and the marketing calendar", () => {
  it("narrows an audience by what was bought, a checkout left, engagement and the last message, never past consent", async () => {
    const o = await owner();
    await ready(o);
    const [buyer, carter, reader, quiet] = [await customer(o, "+61412000011"), await customer(o, "+61412000012"), await customer(o, "+61412000013"), await customer(o, "+61412000014")];
    // One who bought the shirt but never agreed to marketing is never counted.
    const { contact: noConsent } = ok(await o.call("POST", "/contacts/consent", { phone: "+61412000015", scope: "order_updates", status: "opted_in" }));
    const at = new Date();
    for (const [contact, shopifyCustomer] of [[buyer, "101"], [noConsent, "105"]] as const) {
      const key = customerKey(o.store, shopifyCustomer);
      await systemDb.wappContact.update({ where: { id: contact.id }, data: { shopifyCustomerId: shopifyCustomer, customerKey: key } });
      const order = await systemDb.order.create({
        data: { workspaceId: o.ws, storeId: o.store.id, shopifyId: `o${shopifyCustomer}`, name: `#${shopifyCustomer}`, currency: "AUD", localDay: "2026-12-01", shopifyCreatedAt: at, shopifyUpdatedAt: at, subtotal: 50, totalDiscounts: 0, totalTax: 0, totalShipping: 0, totalPrice: 50, customerKey: key },
      });
      await systemDb.orderLineItem.create({ data: { workspaceId: o.ws, storeId: o.store.id, orderId: order.id, shopifyId: `li${shopifyCustomer}`, title: "Linen shirt (blue)", quantity: 1, price: 50, discount: 0 } });
    }
    await systemDb.wappCart.create({ data: { workspaceId: o.ws, storeId: o.store.id, subjectKey: "checkout:ck-a", contactId: carter.id, phoneMasked: "+61 4•• ••• 012", startedAt: at, lastActivityAt: at } });
    await systemDb.wappContact.update({ where: { id: reader.id }, data: { lastInboundAt: at } });
    await systemDb.wappContact.updateMany({ where: { id: { in: [buyer.id, carter.id, reader.id] } }, data: { lastOutboundAt: at } });

    const count = async (audience: Record<string, unknown>) => ok(await o.call("POST", "/campaigns/estimate", { audience })).count as number;
    expect(await count({})).toBe(4);
    expect(await count({ purchasedProduct: "linen SHIRT" })).toBe(1);
    expect(await count({ purchasedProduct: "100%_off" })).toBe(0); // LIKE's wildcards are taken literally
    expect(await count({ abandonedCheckoutWithinDays: 7 })).toBe(1);
    expect(await count({ engagedWithinDays: 30 })).toBe(1);
    expect(await count({ notMessagedForDays: 7 })).toBe(1);
    // A finished cart no longer counts as left.
    await systemDb.wappCart.updateMany({ where: { contactId: carter.id }, data: { status: "recovered" } });
    expect(await count({ abandonedCheckoutWithinDays: 7 })).toBe(0);
    // The segment's size is the same count.
    ok(await o.call("POST", "/segments", { name: "Shirt buyers", audience: { purchasedProduct: "shirt" } }), 201);
    expect(ok(await o.call("GET", "/segments")).segments[0]).toMatchObject({ name: "Shirt buyers", size: 1 });
    expect(quiet.id).toBeTruthy();
  });


  it("saves segments with their size, refuses a duplicate name, and edits and deletes them", async () => {
    const o = await owner();
    await ready(o);
    await customer(o, "+61412000001");
    const listed = ok(await o.call("GET", "/segments"));
    expect(listed.segments).toEqual([]);
    expect(listed.presets.map((p: { key: string }) => p.key)).toEqual(expect.arrayContaining(["new", "returning", "lapsed", "carts", "engaged"]));
    expect(listed.presets.every((p: { size: number }) => typeof p.size === "number")).toBe(true);

    const s = ok(await o.call("POST", "/segments", { name: "Everyone in Australia", audience: { countries: ["au"] } }), 201).segment;
    expect(ok(await o.call("POST", "/segments", { name: "Everyone in Australia", audience: {} }), 409).error).toBe("name_taken");
    expect(ok(await o.call("POST", "/segments", { name: "", audience: {} }), 400)).toBeTruthy();
    ok(await o.call("PUT", `/segments/${s.id}`, { name: "Australia", description: "AU numbers", audience: { countries: ["AU"] } }));
    const [seg] = ok(await o.call("GET", "/segments")).segments;
    expect(seg).toMatchObject({ id: s.id, name: "Australia", description: "AU numbers", audience: expect.objectContaining({ countries: ["AU"] }), size: 1 });
    ok(await o.call("DELETE", `/segments/${s.id}`));
    expect(ok(await o.call("GET", "/segments")).segments).toEqual([]);
    expect((await o.call("DELETE", `/segments/${s.id}`)).statusCode).toBe(404);
  });

  it("shows festivals with their dates, the store's own events, and the campaigns planned for them", async () => {
    const o = await owner();
    await ready(o);
    expect(ok(await o.call("POST", "/occasions", { name: "Bad day", date: "2027-02-30" }), 400)).toBeTruthy();
    const ev = ok(await o.call("POST", "/occasions", { name: "Store birthday", date: "2020-03-10", yearly: true, note: "Our 7th" }), 201).occasion;
    const cal = ok(await o.call("GET", "/calendar?from=2027-01-01&days=120"));
    expect(cal).toMatchObject({ from: "2027-01-01", to: "2027-04-30" });
    const festivals = cal.festivals.filter((f: { date: string | null }) => f.date).map((f: { key: string; date: string }) => [f.key, f.date]);
    expect(festivals).toEqual(expect.arrayContaining([["new_year", "2027-01-01"], ["valentines", "2027-02-14"], ["easter", "2027-03-28"]]));
    expect(cal.events).toEqual([expect.objectContaining({ id: ev.id, name: "Store birthday", date: "2027-03-10", yearly: true })]);
    ok(await o.call("PUT", `/occasions/${ev.id}`, { name: "Store birthday", date: "2020-03-12", yearly: true, note: null }));
    expect(ok(await o.call("GET", "/calendar?from=2027-01-01&days=120")).events[0].date).toBe("2027-03-12");
    ok(await o.call("DELETE", `/occasions/${ev.id}`));
    expect(ok(await o.call("GET", "/calendar?from=2027-01-01&days=120")).events).toEqual([]);
  });
});

describe("numbers on WhatsApp", () => {
  /** A customer's message to the store's number, as Evolution reports it. */
  const inbound = (name: string, from: string, text: string) =>
    evo.webhook(name, "messages.upsert", {
      key: { remoteJid: `${from.replace(/^\+/, "")}@s.whatsapp.net`, fromMe: false, id: `IN${Math.random().toString(16).slice(2, 14).toUpperCase()}` },
      pushName: "Pat",
      message: { conversation: text },
      messageType: "conversation",
      messageTimestamp: Math.floor(Date.now() / 1000),
    });
  const states = async (o: Owner, filter: string) => (ok(await o.call("GET", `/contacts?whatsapp=${filter}`)).contacts as Array<{ phone: string }>).map((c) => c.phone).sort();

  it("lists each customer's name and whole number, and calls a number on WhatsApp only once WhatsApp said so", async () => {
    const o = await owner();
    const name = await ready(o);
    const pat = await customer(o, "+61412000001");
    await customer(o, "+61412000002");
    await customer(o, "+61412000003");
    await systemDb.wappContact.update({ where: { id: pat.id }, data: { firstNameEnc: waEncrypt(o.store.id, "name", "Pat") } });

    // The whole number (this list is only for "View contact information"), and nothing confirmed yet.
    const all = ok(await o.call("GET", "/contacts")).contacts as Array<{ id: string; phone: string; firstName: string | null; whatsapp: string }>;
    expect(all.map((c) => c.phone).sort()).toEqual(["+61 412000001", "+61 412000002", "+61 412000003"]);
    expect(all.find((c) => c.id === pat.id)).toMatchObject({ firstName: "Pat", whatsapp: "unchecked" });
    expect(await states(o, "on_whatsapp")).toEqual([]);

    // Pat writes: on WhatsApp. A message delivered to Sam: on WhatsApp too.
    await deliver(inbound(name, "+61412000001", "Is my order ready?"));
    await drain();
    ok(await o.call("POST", "/messages", { phone: "+61412000002", reason: "order_update", text: "Your order is ready.", idempotencyKey: "numbers-0001", customerAsked: true }), 201);
    await drain();
    const sent = evo.sends.at(-1)!;
    expect(await states(o, "on_whatsapp")).toEqual(["+61 412000001"]); // accepted isn't delivered
    await deliver(evo.webhook(sent.instance, "messages.update", { keyId: sent.id, remoteJid: `${sent.body.number}@s.whatsapp.net`, fromMe: true, status: "DELIVERY_ACK" }));
    await drain();
    expect(await states(o, "on_whatsapp")).toEqual(["+61 412000001", "+61 412000002"]);
    expect(ok(await o.call("GET", "/contacts/numbers"))).toMatchObject({ counts: { on_whatsapp: 2, unchecked: 1, not_on_whatsapp: 0 }, check: { available: true, allowance: 250, batch: 50 } });

    // The check asks WhatsApp only about the number nobody has heard about, through the linked phone.
    evo.notOnWhatsapp.add("61412000003");
    expect(ok(await o.call("POST", "/contacts/numbers/check", {}))).toEqual({ checked: 1, onWhatsapp: 0, notOnWhatsapp: 1, left: 0, allowance: 249 });
    const asked = evo.calls.filter((c) => c.path === `/chat/whatsappNumbers/${name}`);
    expect(asked).toHaveLength(1);
    expect(await states(o, "not_on_whatsapp")).toEqual(["+61 412000003"]);
    expect(await systemDb.auditLog.count({ where: { workspaceId: o.ws, action: "whatsapp.numbers_checked" } })).toBe(1);
    // Nothing left to ask about: WhatsApp isn't asked again.
    expect(ok(await o.call("POST", "/contacts/numbers/check", {}))).toMatchObject({ checked: 0, left: 0 });
    expect(evo.calls.filter((c) => c.path === `/chat/whatsappNumbers/${name}`)).toHaveLength(1);

    // A customer who later writes is on WhatsApp after all: the later answer wins.
    await deliver(inbound(name, "+61412000003", "Hello"));
    await drain();
    expect(ok(await o.call("GET", "/contacts/numbers")).counts).toEqual({ on_whatsapp: 3, unchecked: 0, not_on_whatsapp: 0 });
  });

  it("checks no more than the day's allowance, and never through the Cloud API", async () => {
    const o = await owner();
    await ready(o);
    await customer(o, "+61412000009");
    await systemDb.wappContact.createMany({
      data: Array.from({ length: 250 }, (_, i) => ({ workspaceId: o.ws, storeId: o.store.id, phoneHash: `h${i}`, phoneEnc: "x", phoneMasked: "x", whatsappCheckedAt: new Date(), onWhatsappAt: new Date() })),
    });
    expect(ok(await o.call("POST", "/contacts/numbers/check", {}), 429).error).toBe("check_limit");
    expect(ok(await o.call("GET", "/contacts/numbers")).check).toMatchObject({ available: true, allowance: 0 });

    await systemDb.wappConnection.update({ where: { storeId: o.store.id }, data: { provider: "cloud_api" } });
    expect(ok(await o.call("POST", "/contacts/numbers/check", {}), 409).error).toBe("check_unavailable");
    expect(ok(await o.call("GET", "/contacts/numbers")).check).toMatchObject({ available: false, unavailableReason: expect.stringMatching(/Cloud API can't check/) });
  });

  it("keeps the numbers to members who may see contact details, and the check to the store's managers", async () => {
    const o = await owner();
    await ready(o);
    await customer(o, "+61412000001");
    const v = await signIn(ctx, "v", "v@shop.test");
    const member = await systemDb.membership.create({ data: { workspaceId: o.ws, userId: v.user.id, role: "custom", permissions: ["marketing.campaigns"] } });
    expect((await o.call("GET", "/contacts/numbers", undefined, v.headers)).statusCode).toBe(403);
    expect((await o.call("POST", "/contacts/numbers/check", {}, v.headers)).statusCode).toBe(403);
    await systemDb.membership.update({ where: { id: member.id }, data: { permissions: ["marketing.campaigns", "customers.list", "customers.contact"] } });
    expect(ok(await o.call("GET", "/contacts", undefined, v.headers)).contacts[0].phone).toBe("+61 412000001");
    expect((await o.call("POST", "/contacts/numbers/check", {}, v.headers)).statusCode).toBe(403);
  });
});

describe("who may see the marketing pages", () => {
  it("keeps every store's figures, segments, events and timelines to its own workspace", async () => {
    const a = await owner("a", "a@shop.test");
    await ready(a);
    const pat = await customer(a, "+61412000001");
    const seg = ok(await a.call("POST", "/segments", { name: "All", audience: {} }), 201).segment;
    const b = await owner("b", "b@other.test");
    for (const path of ["/analytics", "/carts", "/segments", "/calendar", "/automation-runs", `/contacts/${pat.id}/timeline`]) {
      expect((await a.call("GET", path, undefined, b.headers)).statusCode, path).toBe(404);
    }
    expect((await a.call("DELETE", `/segments/${seg.id}`, undefined, b.headers)).statusCode).toBe(404);
    // Through B's own store: A's ids aren't B's.
    expect((await b.call("GET", `/contacts/${pat.id}/timeline`)).statusCode).toBe(404);
    expect((await b.call("PUT", `/segments/${seg.id}`, { name: "Mine", audience: {} })).statusCode).toBe(404);
  });

  it("lets a viewer read results, without contact details or the visitors unless granted, and change nothing", async () => {
    const o = await owner();
    await ready(o);
    const pat = await customer(o, "+61412000001");
    const v = await signIn(ctx, "v", "v@shop.test");
    const member = await systemDb.membership.create({ data: { workspaceId: o.ws, userId: v.user.id, role: "custom", permissions: ["marketing.campaigns"] } });
    for (const path of ["/analytics", "/carts", "/segments", "/calendar", "/automation-runs"]) expect((await o.call("GET", path, undefined, v.headers)).statusCode, path).toBe(200);
    expect((await o.call("GET", "/visitors", undefined, v.headers)).statusCode).toBe(403);
    expect((await o.call("GET", `/contacts/${pat.id}/timeline`, undefined, v.headers)).statusCode).toBe(403);
    for (const [method, path, payload] of [
      ["POST", "/segments", { name: "x", audience: {} }],
      ["POST", "/occasions", { name: "x", date: "2027-01-01" }],
      ["POST", "/campaigns/00000000-0000-0000-0000-000000000000/pause", undefined],
      ["POST", "/campaigns/00000000-0000-0000-0000-000000000000/resume", undefined],
    ] as const) {
      expect((await o.call(method, path, payload, v.headers)).statusCode, `${method} ${path}`).toBe(403);
    }

    // With the Shopping Funnel's permission: the visitors, anonymous, and never "reachable" on WhatsApp by themselves.
    await systemDb.membership.update({ where: { id: member.id }, data: { permissions: ["marketing.campaigns", "analytics.conversion"] } });
    const visitors = ok(await o.call("GET", "/visitors?days=30", undefined, v.headers));
    expect(visitors).toMatchObject({ days: 30, pixel: { installed: false }, visits: 0, reachable: { checkoutsRecorded: 0, withNumber: 0 } });
    expect(visitors.note).toMatch(/anonymous/i);
    expect(visitors.note).toMatch(/can't be messaged/);
  });

  it("answers a tracked link for anyone, without a session, and never anything about the store", async () => {
    const res = await open("A".repeat(22), null);
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["x-robots-tag"]).toContain("noindex");
  });
});
