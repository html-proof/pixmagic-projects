import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { apiPath } from "../src/paths.js";
import { pageEncoding, parseHeaders, staticSite } from "../src/staticSite.js";

describe("which requests are the API's", () => {
  it("strips /api and keeps the bare API paths", () => {
    expect(apiPath("/api/me")).toBe("/me");
    expect(apiPath("/api")).toBe("/");
    expect(apiPath("/webhooks/shopify")).toBe("/webhooks/shopify");
    expect(apiPath("/healthz")).toBe("/healthz");
    expect(apiPath("/dashboard")).toBeNull();
  });

  it("are the API's paths, and no others", () => {
    const api = ["/api", "/api/", "/api/me", "/api/auth/oauth/google/callback", "/webhooks/", "/webhooks/shopify/orders", "/pixel/v1/e", "/shopify/install", "/healthz", "/readyz"];
    const ui = ["/", "/apis", "/apix/me", "/dashboard", "/settings/ads", "/login", "/webhooks", "/pixel", "/shopify", "/healthz/", "/readyz.html", "/API/me", "/support", "/_next/static/chunks/a.js"];
    for (const p of api) expect([p, apiPath(p) !== null]).toEqual([p, true]);
    for (const p of ui) expect([p, apiPath(p)]).toEqual([p, null]);
  });
});

describe("the static UI", () => {
  const root = mkdtempSync(join(tmpdir(), "site-"));
  mkdirSync(join(root, "auth"));
  mkdirSync(join(root, "_next/static/chunks"), { recursive: true });
  writeFileSync(join(root, "index.html"), "home");
  writeFileSync(join(root, "login.html"), "login");
  writeFileSync(join(root, "auth/callback.html"), "callback");
  writeFileSync(join(root, "404.html"), "missing");
  writeFileSync(join(root, "_next/static/chunks/a.js"), "js");
  writeFileSync(join(root, "_headers"), "/*\n  X-Frame-Options: DENY\n  X-Content-Type-Options: nosniff\n/other\n  X-Other: no\n");
  const site = staticSite(root);
  const get = async (path: string) => {
    const r = site(new Request(`https://x.example${path}`));
    return { status: r.status, text: await r.text(), headers: r.headers };
  };

  it("serves pages by their clean URLs, with a 404 page for the rest", async () => {
    expect(await get("/")).toMatchObject({ status: 200, text: "home" });
    expect(await get("/login")).toMatchObject({ status: 200, text: "login" });
    expect(await get("/login/")).toMatchObject({ status: 200, text: "login" });
    expect(await get("/auth/callback")).toMatchObject({ status: 200, text: "callback" });
    const missing = await get("/nope");
    expect(missing).toMatchObject({ status: 404, text: "missing" });
    // An address that can't be decoded is a bad request, shown with the same page.
    expect(await get("/%E0%A4%A")).toMatchObject({ status: 400, text: "missing" });
  });

  it("applies the _headers rules, caches only hashed files, and never serves outside the folder", async () => {
    const page = await get("/login");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("x-other")).toBeNull();
    expect(page.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect((await get("/_next/static/chunks/a.js")).headers.get("cache-control")).toContain("immutable");
    for (const p of ["/../package.json", "/%2e%2e/secret", "/_headers"]) expect((await get(p)).status).toBe(404);
    expect(parseHeaders("/*\n  A: 1\n")).toEqual({ A: "1" });
  });

  it("sends pages with no-transform, so Cloudflare adds no script, and compresses them itself", async () => {
    const page = (path: string, acceptEncoding?: string) =>
      site(new Request(`https://x.example${path}`, acceptEncoding === undefined ? {} : { headers: { "accept-encoding": acceptEncoding } }));
    const body = async (r: Response) => Buffer.from(await r.arrayBuffer());

    const br = page("/login", "gzip, deflate, br, zstd");
    expect(br.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(br.headers.get("vary")).toBe("Accept-Encoding");
    expect(br.headers.get("content-encoding")).toBe("br");
    expect(brotliDecompressSync(await body(br)).toString()).toBe("login");
    // Compressed once, then the same bytes again.
    expect(await body(page("/login", "br"))).toEqual(await body(page("/login", "br")));

    const gzip = page("/auth/callback", "gzip");
    expect(gzip.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(await body(gzip)).toString()).toBe("callback");

    const plain = page("/", undefined);
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(plain.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(await plain.text()).toBe("home");

    // The 404 page is a page too.
    const missing = page("/nope", "gzip");
    expect([missing.status, missing.headers.get("cache-control")]).toEqual([404, "no-cache, no-transform"]);
    expect(gunzipSync(await body(missing)).toString()).toBe("missing");

    // Other files are left to Cloudflare, which compresses them on the way.
    const js = page("/_next/static/chunks/a.js", "gzip, br");
    expect(js.headers.get("content-encoding")).toBeNull();
    expect(js.headers.get("cache-control")).not.toContain("no-transform");
    expect(await js.text()).toBe("js");
  });

  it("picks Brotli, then gzip, from what the browser accepts", () => {
    expect(pageEncoding("gzip, deflate, br")).toBe("br");
    expect(pageEncoding("gzip")).toBe("gzip");
    expect(pageEncoding("br;q=0, gzip;q=0.5")).toBe("gzip");
    expect(pageEncoding("BR;Q=1")).toBe("br");
    expect(pageEncoding("*")).toBe("br");
    expect(pageEncoding("gzip;q=0, *;q=0")).toBeNull();
    expect(pageEncoding("identity")).toBeNull();
    expect(pageEncoding("")).toBeNull();
    expect(pageEncoding(null)).toBeNull();
  });

  it("no longer lets Cloudflare's analytics script run on the pages", () => {
    const shipped = parseHeaders(readFileSync(new URL("../../web/public/_headers", import.meta.url), "utf8"));
    expect(shipped["Content-Security-Policy"]).not.toContain("cloudflareinsights");
  });

  it("enforces the pages' Content-Security-Policy: where scripts load from and what they may reach", () => {
    const shipped = parseHeaders(readFileSync(new URL("../../web/public/_headers", import.meta.url), "utf8"));
    // Enforced, not only reported: a report-only policy stops nothing.
    expect(shipped["Content-Security-Policy-Report-Only"]).toBeUndefined();
    const directives = new Map(
      shipped["Content-Security-Policy"]!.split(";").map((d) => {
        const [name, ...sources] = d.trim().split(/\s+/);
        return [name!, sources] as const;
      }),
    );
    expect(directives.get("default-src")).toEqual(["'self'"]);
    for (const name of ["script-src", "connect-src", "frame-src"]) {
      const sources = directives.get(name)!;
      expect(sources, name).toContain("'self'");
      // Only named hosts: no wildcard, no scheme on its own, no eval.
      for (const s of sources) expect(s, `${name} ${s}`).not.toMatch(/^(\*|https?:|data:|blob:|'unsafe-eval')$/);
    }
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'self'"]);
    expect(directives.get("form-action")).toEqual(["'self'"]);
  });
});
