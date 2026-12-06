import { logger } from "./logger.js";

/**
 * Live updates (docs/live-updates.md): "something in this workspace changed", told to every page
 * open on it so the page asks the API again. A change names only where it happened, never what
 * the data is: the pages read the data back through the API, with the reader's own permissions,
 * so nothing private travels on this channel and nothing a member may not see reaches them.
 *
 *   a write (an API request, a job)  ──► publish()  ──► Postgres NOTIFY (pgChanges, apps/aws)
 *                                                       or in memory (memoryChanges: local, tests)
 *   GET /workspaces/:ws/live (SSE)   ◄── subscribe() ◄── one LISTEN per web process
 */
export interface LiveChange {
  workspaceId: string;
  /** The store it happened in, when it was one store's: pages of another store don't ask again. */
  storeId?: string | null;
  /** What kind of thing changed (`CHANGE_TOPICS`), for the logs and for pages that care. */
  topic: ChangeTopic;
}

/**
 * The kinds of change. Coarse on purpose: figures depend on one another (costs change profit, an
 * order changes sales, stock and customers), so a page asks again for everything it shows on any
 * change of its workspace and store, and only redraws what came back different.
 */
export const CHANGE_TOPICS = ["sales", "orders", "products", "inventory", "customers", "ads", "costs", "store", "settings", "team", "staff", "other"] as const;
export type ChangeTopic = (typeof CHANGE_TOPICS)[number];

/** What the browser is sent: one message for every change of the window, per workspace. */
export interface LiveBatch {
  /** The stores the changes were in; empty when one of them was the whole workspace's. */
  stores: string[];
  /** True when a change named no store: every page of the workspace asks again. */
  workspace: boolean;
  topics: ChangeTopic[];
}

export interface Changes {
  /** Tell every page open on the workspace. Never throws, never waits on the readers. */
  publish(change: LiveChange): void;
  /** Called with the changes of `workspaceId`, coalesced; returns the function that stops it. */
  subscribe(workspaceId: string, onBatch: (batch: LiveBatch) => void, onClose?: () => void): () => void;
  /** Pages listening in this process now (the metrics, the cap on connections). */
  listeners(): number;
}

/** Changes arriving within this window go to the pages as one message: a backfill writes hundreds a second. */
export const COALESCE_MS = 400;

/** Longest a change's JSON may be on the wire: NOTIFY's payload limit is 8000 bytes, ours are tiny. */
const MAX_PAYLOAD = 1_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function encodeChange(c: LiveChange): string | null {
  if (!ID.test(c.workspaceId) || (c.storeId && !ID.test(c.storeId)) || !CHANGE_TOPICS.includes(c.topic)) return null;
  const text = JSON.stringify({ w: c.workspaceId, s: c.storeId ?? null, t: c.topic });
  return text.length <= MAX_PAYLOAD ? text : null;
}

/** A change read back from the channel, or null for anything that isn't one (checked, not trusted). */
export function decodeChange(text: string): LiveChange | null {
  try {
    const v = JSON.parse(text) as { w?: unknown; s?: unknown; t?: unknown };
    if (typeof v.w !== "string" || !ID.test(v.w)) return null;
    if (v.s !== null && (typeof v.s !== "string" || !ID.test(v.s))) return null;
    if (typeof v.t !== "string" || !CHANGE_TOPICS.includes(v.t as ChangeTopic)) return null;
    return { workspaceId: v.w, storeId: v.s as string | null, topic: v.t as ChangeTopic };
  } catch {
    return null;
  }
}

/**
 * The fan-out every implementation shares: the subscribers of each workspace, and the window that
 * gathers a workspace's changes into one message. `deliver` is what a change that arrived calls.
 */
export function changeFanout(o: { coalesceMs?: number } = {}) {
  const wait = o.coalesceMs ?? COALESCE_MS;
  const subs = new Map<string, Set<(b: LiveBatch) => void>>();
  const closers = new Map<(b: LiveBatch) => void, () => void>();
  const pending = new Map<string, { stores: Set<string>; workspace: boolean; topics: Set<ChangeTopic>; timer: ReturnType<typeof setTimeout> }>();
  let count = 0;
  const flush = (ws: string) => {
    const p = pending.get(ws);
    pending.delete(ws);
    if (!p) return;
    const batch: LiveBatch = { stores: p.workspace ? [] : [...p.stores], workspace: p.workspace, topics: [...p.topics] };
    for (const fn of subs.get(ws) ?? []) {
      try {
        fn(batch);
      } catch (err) {
        logger.warn({ err }, "a live-update listener failed");
      }
    }
  };
  return {
    deliver(c: LiveChange) {
      if (!subs.has(c.workspaceId)) return;
      let p = pending.get(c.workspaceId);
      if (!p) {
        p = { stores: new Set(), workspace: false, topics: new Set(), timer: setTimeout(() => flush(c.workspaceId), wait) };
        // Never what keeps a process alive (a test's, a stopping server's).
        (p.timer as { unref?: () => void }).unref?.();
        pending.set(c.workspaceId, p);
      }
      if (c.storeId) p.stores.add(c.storeId);
      else p.workspace = true;
      p.topics.add(c.topic);
    },
    subscribe(workspaceId: string, fn: (b: LiveBatch) => void, onClose?: () => void) {
      let set = subs.get(workspaceId);
      if (!set) subs.set(workspaceId, (set = new Set()));
      set.add(fn);
      if (onClose) closers.set(fn, onClose);
      count++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        count--;
        set.delete(fn);
        closers.delete(fn);
        if (!set.size) {
          subs.delete(workspaceId);
          const p = pending.get(workspaceId);
          if (p) clearTimeout(p.timer);
          pending.delete(workspaceId);
        }
      };
    },
    /** Every workspace listening here asks again for everything: changes may have been missed (the channel was down). */
    deliverEverywhere() {
      for (const ws of [...subs.keys()]) this.deliver({ workspaceId: ws, storeId: null, topic: "other" });
    },
    /** The process is stopping: every stream is told to end (its page reconnects to the next process). */
    closeAll() {
      for (const close of [...closers.values()]) {
        try {
          close();
        } catch {
          /* ending anyway */
        }
      }
    },
    listeners: () => count,
  };
}

/** Changes within one process: the local server (API and jobs in one process) and tests. */
export function memoryChanges(o: { coalesceMs?: number } = {}): Changes {
  const fan = changeFanout(o);
  return {
    publish(c) {
      const text = encodeChange(c);
      if (text) fan.deliver(decodeChange(text)!);
    },
    subscribe: fan.subscribe,
    listeners: fan.listeners,
  };
}

/** Publish when there is somewhere to publish to: the deps of a test or a tool may have none. */
export function publishChange(changes: Changes | undefined, change: LiveChange) {
  if (!changes) return;
  try {
    changes.publish(change);
  } catch (err) {
    logger.warn({ err, topic: change.topic }, "could not publish a live update");
  }
}
