import { describe, expect, it } from "vitest";
import { formatPhone } from "../src/messaging";
import { WA_STARTER_TEMPLATES, waNumberState, waTemplateIssues } from "../src/whatsapp";
import {
  campaignDisplay,
  countryFromTimeZone,
  customOccasionDay,
  easterSunday,
  isLinkPreviewAgent,
  occasionDate,
  occasionsBetween,
  returnOnSpend,
  storeLinkTarget,
  strongerAttribution,
  waCampaignExtrasSchema,
  waitLabel,
  waTemplateInputSchema,
  WA_MARKETING_STARTERS,
  WA_OCCASIONS,
  WA_OCCASION_INFO,
  WA_RECIPES,
  WA_STARTER_PURPOSE,
  WA_WAIT_PRESETS,
} from "../src/whatsappMarketing";

describe("festival dates", () => {
  it("computes Western Easter Sunday", () => {
    expect(easterSunday(2019)).toBe("2019-04-21");
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2038)).toBe("2038-04-25");
  });

  it("puts Mother's and Father's Day where the store's country has them", () => {
    expect(occasionDate("mothers_day", 2026, "US").date).toBe("2026-05-10");
    expect(occasionDate("mothers_day", 2026, "AU").date).toBe("2026-05-10");
    expect(occasionDate("mothers_day", 2026, "GB").date).toBe("2026-03-15"); // Mothering Sunday: 3 weeks before Easter
    expect(occasionDate("mothers_day", 2026, null).date).toBe("2026-05-10");
    expect(occasionDate("fathers_day", 2026, "US").date).toBe("2026-06-21");
    expect(occasionDate("fathers_day", 2026, "AU").date).toBe("2026-09-06");
    expect(occasionDate("fathers_day", 2026, "nz").date).toBe("2026-09-06");
  });

  it("finds Black Friday and Cyber Monday, also when Cyber Monday is in December", () => {
    expect(occasionDate("black_friday", 2026).date).toBe("2026-11-27");
    expect(occasionDate("cyber_monday", 2026).date).toBe("2026-11-30");
    expect(occasionDate("black_friday", 2025).date).toBe("2025-11-28");
    expect(occasionDate("cyber_monday", 2025).date).toBe("2025-12-01");
  });

  it("marks lunar festivals approximate, and knows no date for a year it hasn't checked", () => {
    expect(occasionDate("diwali", 2026)).toEqual({ date: "2026-11-08", approximate: true });
    expect(occasionDate("onam", 2026)).toEqual({ date: "2026-08-26", approximate: true });
    expect(occasionDate("onam", 2040)).toEqual({ date: null, approximate: true });
    expect(occasionDate("vishu", 2026)).toEqual({ date: "2026-04-14", approximate: true });
    expect(occasionDate("christmas", 2026)).toEqual({ date: "2026-12-25", approximate: false });
  });

  it("lists the occasions in a range in date order, with the day a campaign would go out", () => {
    const list = occasionsBetween("2026-12-01", "2027-01-31", "AU");
    expect(list.map((o) => o.key)).toEqual(["christmas", "new_year"]);
    expect(list[0]).toMatchObject({ date: "2026-12-25", year: 2026, suggestedSendDay: "2026-12-11" });
    expect(list[1]).toMatchObject({ date: "2027-01-01", year: 2027, suggestedSendDay: "2026-12-29" });
  });

  it("offers a lunar festival with no known date last, so the calendar can ask for it", () => {
    const list = occasionsBetween("2040-01-01", "2040-12-31");
    const onam = list.find((o) => o.key === "onam")!;
    expect(onam).toMatchObject({ date: null, suggestedSendDay: null, approximate: true });
    expect(list.at(-1)!.date).toBeNull();
    const dated = list.filter((o) => o.date).map((o) => o.date!);
    expect(dated).toEqual([...dated].sort());
  });

  it("repeats a yearly event, moving 29 February to the 28th in other years", () => {
    expect(customOccasionDay("2024-02-29", true, 2025)).toBe("2025-02-28");
    expect(customOccasionDay("2024-02-29", true, 2028)).toBe("2028-02-29");
    expect(customOccasionDay("2026-03-10", false, 2026)).toBe("2026-03-10");
    expect(customOccasionDay("2026-03-10", false, 2027)).toBeNull();
  });

  it("every festival's starter message is a valid marketing template", () => {
    for (const k of WA_OCCASIONS) {
      expect(waTemplateIssues({ body: WA_OCCASION_INFO[k].template.body, category: "marketing" }).filter((i) => i.level === "error"), k).toEqual([]);
    }
  });
});

