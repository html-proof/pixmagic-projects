/**
 * WhatsApp marketing beyond sending (docs/whatsapp.md, "Marketing"): saved segments, the marketing
 * calendar (festivals and the store's own events), abandoned carts, the store's website visitors
 * (anonymous: the Shopping Funnel's counts, never people), every automation's history, one
 * customer's timeline, and the analytics with what orders were credited to.
 *
 * Everything here is read from records; nothing is estimated or made up. Revenue is credited to
 * WhatsApp only as attribution.ts records it, and each figure says which kind of credit it is.
 */
import { Prisma, systemDb, withTenant, type Store, type WappCampaign } from "@app/db";
import {
  addDays,
  campaignDisplay,
  countryFromTimeZone,
  customOccasionDay,
  describeWaAudience,
  eachDay,
  isDay,
  localDay,
  occasionsBetween,
  returnOnSpend,
  startOfLocalDay,
  statusBucket,
  waAudienceSchema,
  waOccasionSchema,
  waSegmentSchema,
  waSkipLabel,
  WA_ATTRIBUTIONS,
  WA_ATTRIBUTION_DAYS,
  WA_ATTRIBUTION_INFO,
  WA_CAMPAIGN_DISPLAY_LABEL,
  WA_CAMPAIGN_OBJECTIVE_LABEL,
  WA_CONSENT_SOURCE_LABEL,
  WA_MESSAGE_LABEL,
  WA_OCCASIONS,
  WA_OCCASION_INFO,
  WA_SEGMENT_PRESETS,
  WA_TRIGGER_INFO,
  WA_VISITOR_IDENTITY_NOTE,
  type WaAudience,
  type WaCampaignObjective,
  type WaConsentSource,
  type WaMessageStatus,
  type WaOccasion,
  type WaTrigger,
} from "@app/shared";
import { audit } from "../notify.js";
import { checkoutsLeft, funnel, visitsByDay } from "../reports/funnel.js";
import { cartsRecorded, conversionTotals } from "./attribution.js";
import { campaignReport, estimateWaAudience } from "./campaigns.js";
import { WhatsappError } from "./common.js";
import { contactFirstName } from "./contacts.js";
import { waMessageStats, waMessageView } from "./overview.js";

const DAY_MS = 86_400_000;
const clamp = (n: number | undefined, min: number, max: number, fallback: number) => (n == null || !Number.isFinite(n) ? fallback : Math.min(Math.max(Math.trunc(n), min), max));
const money = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Number(d));
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** The audience a saved segment keeps, or everyone who agreed when it no longer reads (a field it used was removed). */
function audienceOf(json: unknown): WaAudience {
  const parsed = waAudienceSchema.safeParse(json);
  return parsed.success ? parsed.data : waAudienceSchema.parse({});
}

