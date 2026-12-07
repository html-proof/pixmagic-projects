/**
 * What WhatsApp messages led to (docs/whatsapp.md, "Recovered carts and revenue"): the checkouts
 * cart reminders know about (wapp_carts) and the orders credited to a message (wapp_conversions).
 *
 *  - A cart is recorded from Shopify's checkout events only while the store has a cart automation
 *    switched on: its value, its products, the customer's masked number. Finishing the checkout
 *    makes it "recovered" when a reminder had reached WhatsApp first, else "completed".
 *  - An order is credited once (one row per order), with how sure the credit is, strongest first:
 *    the order used a campaign's discount code the customer was sent; the customer opened a tracked
 *    link in a message, then ordered; or they ordered within WA_ATTRIBUTION_DAYS after a marketing
 *    message, nothing more (shown apart, never added to the confident figures).
 *  - A cancelled order keeps its row, marked: it leaves the revenue figures.
 *
 * Shopify delivers webhooks at least once and out of order: every write here is an upsert or a
 * guarded update, so a repeat changes nothing. Only marketing messages that reached WhatsApp
 * (accepted or further) and went to the customer (not the store's test number) count.
 */
import { Prisma, systemDb, type Store, type WappMessage } from "@app/db";
import { maskPhone, normalizePhone, strongerAttribution, WA_ATTRIBUTION_DAYS, type NormalizedPhone, type WaAttribution } from "@app/shared";
import { logger } from "../logger.js";
import type { AutomationCheckout, AutomationOrder } from "../shopifyPayloads.js";
import { itemsOf, phoneOf, type Purchase } from "../shopifyCustomer.js";
import { waPhoneHash } from "./common.js";
import { contactByPhone } from "./contacts.js";

const REACHED = ["accepted", "sent", "delivered", "read"];

const when = (v: unknown, fallback = new Date()) => {
  const d = v ? new Date(String(v)) : fallback;
  return Number.isNaN(d.getTime()) ? fallback : d;
};

const amountOf = (v: unknown): number | null => {
  const n = Number(v);
  return v != null && Number.isFinite(n) ? n : null;
};

/** The numbers a purchase names (the customer's, the addresses'), as normalized phones. */
function purchasePhones(p: Purchase): NormalizedPhone[] {
  const country = p.shipping_address?.country_code ?? p.billing_address?.country_code ?? p.customer?.default_address?.country_code ?? null;
  const all = [phoneOf(p), normalizePhone(p.shipping_address?.phone ?? null, p.shipping_address?.country_code ?? country), normalizePhone(p.billing_address?.phone ?? null, p.billing_address?.country_code ?? country)];
  const seen = new Set<string>();
  return all.filter((x): x is NormalizedPhone => !!x && !seen.has(x.waId) && !!seen.add(x.waId));
}

// ---------------------------------------------------------------------------
// Carts
// ---------------------------------------------------------------------------

/** Whether the store has a cart automation switched on (carts are recorded only then). */
export async function cartsRecorded(storeId: string): Promise<boolean> {
  return (await systemDb.wappAutomation.count({ where: { storeId, trigger: "checkout_abandoned", status: "active" } })) > 0;
}

