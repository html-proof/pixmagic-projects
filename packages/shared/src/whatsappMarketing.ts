/**
 * WhatsApp marketing's rules (docs/whatsapp.md, "Marketing"), shared by the API and the dashboard
 * (`@app/shared/whatsappMarketing`): what each way of connecting supports, what a template is for,
 * festivals and seasonal dates, campaign objectives and statuses, how a purchase is credited to a
 * message (and how sure that is), saved customer segments, the quick-start recipes, and the
 * automation builder's WHEN → WAIT → CHECK → DO reading of an automation.
 *
 * Pure: no I/O, no node: imports, safe in the browser.
 */
import { z } from "./zod";
import { waAudienceSchema, waCampaignSchema, waTemplateSchema, type WaProvider, type WaTrigger } from "./whatsapp";

// ---------------------------------------------------------------------------
// What each way of connecting supports (shown in Settings and the docs)
// ---------------------------------------------------------------------------

export interface WaCapability {
  feature: string;
  qr: string;
  cloud_api: string;
}

/**
 * The two ways of connecting, side by side. A QR-linked phone is WhatsApp Web's linked-device
 * protocol, not Meta's business platform: it has no template review, no 24-hour window and no
 * official delivery guarantees, and WhatsApp may restrict a number that sends unwanted messages.
 */
export const WA_CAPABILITIES: WaCapability[] = [
  { feature: "Meta's official business platform", qr: "No: WhatsApp Web's linked-device connection", cloud_api: "Yes" },
  { feature: "Starting a conversation", qr: "Any message, paced and capped by bizinsights", cloud_api: "Only a template Meta approved, unless the customer wrote in the last 24 hours" },
  { feature: "Template approval", qr: "Not needed (and not available): templates are your own text", cloud_api: "Submitted to Meta and followed on the Templates tab" },
  { feature: "Replying by hand", qr: "Yes", cloud_api: "Free text within 24 hours of the customer's last message" },
  { feature: "Delivery and read reports", qr: "When WhatsApp sends them; some messages only ever show as sent", cloud_api: "From Meta" },
  { feature: "Images and PDFs", qr: "In messages sent from the dashboard", cloud_api: "In messages sent from the dashboard" },
  { feature: "Largest campaign", qr: "250 recipients", cloud_api: "100,000 recipients" },
  { feature: "Daily limit (default, most)", qr: "200, at most 1,000", cloud_api: "1,000, at most 100,000" },
  { feature: "Charges", qr: "None from Meta", cloud_api: "Meta charges per conversation; bizinsights doesn't see the bill" },
  { feature: "Phone online", qr: "The phone must come online at least every 14 days", cloud_api: "No phone needed" },
];

// ---------------------------------------------------------------------------
// What a template is for (the Templates tab groups them by it)
// ---------------------------------------------------------------------------

export const WA_TEMPLATE_PURPOSES = [
  "order_confirmation",
  "abandoned_checkout",
  "shipping",
  "support",
  "festival",
  "discount",
  "product_launch",
  "feedback",
  "welcome",
  "reengagement",
  "other",
] as const;
export type WaTemplatePurpose = (typeof WA_TEMPLATE_PURPOSES)[number];

export const WA_TEMPLATE_PURPOSE_LABEL: Record<WaTemplatePurpose, string> = {
  order_confirmation: "Order confirmation",
  abandoned_checkout: "Abandoned checkout",
  shipping: "Shipping updates",
  support: "Customer support",
  festival: "Festival promotions",
  discount: "Discounts",
  product_launch: "Product launches",
  feedback: "Customer feedback",
  welcome: "Welcome",
  reengagement: "Win back customers",
  other: "Other",
};

/** The purpose of each of @app/shared/whatsapp's starter templates (by its key), and of the ones below. */
export const WA_STARTER_PURPOSE: Record<string, WaTemplatePurpose> = {
  order_confirmation: "order_confirmation",
  payment_received: "order_confirmation",
  shipping_update: "shipping",
  order_cancelled: "support",
  abandoned_checkout: "abandoned_checkout",
  welcome: "welcome",
  auto_reply: "support",
  cart_second_reminder: "abandoned_checkout",
  product_launch: "product_launch",
  reengage: "reengagement",
  discount_offer: "discount",
  feedback: "feedback",
};

