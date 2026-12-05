import { env, logger, type FetchLike } from "@app/core";
import { HttpError } from "./context.js";

/**
 * Cloudflare Turnstile in front of the forms anyone can send without an account: sign-in, sign-up,
 * "Forgot Password?" and the emailed sign-in code. The page shows Cloudflare's widget (it asks a
 * person to click only when Cloudflare isn't sure) and sends its one-time token with the form; the
 * API asks Cloudflare whether the token is good before it checks a password or emails anything.
 *
 * Off unless the server's env/app.env has both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY (the
 * widget's keys, from Cloudflare's dashboard → Turnstile). The per-IP and per-address rate limits
 * apply either way.
 */

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5_000;
/** Cloudflare's tokens are at most 2048 characters. */
const MAX_TOKEN = 2048;

/** The site key the pages render the widget with, or null when Turnstile is off. */
export function turnstileSiteKey(): string | null {
  const e = env();
  return e.TURNSTILE_SITE_KEY && e.TURNSTILE_SECRET_KEY ? e.TURNSTILE_SITE_KEY : null;
}

export const HUMAN_CHECK_MESSAGE = "We couldn't confirm you're a person. Wait for the security check under the form, then try again.";

/**
 * Refuses the request (400 `turnstile_failed`) unless `token` is a good Turnstile token, when
 * Turnstile is on. A Cloudflare that doesn't answer lets the request through (logged): an outage
 * there shouldn't lock everyone out, and the rate limits still hold.
 */
export async function requireHuman(fetchImpl: FetchLike, token: unknown, ip: string): Promise<void> {
  if (!turnstileSiteKey()) return;
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN) throw new HttpError(400, HUMAN_CHECK_MESSAGE, "turnstile_failed");
  const form = new URLSearchParams({ secret: env().TURNSTILE_SECRET_KEY, response: token });
  if (ip && ip !== "unknown") form.set("remoteip", ip);
  let outcome: { success?: unknown; "error-codes"?: unknown };
  try {
    const res = await fetchImpl(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`siteverify answered ${res.status}`);
    outcome = (await res.json()) as typeof outcome;
  } catch (err) {
    logger.warn({ err }, "Turnstile siteverify unreachable: letting the request through");
    return;
  }
  if (outcome.success === true) return;
  const codes = Array.isArray(outcome["error-codes"]) ? outcome["error-codes"] : [];
  // A wrong secret is ours to fix, not the visitor's: say so in the log, and don't lock everyone out.
  if (codes.includes("invalid-input-secret") || codes.includes("missing-input-secret")) {
    logger.error({ codes }, "Turnstile refused TURNSTILE_SECRET_KEY: letting the request through");
    return;
  }
  throw new HttpError(400, HUMAN_CHECK_MESSAGE, "turnstile_failed");
}