describe("campaign status as shown", () => {
  it("reads a draft whose template is in Meta's review as waiting for approval", () => {
    expect(campaignDisplay({ status: "draft", cancelReason: null })).toBe("draft");
    expect(campaignDisplay({ status: "draft", cancelReason: null }, { templatePending: true })).toBe("pending_approval");
  });

  it("calls a campaign failed when its template became unusable or nothing at all went out", () => {
    expect(campaignDisplay({ status: "cancelled", cancelReason: "template_unavailable" })).toBe("failed");
    expect(campaignDisplay({ status: "cancelled", cancelReason: "merchant" })).toBe("cancelled");
    expect(campaignDisplay({ status: "completed", cancelReason: null }, { sent: 0, failed: 3 })).toBe("failed");
    expect(campaignDisplay({ status: "completed", cancelReason: null }, { sent: 2, failed: 1 })).toBe("completed");
    expect(campaignDisplay({ status: "completed", cancelReason: null })).toBe("completed");
  });

  it("passes the other statuses through, and an unknown one reads as a draft", () => {
    for (const s of ["scheduled", "sending", "paused"]) expect(campaignDisplay({ status: s, cancelReason: null })).toBe(s);
    expect(campaignDisplay({ status: "something_new", cancelReason: null })).toBe("draft");
  });
});

