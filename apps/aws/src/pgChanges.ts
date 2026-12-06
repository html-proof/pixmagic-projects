import pg from "pg";
import { changeFanout, decodeChange, encodeChange, logger, type Changes } from "@app/core";

/**
 * Live updates (packages/core changes.ts, docs/live-updates.md) between the server's processes:
 * any process publishes with NOTIFY on the runtime pool; the web process LISTENs on one connection
 * of its own, opened the first time a page subscribes, and hands each change to the pages open on
 * that workspace. NOTIFY is delivered at commit to every listener, and costs nothing when no one
 * listens, so the worker (which only publishes) never opens a connection for it.
 *
 * When the listening connection drops (a database restart), it is opened again with backoff, and
 * every page listening is told to ask again: changes made while it was down were never heard.
 */
export const CHANNEL = "bizinsights_changes";

const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

export function pgChanges(pool: pg.Pool, o: { listenUrl?: string; coalesceMs?: number; client?: () => pg.Client } = {}): Changes & { close(): Promise<void> } {
  const fan = changeFanout(o);
  let client: pg.Client | null = null;
  let starting = false;
  let closed = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let everConnected = false;

  const connect = async () => {
    if (closed || client || starting) return;
    starting = true;
    const c = o.client ? o.client() : new pg.Client({ connectionString: o.listenUrl, application_name: "bizinsights-live" });
    const lost = (err?: unknown) => {
      if (client !== c) return;
      client = null;
      logger.warn({ err }, "live updates: the listening connection dropped; opening it again");
      c.end().catch(() => {});
      schedule();
    };
    try {
      c.on("error", lost);
      c.on("end", () => lost());
      c.on("notification", (n) => {
        if (n.channel !== CHANNEL || !n.payload) return;
        const change = decodeChange(n.payload);
        if (change) fan.deliver(change);
      });
      await c.connect();
      await c.query(`LISTEN ${CHANNEL}`);
      client = c;
      tries = 0;
      // Back after a drop: what changed meanwhile was never heard, so every page asks again.
      if (everConnected) fan.deliverEverywhere();
      everConnected = true;
    } catch (err) {
      logger.warn({ err }, "live updates: could not listen; trying again");
      c.end().catch(() => {});
      schedule();
    } finally {
      starting = false;
    }
  };
  const schedule = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => void connect(), BACKOFF_MS[Math.min(tries++, BACKOFF_MS.length - 1)]);
    (timer as { unref?: () => void }).unref?.();
  };

  return {
    publish(change) {
      const text = encodeChange(change);
      if (!text) return;
      pool.query("SELECT pg_notify($1, $2)", [CHANNEL, text]).catch((err: unknown) => logger.warn({ err, topic: change.topic }, "live updates: could not publish"));
    },
    subscribe(workspaceId, onBatch, onClose) {
      void connect();
      return fan.subscribe(workspaceId, onBatch, onClose);
    },
    listeners: fan.listeners,
    async close() {
      closed = true;
      clearTimeout(timer);
      fan.closeAll();
      const c = client;
      client = null;
      await c?.end().catch(() => {});
    },
  };
}
