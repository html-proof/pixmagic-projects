import { describe, expect, it } from "vitest";
import { adReturnFigures, adReturnInsights, adReturnPeriods, analyzeAdReturns, statusOf, type AdReturnDay } from "../src/adReturns";

const day = (d: string, spend: number | null, extra: Partial<AdReturnDay> = {}): AdReturnDay => ({ day: d, spend, revenue: null, conversions: null, sales: null, netProfit: null, ...extra });
const fmt = {
  money: (n: number) => `$${n.toFixed(2)}`,
  pct: (n: number) => `${Math.round(n * 100)}%`,
  times: (n: number) => `${n.toFixed(2)}×`,
  period: (p: { key: string }) => p.key,
};

describe("adReturnFigures", () => {
  it("sets revenue only against the spend of the days that carried it", () => {
    const f = adReturnFigures([day("2026-01-01", 100, { revenue: 300, conversions: 3 }), day("2026-01-02", 50), day("2026-01-03", null)]);
    expect(f.spend).toBe(150);
    expect(f.revenue).toBe(300);
    expect(f.revenueSpend).toBe(100);
    expect(f.roas).toBe(3);
    expect(f.contribution).toBe(200);
    expect(f.contributionMargin).toBeCloseTo(0.6667, 4);
    expect(f.costPerConversion).toBe(33.33);
    expect(f.reportedDays).toBe(2);
    expect(f.activeDays).toBe(2);
    expect(f.days).toBe(3);
  });

  it("gives no revenue, ROAS or contribution when no day carried revenue (never the store's sales)", () => {
    const f = adReturnFigures([day("2026-01-01", 100, { sales: 1000 }), day("2026-01-02", 100, { sales: 500 })]);
    expect(f.revenue).toBeNull();
    expect(f.roas).toBeNull();
    expect(f.contribution).toBeNull();
    expect(statusOf(f)).toBe("unknown");
    // Blended: the store's whole sales per unit of spend.
    expect(f.sales).toBe(1500);
    expect(f.salesPerSpend).toBe(7.5);
    expect(f.spendShareOfSales).toBeCloseTo(0.1333, 4);
  });

  it("adds cents exactly and leaves net profit unknown when a day's is", () => {
    const f = adReturnFigures([day("2026-01-01", 0.1, { netProfit: 10 }), day("2026-01-02", 0.2, { netProfit: null })]);
    expect(f.spend).toBe(0.3);
    expect(f.netProfit).toBeNull();
    expect(adReturnFigures([day("2026-01-01", 0.1, { netProfit: 10.1 }), day("2026-01-02", 0.2, { netProfit: -0.2 })]).netProfit).toBe(9.9);
  });

  it("counts a reported day of 0 spend as reported but not active", () => {
    const f = adReturnFigures([day("2026-01-01", 0), day("2026-01-02", 20)]);
    expect(f.reportedDays).toBe(2);
    expect(f.activeDays).toBe(1);
  });
});

describe("adReturnPeriods", () => {
  it("cuts years at the range's ends", () => {
    expect(adReturnPeriods({ from: "2025-11-15", to: "2026-02-10" }, "year")).toEqual([
      { key: "2025", from: "2025-11-15", to: "2025-12-31" },
      { key: "2026", from: "2026-01-01", to: "2026-02-10" },
    ]);
  });
  it("gives months and weeks as the dashboard does", () => {
    expect(adReturnPeriods({ from: "2026-01-30", to: "2026-02-02" }, "month").map((p) => p.key)).toEqual(["2026-01", "2026-02"]);
    expect(adReturnPeriods({ from: "2026-01-30", to: "2026-02-02" }, "week")).toHaveLength(2);
  });
});