describe("campaign links", () => {
  const shop = "green-leaf.myshopify.com";
  it("keeps a link on the store, whatever host it was written with", () => {
    expect(storeLinkTarget(shop, "/products/tea?variant=1")).toBe("https://green-leaf.myshopify.com/products/tea?variant=1");
    expect(storeLinkTarget(shop, "https://greenleaf.com.au/collections/sale")).toBe("https://green-leaf.myshopify.com/collections/sale");
    expect(storeLinkTarget(shop, "https://evil.example/collections/sale")).toBe("https://green-leaf.myshopify.com/collections/sale");
  });

  it("refuses what could leave the store or isn't a link", () => {
    for (const bad of ["", "   ", null, undefined, "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "products/tea", "/a b", "mailto:x@example.com", "https://"]) {
      expect(storeLinkTarget(shop, bad), String(bad)).toBeNull();
    }
  });

  it("counts people, not link previews or scripts", () => {
    const people = [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    ];
    for (const ua of people) expect(isLinkPreviewAgent(ua), ua).toBe(false);
    const previews = ["WhatsApp/2.23.20.0 A", "facebookexternalhit/1.1", "Mozilla/5.0 (compatible; Googlebot/2.1)", "curl/8.4.0", "python-requests/2.31", "node-fetch/1.0", "", null, undefined];
    for (const ua of previews) expect(isLinkPreviewAgent(ua), String(ua)).toBe(true);
  });

  it("checks a campaign's code, link and cost", () => {
    expect(waCampaignExtrasSchema.parse({ discountCode: "", link: "" })).toMatchObject({ discountCode: null, link: null, objective: "sales", cost: null });
    expect(waCampaignExtrasSchema.parse({ discountCode: "XMAS-20" }).discountCode).toBe("XMAS-20");
    expect(waCampaignExtrasSchema.safeParse({ discountCode: "SAVE 10" }).success).toBe(false);
    expect(waCampaignExtrasSchema.safeParse({ cost: -1 }).success).toBe(false);
  });
});

describe("revenue credit", () => {
  it("ranks a discount code over a tracked link over 'after a message'", () => {
    expect(strongerAttribution("discount_code", "tracked_link")).toBe(true);
    expect(strongerAttribution("tracked_link", "after_message")).toBe(true);
    expect(strongerAttribution("after_message", "tracked_link")).toBe(false);
    expect(strongerAttribution("tracked_link", "tracked_link")).toBe(false);
    expect(strongerAttribution("after_message", null)).toBe(true);
  });

  it("gives a return on spend only when there was a cost", () => {
    expect(returnOnSpend(500, 100)).toBe(5);
    expect(returnOnSpend(500, 0)).toBeNull();
    expect(returnOnSpend(500, null)).toBeNull();
    expect(returnOnSpend(0, 50)).toBe(0);
  });
});

describe("the builder and the quick start", () => {
  it("says waits in words", () => {
    expect(waitLabel(0)).toBe("Right away");
    expect(waitLabel(1)).toBe("1 minute");
    expect(waitLabel(30)).toBe("30 minutes");
    expect(waitLabel(60)).toBe("1 hour");
    expect(waitLabel(90)).toBe("1 hour 30 minutes");
    expect(waitLabel(1500)).toBe("1 day 1 hour");
    expect(waitLabel(2880)).toBe("2 days");
    expect(WA_WAIT_PRESETS.map((w) => w.minutes)).toEqual([0, 30, 60, 360, 1440]);
  });

  it("builds every recipe from starter messages that exist", () => {
    const starters = new Set([...WA_STARTER_TEMPLATES.map((s) => s.key), ...WA_MARKETING_STARTERS.map((s) => s.key), ...WA_OCCASIONS]);
    for (const r of WA_RECIPES) {
      if (r.kind === "automation") {
        expect(r.stages?.length, r.key).toBeGreaterThan(0);
        for (const s of r.stages!) expect(starters.has(s.template), `${r.key}: ${s.template}`).toBe(true);
      } else {
        expect(starters.has(r.campaign!.template), `${r.key}: ${r.campaign!.template}`).toBe(true);
      }
    }
    for (const key of Object.keys(WA_STARTER_PURPOSE)) expect(starters.has(key), key).toBe(true);
  });

  it("the marketing starters say how to stop them", () => {
    for (const s of WA_MARKETING_STARTERS) {
      expect(waTemplateIssues({ body: s.body, category: s.category }).filter((i) => i.level === "error"), s.key).toEqual([]);
    }
  });

  it("leaves a template's purpose alone when an edit doesn't mention it", () => {
    const base = { name: "Hello", category: "marketing", body: "Hi. Reply STOP to unsubscribe." };
    expect(waTemplateInputSchema.parse(base).purpose).toBeUndefined();
    expect(waTemplateInputSchema.parse({ ...base, purpose: null }).purpose).toBeNull();
    expect(waTemplateInputSchema.parse({ ...base, purpose: "festival" }).purpose).toBe("festival");
    expect(waTemplateInputSchema.safeParse({ ...base, purpose: "nonsense" }).success).toBe(false);
  });
});

describe("the store's country from its time zone", () => {
  it("knows the countries whose dates differ, and doesn't guess the rest", () => {
    expect(countryFromTimeZone("Australia/Melbourne")).toBe("AU");
    expect(countryFromTimeZone("Pacific/Auckland")).toBe("NZ");
    expect(countryFromTimeZone("Europe/London")).toBe("GB");
    expect(countryFromTimeZone("Europe/Dublin")).toBe("IE");
    expect(countryFromTimeZone("Asia/Kolkata")).toBe("IN");
    expect(countryFromTimeZone("America/New_York")).toBe("US");
    expect(countryFromTimeZone("America/Indiana/Indianapolis")).toBe("US");
    expect(countryFromTimeZone("Pacific/Honolulu")).toBe("US");
    expect(countryFromTimeZone("America/Toronto")).toBeNull();
    expect(countryFromTimeZone("America/Sao_Paulo")).toBeNull();
    expect(countryFromTimeZone("Europe/Berlin")).toBeNull();
    expect(countryFromTimeZone(null)).toBeNull();
  });
});

describe("numbers on WhatsApp", () => {
  it("is on WhatsApp only once WhatsApp said so, and never guessed", () => {
    expect(waNumberState({ onWhatsappAt: null, notOnWhatsappAt: null })).toBe("unchecked");
    expect(waNumberState({ onWhatsappAt: "2026-12-07T00:00:00Z", notOnWhatsappAt: null })).toBe("on_whatsapp");
    expect(waNumberState({ onWhatsappAt: null, notOnWhatsappAt: new Date() })).toBe("not_on_whatsapp");
  });

  it("shows a whole number with its country code apart", () => {
    expect(formatPhone("+61412345678")).toBe("+61 412345678");
    expect(formatPhone("+447700900123")).toBe("+44 7700900123");
    expect(formatPhone("+15551234567")).toBe("+1 5551234567");
  });
});
