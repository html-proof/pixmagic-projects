import { z } from "zod";
import {
  abandonedCarts,
  automationHistory,
  contactTimeline,
  deleteOccasion,
  deleteSegment,
  listSegments,
  marketingCalendar,
  openLink,
  saveOccasion,
  saveSegment,
  websiteVisitors,
  whatsappAnalytics,
} from "@app/core";
import { allows } from "@app/shared";
import { body, clientIp, HttpError, type Deps } from "../context.js";
import type { App } from "../app.js";
import { limit, LIMITS } from "../rateLimit.js";
import { base, idParam, requireContacts, requireManage, requireView, seesContacts, waStore } from "./whatsapp.js";

/**
 * WhatsApp marketing's API (docs/whatsapp.md, "Marketing"), beside whatsapp.ts and with its rules:
 *  - reading anything here: "View campaigns" (marketing.campaigns); website visitors also need
 *    "View conversion" (analytics.conversion, the Shopping Funnel's permission); one customer's
 *    timeline also needs "View contact information";
 *  - saving or deleting segments and calendar events: the store's owners and admins, signed in.
 * And the public address of a tracked link (GET /l/:token), which counts a customer's click and
 * forwards them to the store.
 */
const days = z.coerce.number().int().min(1).max(365).optional();
const cursor = z.string().min(1).max(40).optional();

