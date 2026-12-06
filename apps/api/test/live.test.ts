import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memoryChanges, type LiveBatch } from "@app/core";
import { buildApp } from "../src/app.js";
import { changeOfRequest } from "../src/routes/live.js";
import { clean, createStore, createWorkspace, setup, signIn, teardown, type TestCtx } from "./helpers.js";

/**
 * Live updates (docs/live-updates.md): GET /workspaces/:ws/live streams "something changed" to the
 * pages open on a workspace, and a change that succeeded is announced on it. Nothing but ids and a
 * kind travels; a workspace's stream hears only its own workspace; everyone else is refused.
 */

let ctx: TestCtx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => teardown(ctx));
beforeEach(async () => clean(ctx));

/** The app with a change channel, as the server runs it. */
function liveApp() {
  const changes = memoryChanges({ coalesceMs: 20 });
  return { changes, app: buildApp({ ...ctx.deps, changes }) };
}

/** Read a stream's events until `until` says stop (or a second goes by). */
async function readEvents(res: Response, until: (events: Array<{ event: string; data: string }>) => boolean) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const events: Array<{ event: string; data: string }> = [];
  let buffer = "";
  const deadline = Date.now() + 2_000;
  while (!until(events) && Date.now() < deadline) {
    const chunk = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), 200))]);
    if (!chunk) continue;
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let i: number;
    while ((i = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event) events.push({ event, data: data ?? "" });
    }
  }
  await reader.cancel().catch(() => {});
  return events;
}

describe("live updates", () => {
  it("streams a workspace's changes to its members: a cost added on one page reaches the others, as ids and a kind only", async () => {
    const { app, changes } = liveApp();
    const a = await signIn(ctx, "live-owner", "owner@live.test");
    const ws = await createWorkspace(ctx, a.headers, "Live");
    const store = await createStore(ws, "live.myshopify.com", ["read_orders"], { currency: "AUD" });
    const other = await createWorkspace(ctx, a.headers, "Other");

    const res = await app.request(`/workspaces/${ws}/live`, { headers: a.headers });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const otherHeard: LiveBatch[] = [];
    changes.subscribe(other, (b) => otherHeard.push(b));

    const reading = readEvents(res, (e) => e.some((x) => x.event === "change"));
    // Let the stream open before the change.
    await new Promise((r) => setTimeout(r, 50));
    const add = await app.request(`/workspaces/${ws}/stores/${store.id}/expenses`, {
      method: "POST",
      headers: { ...a.headers, "content-type": "application/json" },
      body: JSON.stringify({ name: "Rent", category: "rent", amount: 100, cadence: "monthly", startsOn: "2026-01-01", endsOn: null, note: "the secret note" }),
    });
    expect(add.status, await add.clone().text()).toBe(201);
    const events = await reading;
    expect(events[0]?.event).toBe("ready");
    const change = events.find((e) => e.event === "change")!;
    expect(JSON.parse(change.data)).toEqual({ stores: [store.id], workspace: false, topics: ["costs"] });
    expect(change.data).not.toContain("Rent");
    expect(change.data).not.toContain("secret");
    await new Promise((r) => setTimeout(r, 50));
    expect(otherHeard).toEqual([]);
    expect(changes.listeners()).toBe(1); // the stream that went is no longer listening
  });

  it("refuses the signed-out and other businesses, and a refused change is not announced", async () => {
    const { app, changes } = liveApp();
    const a = await signIn(ctx, "live-a", "a@live.test");
    const ws = await createWorkspace(ctx, a.headers, "A");
    const b = await signIn(ctx, "live-b", "b@live.test");
    expect((await app.request(`/workspaces/${ws}/live`)).status).toBe(401);
    expect((await app.request(`/workspaces/${ws}/live`, { headers: b.headers })).status).toBe(404);

    const heard: LiveBatch[] = [];
    changes.subscribe(ws, (x) => heard.push(x));
    const store = await createStore(ws, "live-a.myshopify.com", ["read_orders"]);
    const refused = await app.request(`/workspaces/${ws}/stores/${store.id}/expenses`, { method: "POST", headers: { ...b.headers, "content-type": "application/json" }, body: "{}" });
    expect(refused.status).toBe(404);
    await new Promise((r) => setTimeout(r, 60));
    expect(heard).toEqual([]);
  });

  it("without a change channel, says so and ends (the page polls instead)", async () => {
    const a = await signIn(ctx, "live-none", "none@live.test");
    const ws = await createWorkspace(ctx, a.headers, "None");
    const res = await ctx.app.inject({ method: "GET", url: `/workspaces/${ws}/live`, headers: a.headers });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("event: unavailable");
  });

  it("names the change a request made from its path", () => {
    expect(changeOfRequest("GET", "/workspaces/w/stores/s/expenses")).toBeNull();
    expect(changeOfRequest("POST", "/workspaces/w/stores/s/whatsapp/campaigns/estimate")).toBeNull();
    expect(changeOfRequest("POST", "/workspaces/w/staff/exports")).toBeNull();
    expect(changeOfRequest("PUT", "/workspaces/w/stores/s/expenses/e1")).toEqual({ workspaceId: "w", storeId: "s", topic: "costs" });
    expect(changeOfRequest("POST", "/workspaces/w/stores/s/ads/meta/connect")).toEqual({ workspaceId: "w", storeId: "s", topic: "ads" });
    expect(changeOfRequest("POST", "/workspaces/w/stores/s/inventory/sync")).toEqual({ workspaceId: "w", storeId: "s", topic: "inventory" });
    expect(changeOfRequest("DELETE", "/workspaces/w/stores/s")).toEqual({ workspaceId: "w", storeId: null, topic: "store" });
    expect(changeOfRequest("POST", "/workspaces/w/members")).toEqual({ workspaceId: "w", storeId: null, topic: "team" });
    expect(changeOfRequest("POST", "/workspaces/w/staff/employees")).toEqual({ workspaceId: "w", storeId: null, topic: "staff" });
  });
});
