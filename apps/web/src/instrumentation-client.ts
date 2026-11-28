import posthog from "posthog-js";

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

if (token && host) {
  posthog.init(token, {
    api_host: host,
    defaults: "2026-08-30",
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    disable_session_recording: true,
    disable_external_dependency_loading: true,
    disable_surveys: true,
    person_profiles: "identified_only",
    respect_dnt: true,
    // The E2E build uses an automated browser; keep the bot filter enabled in production.
    opt_out_useragent_filter: process.env.NEXT_PUBLIC_E2E_BILLING === "1",
    save_campaign_params: false,
    save_referrer: false,
    property_denylist: ["$current_url", "$pathname", "$referrer", "$referring_domain", "$initial_current_url", "$initial_referrer", "$initial_referring_domain"],
    before_send: (event) => {
      const stripUrlFields = (value: unknown): void => {
        if (!value || typeof value !== "object") return;
        for (const [key, child] of Object.entries(value)) {
          if (/url|pathname|referrer/i.test(key)) delete (value as Record<string, unknown>)[key];
          else stripUrlFields(child);
        }
      };
      stripUrlFields(event.properties);
      const profileProperties = event as typeof event & { $set?: Record<string, unknown>; $set_once?: Record<string, unknown> };
      stripUrlFields(profileProperties.$set);
      stripUrlFields(profileProperties.$set_once);
      return event;
    },
  });

  capturePage(window.location.pathname);
}

function capturePage(path: string) {
  // Only page paths are useful for the funnel; never include query strings, fragments or IDs.
  const safePath = path
    .split("/")
    .map((segment) => (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment) || /^[0-9a-f]{24,}$/i.test(segment) ? ":id" : segment))
    .join("/");
  posthog.capture("$pageview", { page_path: safePath });
}

export function onRouterTransitionStart(url: string) {
  if (!token || !host) return;
  try {
    capturePage(new URL(url, window.location.origin).pathname);
  } catch {
    // A malformed transition URL should never interfere with navigation.
  }
}
