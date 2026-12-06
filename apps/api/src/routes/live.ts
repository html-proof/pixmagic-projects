import { streamSSE } from "hono/streaming";
import type { Hono } from "hono";
import { logger, type ChangeTopic, type LiveBatch, type LiveChange } from "@app/core";
import { HttpError, requireWorkspace, type AppEnv, type Deps } from "../context.js";

/**
 * Live updates (docs/live-updates.md): `GET /workspaces/:ws/live` is a Server-Sent Events stream
 * that tells the pages open on a workspace that something in it changed, so they ask the API again
 * for what they show. Every member's route: it carries no data at all, only which stores and what
 * kind of thing changed, and each page reads the figures back through the ordinary routes, with
 * the reader's own permissions.
 *
 *   event: ready    once, when the stream is open
 *   event: change   {"stores":[…],"workspace":false,"topics":[…]}: ask again (coalesced, packages/core changes.ts)
 *   event: unavailable   no live updates here (no change channel): the page keeps polling
 *   : ping          every PING_MS, so Cloudflare (100 s) and proxies keep an idle stream open
 *
 * A stream ends after MAX_STREAM_MS and the browser opens a new one, which goes through the sign-in
 * and permission checks again: a session that ended or access that was taken away stops it then.
 */
export const LIVE_PING_MS = 25_000;
export const LIVE_MAX_STREAM_MS = 5 * 60_000;
/** Streams one web process holds open at most; past it a page polls instead (the server is small). */
export const LIVE_MAX_STREAMS = 600;
/** Streams one person may hold open at once (tabs); past it the oldest pages poll. */
export const LIVE_MAX_PER_USER = 12;

const perUser = new Map<string, number>();

export function liveRoutes(app: Hono<AppEnv>, deps: Deps, o: { pingMs?: number; maxStreamMs?: number } = {}) {
  const pingMs = o.pingMs ?? LIVE_PING_MS;
  const maxMs = o.maxStreamMs ?? LIVE_MAX_STREAM_MS;
  app.get("/workspaces/:ws/live", async (c) => {
    const { ws } = c.req.param();
    const a = await requireWorkspace(c, deps, ws, "dashboard:read");
    const changes = deps.changes;
    c.header("x-accel-buffering", "no");
    if (!changes) {
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({ event: "unavailable", data: "{}", retry: 60_000 });
      });
    }
    const who = a.user?.id ?? `key:${ws}`;
    if (changes.listeners() >= LIVE_MAX_STREAMS || (perUser.get(who) ?? 0) >= LIVE_MAX_PER_USER) {
      throw new HttpError(503, "Live updates are busy; the page checks for changes by itself instead.", "live_busy", 60);
    }
    perUser.set(who, (perUser.get(who) ?? 0) + 1);
    return streamSSE(c, async (stream) => {
      let finish!: () => void;
      const ended = new Promise<void>((done) => (finish = done));
      let writing: Promise<unknown> = Promise.resolve();
      // One write at a time, in order; a write to a page that went away ends the stream.
      const write = (msg: Parameters<typeof stream.writeSSE>[0] | string) => {
        writing = writing
          .then(async () => {
            if (typeof msg === "string") await stream.write(msg);
            else await stream.writeSSE(msg);
          })
          .catch(() => finish());
      };
      const unsubscribe = changes.subscribe(
        ws,
        (batch: LiveBatch) => write({ event: "change", data: JSON.stringify(batch) }),
        () => finish(),
      );
      const ping = setInterval(() => write(": ping\n\n"), pingMs);
      const stop = setTimeout(() => finish(), maxMs);
      stream.onAbort(() => finish());
      write({ event: "ready", data: "{}", retry: 3_000 });
      try {
        await ended;
      } finally {
        clearInterval(ping);
        clearTimeout(stop);
        unsubscribe();
        const left = (perUser.get(who) ?? 1) - 1;
        if (left > 0) perUser.set(who, left);
        else perUser.delete(who);
        await writing.catch(() => {});
      }
    }, async (err) => {
      logger.warn({ err }, "live stream failed");
    });
  });
}

/** Which kind of change a request under /workspaces/:ws made, by the first part of its path after the workspace or store. */
const TOPIC_OF: Array<[RegExp, ChangeTopic]> = [
  [/^(expenses|expense-categories|recurring|costs|profit|product-costs|business-events|ad-cost-imports)/, "costs"],
  [/^(ads|adsense|google-ads|meta)/, "ads"],
  [/^(inventory|stock)/, "inventory"],
  [/^(products|collections|variants)/, "products"],
  [/^(orders|checkouts|sales-calculation|resync|check)/, "sales"],
  [/^(customers|contacts)/, "customers"],
  [/^(staff)/, "staff"],
  [/^(members|invitations|access|team|api-keys|links)/, "team"],
  [/^(notifications|settings|billing|scopes|shopify|whatsapp|funnel)/, "settings"],
];

/** Requests that change nothing although they aren't GETs (READ_ONLY_POSTS in apps/api/test/routeAccess.test.ts). */
const CHANGES_NOTHING = /\/(estimate|exports?)$/;

/**
 * The change a successful request made, or null when it made none to tell anyone about: what the
 * app-wide middleware (app.ts) publishes after every POST, PUT, PATCH or DELETE under
 * /workspaces/:ws that succeeded. Its writes have committed by then, so a page that asks again sees them.
 */
export function changeOfRequest(method: string, path: string): LiveChange | null {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS" || CHANGES_NOTHING.test(path)) return null;
  const m = /^\/workspaces\/([^/]+)(?:\/stores\/([^/]+))?(?:\/([^/]+))?/.exec(path);
  if (!m) return null;
  const [, workspaceId, storeId, part] = m;
  if (part === "live") return null;
  // A store itself added, changed or removed: every page of the workspace (the store picker among them).
  if (storeId && !part) return { workspaceId: workspaceId!, storeId: null, topic: "store" };
  const topic = TOPIC_OF.find(([re]) => re.test(part ?? ""))?.[1] ?? (storeId ? "store" : "settings");
  return { workspaceId: workspaceId!, storeId: storeId ?? null, topic };
}