/** More starters, for the marketing side (each says how to stop). */
export const WA_MARKETING_STARTERS: Array<{ key: string; name: string; category: "transactional" | "marketing"; body: string }> = [
  {
    key: "cart_second_reminder",
    name: "Cart reminder (last call)",
    category: "marketing",
    body: "Hi {{customer_first_name}}, your cart at {{store_name}} is still waiting: {{product_names}}. It's here whenever you're ready: {{checkout_url}}\n\nReply STOP to unsubscribe.",
  },
  {
    key: "product_launch",
    name: "New product",
    category: "marketing",
    body: "Hi {{customer_first_name}}, something new just arrived at {{store_name}}! Take a look: {{campaign_link}}\n\nReply STOP to unsubscribe.",
  },
  {
    key: "reengage",
    name: "We miss you",
    category: "marketing",
    body: "Hi {{customer_first_name}}, it's been a while! Here's {{discount_code}} for your next order at {{store_name}}: {{campaign_link}}\n\nReply STOP to unsubscribe.",
  },
  {
    key: "discount_offer",
    name: "Discount offer",
    category: "marketing",
    body: "Hi {{customer_first_name}}, a treat from {{store_name}}: use code {{discount_code}} at checkout. Shop now: {{campaign_link}}\n\nReply STOP to unsubscribe.",
  },
  {
    key: "feedback",
    name: "How did we do?",
    category: "transactional",
    body: "Hi {{customer_first_name}}, thanks for your order {{order_number}} from {{store_name}}. How was everything? Just reply to this message, we read every answer.",
  },
];

// ---------------------------------------------------------------------------
// Festivals and seasonal dates
// ---------------------------------------------------------------------------

export const WA_OCCASIONS = ["new_year", "valentines", "easter", "vishu", "mothers_day", "fathers_day", "onam", "diwali", "black_friday", "cyber_monday", "christmas"] as const;
export type WaOccasion = (typeof WA_OCCASIONS)[number];

export interface WaOccasionInfo {
  label: string;
  /** When it falls, in words. */
  when: string;
  /** The date follows a lunar or regional calendar: bizinsights knows it only for some years, and it may differ locally. */
  lunar: boolean;
  /** How many days before it a campaign usually goes out. */
  leadDays: number;
  /** A starter message (marketing: it says how to stop). */
  template: { name: string; body: string };
}

const STOP = "\n\nReply STOP to unsubscribe.";

export const WA_OCCASION_INFO: Record<WaOccasion, WaOccasionInfo> = {
  new_year: { label: "New Year", when: "1 January", lunar: false, leadDays: 3, template: { name: "New Year sale", body: `Happy New Year, {{customer_first_name}}! Start the year with {{discount_code}} off at {{store_name}}: {{campaign_link}}${STOP}` } },
  valentines: { label: "Valentine's Day", when: "14 February", lunar: false, leadDays: 7, template: { name: "Valentine's gifts", body: `Hi {{customer_first_name}}, find something special for Valentine's Day at {{store_name}}. Use {{discount_code}}: {{campaign_link}}${STOP}` } },
  easter: { label: "Easter", when: "Easter Sunday (March or April)", lunar: false, leadDays: 7, template: { name: "Easter offer", body: `Happy Easter, {{customer_first_name}}! Our Easter offer at {{store_name}}: {{discount_code}}. Shop here: {{campaign_link}}${STOP}` } },
  vishu: { label: "Vishu", when: "Usually 14 April (some years 15 April)", lunar: true, leadDays: 5, template: { name: "Vishu offer", body: `Vishu greetings, {{customer_first_name}}! Celebrate with {{store_name}}: use {{discount_code}} at {{campaign_link}}${STOP}` } },
  mothers_day: { label: "Mother's Day", when: "2nd Sunday of May (UK and Ireland: 3 weeks before Easter)", lunar: false, leadDays: 10, template: { name: "Mother's Day gifts", body: `Hi {{customer_first_name}}, Mother's Day is coming. Gifts she'll love at {{store_name}}, with {{discount_code}}: {{campaign_link}}${STOP}` } },
  fathers_day: { label: "Father's Day", when: "3rd Sunday of June (Australia and New Zealand: 1st Sunday of September)", lunar: false, leadDays: 10, template: { name: "Father's Day gifts", body: `Hi {{customer_first_name}}, Father's Day is coming. Find his gift at {{store_name}} with {{discount_code}}: {{campaign_link}}${STOP}` } },
  onam: { label: "Onam", when: "Thiruvonam, in August or September", lunar: true, leadDays: 7, template: { name: "Onam offer", body: `Happy Onam, {{customer_first_name}}! Celebrate with {{store_name}}: use {{discount_code}} at {{campaign_link}}${STOP}` } },
  diwali: { label: "Diwali", when: "October or November", lunar: true, leadDays: 10, template: { name: "Diwali sale", body: `Happy Diwali, {{customer_first_name}}! Light up the season with {{discount_code}} at {{store_name}}: {{campaign_link}}${STOP}` } },
  black_friday: { label: "Black Friday", when: "The day after the 4th Thursday of November", lunar: false, leadDays: 3, template: { name: "Black Friday sale", body: `{{customer_first_name}}, our Black Friday sale is on at {{store_name}}! Use {{discount_code}}: {{campaign_link}}${STOP}` } },
  cyber_monday: { label: "Cyber Monday", when: "The Monday after Black Friday", lunar: false, leadDays: 1, template: { name: "Cyber Monday deals", body: `Last chance, {{customer_first_name}}: Cyber Monday deals at {{store_name}} end tonight. Code {{discount_code}}: {{campaign_link}}${STOP}` } },
  christmas: { label: "Christmas", when: "25 December", lunar: false, leadDays: 14, template: { name: "Christmas sale", body: `Merry Christmas, {{customer_first_name}}! Gifts for everyone at {{store_name}}, with {{discount_code}}: {{campaign_link}}${STOP}` } },
};

