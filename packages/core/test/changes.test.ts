import { describe, expect, it, vi } from "vitest";
import { changeFanout, decodeChange, encodeChange, memoryChanges, publishChange, type LiveBatch } from "../src/changes.js";

/** Live updates (docs/live-updates.md): what travels on the channel, and how changes reach the pages listening. */
describe("live updates", () => {
  it("carries only ids and a kind, and refuses anything else on the way in and out", () => {
    const text = encodeChange({ workspaceId: "ws_1", storeId: "st-2", topic: "sales" })!;
    expect(JSON.parse(text)).toEqual({ w: "ws_1", s: "st-2", t: "sales" });
    expect(decodeChange(text)).toEqual({ workspaceId: "ws_1", storeId: "st-2", topic: "sales" });
    expect(encodeChange({ workspaceId: "ws 1", topic: "sales" })).toBeNull();
    expect(encodeChange({ workspaceId: "ws", topic: "secrets" as never })).toBeNull();
    expect(decodeChange('{"w":"ws","s":null,"t":"nope"}')).toBeNull();
    expect(decodeChange('{"w":"../x","s":null,"t":"sales"}')).toBeNull();
    expect(decodeChange("not json")).toBeNull();
  });

  it("gathers a burst of changes into one message per workspace, and tells only that workspace's listeners", async () => {
    vi.useFakeTimers();
    try {
      const changes = memoryChanges({ coalesceMs: 100 });
      const mine: LiveBatch[] = [];
      const theirs: LiveBatch[] = [];
      changes.subscribe("ws1", (b) => mine.push(b));
      changes.subscribe("ws2", (b) => theirs.push(b));
      for (let i = 0; i < 50; i++) changes.publish({ workspaceId: "ws1", storeId: i % 2 ? "a" : "b", topic: i % 3 ? "orders" : "sales" });
      expect(mine).toEqual([]);
      await vi.advanceTimersByTimeAsync(100);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.workspace).toBe(false);
      expect(mine[0]!.stores.sort()).toEqual(["a", "b"]);
      expect(mine[0]!.topics.sort()).toEqual(["orders", "sales"]);
      expect(theirs).toEqual([]);
      // A change of the whole workspace (no store): every page of it asks again.
      changes.publish({ workspaceId: "ws1", storeId: "a", topic: "costs" });
      changes.publish({ workspaceId: "ws1", topic: "team" });
      await vi.advanceTimersByTimeAsync(100);
      expect(mine[1]).toEqual({ stores: [], workspace: true, topics: ["costs", "team"] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops telling a listener that unsubscribed, counts listeners, and ends every stream when the process stops", async () => {
    vi.useFakeTimers();
    try {
      const fan = changeFanout({ coalesceMs: 10 });
      const got: LiveBatch[] = [];
      const closed = vi.fn();
      const off = fan.subscribe("ws", (b) => got.push(b), closed);
      expect(fan.listeners()).toBe(1);
      fan.closeAll();
      expect(closed).toHaveBeenCalledTimes(1);
      off();
      off();
      expect(fan.listeners()).toBe(0);
      fan.deliver({ workspaceId: "ws", topic: "sales" });
      await vi.advanceTimersByTimeAsync(20);
      expect(got).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishing never throws, and without a channel does nothing", () => {
    expect(() => publishChange(undefined, { workspaceId: "ws", topic: "sales" })).not.toThrow();
    const broken = { publish: () => { throw new Error("down"); }, subscribe: () => () => {}, listeners: () => 0 };
    expect(() => publishChange(broken, { workspaceId: "ws", topic: "sales" })).not.toThrow();
  });
});