/** The store's local days of the last `days` days, today included, and when the first one began. */
function lastDays(store: Pick<Store, "timezone">, days: number) {
  const to = localDay(new Date(), store.timezone);
  const from = addDays(to, -(days - 1));
  return { from, to, since: startOfLocalDay(from, store.timezone) };
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

const MAX_SEGMENTS = 50;

/** The store's saved segments and the ready-made ones, each with how many customers it reaches now. */
export async function listSegments(store: Pick<Store, "id">) {
  const rows = await systemDb.wappSegment.findMany({ where: { storeId: store.id }, orderBy: { name: "asc" } });
  const segments = [];
  for (const r of rows) {
    const audience = audienceOf(r.audience);
    segments.push({ id: r.id, name: r.name, description: r.description, audience, summary: describeWaAudience(audience), size: await estimateWaAudience(store.id, audience), updatedAt: r.updatedAt });
  }
  const presets = [];
  for (const p of WA_SEGMENT_PRESETS) {
    const audience = waAudienceSchema.parse(p.audience);
    presets.push({ key: p.key, name: p.name, description: p.description, audience, summary: describeWaAudience(audience), size: await estimateWaAudience(store.id, audience) });
  }
  return { segments, presets };
}

export async function saveSegment(input: { store: Store; userId: string; id?: string; data: unknown; ip?: string }) {
  const s = waSegmentSchema.parse(input.data);
  const data = { name: s.name, description: s.description, audience: s.audience as unknown as Prisma.InputJsonValue, updatedByUserId: input.userId };
  try {
    let row;
    if (input.id) {
      const existing = await systemDb.wappSegment.findFirst({ where: { id: input.id, storeId: input.store.id } });
      if (!existing) throw new WhatsappError("Not found", 404, "not_found");
      row = await systemDb.wappSegment.update({ where: { id: existing.id }, data });
    } else {
      if ((await systemDb.wappSegment.count({ where: { storeId: input.store.id } })) >= MAX_SEGMENTS) {
        throw new WhatsappError(`A store keeps at most ${MAX_SEGMENTS} segments: delete one first.`, 409, "too_many_segments");
      }
      row = await systemDb.wappSegment.create({ data: { ...data, workspaceId: input.store.workspaceId, storeId: input.store.id, createdByUserId: input.userId } });
    }
    await audit({ workspaceId: input.store.workspaceId, actorUserId: input.userId, action: input.id ? "whatsapp.segment_updated" : "whatsapp.segment_created", targetType: "whatsapp_segment", targetId: row.id, ip: input.ip });
    return row;
  } catch (e) {
    if (isUnique(e)) throw new WhatsappError("Another segment has this name.", 409, "name_taken");
    throw e;
  }
}

export async function deleteSegment(input: { store: Store; id: string; userId: string; ip?: string }) {
  const { count } = await systemDb.wappSegment.deleteMany({ where: { id: input.id, storeId: input.store.id } });
  if (!count) throw new WhatsappError("Not found", 404, "not_found");
  await audit({ workspaceId: input.store.workspaceId, actorUserId: input.userId, action: "whatsapp.segment_deleted", targetType: "whatsapp_segment", targetId: input.id, ip: input.ip });
}

// ---------------------------------------------------------------------------
// The marketing calendar
// ---------------------------------------------------------------------------

const MAX_OCCASIONS = 100;

/** A date that exists (not 31 April). */
const realDay = (d: string) => isDay(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export async function saveOccasion(input: { store: Store; userId: string; id?: string; data: unknown; ip?: string }) {
  const o = waOccasionSchema.parse(input.data);
  if (!realDay(o.date)) throw new WhatsappError("Pick a date that exists.", 400, "invalid_date");
  const data = { name: o.name, date: o.date, yearly: o.yearly, note: o.note };
  let row;
  if (input.id) {
    const existing = await systemDb.wappOccasion.findFirst({ where: { id: input.id, storeId: input.store.id } });
    if (!existing) throw new WhatsappError("Not found", 404, "not_found");
    row = await systemDb.wappOccasion.update({ where: { id: existing.id }, data });
  } else {
    if ((await systemDb.wappOccasion.count({ where: { storeId: input.store.id } })) >= MAX_OCCASIONS) {
      throw new WhatsappError(`A store keeps at most ${MAX_OCCASIONS} events: delete one first.`, 409, "too_many_occasions");
    }
    row = await systemDb.wappOccasion.create({ data: { ...data, workspaceId: input.store.workspaceId, storeId: input.store.id, createdByUserId: input.userId } });
  }
  await audit({ workspaceId: input.store.workspaceId, actorUserId: input.userId, action: input.id ? "whatsapp.occasion_updated" : "whatsapp.occasion_created", targetType: "whatsapp_occasion", targetId: row.id, ip: input.ip });
  return row;
}

export async function deleteOccasion(input: { store: Store; id: string; userId: string; ip?: string }) {
  const { count } = await systemDb.wappOccasion.deleteMany({ where: { id: input.id, storeId: input.store.id } });
  if (!count) throw new WhatsappError("Not found", 404, "not_found");
  await audit({ workspaceId: input.store.workspaceId, actorUserId: input.userId, action: "whatsapp.occasion_deleted", targetType: "whatsapp_occasion", targetId: input.id, ip: input.ip });
}

/** A campaign as the calendar lists it. */
function calendarCampaign(c: WappCampaign, timeZone: string) {
  const at = c.scheduledAt ?? c.startedAt ?? c.createdAt;
  return { id: c.id, name: c.name, status: c.status, display: campaignDisplay(c), displayLabel: WA_CAMPAIGN_DISPLAY_LABEL[campaignDisplay(c)], occasion: c.occasion, day: localDay(at, timeZone), scheduledAt: c.scheduledAt };
}

/**
 * The year ahead (from `from`, the store's today by default): festivals with their dates (lunar ones
 * only for the years bizinsights has checked, and marked approximate), the store's own events, and
 * the campaigns planned for each. Mother's and Father's Day follow the country the store's time
 * zone is in.
 */
export async function marketingCalendar(store: Store, opts: { from?: string | null; days?: number } = {}) {
  const tz = store.timezone;
  const today = localDay(new Date(), tz);
  const from = opts.from && realDay(opts.from) ? opts.from : today;
  const to = addDays(from, clamp(opts.days, 28, 400, 365) - 1);
  const country = countryFromTimeZone(tz);
  const [own, campaigns] = await Promise.all([
    systemDb.wappOccasion.findMany({ where: { storeId: store.id }, orderBy: [{ date: "asc" }, { name: "asc" }] }),
    systemDb.wappCampaign.findMany({
      where: { storeId: store.id, OR: [{ occasion: { not: null } }, { scheduledAt: { gte: startOfLocalDay(from, tz), lt: startOfLocalDay(addDays(to, 1), tz) } }] },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
  ]);
  const listed = campaigns.map((c) => calendarCampaign(c, tz));
  // A campaign belongs to the occurrence it was sent or planned for: from 60 days before the day to a week after.
  const near = (day: string, date: string | null) => !!date && day >= addDays(date, -60) && day <= addDays(date, 7);
  const festivals = occasionsBetween(from, to, country).map((f) => ({
    ...f,
    when: WA_OCCASION_INFO[f.key].when,
    lunar: WA_OCCASION_INFO[f.key].lunar,
    leadDays: WA_OCCASION_INFO[f.key].leadDays,
    template: WA_OCCASION_INFO[f.key].template,
    campaigns: listed.filter((c) => c.occasion === f.key && near(c.day, f.date)),
  }));
  const events: Array<{ id: string; name: string; date: string; yearly: boolean; note: string | null; campaigns: typeof listed }> = [];
  for (const o of own) {
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
      const date = customOccasionDay(o.date, o.yearly, y);
      if (date && date >= from && date <= to) events.push({ id: o.id, name: o.name, date, yearly: o.yearly, note: o.note, campaigns: listed.filter((c) => c.occasion === o.id && near(c.day, date)) });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return {
    today,
    from,
    to,
    timeZone: tz,
    country,
    festivals,
    events,
    occasions: own.map((o) => ({ id: o.id, name: o.name, date: o.date, yearly: o.yearly, note: o.note })),
    scheduled: listed.filter((c) => c.scheduledAt && c.day >= from && c.day <= to).sort((a, b) => a.day.localeCompare(b.day)),
    known: WA_OCCASIONS.map((k: WaOccasion) => ({ key: k, label: WA_OCCASION_INFO[k].label })),
  };
}

// ---------------------------------------------------------------------------
// Abandoned carts
// ---------------------------------------------------------------------------

const CART_STATUSES = ["open", "recovered", "completed"] as const;

/**
 * The checkouts cart reminders saw in the last `days` days (by their last activity), newest first,
 * with the reminders each one got and what became of it; and the period's totals.
 */
export async function abandonedCarts(store: Store, opts: { days?: number; status?: string | null; cursor?: string | null; limit?: number } = {}) {
  const days = clamp(opts.days, 1, 90, 30);
  const limit = clamp(opts.limit, 1, 100, 50);
  const since = new Date(Date.now() - days * DAY_MS);
  const status = (CART_STATUSES as readonly string[]).includes(opts.status ?? "") ? opts.status! : null;
  const base = { storeId: store.id, lastActivityAt: { gte: since } };
  const [rows, byStatus, linkClicks, credited, recording] = await Promise.all([
    systemDb.wappCart.findMany({
      where: { ...base, ...(status ? { status } : {}) },
      orderBy: [{ lastActivityAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    }),
    systemDb.wappCart.groupBy({ by: ["status"], where: base, _count: { _all: true }, _sum: { total: true } }),
    systemDb.wappCart.count({ where: { ...base, linkClickedAt: { not: null } } }),
    conversionTotals(store.id, since),
    cartsRecorded(store.id),
  ]);
  const page = rows.slice(0, limit);
  const keys = page.map((c) => c.subjectKey);
  const runs = keys.length
    ? await systemDb.wappAutomationRun.findMany({ where: { storeId: store.id, subjectKey: { in: keys }, trigger: "checkout_abandoned" }, orderBy: { createdAt: "asc" } })
    : [];
  const [automations, messages] = await Promise.all([
    systemDb.wappAutomation.findMany({ where: { storeId: store.id, id: { in: [...new Set(runs.map((r) => r.automationId))] } }, select: { id: true, name: true, delayMinutes: true } }),
    systemDb.wappMessage.findMany({ where: { storeId: store.id, id: { in: runs.map((r) => r.messageId).filter((x): x is string => !!x) } }, select: { id: true, status: true, acceptedAt: true, readAt: true } }),
  ]);
  const nameOf = new Map(automations.map((a) => [a.id, a]));
  const messageOf = new Map(messages.map((m) => [m.id, m]));
  const count = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
  const value = (s: string) => Number(byStatus.find((b) => b.status === s)?._sum.total ?? 0);
  const recovered = count("recovered");
  const finished = recovered + count("completed");
  const all = finished + count("open");
  return {
    days,
    currency: store.currency,
    recording,
    totals: {
      carts: all,
      open: count("open"),
      openValue: value("open"),
      recovered,
      completedWithoutReminder: count("completed"),
      linkClicks,
      /** Of the carts left in the period, the share finished after a reminder. */
      recoveryRate: all ? recovered / all : null,
      recoveredRevenue: credited.recoveredCarts.revenue,
      recoveredOrders: credited.recoveredCarts.orders,
    },
    carts: page.map((c) => ({
      id: c.id,
      status: c.status as (typeof CART_STATUSES)[number],
      phone: c.phoneMasked,
      contactId: c.contactId,
      items: c.itemsLabel,
      itemCount: c.itemCount,
      total: money(c.total),
      currency: c.currency ?? store.currency,
      startedAt: c.startedAt,
      lastActivityAt: c.lastActivityAt,
      linkClickedAt: c.linkClickedAt,
      completedAt: c.completedAt,
      order: c.orderShopifyId ? { name: c.orderName, total: money(c.orderTotal) } : null,
      reminders: runs
        .filter((r) => r.subjectKey === c.subjectKey)
        .map((r) => {
          const m = r.messageId ? messageOf.get(r.messageId) : undefined;
          return {
            automationId: r.automationId,
            automation: nameOf.get(r.automationId)?.name ?? null,
            delayMinutes: nameOf.get(r.automationId)?.delayMinutes ?? null,
            outcome: r.outcome,
            reason: r.reason,
            reasonLabel: waSkipLabel(r.reason),
            testMode: r.testMode,
            messageStatus: (m?.status as WaMessageStatus | undefined) ?? null,
            messageStatusLabel: m ? (WA_MESSAGE_LABEL[m.status as WaMessageStatus] ?? m.status) : null,
            at: r.createdAt,
          };
        }),
    })),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// Website visitors
// ---------------------------------------------------------------------------

/**
 * The store's visitors in the last `days` days as the Shopping Funnel counts them: anonymous
 * browsers (the Shopify web pixel, only with the shopper's analytics consent), how far they got,
 * and the products added to carts but not bought. Nobody here can be messaged: a visitor becomes a
 * WhatsApp contact only by giving their number themselves (at checkout, or by messaging the store),
 * and then shows up under abandoned carts and customers.
 */
export async function websiteVisitors(store: Store, opts: { days?: number } = {}) {
  const days = clamp(opts.days, 7, 90, 30);
  const { from, to, since } = lastDays(store, days);
  const scope = { ws: store.workspaceId, storeId: store.id };
  const range = { from, to };
  const { journey, byDay, checkouts, products, returning } = await withTenant(store.workspaceId, async (tx) => {
    const journey = await funnel(tx, scope, range, store);
    const [byDay, checkouts, products, returning] = await Promise.all([
      visitsByDay(tx, scope, range, journey.historyFrom),
      checkoutsLeft(tx, scope, range, store),
      tx.$queryRaw<Array<{ handle: string; viewed: number; added: number; checkout: number; bought: number }>>`
        SELECT p.handle,
               (COUNT(*) FILTER (WHERE p.steps & 1 <> 0))::int AS viewed,
               (COUNT(*) FILTER (WHERE p.steps & 6 <> 0))::int AS added,
               (COUNT(*) FILTER (WHERE p.steps & 8 <> 0))::int AS checkout,
               (COUNT(*) FILTER (WHERE p.steps & 16 <> 0))::int AS bought
        FROM funnel_product_visits p
        WHERE p.workspace_id = ${scope.ws} AND p.store_id = ${scope.storeId} AND p.day BETWEEN ${from} AND ${to}
        GROUP BY p.handle
        HAVING (COUNT(*) FILTER (WHERE p.steps & 6 <> 0)) > (COUNT(*) FILTER (WHERE p.steps & 16 <> 0))
        ORDER BY (COUNT(*) FILTER (WHERE p.steps & 6 <> 0)) - (COUNT(*) FILTER (WHERE p.steps & 16 <> 0)) DESC, p.handle
        LIMIT 10`,
      tx.$queryRaw<Array<{ visitors: number; returning: number }>>`
        SELECT COUNT(DISTINCT v.visitor)::int AS visitors,
               COUNT(DISTINCT v.visitor) FILTER (WHERE EXISTS (SELECT 1 FROM funnel_visits e WHERE e.workspace_id = v.workspace_id AND e.store_id = v.store_id AND e.visitor = v.visitor AND e.day < v.day))::int AS returning
        FROM funnel_visits v
        WHERE v.workspace_id = ${scope.ws} AND v.store_id = ${scope.storeId} AND v.day BETWEEN ${from} AND ${to}`,
    ]);
    return { journey, byDay, checkouts, products, returning: returning[0] ?? { visitors: 0, returning: 0 } };
  });
  // Checkouts that left a number: the only visitors a cart reminder can reach (when they agreed).
  const [withNumber, recorded] = await Promise.all([
    systemDb.wappCart.count({ where: { storeId: store.id, startedAt: { gte: since }, contactId: { not: null } } }),
    systemDb.wappCart.count({ where: { storeId: store.id, startedAt: { gte: since } } }),
  ]);
  return {
    days,
    from,
    to,
    pixel: { installed: store.pixelInstalled, historyFrom: journey.historyFrom },
    visits: journey.visits,
    visitors: returning.visitors,
    returningVisitors: returning.returning,
    purchases: journey.purchases,
    conversionRate: journey.conversionRate,
    steps: journey.steps.map((s) => ({ step: s.step, reached: s.reached, shareOfVisits: s.shareOfVisits })),
    byDay,
    checkouts,
    cartProducts: products,
    reachable: { checkoutsRecorded: recorded, withNumber, recording: await cartsRecorded(store.id) },
    note: WA_VISITOR_IDENTITY_NOTE,
  };
}

// ---------------------------------------------------------------------------
// Automation history
// ---------------------------------------------------------------------------

/** Every automation's runs, newest first: what triggered it, and what was sent or why nothing was. */
export async function automationHistory(store: Store, opts: { automationId?: string | null; outcome?: string | null; cursor?: string | null; limit?: number; includeTests?: boolean } = {}) {
  const limit = clamp(opts.limit, 1, 100, 50);
  const where: Prisma.WappAutomationRunWhereInput = {
    storeId: store.id,
    ...(opts.automationId ? { automationId: opts.automationId } : {}),
    ...(opts.outcome === "queued" || opts.outcome === "skipped" ? { outcome: opts.outcome } : {}),
    ...(opts.includeTests === false ? { testMode: false } : {}),
  };
  const since = new Date(Date.now() - 7 * DAY_MS);
  const [rows, week] = await Promise.all([
    systemDb.wappAutomationRun.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1, ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}) }),
    systemDb.wappAutomationRun.groupBy({ by: ["outcome"], where: { storeId: store.id, createdAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const page = rows.slice(0, limit);
  const [automations, messages] = await Promise.all([
    systemDb.wappAutomation.findMany({ where: { storeId: store.id }, select: { id: true, name: true, trigger: true, status: true } }),
    systemDb.wappMessage.findMany({ where: { storeId: store.id, id: { in: page.map((r) => r.messageId).filter((x): x is string => !!x) } }, select: { id: true, status: true } }),
  ]);
  const automationOf = new Map(automations.map((a) => [a.id, a]));
  const statusOf = new Map(messages.map((m) => [m.id, m.status as WaMessageStatus]));
  return {
    week: { queued: week.find((w) => w.outcome === "queued")?._count._all ?? 0, skipped: week.find((w) => w.outcome === "skipped")?._count._all ?? 0 },
    automations: automations.map((a) => ({ id: a.id, name: a.name, status: a.status })),
    runs: page.map((r) => {
      const status = r.messageId ? (statusOf.get(r.messageId) ?? null) : null;
      return {
        id: r.id,
        automationId: r.automationId,
        automation: automationOf.get(r.automationId)?.name ?? "(deleted automation)",
        trigger: r.trigger as WaTrigger,
        triggerLabel: WA_TRIGGER_INFO[r.trigger as WaTrigger]?.label ?? r.trigger,
        subject: r.subjectLabel,
        outcome: r.outcome as "queued" | "skipped",
        reason: r.reason,
        reasonLabel: waSkipLabel(r.reason),
        detail: r.detail,
        testMode: r.testMode,
        messageId: r.messageId,
        messageStatus: status,
        messageStatusLabel: status ? (WA_MESSAGE_LABEL[status] ?? status) : null,
        at: r.createdAt,
      };
    }),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// One customer's timeline
// ---------------------------------------------------------------------------

export type TimelineKind = "message_out" | "message_in" | "consent" | "cart" | "cart_finished" | "order" | "link_click" | "not_sent";

export interface TimelineItem {
  at: Date;
  kind: TimelineKind;
  title: string;
  detail: string | null;
  messageId?: string | null;
}

/**
 * Everything bizinsights knows happened with one customer on WhatsApp, newest first: messages both
 * ways with their texts and statuses, consent changes and where they came from, checkouts reminders
 * saw, links opened, orders credited to a message, and automations that chose not to message them
 * (with why). Only for members who may see contact information.
 */
export async function contactTimeline(store: Store, contactId: string) {
  const c = await systemDb.wappContact.findFirst({ where: { id: contactId, storeId: store.id } });
  if (!c) throw new WhatsappError("Not found", 404, "not_found");
  const [messages, consent, carts, conversions, skipped] = await Promise.all([
    systemDb.wappMessage.findMany({ where: { storeId: store.id, contactId: c.id, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 100 }),
    systemDb.wappConsentEvent.findMany({ where: { storeId: store.id, contactId: c.id }, orderBy: { occurredAt: "desc" }, take: 50 }),
    systemDb.wappCart.findMany({ where: { storeId: store.id, contactId: c.id }, orderBy: { lastActivityAt: "desc" }, take: 20 }),
    systemDb.wappConversion.findMany({ where: { storeId: store.id, contactId: c.id }, orderBy: { orderedAt: "desc" }, take: 50 }),
    systemDb.wappAutomationRun.findMany({ where: { storeId: store.id, contactId: c.id, outcome: "skipped" }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const links = messages.length
    ? await systemDb.wappLink.findMany({ where: { storeId: store.id, messageId: { in: messages.map((m) => m.id) }, clicks: { gt: 0 } }, select: { messageId: true, kind: true, clicks: true, firstClickedAt: true } })
    : [];
  const automations = await systemDb.wappAutomation.findMany({ where: { storeId: store.id }, select: { id: true, name: true } });
  const campaigns = await systemDb.wappCampaign.findMany({ where: { storeId: store.id, id: { in: [...new Set(messages.map((m) => m.campaignId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const automationName = new Map(automations.map((a) => [a.id, a.name]));
  const campaignName = new Map(campaigns.map((x) => [x.id, x.name]));
  const fromWhat = (m: { automationId: string | null; campaignId: string | null; source: string }) =>
    m.automationId ? `Automation: ${automationName.get(m.automationId) ?? "deleted"}` : m.campaignId ? `Campaign: ${campaignName.get(m.campaignId) ?? "deleted"}` : m.source === "manual" ? "Sent by your team" : null;

  const items: TimelineItem[] = [];
  for (const m of messages) {
    const v = waMessageView(m, { contacts: true });
    if (m.direction === "in") items.push({ at: m.createdAt, kind: "message_in", title: "Customer wrote", detail: v.preview, messageId: m.id });
    else if (statusBucket(m.status) === "not_sent") items.push({ at: m.createdAt, kind: "not_sent", title: `Not sent: ${v.reasonLabel ?? v.statusLabel}`, detail: [fromWhat(m), v.preview].filter(Boolean).join(" · ") || null, messageId: m.id });
    else items.push({ at: m.createdAt, kind: "message_out", title: `${m.category === "marketing" ? "Marketing message" : "Message"} · ${v.statusLabel}`, detail: [fromWhat(m), v.preview].filter(Boolean).join(" · ") || null, messageId: m.id });
  }
  for (const e of consent) {
    const scope = e.scope === "all" ? "all messages" : e.scope === "marketing" ? "marketing" : "order updates";
    items.push({ at: e.occurredAt, kind: "consent", title: `${e.status === "opted_in" ? "Agreed to" : "Stopped"} ${scope}`, detail: WA_CONSENT_SOURCE_LABEL[e.source as WaConsentSource] ?? e.source });
  }
  for (const k of carts) {
    items.push({ at: k.startedAt, kind: "cart", title: "Left a checkout", detail: [k.itemsLabel, k.total != null ? `${Number(k.total).toFixed(2)} ${k.currency ?? store.currency}` : null].filter(Boolean).join(" · ") || null });
    if (k.completedAt && k.status !== "open") items.push({ at: k.completedAt, kind: "cart_finished", title: k.status === "recovered" ? "Finished the checkout after a reminder" : "Finished the checkout", detail: k.orderName });
  }
  for (const l of links) {
    if (l.firstClickedAt) items.push({ at: l.firstClickedAt, kind: "link_click", title: l.kind === "checkout" ? "Opened the checkout link" : "Opened the campaign link", detail: l.clicks > 1 ? `${l.clicks} times` : null, messageId: l.messageId });
  }
  for (const o of conversions) {
    const info = WA_ATTRIBUTION_INFO[o.attribution as keyof typeof WA_ATTRIBUTION_INFO];
    items.push({
      at: o.orderedAt,
      kind: "order",
      title: `Ordered ${o.orderName ?? ""}`.trim() + (o.cancelledAt ? " (cancelled)" : ""),
      detail: `${Number(o.amount).toFixed(2)} ${o.currency} · ${info?.label ?? o.attribution}`,
      messageId: o.messageId,
    });
  }
  const runMessages = new Set(messages.map((m) => m.id));
  for (const r of skipped) {
    if (r.messageId && runMessages.has(r.messageId)) continue;
    items.push({ at: r.createdAt, kind: "not_sent", title: `Not sent: ${waSkipLabel(r.reason) ?? r.reason ?? "skipped"}`, detail: `Automation: ${automationName.get(r.automationId) ?? "deleted"}${r.testMode ? " (test mode)" : ""}` });
  }
  items.sort((a, b) => b.at.getTime() - a.at.getTime());

  let firstName: string | null;
  try {
    firstName = contactFirstName(c);
  } catch {
    firstName = null; // a name that no longer decrypts (key rotated away) shows as none
  }
  return {
    contact: {
      id: c.id,
      phone: c.phoneMasked,
      firstName,
      country: c.country,
      marketing: c.marketing,
      optedIn: c.optedIn,
      optedOut: c.optedOut,
      notOnWhatsappAt: c.notOnWhatsappAt,
      ordersCount: c.ordersCount,
      totalSpent: money(c.totalSpent),
      lastOrderAt: c.lastOrderAt,
      lastInboundAt: c.lastInboundAt,
      lastOutboundAt: c.lastOutboundAt,
      createdAt: c.createdAt,
      currency: store.currency,
    },
    items: items.slice(0, 300),
  };
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

const REACHED_STATUSES = ["accepted", "sent", "delivered", "read"];

/**
 * The store's WhatsApp results over the last `days` days: messages by what reached whom and day by
 * day, replies and opt-outs, revenue by kind of credit, recovered carts, and each campaign's and
 * automation's results. The confident revenue (a discount code or a tracked link) and the orders
 * placed after a message are always shown apart.
 */
export async function whatsappAnalytics(store: Store, opts: { days?: number } = {}) {
  const days = clamp(opts.days, 7, 365, 30);
  const { from, to, since } = lastDays(store, days);
  const tz = store.timezone;
  const [rows, daily, optOuts, revenue, campaigns, automations] = await Promise.all([
    systemDb.wappMessage.groupBy({ by: ["status", "direction"], where: { storeId: store.id, createdAt: { gte: since }, source: { not: "verification" } }, _count: { _all: true } }),
    systemDb.$queryRaw<Array<{ day: string; direction: string; status: string; n: number }>>`
      SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, direction, status, COUNT(*)::int AS n
      FROM wapp_messages WHERE store_id = ${store.id} AND created_at >= ${since} AND source <> 'verification'
      GROUP BY 1, 2, 3`,
    systemDb.wappConsentEvent.count({ where: { storeId: store.id, status: "opted_out", scope: { in: ["all", "marketing"] }, occurredAt: { gte: since } } }),
    conversionTotals(store.id, since),
    systemDb.wappCampaign.findMany({
      where: { storeId: store.id, status: { not: "draft" }, OR: [{ startedAt: { gte: since } }, { completedAt: { gte: since } }, { scheduledAt: { gte: since } }, { status: { in: ["sending", "paused", "scheduled"] } }] },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    systemDb.wappAutomation.findMany({ where: { storeId: store.id }, orderBy: { createdAt: "asc" } }),
  ]);

  const series = new Map(eachDay(from, to).map((day) => [day, { day, sent: 0, delivered: 0, read: 0, failed: 0, replies: 0 }]));
  for (const r of daily) {
    const d = series.get(r.day);
    if (!d) continue;
    if (r.direction === "in") {
      d.replies += r.n;
      continue;
    }
    const b = statusBucket(r.status);
    if (b === "sent" || b === "delivered" || b === "read") d.sent += r.n;
    if (b === "delivered" || b === "read") d.delivered += r.n;
    if (b === "read") d.read += r.n;
    if (b === "failed") d.failed += r.n;
  }

  const [campaignRows, automationRows] = await Promise.all([
    Promise.all(
      campaigns.map(async (c) => {
        const [report, credit] = await Promise.all([campaignReport(c.id), conversionTotals(store.id, new Date(0), { campaignId: c.id })]);
        const cost = money(c.cost);
        const display = campaignDisplay(c, { sent: report.sent, failed: report.failed });
        return {
          id: c.id,
          name: c.name,
          objective: c.objective as WaCampaignObjective,
          objectiveLabel: WA_CAMPAIGN_OBJECTIVE_LABEL[c.objective as WaCampaignObjective] ?? c.objective,
          occasion: c.occasion,
          display,
          displayLabel: WA_CAMPAIGN_DISPLAY_LABEL[display],
          startedAt: c.startedAt,
          recipients: c.recipients,
          ...report,
          readRate: report.sent ? report.read / report.sent : null,
          revenue: credit,
          cost,
          /** Confident revenue per unit of cost (null without a cost). */
          returnOnSpend: returnOnSpend(credit.confident.revenue, cost),
        };
      }),
    ),
    (async () => {
      const ids = automations.map((a) => a.id);
      if (!ids.length) return [];
      const [msgs, runs] = await Promise.all([
        systemDb.wappMessage.groupBy({ by: ["automationId", "status"], where: { storeId: store.id, automationId: { in: ids }, createdAt: { gte: since } }, _count: { _all: true } }),
        systemDb.wappAutomationRun.groupBy({ by: ["automationId", "outcome"], where: { storeId: store.id, automationId: { in: ids }, createdAt: { gte: since } }, _count: { _all: true } }),
      ]);
      return Promise.all(
        automations.map(async (a) => {
          const mine = msgs.filter((m) => m.automationId === a.id);
          const n = (pred: (s: string) => boolean) => mine.filter((m) => pred(m.status)).reduce((s, m) => s + m._count._all, 0);
          const credit = await conversionTotals(store.id, since, { automationId: a.id });
          return {
            id: a.id,
            name: a.name,
            trigger: a.trigger as WaTrigger,
            triggerLabel: WA_TRIGGER_INFO[a.trigger as WaTrigger]?.label ?? a.trigger,
            status: a.status,
            testMode: a.testMode,
            runs: runs.filter((r) => r.automationId === a.id && r.outcome === "queued").reduce((s, r) => s + r._count._all, 0),
            skipped: runs.filter((r) => r.automationId === a.id && r.outcome === "skipped").reduce((s, r) => s + r._count._all, 0),
            sent: n((s) => REACHED_STATUSES.includes(s)),
            delivered: n((s) => s === "delivered" || s === "read"),
            read: n((s) => s === "read"),
            failed: n((s) => s === "failed"),
            revenue: credit,
          };
        }),
      );
    })(),
  ]);

  return {
    days,
    from,
    to,
    currency: store.currency,
    messages: { ...waMessageStats(rows), optOuts },
    daily: [...series.values()],
    revenue: {
      ...revenue,
      kinds: WA_ATTRIBUTIONS.map((a) => ({ attribution: a, ...WA_ATTRIBUTION_INFO[a], ...revenue.byAttribution[a] })),
      windowDays: WA_ATTRIBUTION_DAYS,
    },
    campaigns: campaignRows,
    automations: automationRows,
  };
}