export function whatsappMarketingRoutes(app: App, deps: Deps) {
  // ---------------------------------------------------------------------------
  // Results
  // ---------------------------------------------------------------------------

  app.get(`${base}/analytics`, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireView(c, deps, ws);
    const store = await waStore(ws, storeId);
    const q = z.object({ days }).parse(c.req.query());
    return c.json(await whatsappAnalytics(store, { days: q.days }));
  });

  app.get(`${base}/carts`, async (c) => {
    const { ws, storeId } = c.req.param();
    const a = await requireView(c, deps, ws);
    const store = await waStore(ws, storeId);
    const q = z.object({ days, status: z.enum(["open", "recovered", "completed"]).optional(), cursor }).parse(c.req.query());
    const r = await abandonedCarts(store, { days: q.days, status: q.status ?? null, cursor: q.cursor ?? null });
    // A cart's customer (for the timeline) only for those who may see contact information.
    const contacts = seesContacts(a);
    return c.json({ ...r, carts: r.carts.map((k) => ({ ...k, contactId: contacts ? k.contactId : null })) });
  });

  app.get(`${base}/visitors`, async (c) => {
    const { ws, storeId } = c.req.param();
    const a = await requireView(c, deps, ws);
    if (!allows(a.access, "analytics.conversion")) throw new HttpError(403, "You don't have permission to see the store's visitors", "forbidden");
    const store = await waStore(ws, storeId);
    const q = z.object({ days }).parse(c.req.query());
    return c.json(await websiteVisitors(store, { days: q.days }));
  });

  app.get(`${base}/automation-runs`, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireView(c, deps, ws);
    const store = await waStore(ws, storeId);
    const q = z.object({ automationId: idParam.optional(), outcome: z.enum(["queued", "skipped"]).optional(), tests: z.enum(["0", "1"]).optional(), cursor, limit: z.coerce.number().int().min(1).max(100).optional() }).parse(c.req.query());
    return c.json(await automationHistory(store, { automationId: q.automationId ?? null, outcome: q.outcome ?? null, includeTests: q.tests !== "0", cursor: q.cursor ?? null, limit: q.limit }));
  });

  app.get(`${base}/contacts/:id/timeline`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireView(c, deps, ws);
    requireContacts(a);
    const store = await waStore(ws, storeId);
    return c.json(await contactTimeline(store, idParam.parse(id)));
  });

  // ---------------------------------------------------------------------------
  // The marketing calendar
  // ---------------------------------------------------------------------------

  app.get(`${base}/calendar`, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireView(c, deps, ws);
    const store = await waStore(ws, storeId);
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days }).parse(c.req.query());
    return c.json(await marketingCalendar(store, { from: q.from ?? null, days: q.days }));
  });

  app.post(`${base}/occasions`, async (c) => {
    const { ws, storeId } = c.req.param();
    const a = await requireManage(c, deps, ws);
    const store = await waStore(ws, storeId);
    const o = await saveOccasion({ store, userId: a.user.id, data: await body(c), ip: clientIp(c) });
    return c.json({ occasion: { id: o.id, name: o.name, date: o.date, yearly: o.yearly, note: o.note } }, 201);
  });

  app.put(`${base}/occasions/:id`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireManage(c, deps, ws);
    const store = await waStore(ws, storeId);
    const o = await saveOccasion({ store, userId: a.user.id, id: idParam.parse(id), data: await body(c), ip: clientIp(c) });
    return c.json({ occasion: { id: o.id, name: o.name, date: o.date, yearly: o.yearly, note: o.note } });
  });

  app.delete(`${base}/occasions/:id`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireManage(c, deps, ws);
    const store = await waStore(ws, storeId);
    await deleteOccasion({ store, id: idParam.parse(id), userId: a.user.id, ip: clientIp(c) });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Segments
  // ---------------------------------------------------------------------------

  app.get(`${base}/segments`, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireView(c, deps, ws);
    const store = await waStore(ws, storeId);
    // Each segment is counted as it stands: as many queries as the audience estimate's.
    await limit(deps.coord, `rl:wa-estimate:${store.id}`, LIMITS.waEstimate);
    return c.json(await listSegments(store));
  });

  app.post(`${base}/segments`, async (c) => {
    const { ws, storeId } = c.req.param();
    const a = await requireManage(c, deps, ws);
    const store = await waStore(ws, storeId);
    const s = await saveSegment({ store, userId: a.user.id, data: await body(c), ip: clientIp(c) });
    return c.json({ segment: { id: s.id, name: s.name } }, 201);
  });

  app.put(`${base}/segments/:id`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireManage(c, deps, ws);
    const store = await waStore(ws, storeId);
    const s = await saveSegment({ store, userId: a.user.id, id: idParam.parse(id), data: await body(c), ip: clientIp(c) });
    return c.json({ segment: { id: s.id, name: s.name } });
  });

  app.delete(`${base}/segments/:id`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireManage(c, deps, ws);
    const store = await waStore(ws, storeId);
    await deleteSegment({ store, id: idParam.parse(id), userId: a.user.id, ip: clientIp(c) });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Tracked links: the address in a message (API_URL/l/<token>)
  // ---------------------------------------------------------------------------

  /**
   * Counts a person's click and forwards them to the store (302, never cached, no Referer, so the
   * token doesn't reach the store). Link previews and crawlers are forwarded without being counted;
   * an expired or unknown link gets a short page. The token is 128 random bits; only its hash is kept.
   */
  app.get("/l/:token", async (c) => {
    await limit(deps.coord, `rl:wa-link:${clientIp(c)}`, LIMITS.waLinkIp);
    const token = c.req.param("token");
    const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" };
    const opened = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? await openLink(token, { userAgent: c.req.header("user-agent") ?? null, method: c.req.method }) : ({ kind: "unknown" } as const);
    if (opened.kind === "forward") {
      for (const [k, v] of Object.entries(headers)) c.header(k, v);
      return c.redirect(opened.target, 302);
    }
    const expired = opened.kind === "expired";
    return c.html(linkPage(expired ? "This link has expired" : "This link doesn't work", expired ? "Links in WhatsApp messages work for 30 days. Visit the store to see what's on now." : "Check that the whole link was copied, or visit the store."), expired ? 410 : 404, {
      ...headers,
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
  });
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** A plain page for a link that leads nowhere (no scripts, nothing fetched). */
function linkPage(title: string, text: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f7f9;color:#1f2937}main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0;color:#4b5563}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></main></body></html>`;
}
