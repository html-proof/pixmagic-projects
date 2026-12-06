import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { disconnectDb, systemDb } from "@app/db";
import { resetDb } from "@app/db/testing";
import { memoryChanges, recomputeDays, type LiveBatch } from "@app/core";
import { runAggregate } from "../src/handlers.js";
import { announceJob } from "../src/index.js";

/**
 * Live updates from the jobs (docs/live-updates.md): what a job changed is announced to the pages
 * open on its workspace, and only what changed: the 2-second pull of recent orders re-reads orders
 * that mostly haven't, and must not make every open page ask again every 2 seconds.
 */
afterAll(async () => disconnectDb());
beforeEach(async () => resetDb());

async function makeStore() {
  const ws = await systemDb.workspace.create({ data: { name: "Live" } });
  return systemDb.store.create({ data: { workspaceId: ws.id, shopDomain: "live.myshopify.com", grantedScopes: ["read_orders"], status: "active", timezone: "UTC", pixelIngestKey: "pk-live" } });
}

function listen(workspaceId: string) {
  const changes = memoryChanges({ coalesceMs: 5 });
  const heard: LiveBatch[] = [];
  changes.subscribe(workspaceId, (b) => heard.push(b));
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { changes, heard, settle };
}

describe("live updates from the jobs", () => {
  it("recomputeDays counts only the days whose totals changed", async () => {
    const store = await makeStore();
    expect(await recomputeDays(store, ["2026-03-01", "2026-03-02"])).toBe(2);
    expect(await recomputeDays(store, ["2026-03-01", "2026-03-02"])).toBe(0);
    expect(await recomputeDays(store, [])).toBe(0);
  });

  it("an aggregate is announced when its days changed, and not when they came out the same", async () => {
    const store = await makeStore();
    const { changes, heard, settle } = listen(store.workspaceId);
    await runAggregate({ storeId: store.id, days: ["2026-03-01"] }, { changes });
    await settle();
    expect(heard).toEqual([{ stores: [store.id], workspace: false, topics: ["sales"] }]);
    await runAggregate({ storeId: store.id, days: ["2026-03-01"] }, { changes });
    await settle();
    expect(heard).toHaveLength(1);
  });

  it("a finished sync is announced; the 2-second pull, a page that continues and a skipped job are not", async () => {
    const store = await makeStore();
    const { changes, heard, settle } = listen(store.workspaceId);
    await announceJob("sync", { kind: "orders", storeId: store.id, sinceDays: 10 / 1440 }, { ok: true }, { changes });
    await announceJob("sync", { kind: "products", storeId: store.id }, { ok: true, continued: true }, { changes });
    await announceJob("sync", { kind: "products", storeId: store.id }, { skipped: true }, { changes });
    await settle();
    expect(heard).toEqual([]);
    await announceJob("sync", { kind: "inventory", storeId: store.id }, { ok: true }, { changes });
    await settle();
    expect(heard).toEqual([{ stores: [store.id], workspace: false, topics: ["inventory"] }]);
  });
});
