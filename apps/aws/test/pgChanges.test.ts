import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type pg from "pg";
import type { LiveBatch } from "@app/core";
import { CHANNEL, pgChanges } from "../src/pgChanges.js";

/** A pg.Client stand-in: connects, LISTENs, and lets the test send notifications or drop the connection. */
class FakeClient extends EventEmitter {
  queries: string[] = [];
  ended = false;
  async connect() {}
  async query(sql: string) {
    this.queries.push(sql);
    return { rows: [] };
  }
  async end() {
    this.ended = true;
  }
  notify(payload: string, channel = CHANNEL) {
    this.emit("notification", { channel, payload });
  }
}

describe("live updates between the server's processes (pgChanges)", () => {
  it("publishes with NOTIFY, listens on one connection opened by the first page, and hands each change to that workspace's pages", async () => {
    vi.useFakeTimers();
    try {
      const sent: unknown[][] = [];
      const pool = { query: vi.fn(async (_sql: string, args: unknown[]) => (sent.push(args), { rows: [] })) } as unknown as pg.Pool;
      const clients: FakeClient[] = [];
      const changes = pgChanges(pool, { coalesceMs: 50, client: () => (clients.push(new FakeClient()), clients.at(-1) as unknown as pg.Client) });

      changes.publish({ workspaceId: "ws1", storeId: "s1", topic: "orders" });
      expect(sent).toEqual([[CHANNEL, JSON.stringify({ w: "ws1", s: "s1", t: "orders" })]]);
      expect(clients).toHaveLength(0); // publishing alone never listens (the worker)

      const got: LiveBatch[] = [];
      changes.subscribe("ws1", (b) => got.push(b));
      changes.subscribe("ws1", () => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(clients).toHaveLength(1);
      expect(clients[0]!.queries).toEqual([`LISTEN ${CHANNEL}`]);

      clients[0]!.notify(JSON.stringify({ w: "ws1", s: "s1", t: "orders" }));
      clients[0]!.notify(JSON.stringify({ w: "ws2", s: null, t: "sales" })); // nobody listens to ws2 here
      clients[0]!.notify("garbage");
      clients[0]!.notify(JSON.stringify({ w: "ws1", s: null, t: "sales" }), "another_channel");
      await vi.advanceTimersByTimeAsync(50);
      expect(got).toEqual([{ stores: ["s1"], workspace: false, topics: ["orders"] }]);

      // The connection drops: opened again, and every page told to ask again (changes were missed).
      clients[0]!.emit("error", new Error("terminated"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(clients).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(50);
      expect(got.at(-1)).toEqual({ stores: [], workspace: true, topics: ["other"] });

      const ended = vi.fn();
      changes.subscribe("ws1", () => {}, ended);
      await changes.close();
      expect(ended).toHaveBeenCalled();
      expect(clients[1]!.ended).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never sends what isn't a change", () => {
    const pool = { query: vi.fn(async () => ({ rows: [] })) } as unknown as pg.Pool;
    pgChanges(pool).publish({ workspaceId: "bad id", topic: "sales" });
    expect(pool.query).not.toHaveBeenCalled();
  });
});
