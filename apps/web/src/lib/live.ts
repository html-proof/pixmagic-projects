"use client";
import { apiHref, writesInFlight } from "./apiClient";

/**
 * Live updates (docs/live-updates.md): one Server-Sent Events stream per workspace for the whole
 * tab, however many things on the page listen (`GET /api/workspaces/:ws/live`). The server sends
 * only "something changed in these stores"; whatever listens asks the API again for what it shows,
 * through the ordinary routes and permissions, and redraws only what came back different
 * (`useApi`, `useLiveApi`).
 *
 * - A change arrives as a batch: the stores it was in (or the whole workspace) and its kinds.
 * - `null` instead of a batch means "ask again for everything": the stream came back after a drop
 *   (changes may have been missed), or it can't be had and this is the fallback check.
 * - The stream is closed while the tab is hidden for a while (no connection held for a tab nobody
 *   looks at) and opened again, with that full re-check, when it is shown.
 * - A stream that fails is opened again with backoff (2 s, 5 s, 10 s, 30 s, then every minute);
 *   meanwhile, and when the server has no live updates, everything is re-checked every minute.
 */
export type LiveBatch = { stores: string[]; workspace: boolean; topics: string[] };
export type LiveStatus = "connecting" | "live" | "reconnecting" | "unavailable";
type Listener = (batch: LiveBatch | null) => void;

/** Fired on window whenever a channel's status changes: detail { workspaceId, status, since }. */
export const LIVE_STATUS_EVENT = "insights:live-status";

const BACKOFF_MS = [2_000, 5_000, 10_000, 30_000, 60_000];
/** While there is no stream, everything listening is re-checked this often (the tab visible). */
export const FALLBACK_POLL_MS = 60_000;
/** A tab hidden this long gives its stream up until it is shown again. */
const HIDDEN_CLOSE_MS = 60_000;

interface Channel {
  ws: string;
  es: EventSource | null;
  listeners: Set<Listener>;
  status: LiveStatus;
  /** When the status last changed (for "Reconnecting…" shown only after a moment). */
  since: number;
  tries: number;
  /** Opened at least once: a later "ready" means changes may have been missed in between. */
  wasOpen: boolean;
  retry?: number;
  poll?: number;
  hidden?: number;
}

const channels = new Map<string, Channel>();

function setStatus(ch: Channel, status: LiveStatus) {
  if (ch.status === status) return;
  ch.status = status;
  ch.since = Date.now();
  window.dispatchEvent(new CustomEvent(LIVE_STATUS_EVENT, { detail: { workspaceId: ch.ws, status, since: ch.since } }));
}

function tell(ch: Channel, batch: LiveBatch | null) {
  for (const fn of [...ch.listeners]) {
    try {
      fn(batch);
    } catch {
      /* one listener's failure is not the others' */
    }
  }
}

function startPolling(ch: Channel) {
  if (ch.poll !== undefined) return;
  ch.poll = window.setInterval(() => {
    if (document.visibilityState === "visible") tell(ch, null);
  }, FALLBACK_POLL_MS);
}

function stopPolling(ch: Channel) {
  window.clearInterval(ch.poll);
  ch.poll = undefined;
}

function close(ch: Channel) {
  ch.es?.close();
  ch.es = null;
  window.clearTimeout(ch.retry);
  ch.retry = undefined;
}

function open(ch: Channel) {
  if (ch.es || typeof EventSource === "undefined") {
    if (typeof EventSource === "undefined") {
      setStatus(ch, "unavailable");
      startPolling(ch);
    }
    return;
  }
  if (document.visibilityState !== "visible") return;
  if (ch.status !== "reconnecting") setStatus(ch, "connecting");
  const es = new EventSource(apiHref(`/workspaces/${encodeURIComponent(ch.ws)}/live`), { withCredentials: true });
  ch.es = es;
  es.addEventListener("ready", () => {
    if (ch.es !== es) return;
    ch.tries = 0;
    stopPolling(ch);
    setStatus(ch, "live");
    // Back after a drop, a hidden spell or a planned end of the stream: what changed meanwhile was never heard.
    if (ch.wasOpen) tell(ch, null);
    ch.wasOpen = true;
  });
  es.addEventListener("change", (e) => {
    if (ch.es !== es) return;
    try {
      const b = JSON.parse((e as MessageEvent<string>).data) as Partial<LiveBatch>;
      tell(ch, { stores: Array.isArray(b.stores) ? b.stores.filter((s): s is string => typeof s === "string") : [], workspace: b.workspace === true, topics: Array.isArray(b.topics) ? b.topics.map(String) : [] });
    } catch {
      tell(ch, null);
    }
  });
  es.addEventListener("unavailable", () => {
    if (ch.es !== es) return;
    close(ch);
    setStatus(ch, "unavailable");
    startPolling(ch);
  });
  es.onerror = () => {
    if (ch.es !== es) return;
    // Handled here rather than by the browser's own retry, which never backs off and gives up for good on a refusal.
    close(ch);
    if (!ch.listeners.size) return;
    if (ch.status !== "unavailable") setStatus(ch, ch.wasOpen || ch.tries > 0 ? "reconnecting" : "connecting");
    startPolling(ch);
    const wait = navigator.onLine === false ? BACKOFF_MS[BACKOFF_MS.length - 1]! : BACKOFF_MS[Math.min(ch.tries++, BACKOFF_MS.length - 1)]!;
    ch.retry = window.setTimeout(() => open(ch), wait);
  };
}

