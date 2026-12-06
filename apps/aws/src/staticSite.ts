import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

/**
 * The static UI (the Next.js export) served by the self-hosted server (and the local one): /login
 * is login.html, unknown paths get 404.html with a 404 (an address that can't be decoded gets the
 * same page with a 400), and the rules in public/_headers (security headers) apply to every file.
 *
 * Pages (the .html files) go out with `Cache-Control: no-transform`, so Cloudflare, in front of the
 * server, leaves them as written. Without it Cloudflare adds its Web Analytics script
 * (static.cloudflareinsights.com) to every page, and the ad blockers that refuse that script leave
 * a console error on every visit (net::ERR_BLOCKED_BY_CLIENT). The same directive stops Cloudflare
 * compressing them, so pages are compressed here, once each; other files Cloudflare still compresses.
 */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
};

/** The "/*" block of a _headers file (`/*` on its own line, then indented `Name: value` lines). */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inAll = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      inAll = line.trim() === "/*";
      continue;
    }
    const i = line.indexOf(":");
    if (inAll && i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

/** How to send a page, from the request's Accept-Encoding: Brotli, else gzip, else as it is. */
export function pageEncoding(accept: string | null): "br" | "gzip" | null {
  const weights = new Map<string, number>();
  for (const part of (accept ?? "").toLowerCase().split(",")) {
    const [name, ...params] = part.split(";").map((s) => s.trim());
    if (!name) continue;
    const q = params.find((p) => p.startsWith("q="));
    const weight = q ? Number(q.slice(2)) : 1;
    weights.set(name, Number.isFinite(weight) ? weight : 0);
  }
  for (const encoding of ["br", "gzip"] as const) {
    if ((weights.get(encoding) ?? weights.get("*") ?? 0) > 0) return encoding;
  }
  return null;
}

export function staticSite(root: string) {
  const files = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.add(`/${relative(root, full).split(sep).join("/")}`);
    }
  };
  walk(root);
  const headers = files.has("/_headers") ? parseHeaders(readFileSync(join(root, "_headers"), "utf8")) : {};

  // The files never change while this runs (the local server makes a new staticSite after a rebuild).
  const compressed = new Map<string, Buffer<ArrayBuffer>>();
  const pageBody = (file: string, encoding: "br" | "gzip" | null) => {
    if (!encoding) return readFileSync(join(root, file));
    const key = `${encoding} ${file}`;
    let body = compressed.get(key);
    if (!body) {
      const raw = readFileSync(join(root, file));
      body =
        encoding === "br"
          ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
          : gzipSync(raw, { level: 9 });
      compressed.set(key, body);
    }
    return body;
  };

  const respond = (request: Request, file: string, status = 200) => {
    const ext = extname(file);
    const type = TYPES[ext] ?? "application/octet-stream";
    if (ext === ".html") {
      const encoding = pageEncoding(request.headers.get("accept-encoding"));
      return new Response(pageBody(file, encoding), {
        status,
        headers: {
          ...headers,
          "content-type": type,
          "cache-control": "no-cache, no-transform",
          vary: "Accept-Encoding",
          ...(encoding ? { "content-encoding": encoding } : {}),
        },
      });
    }
    return new Response(readFileSync(join(root, file)), {
      status,
      headers: {
        ...headers,
        "content-type": type,
        // Next's hashed build files never change; other files must be re-checked.
        "cache-control": file.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  };

  return (request: Request): Response => {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return respond404(request, 400);
    }
    if (path.includes("\0") || path.split("/").includes("..") || path === "/_headers") return respond404(request);
    const bare = path.length > 1 ? path.replace(/\/+$/, "") : path;
    for (const candidate of [path, `${bare}.html`, `${bare}/index.html`, path === "/" ? "/index.html" : ""]) {
      if (candidate && files.has(candidate)) return respond(request, candidate);
    }
    return respond404(request);
  };

  function respond404(request: Request, status = 404) {
    return files.has("/404.html") ? respond(request, "/404.html", status) : new Response(status === 404 ? "Not found" : "Bad request", { status });
  }
}
