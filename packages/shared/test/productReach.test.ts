import { describe, expect, it } from "vitest";
import { arrivalTraffic, PRODUCT_LISTED, productStepsOf } from "../src/funnel";
import { reachChannel, reachInsights, reachLeaders, reachTrend, type LeaderInput, type ReachInsightInput } from "../src/productReach";

describe("product list impressions", () => {
  it("puts a list's products down as listed, by handle", () => {
    expect(productStepsOf("product_list_viewed", "/collections/summer", ["Linen-Tee", "mug", "mug"])).toEqual([
      { handle: "linen-tee", steps: PRODUCT_LISTED },
      { handle: "mug", steps: PRODUCT_LISTED },
    ]);
    expect(productStepsOf("product_list_viewed", "/search", [])).toEqual([]);
  });
});

describe("channels", () => {
  it("tells ads from unpaid visits and groups the rest", () => {
    expect(reachChannel("facebook", "paid")).toBe("meta_ads");
    expect(reachChannel("instagram", "paid")).toBe("meta_ads");
    expect(reachChannel("google", "paid")).toBe("google_ads");
    expect(reachChannel("tiktok", "paid")).toBe("other_ads");
    expect(reachChannel("google", "unpaid")).toBe("google");
    // Before the medium was recorded: the source alone.
    expect(reachChannel("facebook", null)).toBe("facebook");
    expect(reachChannel("pinterest", "unpaid")).toBe("social");
    expect(reachChannel("other", "referral")).toBe("referral");
    expect(reachChannel(null, null)).toBe("unknown");
  });

  it("reads a pixel arrival's medium with its source", () => {
    expect(arrivalTraffic({ ref: "www.google.com", click: ["gclid"] }, "/")).toMatchObject({ source: "google", medium: "paid" });
    expect(arrivalTraffic({ ref: "www.google.com" }, "/")).toMatchObject({ source: "google", medium: "unpaid" });
    expect(arrivalTraffic({ utmSource: "facebook", utmMedium: "cpc" }, "/products/tee")).toMatchObject({ source: "facebook", medium: "paid" });
    expect(arrivalTraffic({}, "/")).toMatchObject({ source: "direct", medium: "direct" });
    expect(arrivalTraffic({ ref: "paypal.com" }, "/checkouts/cn/x/thank-you")).toBeNull();
  });
});

describe("trend within the dates", () => {
  it("reads rising and falling only beyond chance, with enough days and visits", () => {
    expect(reachTrend([1, 1, 1, 9, 9, 9])).toBe("rising");
    expect(reachTrend([9, 9, 9, 1, 1, 1])).toBe("falling");
    expect(reachTrend([5, 6, 5, 5, 6, 5])).toBe("steady");
    // Too few days, too few visits, a day not recorded.
    expect(reachTrend([1, 20, 30])).toBeNull();
    expect(reachTrend([0, 0, 1, 2, 3, 4])).toBeNull();
    expect(reachTrend([null, 1, 1, 9, 9, 9])).toBeNull();
    // An odd number of days leaves the middle one out.
    expect(reachTrend([2, 2, 2, 100, 2, 2, 2])).toBeNull();
  });
});

const row = (handle: string, o: Partial<ReachInsightInput> = {}): ReachInsightInput => ({ handle, title: handle, listed: null, listedThenViewed: null, viewed: 0, added: 0, purchased: null, trend: null, ...o });

describe("insights", () => {
  it("says what stands out against the store's other products", () => {
    const rows = [
      row("tee", { viewed: 200, added: 4, purchased: 2 }),
      row("mug", { viewed: 200, added: 60, purchased: 40 }),
      row("cap", { viewed: 200, added: 60, purchased: 5 }),
      row("bag", { viewed: 50, added: 10, trend: "rising", purchased: 5 }),
      row("hat", { viewed: 40, added: 10, purchased: 4, revenue: 1000, paidRevenue: 800, orders: 8 }),
      row("sock", { viewed: 40, added: 10, purchased: 4, revenue: 500, paidRevenue: 0, orders: 6 }),
    ];
    const kinds = reachInsights(rows).map((i) => `${i.kind}:${i.handle}`);
    expect(kinds).toContain("looked_not_added:tee");
    expect(kinds).toContain("added_not_bought:cap");
    expect(kinds).toContain("rising:bag");
    expect(kinds).toContain("paid_sales:hat");
    expect(kinds).toContain("organic_sales:sock");
    expect(kinds).not.toContain("looked_not_added:mug");
    // Problems first.
    expect(kinds[0]).toBe("looked_not_added:tee");
  });

  it("says nothing of carts when tracked purchases aren't recorded, or of small numbers", () => {
    expect(reachInsights([row("tee", { viewed: 5, added: 12, purchased: null }), row("mug", { viewed: 3, added: 0 })])).toEqual([]);
  });
});

describe("leaders", () => {
  const l = (handle: string, o: Partial<LeaderInput>): LeaderInput => ({ handle, reach: 0, viewed: 0, added: 0, purchased: null, abandoned: null, conversion: null, trend: null, ...o });
  it("ranks rates only for products with enough views", () => {
    const rows = [l("a", { reach: 5, viewed: 1, conversion: 1, purchased: 1 }), l("b", { reach: 50, viewed: 40, conversion: 0.1, purchased: 4 }), l("c", { reach: 80, viewed: 60, conversion: 0, purchased: 0, revenue: 0, orders: 0 })];
    const out = reachLeaders(rows);
    expect(out.reach.map((r) => r.handle)).toEqual(["c", "b", "a"]);
    expect(out.conversion.map((r) => r.handle)).toEqual(["b"]);
    expect(out.looked_not_bought.map((r) => r.handle)).toEqual(["c"]);
    expect(out.revenue).toEqual([]);
  });
});