function onVisibility() {
  for (const ch of channels.values()) {
    window.clearTimeout(ch.hidden);
    if (document.visibilityState === "visible") {
      if (!ch.es && ch.status !== "unavailable") {
        window.clearTimeout(ch.retry);
        open(ch);
      }
    } else {
      ch.hidden = window.setTimeout(() => {
        if (document.visibilityState === "visible") return;
        close(ch);
      }, HIDDEN_CLOSE_MS);
    }
  }
}

function onOnline() {
  for (const ch of channels.values()) {
    if (ch.es || ch.status === "unavailable") continue;
    ch.tries = 0;
    window.clearTimeout(ch.retry);
    open(ch);
  }
}

function onOffline() {
  for (const ch of channels.values()) if (ch.status === "live" || ch.status === "connecting") setStatus(ch, "reconnecting");
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
}

/** Listen to a workspace's changes; the stream opens with the first listener and closes with the last. */
export function subscribeLive(workspaceId: string, fn: Listener): () => void {
  if (typeof window === "undefined" || !workspaceId) return () => {};
  wire();
  let ch = channels.get(workspaceId);
  if (!ch) {
    ch = { ws: workspaceId, es: null, listeners: new Set(), status: "connecting", since: Date.now(), tries: 0, wasOpen: false };
    channels.set(workspaceId, ch);
  }
  ch.listeners.add(fn);
  open(ch);
  const mine = ch;
  return () => {
    mine.listeners.delete(fn);
    if (mine.listeners.size) return;
    // The last listener went (a page change): kept a moment, as the next page usually listens again at once.
    window.setTimeout(() => {
      if (mine.listeners.size || channels.get(mine.ws) !== mine) return;
      close(mine);
      stopPolling(mine);
      window.clearTimeout(mine.hidden);
      channels.delete(mine.ws);
    }, 2_000);
  };
}

export function liveStatus(workspaceId: string): { status: LiveStatus; since: number } | null {
  const ch = channels.get(workspaceId);
  return ch ? { status: ch.status, since: ch.since } : null;
}

/** The workspace an API path belongs to, and its store when it is one store's. */
export function pathScope(path: string): { workspaceId: string; storeId: string | null } | null {
  const m = /^\/workspaces\/([^/?]+)(?:\/stores\/([^/?]+))?/.exec(path);
  return m ? { workspaceId: decodeURIComponent(m[1]!), storeId: m[2] ? decodeURIComponent(m[2]) : null } : null;
}

/** Whether a batch concerns what `path` answers: its workspace's changes, of its store (or of the whole workspace). */
export function concerns(batch: LiveBatch | null, storeId: string | null): boolean {
  if (!batch || batch.workspace || !storeId) return true;
  return batch.stores.includes(storeId);
}

/**
 * Whether a refresh should wait: a save of this tab is in flight, or someone is typing into a form
 * or a dialog (a refresh could reset what they are editing). Checked again shortly after.
 */
export function shouldWait(): boolean {
  if (writesInFlight() > 0) return true;
  const el = typeof document !== "undefined" ? document.activeElement : null;
  if (!el || !(el instanceof HTMLElement)) return false;
  const editable = el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && !["button", "submit", "checkbox", "radio", "reset", "range", "color"].includes((el as HTMLInputElement).type));
  return editable && !!el.closest("form, [role=dialog], dialog");
}

/**
 * Run `refresh` for a listener when changes concern it: gathered over `delayMs` (a burst is one
 * refresh), never two at once (one asked for while running runs once more after), and held while
 * `shouldWait()`. Spread a little, so the pages of many tabs don't all ask in the same instant.
 */
/**
 * The least time between two refreshes of one answer. A busy store announces changes every
 * second; a page of a dozen answers asking each time would be most of the API's per-address limit
 * (apps/aws app.ts GLOBAL_LIMIT_PER_MIN) for an office of a few tabs. Changes within it wait and
 * are taken in by the next refresh, so nothing is lost, only gathered.
 */
export const MIN_REFRESH_GAP_MS = 3_000;

export function liveRefresher(refresh: () => Promise<unknown>, delayMs = 250, minGapMs = MIN_REFRESH_GAP_MS) {
  let lastStart = 0;
  let timer: number | undefined;
  let running = false;
  let again = false;
  let stopped = false;
  const run = async () => {
    timer = undefined;
    if (stopped) return;
    if (document.visibilityState !== "visible") {
      // Hidden: nobody is looking, so it waits until the tab is shown again.
      const shown = () => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", shown);
        schedule();
      };
      document.addEventListener("visibilitychange", shown);
      return;
    }
    if (shouldWait()) {
      timer = window.setTimeout(run, 500);
      return;
    }
    if (running) {
      again = true;
      return;
    }
    running = true;
    lastStart = Date.now();
    try {
      await refresh();
    } catch {
      /* the next change or check tries again */
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    if (stopped || timer !== undefined) return;
    const wait = Math.max(delayMs, lastStart + minGapMs - Date.now());
    timer = window.setTimeout(run, wait + Math.floor(Math.random() * 150));
  };
  return {
    schedule,
    stop() {
      stopped = true;
      window.clearTimeout(timer);
    },
  };
}