/**
 * Lunar festivals' main day, for the years bizinsights checked (Drik Panchang and public holiday
 * lists agreed on these, 2026-12-07). Other years have no date: the merchant sets it.
 */
const LUNAR_DATES: Partial<Record<WaOccasion, Record<number, string>>> = {
  diwali: { 2026: "2026-11-08", 2027: "2027-10-29", 2028: "2028-10-17", 2029: "2029-11-05" },
  onam: { 2026: "2026-08-26", 2027: "2027-09-12" },
};

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Day of the week (0 Sunday) of a calendar date. */
const weekday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** The nth (1-based) given weekday of a month. */
function nthWeekday(y: number, m: number, wd: number, n: number): string {
  const first = weekday(y, m, 1);
  return ymd(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7);
}

function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Western Easter Sunday (the Gregorian computus, Anonymous algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

export interface OccasionDate {
  /** YYYY-MM-DD, or null when bizinsights doesn't know it for that year (a lunar festival). */
  date: string | null;
  /** The date may differ (a lunar festival, or Vishu's 14 or 15 April): check it locally. */
  approximate: boolean;
}

/** When an occasion falls in a year, for a store in `country` (ISO code; Mother's and Father's Day differ). */
export function occasionDate(key: WaOccasion, year: number, country: string | null = null): OccasionDate {
  const cc = (country ?? "").toUpperCase();
  switch (key) {
    case "new_year":
      return { date: ymd(year, 1, 1), approximate: false };
    case "valentines":
      return { date: ymd(year, 2, 14), approximate: false };
    case "easter":
      return { date: easterSunday(year), approximate: false };
    case "vishu":
      return { date: ymd(year, 4, 14), approximate: true };
    case "mothers_day":
      return { date: cc === "GB" || cc === "IE" ? shiftDay(easterSunday(year), -21) : nthWeekday(year, 5, 0, 2), approximate: false };
    case "fathers_day":
      return { date: cc === "AU" || cc === "NZ" ? nthWeekday(year, 9, 0, 1) : nthWeekday(year, 6, 0, 3), approximate: false };
    case "black_friday":
      return { date: shiftDay(nthWeekday(year, 11, 4, 4), 1), approximate: false };
    case "cyber_monday":
      return { date: shiftDay(nthWeekday(year, 11, 4, 4), 4), approximate: false };
    case "christmas":
      return { date: ymd(year, 12, 25), approximate: false };
    case "diwali":
    case "onam": {
      const date = LUNAR_DATES[key]?.[year] ?? null;
      return { date, approximate: true };
    }
  }
}

export interface UpcomingOccasion {
  key: WaOccasion;
  label: string;
  /** Null: the year's date isn't known to bizinsights (shown as "set the date"). */
  date: string | null;
  approximate: boolean;
  year: number;
  /** When a campaign for it would usually go out. */
  suggestedSendDay: string | null;
}

/**
 * The occasions between two days (inclusive), in date order; lunar festivals whose date isn't known
 * for a year in the range come last, so a calendar can still offer them.
 */
export function occasionsBetween(fromDay: string, toDay: string, country: string | null = null): UpcomingOccasion[] {
  const y0 = Number(fromDay.slice(0, 4));
  const y1 = Number(toDay.slice(0, 4));
  const known: UpcomingOccasion[] = [];
  const unknown: UpcomingOccasion[] = [];
  for (let y = y0; y <= y1; y++) {
    for (const key of WA_OCCASIONS) {
      const d = occasionDate(key, y, country);
      const info = WA_OCCASION_INFO[key];
      if (d.date) {
        if (d.date >= fromDay && d.date <= toDay) known.push({ key, label: info.label, date: d.date, approximate: d.approximate, year: y, suggestedSendDay: shiftDay(d.date, -info.leadDays) });
      } else if (!unknown.some((u) => u.key === key)) {
        unknown.push({ key, label: info.label, date: null, approximate: true, year: y, suggestedSendDay: null });
      }
    }
  }
  return [...known.sort((a, b) => a.date!.localeCompare(b.date!)), ...unknown];
}

/** A business's own event on the calendar (a store anniversary, a summer sale). */
export const waOccasionSchema = z.object({
  name: z.string().trim().min(1, "Name the event").max(80),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  /** Comes back every year on the same day. */
  yearly: z.boolean().default(false),
  note: z.string().trim().max(300).nullable().default(null),
});
export type WaOccasionInput = z.output<typeof waOccasionSchema>;

/** A yearly event's date in a given year (29 February falls on the 28th in other years). */
export function customOccasionDay(date: string, yearly: boolean, year: number): string | null {
  if (!yearly) return Number(date.slice(0, 4)) === year ? date : null;
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return ymd(year, m, Math.min(d, last));
}

// ---------------------------------------------------------------------------
// Campaigns: objectives, statuses, links
// ---------------------------------------------------------------------------

export const WA_CAMPAIGN_OBJECTIVES = ["sales", "festival", "product_launch", "reengage", "announcement"] as const;
export type WaCampaignObjective = (typeof WA_CAMPAIGN_OBJECTIVES)[number];

export const WA_CAMPAIGN_OBJECTIVE_LABEL: Record<WaCampaignObjective, string> = {
  sales: "Sale or discount",
  festival: "Festival or season",
  product_launch: "New product",
  reengage: "Win back past customers",
  announcement: "News or announcement",
};

/** What a campaign is shown as: its stored status, read with its template's review and its results. */
export const WA_CAMPAIGN_DISPLAY = ["draft", "pending_approval", "scheduled", "sending", "paused", "completed", "failed", "cancelled"] as const;
export type WaCampaignDisplay = (typeof WA_CAMPAIGN_DISPLAY)[number];

export const WA_CAMPAIGN_DISPLAY_LABEL: Record<WaCampaignDisplay, string> = {
  draft: "Draft",
  pending_approval: "Waiting for Meta's approval",
  scheduled: "Scheduled",
  sending: "Sending",
  paused: "Paused",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

/**
 * How a campaign reads: "Waiting for Meta's approval" while its draft's template is in Meta's review
 * (Cloud API), "Failed" when it stopped because its template could no longer be used or it finished
 * with nothing sent and something failed.
 */
export function campaignDisplay(c: { status: string; cancelReason: string | null }, opts: { templatePending?: boolean; sent?: number; failed?: number } = {}): WaCampaignDisplay {
  if (c.status === "draft") return opts.templatePending ? "pending_approval" : "draft";
  if (c.status === "cancelled") return c.cancelReason === "template_unavailable" ? "failed" : "cancelled";
  if (c.status === "completed") return (opts.sent ?? 0) === 0 && (opts.failed ?? 0) > 0 ? "failed" : "completed";
  if ((WA_CAMPAIGN_DISPLAY as readonly string[]).includes(c.status)) return c.status as WaCampaignDisplay;
  return "draft";
}

/** A paused campaign that isn't resumed in this many days is cancelled: its offer would be stale. */
export const WA_CAMPAIGN_PAUSE_MAX_DAYS = 14;

export const waCampaignExtrasSchema = z.object({
  objective: z.enum(WA_CAMPAIGN_OBJECTIVES).default("sales"),
  /** A festival (WA_OCCASIONS) or the id of the store's own event, for the calendar. */
  occasion: z.string().trim().max(60).nullable().default(null),
  /** What {{discount_code}} says; an order using it is credited to the campaign. */
  discountCode: z
    .string()
    .trim()
    .max(40)
    .regex(/^[A-Za-z0-9_-]*$/, "A discount code is letters, digits, - and _")
    .nullable()
    .default(null)
    .transform((v) => v || null),
  /** What {{campaign_link}} opens: a page of the store (a path or a link to the store). */
  link: z.string().trim().max(500).nullable().default(null).transform((v) => v || null),
  /** What the campaign cost the merchant (their own figure: Meta's charges aren't reported to bizinsights). */
  cost: z.number().min(0).max(1_000_000_000).nullable().default(null),
});

/**
 * Where a campaign link may lead: a page of the store itself, always on its myshopify.com address
 * (Shopify forwards it to the store's own domain), so a bizinsights link never sends a customer to
 * another site. A full link to any host keeps only its path and query. Null: not a usable link.
 */
export function storeLinkTarget(shopDomain: string, link: string | null | undefined): string | null {
  const raw = (link ?? "").trim();
  if (!raw) return null;
  let path: string;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      path = `${u.pathname}${u.search}`;
    } catch {
      return null;
    }
  } else if (raw.startsWith("/")) {
    path = raw;
  } else {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (path.startsWith("//") || /[\s\u0000-\u001f\\]/.test(path)) return null;
  try {
    const u = new URL(path, `https://${shopDomain}`);
    return u.host === shopDomain ? u.toString() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tracked links
// ---------------------------------------------------------------------------

/**
 * Requests that open a link for a preview or a scan rather than a person (WhatsApp's and other
 * apps' link previews, crawlers, HTTP libraries): redirected, never counted as a click.
 */
export function isLinkPreviewAgent(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  if (!ua) return true;
  return /whatsapp|facebookexternalhit|facebot|meta-externalagent|bot\b|crawler|spider|preview|slurp|embedly|axios|node-fetch|undici|got\/|python|curl|wget|okhttp|java\/|go-http-client|headless/i.test(ua);
}

/** How long a tracked link works (a checkout link goes stale long before). */
export const WA_LINK_DAYS = 30;

// ---------------------------------------------------------------------------
// Credit for a purchase (revenue attribution)
// ---------------------------------------------------------------------------

/**
 * How an order is connected to a WhatsApp message, strongest first:
 *  - discount_code: the order used the discount code of a campaign the customer was sent;
 *  - tracked_link: the customer opened bizinsights' tracked link in a message, then ordered (for a
 *    cart reminder, the very checkout it was about);
 *  - after_message: the customer ordered within the window after a marketing message, nothing more.
 *    Shown apart: the message may have had nothing to do with it.
 */
export const WA_ATTRIBUTIONS = ["discount_code", "tracked_link", "after_message"] as const;
export type WaAttribution = (typeof WA_ATTRIBUTIONS)[number];

export const WA_ATTRIBUTION_INFO: Record<WaAttribution, { label: string; help: string; confident: boolean }> = {
  discount_code: { label: "Directly from a campaign", help: "The order used the discount code of a campaign the customer was sent.", confident: true },
  tracked_link: { label: "Through a tracked link", help: "The customer opened the link in the message, then ordered.", confident: true },
  after_message: {
    label: "After a message (not attributed)",
    help: "The customer ordered within 7 days of a marketing message, without its code or link. They may have ordered anyway.",
    confident: false,
  },
};

/** Days after a marketing message in which an order is connected to it. */
export const WA_ATTRIBUTION_DAYS = 7;

const RANK: Record<WaAttribution, number> = { discount_code: 3, tracked_link: 2, after_message: 1 };
export const strongerAttribution = (a: WaAttribution, b: WaAttribution | null | undefined): boolean => !b || RANK[a] > RANK[b];

/** Return on what a campaign cost: attributed revenue (code or link only) per unit spent; null without a cost. */
export function returnOnSpend(attributedRevenue: number, cost: number | null | undefined): number | null {
  if (cost == null || !(cost > 0)) return null;
  return attributedRevenue / cost;
}

// ---------------------------------------------------------------------------
// Customer segments (saved audiences for campaigns)
// ---------------------------------------------------------------------------

export const waSegmentSchema = z.object({
  name: z.string().trim().min(1, "Name the segment").max(80),
  description: z.string().trim().max(300).nullable().default(null),
  audience: waAudienceSchema,
});
export type WaSegmentInput = z.output<typeof waSegmentSchema>;

/** Segments every store starts with (saved only when the merchant keeps one). */
export const WA_SEGMENT_PRESETS: Array<{ key: string; name: string; description: string; audience: Partial<z.input<typeof waAudienceSchema>> }> = [
  { key: "new", name: "New customers", description: "One order so far.", audience: { customerType: "new" } },
  { key: "returning", name: "Returning customers", description: "More than one order.", audience: { customerType: "returning" } },
  { key: "vip", name: "Big spenders", description: "At least 3 orders.", audience: { minOrders: 3 } },
  { key: "lapsed", name: "Haven't ordered in 90 days", description: "Ordered before, nothing in the last 90 days.", audience: { notOrderedForDays: 90, minOrders: 1 } },
  { key: "carts", name: "Left a checkout this week", description: "Left a checkout in the last 7 days.", audience: { abandonedCheckoutWithinDays: 7 } },
  { key: "engaged", name: "Engaged on WhatsApp", description: "Replied or read a message in the last 30 days.", audience: { engagedWithinDays: 30 } },
];

// ---------------------------------------------------------------------------
// The automation builder: WHEN → WAIT → CHECK → DO
// ---------------------------------------------------------------------------

/** The waits the builder offers (minutes); anything else is "Custom". */
export const WA_WAIT_PRESETS: Array<{ minutes: number; label: string }> = [
  { minutes: 0, label: "Right away" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 360, label: "6 hours" },
  { minutes: 1440, label: "24 hours" },
];

/** A wait in words: "Right away", "2 hours", "1 day 6 hours". */
export function waitLabel(minutes: number): string {
  if (minutes <= 0) return "Right away";
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  const parts = [d ? `${d} day${d > 1 ? "s" : ""}` : "", h ? `${h} hour${h > 1 ? "s" : ""}` : "", m ? `${m} minute${m > 1 ? "s" : ""}` : ""].filter(Boolean);
  return parts.join(" ");
}

/** What each trigger always checks before sending, besides the merchant's own conditions. */
export const WA_BUILT_IN_CHECKS: Partial<Record<WaTrigger, string>> = {
  checkout_abandoned: "The customer hasn't finished the checkout (finishing it cancels the message)",
  order_created: "The order wasn't cancelled",
  order_paid: "The order wasn't cancelled",
  order_fulfilled: "The order wasn't cancelled",
  message_received: "Once per customer in the cool-down",
};

/** Every message, whatever the automation: consent, the do-not-message list, sending hours and limits. */
export const WA_ALWAYS_CHECKED = "The customer may receive it (consent, opt-out, do-not-message list), within sending hours and daily limits";

// ---------------------------------------------------------------------------
// Quick start: ready-made recipes for the five-step guide
// ---------------------------------------------------------------------------

export interface WaRecipe {
  key: string;
  label: string;
  description: string;
  /** An automation (or several: one per stage) or a campaign. */
  kind: "automation" | "campaign";
  /** Automations: one per stage, each its trigger, starter template and wait. */
  stages?: Array<{ name: string; trigger: WaTrigger; template: string; delayMinutes: number }>;
  /** Campaigns: the occasion, objective, starter template (key of a starter or an occasion) and audience. */
  campaign?: { objective: string; occasion?: string; template: string; audience?: Partial<z.input<typeof waAudienceSchema>> };
}

export const WA_RECIPES: WaRecipe[] = [
  {
    key: "recover_carts",
    label: "Recover abandoned carts",
    description: "Remind customers who left a checkout: an hour later, then a last call a day later. Buying cancels the reminders.",
    kind: "automation",
    stages: [
      { name: "Cart reminder", trigger: "checkout_abandoned", template: "abandoned_checkout", delayMinutes: 60 },
      { name: "Cart reminder (last call)", trigger: "checkout_abandoned", template: "cart_second_reminder", delayMinutes: 1440 },
    ],
  },
  { key: "welcome", label: "Welcome new customers", description: "Say hello when someone creates an account in your store.", kind: "automation", stages: [{ name: "Welcome", trigger: "customer_created", template: "welcome", delayMinutes: 0 }] },
  {
    key: "order_updates",
    label: "Send order updates",
    description: "Confirm each order, then send the tracking link when it ships.",
    kind: "automation",
    stages: [
      { name: "Order confirmation", trigger: "order_created", template: "order_confirmation", delayMinutes: 0 },
      { name: "Shipping update", trigger: "order_fulfilled", template: "shipping_update", delayMinutes: 0 },
    ],
  },
  { key: "christmas", label: "Launch a Christmas campaign", description: "A Christmas offer to customers who agreed to marketing.", kind: "campaign", campaign: { objective: "festival", occasion: "christmas", template: "christmas" } },
  { key: "new_year", label: "Launch a New Year campaign", description: "Start the year with an offer to customers who agreed to marketing.", kind: "campaign", campaign: { objective: "festival", occasion: "new_year", template: "new_year" } },
  { key: "product_launch", label: "Promote new products", description: "Tell customers about something new, with a link to it.", kind: "campaign", campaign: { objective: "product_launch", template: "product_launch" } },
  {
    key: "reengage",
    label: "Re-engage previous customers",
    description: "A code for customers who ordered before but not in the last 90 days.",
    kind: "campaign",
    campaign: { objective: "reengage", template: "reengage", audience: { notOrderedForDays: 90, minOrders: 1 } },
  },
];

/** The quick start's five steps. */
export const WA_QUICK_START_STEPS = ["connect", "choose", "message", "audience", "review"] as const;
export type WaQuickStartStep = (typeof WA_QUICK_START_STEPS)[number];
export const WA_QUICK_START_LABEL: Record<WaQuickStartStep, string> = {
  connect: "Connect WhatsApp",
  choose: "Choose an automation",
  message: "Customize the message",
  audience: "Audience and timing",
  review: "Review and activate",
};

/** Whether a provider can take a recipe now: the QR way has no review, the Cloud API needs the template approved by Meta first. */
export const recipeNeedsApproval = (provider: WaProvider | null) => provider === "cloud_api";

// ---------------------------------------------------------------------------
// Website visitors
// ---------------------------------------------------------------------------

/**
 * What the visitor list may say about who a visitor is: bizinsights' pixel is anonymous by design
 * (a hashed browser id, no contact details), so a visitor is never matched to a customer or a
 * phone number. A customer is known only once they give their number at checkout (Shopify's
 * checkout events, under Abandoned carts) or write to the store.
 */
export const WA_VISITOR_IDENTITY_NOTE =
  "Visitors are anonymous: bizinsights' Shopify pixel records a random browser id, the pages and products seen, and how far the visit got, only when the shopper allowed analytics. It never learns who they are or their phone number, so a visitor can't be messaged. Shoppers who give their number at checkout appear under Abandoned carts.";

// ---------------------------------------------------------------------------
// The full inputs (the base schemas are @app/shared/whatsapp's)
// ---------------------------------------------------------------------------

/** A campaign as the merchant saves it: name, template, audience, and its objective, occasion, code, link and cost. */
export const waCampaignInputSchema = waCampaignSchema.extend(waCampaignExtrasSchema.shape);
export type WaCampaignInput = z.output<typeof waCampaignInputSchema>;

/** A template with what it is for (left out: unchanged on an edit, none on a new one). */
export const waTemplateInputSchema = waTemplateSchema.extend({ purpose: z.enum(WA_TEMPLATE_PURPOSES).nullable().optional() });
export type WaTemplateFullInput = z.output<typeof waTemplateInputSchema>;

/** The United States' own zones (America/* also covers Canada, Mexico and South America). */
const US_ZONE = /^(US\/|Pacific\/Honolulu$|America\/(New_York|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Adak|Boise|Detroit|Juneau|Sitka|Nome|Yakutat|Metlakatla|Menominee|Indiana\/|Kentucky\/|North_Dakota\/))/;

/**
 * The country a store's time zone says it is in, for the dates that differ by country (Mother's and
 * Father's Day); null when the zone doesn't say.
 */
export function countryFromTimeZone(tz: string | null | undefined): string | null {
  const z = tz ?? "";
  if (z.startsWith("Australia/")) return "AU";
  if (z === "Pacific/Auckland" || z === "Pacific/Chatham" || z === "NZ") return "NZ";
  if (z === "Europe/London" || z === "Europe/Belfast" || z === "GB") return "GB";
  if (z === "Europe/Dublin" || z === "Eire") return "IE";
  if (z === "Asia/Kolkata" || z === "Asia/Calcutta") return "IN";
  if (US_ZONE.test(z)) return "US";
  return null;
}