/** Records or refreshes a checkout a cart automation saw. A later change refreshes its value and products. */
export async function recordCart(store: Pick<Store, "id" | "workspaceId" | "currency">, checkout: AutomationCheckout): Promise<void> {
  const phones = purchasePhones(checkout);
  if (!phones.length || checkout.completed_at) return;
  const subjectKey = `checkout:${checkout.token}`;
  const items = itemsOf(checkout);
  const contact = await contactByPhone(store.id, phones[0]!);
  const startedAt = when(checkout.created_at);
  const lastActivityAt = when(checkout.updated_at ?? checkout.created_at);
  const fields = {
    contactId: contact?.id ?? null,
    phoneMasked: maskPhone(phones[0]!.e164),
    itemsLabel: items.length ? items.map((i) => (i.quantity > 1 ? `${i.title} ×${i.quantity}` : i.title)).join(", ").slice(0, 300) : null,
    itemCount: items.reduce((n, i) => n + (Number.isFinite(i.quantity) ? i.quantity : 1), 0),
    total: amountOf(checkout.total_price),
    currency: checkout.presentment_currency ?? checkout.currency ?? store.currency,
  };
  const existing = await systemDb.wappCart.findUnique({ where: { storeId_subjectKey: { storeId: store.id, subjectKey } } });
  if (!existing) {
    try {
      await systemDb.wappCart.create({ data: { workspaceId: store.workspaceId, storeId: store.id, subjectKey, ...fields, startedAt, lastActivityAt } });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
    return;
  }
  // An older delivery (Shopify's retries arrive out of order) never overwrites a newer one; a finished cart stays finished.
  if (existing.status !== "open" || lastActivityAt < existing.lastActivityAt) return;
  await systemDb.wappCart.update({ where: { id: existing.id }, data: { ...fields, contactId: fields.contactId ?? existing.contactId, lastActivityAt } });
}

/** A reminder about this checkout reached WhatsApp before `at`. */
async function reminderReached(storeId: string, subjectKey: string, at: Date): Promise<WappMessage | null> {
  const runs = await systemDb.wappAutomationRun.findMany({ where: { storeId, subjectKey, messageId: { not: null }, testMode: false }, select: { messageId: true } });
  if (!runs.length) return null;
  return systemDb.wappMessage.findFirst({
    where: { id: { in: runs.map((r) => r.messageId!) }, status: { in: REACHED }, acceptedAt: { lte: at } },
    orderBy: { acceptedAt: "desc" },
  });
}

/** A checkout was finished (checkouts/update with completed_at, or the order it made). */
export async function completeCart(storeId: string, token: string, done: { at: Date; order?: { id: string; name: string | null; total: number | null } }): Promise<"recovered" | "completed" | null> {
  const subjectKey = `checkout:${token}`;
  const cart = await systemDb.wappCart.findUnique({ where: { storeId_subjectKey: { storeId, subjectKey } } });
  if (!cart) return null;
  const reminder = await reminderReached(storeId, subjectKey, done.at);
  const status = reminder ? "recovered" : "completed";
  await systemDb.wappCart.update({
    where: { id: cart.id },
    data: {
      ...(cart.status === "open" ? { status, completedAt: done.at } : {}),
      ...(done.order && !cart.orderShopifyId ? { orderShopifyId: done.order.id, orderName: done.order.name, orderTotal: done.order.total } : {}),
    },
  });
  return cart.status === "open" ? status : (cart.status as "recovered" | "completed");
}

// ---------------------------------------------------------------------------
// Orders credited to a message
// ---------------------------------------------------------------------------

/**
 * Whether the store could have anything to credit: a marketing message reached WhatsApp in the
 * window (one indexed count). A store that doesn't use WhatsApp marketing reads nothing of the order.
 */
async function sentMarketingLately(storeId: string, before: Date): Promise<boolean> {
  const n = await systemDb.wappMessage.count({
    where: { storeId, direction: "out", category: "marketing", contactId: { not: null }, acceptedAt: { gte: new Date(before.getTime() - WA_ATTRIBUTION_DAYS * 86_400_000), lte: before } },
  });
  return n > 0;
}

interface Credit {
  attribution: WaAttribution;
  message: WappMessage;
  discountCode?: string | null;
}

/**
 * orders/create: credits the order to the message that most surely led to it (see the file's
 * comment), and finishes the checkout's cart. Idempotent: an order is credited once.
 */
export async function attributeOrder(store: Pick<Store, "id" | "workspaceId" | "currency">, order: AutomationOrder): Promise<WaAttribution | null> {
  if (order.test) return null;
  const orderedAt = when(order.processed_at ?? order.created_at);
  const total = amountOf(order.total_price);
  if (order.checkout_token) await completeCart(store.id, order.checkout_token, { at: orderedAt, order: { id: String(order.id), name: order.name ?? null, total } });
  if (order.cancelled_at || total === null) return null;
  if (!(await sentMarketingLately(store.id, orderedAt))) return null;
  const orderId = String(order.id);
  const existing = await systemDb.wappConversion.findUnique({ where: { storeId_orderShopifyId: { storeId: store.id, orderShopifyId: orderId } } });
  if (existing) return existing.attribution as WaAttribution;

  // Who ordered: the contacts the order's numbers and its Shopify customer are.
  const phones = purchasePhones(order);
  const hashes = phones.map((p) => waPhoneHash(store.id, p.waId));
  const customerId = order.customer?.id != null ? String(order.customer.id) : null;
  const contacts = await systemDb.wappContact.findMany({
    where: { storeId: store.id, OR: [...(hashes.length ? [{ phoneHash: { in: hashes } }] : []), ...(customerId ? [{ shopifyCustomerId: customerId }] : [])] },
    select: { id: true },
  });
  if (!contacts.length) return null;
  const contactIds = contacts.map((c) => c.id);
  const since = new Date(orderedAt.getTime() - WA_ATTRIBUTION_DAYS * 86_400_000);
  const messages = await systemDb.wappMessage.findMany({
    where: { storeId: store.id, direction: "out", category: "marketing", contactId: { in: contactIds }, status: { in: REACHED }, acceptedAt: { gte: since, lte: orderedAt } },
    orderBy: { acceptedAt: "desc" },
    take: 50,
  });
  if (!messages.length) return null;

  let credit: Credit | null = null;
  const consider = (c: Credit) => {
    if (!credit || strongerAttribution(c.attribution, credit.attribution)) credit = c;
  };
  // 1. A campaign's discount code on the order.
  const codes = new Set((order.discount_codes ?? []).map((d) => (d.code ?? "").trim().toUpperCase()).filter(Boolean));
  const campaignIds = [...new Set(messages.map((m) => m.campaignId).filter((x): x is string => !!x))];
  if (codes.size && campaignIds.length) {
    const campaigns = await systemDb.wappCampaign.findMany({ where: { id: { in: campaignIds }, discountCode: { not: null } }, select: { id: true, discountCode: true } });
    for (const c of campaigns) {
      if (!codes.has(c.discountCode!.toUpperCase())) continue;
      const m = messages.find((x) => x.campaignId === c.id);
      if (m) consider({ attribution: "discount_code", message: m, discountCode: c.discountCode });
    }
  }
  // 2. A tracked link the customer opened before ordering.
  const links = await systemDb.wappLink.findMany({ where: { messageId: { in: messages.map((m) => m.id) }, firstClickedAt: { not: null, lte: orderedAt } }, select: { messageId: true, firstClickedAt: true } });
  if (links.length) {
    const latest = links.sort((a, b) => b.firstClickedAt!.getTime() - a.firstClickedAt!.getTime())[0]!;
    consider({ attribution: "tracked_link", message: messages.find((m) => m.id === latest.messageId)! });
  }
  // 3. Otherwise: it came after a marketing message, the checkout's own reminder first.
  const reminder = order.checkout_token ? await reminderReached(store.id, `checkout:${order.checkout_token}`, orderedAt) : null;
  consider({ attribution: "after_message", message: reminder ?? messages[0]! });
  const c = credit as Credit | null;
  if (!c) return null;
  const recoveredCart = !!reminder;
  try {
    await systemDb.wappConversion.create({
      data: {
        workspaceId: store.workspaceId,
        storeId: store.id,
        orderShopifyId: orderId,
        orderName: order.name ?? null,
        amount: new Prisma.Decimal(total),
        currency: order.currency ?? store.currency,
        attribution: c.attribution,
        contactId: c.message.contactId,
        messageId: c.message.id,
        automationId: c.message.automationId,
        campaignId: c.message.campaignId,
        recoveredCart,
        discountCode: c.discountCode ?? null,
        orderedAt,
        messagedAt: c.message.acceptedAt,
      },
    });
  } catch (e) {
    // The same order credited at once by a duplicate delivery: the first one stands.
    if ((e as { code?: string }).code !== "P2002") throw e;
  }
  logger.info({ storeId: store.id, attribution: c.attribution, recoveredCart }, "whatsapp: order credited to a message");
  return c.attribution;
}

/** orders/cancelled: a credited order leaves the revenue figures (its row stays, marked). */
export async function cancelConversion(storeId: string, orderId: string, at: Date): Promise<boolean> {
  const { count } = await systemDb.wappConversion.updateMany({ where: { storeId, orderShopifyId: orderId, cancelledAt: null }, data: { cancelledAt: at } });
  return count > 0;
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export interface ConversionTotals {
  /** Orders and revenue per kind of credit (cancelled orders left out). */
  byAttribution: Record<WaAttribution, { orders: number; revenue: number }>;
  /** A discount code or a tracked link: the credit bizinsights can stand behind. */
  confident: { orders: number; revenue: number };
  /** Every credited order, "after a message" included. */
  total: { orders: number; revenue: number };
  /** Orders that finished a checkout a cart reminder had reached. */
  recoveredCarts: { orders: number; revenue: number };
}

/** What the store's messages were credited with since `since` (by order time), from wapp_conversions. */
export async function conversionTotals(storeId: string, since: Date, filter: { campaignId?: string; automationId?: string } = {}): Promise<ConversionTotals> {
  const where = { storeId, orderedAt: { gte: since }, cancelledAt: null, ...filter };
  const [rows, recovered] = await Promise.all([
    systemDb.wappConversion.groupBy({ by: ["attribution"], where, _count: { _all: true }, _sum: { amount: true } }),
    systemDb.wappConversion.aggregate({ where: { ...where, recoveredCart: true }, _count: { _all: true }, _sum: { amount: true } }),
  ]);
  const byAttribution = { discount_code: { orders: 0, revenue: 0 }, tracked_link: { orders: 0, revenue: 0 }, after_message: { orders: 0, revenue: 0 } } as ConversionTotals["byAttribution"];
  for (const r of rows) {
    const k = r.attribution as WaAttribution;
    if (!byAttribution[k]) continue;
    byAttribution[k] = { orders: r._count._all, revenue: Number(r._sum.amount ?? 0) };
  }
  const add = (...xs: Array<{ orders: number; revenue: number }>) => ({ orders: xs.reduce((s, x) => s + x.orders, 0), revenue: Math.round(xs.reduce((s, x) => s + x.revenue, 0) * 100) / 100 });
  return {
    byAttribution,
    confident: add(byAttribution.discount_code, byAttribution.tracked_link),
    total: add(byAttribution.discount_code, byAttribution.tracked_link, byAttribution.after_message),
    recoveredCarts: { orders: recovered._count._all, revenue: Number(recovered._sum.amount ?? 0) },
  };
}
