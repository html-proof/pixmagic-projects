"use client";

/**
 * Cloudflare Turnstile on the forms anyone can send without an account (apps/api/src/turnstile.ts
 * checks the token). The page that shows the widget (components/auth/Turnstile.tsx) keeps the
 * current token here, and the calls in lib/auth.ts take it with `takeTurnstileToken()`: each token
 * is good once, so taking one asks the widget for the next.
 *
 * No widget on the page (Turnstile off, or a step that has none): `takeTurnstileToken()` gives
 * undefined at once, and the API asks for nothing while Turnstile is off.
 */

interface Holder {
  token: string | null;
  /** Ask Cloudflare for a fresh token (the one taken is spent). */
  reset: () => void;
  waiting: Array<(t: string | undefined) => void>;
}

let holder: Holder | null = null;

/** How long a form waits for the widget's first token before sending without one (the API then says so). */
const WAIT_MS = 15_000;

/** For the widget: it is on the page, with this way to get a fresh token. Returns its own handle. */
export function registerTurnstile(reset: () => void): Holder {
  const h: Holder = { token: null, reset, waiting: [] };
  holder = h;
  return h;
}

/** For the widget: it left the page. */
export function unregisterTurnstile(h: Holder) {
  for (const w of h.waiting.splice(0)) w(undefined);
  if (holder === h) holder = null;
}

/** For the widget: a token came (or ran out, with null). */
export function setTurnstileToken(h: Holder, token: string | null) {
  h.token = token;
  if (token) for (const w of h.waiting.splice(0)) w(token);
}

/** The widget's token for the next request, waiting for it if the check is still running; undefined with no widget. */
export function takeTurnstileToken(): Promise<string | undefined> {
  const h = holder;
  if (!h) return Promise.resolve(undefined);
  const spend = (t: string | undefined) => {
    if (t) {
      h.token = null;
      h.reset();
    }
    return t;
  };
  if (h.token) return Promise.resolve(spend(h.token));
  return new Promise((resolve) => {
    const done = (t: string | undefined) => {
      clearTimeout(timer);
      resolve(spend(t));
    };
    const timer = setTimeout(() => {
      h.waiting = h.waiting.filter((w) => w !== done);
      resolve(undefined);
    }, WAIT_MS);
    h.waiting.push(done);
  });
}
