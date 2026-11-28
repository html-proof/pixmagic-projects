import posthog from "posthog-js";

const configured = Boolean(process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN);

/** Capture deliberately named product events without form data or other customer details. */
export function track(event: string, properties?: Record<string, string | number | boolean>) {
  if (configured) posthog.capture(event, properties);
}

/** Link an authenticated account to the anonymous browser journey without sending its email. */
export function identifyAnalyticsUser(userId: string) {
  if (configured) posthog.identify(userId);
}

/** Start a fresh anonymous journey after logout. */
export function resetAnalyticsIdentity() {
  if (configured) posthog.reset();
}