describe("analyzeAdReturns", () => {
  const range = { from: "2026-01-01", to: "2026-03-31" };
  // January: spend 10/day, revenue 30/day. February: spend 20/day, revenue 10/day. March: not reported.
  const days: AdReturnDay[] = [];
  for (let i = 1; i <= 31; i++) days.push(day(`2026-01-${String(i).padStart(2, "0")}`, 10, { revenue: 30 }));
  for (let i = 1; i <= 28; i++) days.push(day(`2026-02-${String(i).padStart(2, "0")}`, 20, { revenue: 10 }));
  const a = analyzeAdReturns(days, range, "month");

  it("never takes a day no source reports as a day without spend", () => {
    expect(a.coverage).toMatchObject({ from: "2026-01-01", to: "2026-02-28", reportedDays: 59, days: 90, complete: false });
    expect(a.total.spend).toBe(310 + 560);
    expect(a.averages.perReportedDay).toBe(14.75);
    expect(a.averages.months).toBe(2);
    expect(a.averages.perMonth).toBe(435);
    const march = a.months.find((m) => m.key === "2026-03")!;
    expect(march.reportedDays).toBe(0);
    expect(march.status).toBe("unknown");
  });

  it("ranks the months by contribution", () => {
    expect(a.basis).toBe("contribution");
    expect(a.bestMonth?.key).toBe("2026-01");
    expect(a.bestMonth?.contribution).toBe(620);
    expect(a.worstMonth?.key).toBe("2026-02");
    expect(a.worstMonth?.status).toBe("loss");
    expect(a.positiveDays).toBe(31);
    expect(a.negativeDays).toBe(28);
  });

  it("compares the latest reported period with the one before", () => {
    expect(a.change).toEqual({ key: "2026-02", previousKey: "2026-01", spend: 0.8065, revenue: -0.6989 });
  });

  it("compares each day with the day before and the same weekday", () => {
    const feb1 = a.daily.find((d) => d.key === "2026-02-01")!;
    expect(feb1.vsPreviousDay).toBe(1);
    expect(feb1.vsSameWeekday).toBe(1);
    expect(a.daily.find((d) => d.key === "2026-01-01")!.vsPreviousDay).toBeNull();
  });

  it("finds spikes only among days with spend", () => {
    const spiky = [...days.slice(0, 20), day("2026-01-21", 500)];
    const s = analyzeAdReturns(spiky, range, "day");
    expect(s.spikes.map((x) => x.day)).toEqual(["2026-01-21"]);
  });

  it("falls back to sales per ad spend when no month has revenue", () => {
    const blended = analyzeAdReturns(
      [day("2026-01-05", 100, { sales: 1000 }), day("2026-02-05", 100, { sales: 200 })],
      range,
      "month",
    );
    expect(blended.basis).toBe("sales_per_spend");
    expect(blended.bestMonth?.key).toBe("2026-01");
    expect(blended.worstMonth?.key).toBe("2026-02");
  });

  it("splits weekdays from weekends", () => {
    // 2026-01-03 is a Saturday.
    const w = analyzeAdReturns([day("2026-01-02", 10), day("2026-01-03", 40), day("2026-01-04", 20)], { from: "2026-01-01", to: "2026-01-07" }, "day");
    expect(w.weekpart.weekday.averageSpend).toBe(10);
    expect(w.weekpart.weekend.averageSpend).toBe(30);
    expect(w.weekdays[6]).toMatchObject({ name: "Saturday", averageSpend: 40, reportedDays: 1 });
  });

  it("counts estimated days", () => {
    const e = analyzeAdReturns([day("2026-01-01", 10, { estimated: true }), day("2026-01-02", 10)], { from: "2026-01-01", to: "2026-01-02" }, "day");
    expect(e.coverage.estimatedDays).toBe(1);
    expect(e.coverage.complete).toBe(true);
  });
});

describe("adReturnInsights", () => {
  it("words attributed results as the ads' and gaps as gaps", () => {
    const days: AdReturnDay[] = [day("2026-01-01", 100, { revenue: 50 }), day("2026-01-02", 100, { revenue: 400 })];
    const text = adReturnInsights(analyzeAdReturns(days, { from: "2026-01-01", to: "2026-01-03" }, "day"), fmt).map((i) => i.text);
    expect(text[0]).toBe("You spent $200.00 on advertising over the 2 reported days in these dates.");
    expect(text).toContain("After their cost, your ads brought in $250.00, before your other business costs.");
    expect(text).toContain("Your ads cost more than the sales credited to them on 1 day.");
    expect(text.at(-1)).toMatch(/^Only 2 of the 3 days/);
  });

  it("never calls the store's sales the ads' without attribution", () => {
    const text = adReturnInsights(analyzeAdReturns([day("2026-01-01", 100, { sales: 900 })], { from: "2026-01-01", to: "2026-01-01" }, "day"), fmt).map((i) => i.text);
    expect(text.some((t) => t.includes("not only what the ads brought"))).toBe(true);
    expect(text.some((t) => t.startsWith("Your ads are credited"))).toBe(false);
  });

  it("says nothing without a reported day", () => {
    expect(adReturnInsights(analyzeAdReturns([], { from: "2026-01-01", to: "2026-01-05" }, "day"), fmt)).toEqual([]);
  });
});
