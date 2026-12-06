import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { send } from "../src/nodeHttp.js";

describe("send", () => {
  it("cancels a streaming body when the browser goes away, so a live stream lets go of what it holds", async () => {
    let cancelled!: () => void;
    const wasCancelled = new Promise<void>((done) => (cancelled = done));
    let sent: Promise<unknown> | undefined;
    const server = createServer((_req, res) => {
      // A body that never ends by itself, as a live-updates stream doesn't.
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode("event: ready\ndata: {}\n\n"));
        },
        cancel: () => cancelled(),
      });
      sent = send(res, new Response(body, { headers: { "content-type": "text/event-stream" } }), false);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    try {
      await new Promise<void>((done, fail) => {
        const req = request({ host: "127.0.0.1", port, path: "/" }, (res) => {
          res.once("data", () => {
            req.destroy();
            done();
          });
        });
        req.on("error", () => {});
        req.on("close", done);
        req.end();
        setTimeout(() => fail(new Error("no first event")), 5_000).unref();
      });
      await expect(Promise.race([wasCancelled.then(() => "cancelled"), new Promise((d) => setTimeout(() => d("still open"), 3_000))])).resolves.toBe("cancelled");
      await sent;
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
});
