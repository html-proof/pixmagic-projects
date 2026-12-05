"use client";
import { useEffect, useRef, useState } from "react";
import { authConfig } from "@/lib/auth";
import { registerTurnstile, setTurnstileToken, unregisterTurnstile } from "@/lib/turnstile";

/**
 * Cloudflare Turnstile's widget, under a sign-in, sign-up or "Forgot Password?" form (lib/turnstile.ts
 * hands its token to the request). Nothing at all while the deployment has Turnstile off
 * (`/auth/config` gives no site key). Cloudflare usually decides without asking anything; when it
 * isn't sure, the widget shows a box to tick.
 */

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptLoad: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return (scriptLoad ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile did not start")));
    s.onerror = () => {
      scriptLoad = null;
      s.remove();
      reject(new Error("Turnstile could not be loaded"));
    };
    document.head.appendChild(s);
  }));
}

export function Turnstile() {
  const box = useRef<HTMLDivElement>(null);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    authConfig()
      .then((c) => setSiteKey(c.turnstileSiteKey ?? null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!siteKey) return;
    let widget: string | null = null;
    let api: TurnstileApi | null = null;
    let gone = false;
    const h = registerTurnstile(() => {
      if (api && widget) api.reset(widget);
    });
    loadScript()
      .then((t) => {
        if (gone || !box.current) return;
        api = t;
        widget = t.render(box.current, {
          sitekey: siteKey,
          theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
          size: "flexible",
          appearance: "interaction-only",
          callback: (token: string) => {
            setFailed(false);
            setTurnstileToken(h, token);
          },
          "expired-callback": () => setTurnstileToken(h, null),
          "error-callback": () => {
            setTurnstileToken(h, null);
            setFailed(true);
          },
        });
      })
      .catch(() => setFailed(true));
    return () => {
      gone = true;
      unregisterTurnstile(h);
      if (api && widget) api.remove(widget);
    };
  }, [siteKey]);

  if (!siteKey) return null;
  return (
    <div>
      <div ref={box} />
      {failed && <p className="mt-1 text-[13px] text-muted">The security check didn&apos;t load. Reload the page, or turn off anything that blocks scripts from challenges.cloudflare.com.</p>}
    </div>
  );
}
