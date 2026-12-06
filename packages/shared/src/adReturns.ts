import { addDays, daysBetweenInclusive, eachDay, periodsOf, type DateRange } from "./dates";

/**
 * "Ad spend and returns" (docs/kpis.md "Advertising analytics"): the dashboard's view of what the store
 * spent on ads and what came back, whatever the spend came from. Every source maps into the same days
 * (`AdReturnDay`): a connected Meta Ads or Google Ads account's stored days, and advertising costs
 * imported from CSV files (core's adCostImports.ts, which already leaves out the days a connected
 * account reports, so no spend is counted twice). AdSense earnings are money the other way and are
 * never among them.
 *
 * Pure: the same days give the same answer. Nothing is estimated beyond what is said:
 *  - a day no source reports is "not reported", never a day of 0 spend; averages per day are over the
 *    days reported (calendar) or the days with spend (active), never over 365;
 *  - a day whose spend came from a row covering several days (a monthly or yearly total, spread evenly)
 *    is an estimate, and is counted and said so (`estimatedDays`);
 *  - attributed revenue (the platforms' conversion value) is only set against the spend of the days
 *    that carried it: ROAS = revenue ÷ that spend, contribution = revenue − that spend, margin =
 *    contribution ÷ revenue. The store's whole sales are never treated as attributed: set against the
 *    spend they are "sales per ad spend" (blended, MER), and said so;
 *  - net profit is the profit and loss's (every known cost, ad spend included), not the ads' contribution.
 */

export const AD_RETURN_GRAINS = ["day", "week", "month", "year"] as const;
export type AdReturnGrain = (typeof AD_RETURN_GRAINS)[number];

/** One day as every source together reports it, in the store's currency. */
export interface AdReturnDay {
  day: string;
  /** Ad spend; null: no source reports the day (not the same as 0). */
  spend: number | null;
  /** The platforms' attributed revenue (conversion value); null: no source of the day carried it. */
  revenue: number | null;
  /** The platforms' conversions (purchases); null: no source of the day carried them. */
  conversions: number | null;
  /** Part of the day's spend came from a row covering several days, spread evenly: an estimate. */
  estimated?: boolean;
  /** The store's net sales (Shopify); null: not known (before its imported orders, or not shown). */
  sales: number | null;
  /** Net profit after every known cost (the profit and loss); null: not known. */
  netProfit: number | null;
}

/** Sums of some days, and what they come to. Every rate is null when its denominator is 0 or unknown. */
export interface AdReturnFigures {
  spend: number;
  /** Attributed revenue (null: no day carried it) and the spend of the days that did. */
  revenue: number | null;
  revenueSpend: number;
  conversions: number | null;
  /** Spend of the days that carried conversions. */
  conversionSpend: number;
  /** ROAS = revenue ÷ revenueSpend. */
  roas: number | null;
  /** revenue − revenueSpend: before every other cost. */
  contribution: number | null;
  /** contribution ÷ revenue (a fraction). */
  contributionMargin: number | null;
  /** conversionSpend ÷ conversions. */
  costPerConversion: number | null;
  /** The store's net sales on the days both its sales and the spend are known, and that spend. */
  sales: number | null;
  salesSpend: number;
  /** sales ÷ salesSpend: every sale, whatever brought it, per unit of spend (blended, MER). */
  salesPerSpend: number | null;
  /** salesSpend ÷ sales (a fraction): ad spend as a share of sales. */
  spendShareOfSales: number | null;
  /** Net profit after every known cost; null when a day's isn't known. */
  netProfit: number | null;
  /** Days reported (by any source), with spend, and in all. */
  reportedDays: number;
  activeDays: number;
  days: number;
}

/** Whether some days made or lost money on the ads, by their contribution (null: no revenue known). */
export type AdReturnStatus = "profit" | "loss" | "even" | "unknown";

export interface AdReturnPeriod extends AdReturnFigures {
  key: string;
  from: string;
  to: string;
  status: AdReturnStatus;
}

export interface AdReturnDayView extends AdReturnPeriod {
  /** Spend against the day before (a fraction); null when either isn't known or the day before was 0. */
  vsPreviousDay: number | null;
  /** Spend against the average of the same weekday in the 4 weeks before (those reported); null without one. */
  vsSameWeekday: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const ratio = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : r4(a / b));
const change = (now: number | null, before: number | null) => (now === null || before === null || before === 0 ? null : r4((now - before) / before));

/** The sums of `days` (cents throughout, so the totals are exact). */
export function adReturnFigures(days: readonly AdReturnDay[]): AdReturnFigures {
  let spend = 0, revenue = 0, revenueSpend = 0, conversions = 0, conversionSpend = 0, sales = 0, salesSpend = 0, profit = 0;
  let hasRevenue = false, hasConversions = false, hasSales = false, profitKnown = days.length > 0;
  let reported = 0, active = 0;
  for (const d of days) {
    if (d.netProfit === null) profitKnown = false;
    else profit += Math.round(d.netProfit * 100);
    if (d.spend === null) continue;
    const s = Math.round(d.spend * 100);
    reported += 1;
    if (s > 0) active += 1;
    spend += s;
    if (d.revenue !== null) {
      hasRevenue = true;
      revenue += Math.round(d.revenue * 100);
      revenueSpend += s;
    }
    if (d.conversions !== null) {
      hasConversions = true;
      conversions += Math.round(d.conversions * 100);
      conversionSpend += s;
    }
    if (d.sales !== null) {
      hasSales = true;
      sales += Math.round(d.sales * 100);
      salesSpend += s;
    }
  }
  const rev = hasRevenue ? revenue / 100 : null;
  const contribution = rev === null ? null : r2(rev - revenueSpend / 100);
  const conv = hasConversions ? conversions / 100 : null;
  const sal = hasSales ? sales / 100 : null;
  return {
    spend: spend / 100,
    revenue: rev,
    revenueSpend: revenueSpend / 100,
    conversions: conv,
    conversionSpend: conversionSpend / 100,
    roas: ratio(rev, revenueSpend / 100),
    contribution,
    contributionMargin: ratio(contribution, rev),
    costPerConversion: conv === null || conv === 0 ? null : r2(conversionSpend / 100 / conv),
    sales: sal,
    salesSpend: salesSpend / 100,
    salesPerSpend: ratio(sal, salesSpend / 100),
    spendShareOfSales: ratio(salesSpend / 100, sal),
    netProfit: profitKnown ? profit / 100 : null,
    reportedDays: reported,
    activeDays: active,
    days: days.length,
  };
}

export function statusOf(f: Pick<AdReturnFigures, "contribution" | "revenueSpend">): AdReturnStatus {
  if (f.contribution === null || f.revenueSpend === 0) return "unknown";
  const cents = Math.round(f.contribution * 100);
  return cents > 0 ? "profit" : cents < 0 ? "loss" : "even";
}

/** The periods of `range` at `grain` (a year: its calendar year, inside the range), each with its first and last day. */
export function adReturnPeriods(range: DateRange, grain: AdReturnGrain): Array<{ key: string; from: string; to: string }> {
  if (grain !== "year") return periodsOf(range, grain);
  const out: Array<{ key: string; from: string; to: string }> = [];
  for (let y = Number(range.from.slice(0, 4)); y <= Number(range.to.slice(0, 4)); y++) {
    const from = `${y}-01-01` < range.from ? range.from : `${y}-01-01`;
    const to = `${y}-12-31` > range.to ? range.to : `${y}-12-31`;
    out.push({ key: String(y), from, to });
  }
  return out;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

export interface AdReturnWeekday {
  weekday: number;
  name: (typeof WEEKDAYS)[number];
  /** Average spend and revenue per reported day of this weekday. */
  averageSpend: number | null;
  averageRevenue: number | null;
  roas: number | null;
  reportedDays: number;
}

/** What was spent and won on the days of a period, as a pattern: the days that stand out. */
export interface AdReturnHighlight {
  day: string;
  spend: number;
  revenue: number | null;
  contribution: number | null;
}

export interface AdReturnAnalysis {
  range: DateRange;
  grain: AdReturnGrain;
  /** Which days any source reports, the first and last of them, and the days spread from multi-day totals. */
  coverage: { from: string | null; to: string | null; reportedDays: number; days: number; complete: boolean; estimatedDays: number };
  total: AdReturnFigures & { status: AdReturnStatus };
  averages: {
    /** Spend ÷ reported days (every calendar day a source reports, 0 included). */
    perReportedDay: number | null;
    /** Spend ÷ days with spend. */
    perActiveDay: number | null;
    /** Spend ÷ months with a reported day (a month partly reported counts as one). */
    perMonth: number | null;
    /** Attributed revenue per reported day and per month (null without revenue). */
    revenuePerDay: number | null;
    revenuePerMonth: number | null;
    /** The months the per-month averages are over. */
    months: number;
  };
  /** The periods at `grain`, oldest first; months, always, for the chart and the best and worst. */
  periods: AdReturnPeriod[];
  months: AdReturnPeriod[];
  /** Every day, oldest first, for the drill-down. */
  daily: AdReturnDayView[];
  /**
   * The best and worst month with spend: by contribution when revenue is known, else by sales per ad
   * spend (`basis` says which); null with fewer than two such months.
   */
  bestMonth: AdReturnPeriod | null;
  worstMonth: AdReturnPeriod | null;
  basis: "contribution" | "sales_per_spend" | null;
  weekdays: AdReturnWeekday[];
  /** Average spend per reported weekday (Mon–Fri) and weekend day, and their ROAS. */
  weekpart: { weekday: { averageSpend: number | null; roas: number | null }; weekend: { averageSpend: number | null; roas: number | null } };
  /** Days of spend well above the usual (over the mean plus twice the spread), biggest first, at most 5. */
  spikes: AdReturnHighlight[];
  /** Days with revenue known and spend: those that made more than they cost, and less. */
  positiveDays: number;
  negativeDays: number;
  /** The last whole period at `grain` against the one before (fractions; null when not known). */
  change: { key: string; previousKey: string; spend: number | null; revenue: number | null } | null;
}

/**
 * Works out the analysis of `days` (every day of `range`, oldest first; days missing from the array
 * are not reported) at `grain`.
 */
export function analyzeAdReturns(days: readonly AdReturnDay[], range: DateRange, grain: AdReturnGrain): AdReturnAnalysis {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const all: AdReturnDay[] = eachDay(range.from, range.to).map((day) => byDay.get(day) ?? { day, spend: null, revenue: null, conversions: null, sales: null, netProfit: null });
  const within = (from: string, to: string) => all.filter((d) => d.day >= from && d.day <= to);
  const period = (p: { key: string; from: string; to: string }): AdReturnPeriod => {
    const f = adReturnFigures(within(p.from, p.to));
    return { key: p.key, from: p.from, to: p.to, ...f, status: statusOf(f) };
  };
  const total = adReturnFigures(all);
  const reported = all.filter((d) => d.spend !== null);
  const months = adReturnPeriods(range, "month").map(period);
  const reportedMonths = months.filter((m) => m.reportedDays > 0);
  const periods = grain === "month" ? months : adReturnPeriods(range, grain).map(period);

  // The drill-down's days, each against the day before and the same weekday of the 4 weeks before.
  const daily: AdReturnDayView[] = all.map((d) => {
    const f = adReturnFigures([d]);
    const before = byDay.get(addDays(d.day, -1))?.spend ?? null;
    const same = [1, 2, 3, 4].map((w) => byDay.get(addDays(d.day, -7 * w))?.spend ?? null).filter((s): s is number => s !== null);
    const sameAvg = same.length ? same.reduce((a, s) => a + s, 0) / same.length : null;
    return { key: d.day, from: d.day, to: d.day, ...f, status: statusOf(f), vsPreviousDay: change(d.spend, before), vsSameWeekday: change(d.spend, sameAvg) };
  });

  // Best and worst month: by what the ads made back where known, else by the store's sales per unit of spend.
  const spent = months.filter((m) => m.spend > 0);
  const withRevenue = spent.filter((m) => m.contribution !== null);
  const withSales = spent.filter((m) => m.salesPerSpend !== null);
  let basis: AdReturnAnalysis["basis"] = null;
  let ranked: AdReturnPeriod[] = [];
  if (withRevenue.length >= 2) {
    basis = "contribution";
    ranked = [...withRevenue].sort((a, b) => b.contribution! - a.contribution! || (b.roas ?? 0) - (a.roas ?? 0));
  } else if (withSales.length >= 2) {
    basis = "sales_per_spend";
    ranked = [...withSales].sort((a, b) => b.salesPerSpend! - a.salesPerSpend!);
  }

  const weekdays: AdReturnWeekday[] = WEEKDAYS.map((name, weekday) => {
    const f = adReturnFigures(reported.filter((d) => weekdayOf(d.day) === weekday));
    return {
      weekday,
      name,
      averageSpend: f.reportedDays ? r2(f.spend / f.reportedDays) : null,
      averageRevenue: f.revenue !== null && f.reportedDays ? r2(f.revenue / f.reportedDays) : null,
      roas: f.roas,
      reportedDays: f.reportedDays,
    };
  });
  const part = (weekend: boolean) => {
    const f = adReturnFigures(reported.filter((d) => [0, 6].includes(weekdayOf(d.day)) === weekend));
    return { averageSpend: f.reportedDays ? r2(f.spend / f.reportedDays) : null, roas: f.roas };
  };

  // Spikes: spend over the mean plus twice the standard deviation of the days with spend.
  const active = reported.filter((d) => d.spend! > 0);
  const mean = active.length ? active.reduce((a, d) => a + d.spend!, 0) / active.length : 0;
  const sd = active.length ? Math.sqrt(active.reduce((a, d) => a + (d.spend! - mean) ** 2, 0) / active.length) : 0;
  const spikes = active.length >= 7 && sd > 0
    ? active
        .filter((d) => d.spend! > mean + 2 * sd)
        .sort((a, b) => b.spend! - a.spend!)
        .slice(0, 5)
        .map((d) => ({ day: d.day, spend: d.spend!, revenue: d.revenue, contribution: d.revenue === null ? null : r2(d.revenue - d.spend!) }))
    : [];

  let positiveDays = 0;
  let negativeDays = 0;
  for (const d of active) {
    if (d.revenue === null) continue;
    const c = Math.round((d.revenue - d.spend!) * 100);
    if (c > 0) positiveDays += 1;
    else if (c < 0) negativeDays += 1;
  }

  // The last two periods with a reported day, the latest against the one before it.
  const withData = periods.filter((p) => p.reportedDays > 0);
  const last = withData.at(-1);
  const prev = withData.at(-2);
  const sameRevenueBasis = last && prev && last.revenue !== null && prev.revenue !== null;

  const reportedDays = reported.length;
  return {
    range,
    grain,
    coverage: {
      from: reported[0]?.day ?? null,
      to: reported.at(-1)?.day ?? null,
      reportedDays,
      days: daysBetweenInclusive(range.from, range.to),
      complete: reportedDays === all.length,
      estimatedDays: reported.filter((d) => d.estimated).length,
    },
    total: { ...total, status: statusOf(total) },
    averages: {
      perReportedDay: reportedDays ? r2(total.spend / reportedDays) : null,
      perActiveDay: total.activeDays ? r2(total.spend / total.activeDays) : null,
      perMonth: reportedMonths.length ? r2(total.spend / reportedMonths.length) : null,
      revenuePerDay: total.revenue !== null && reportedDays ? r2(total.revenue / reportedDays) : null,
      revenuePerMonth: total.revenue !== null && reportedMonths.length ? r2(total.revenue / reportedMonths.length) : null,
      months: reportedMonths.length,
    },
    periods,
    months,
    daily,
    bestMonth: ranked[0] ?? null,
    worstMonth: ranked.length >= 2 ? ranked.at(-1)! : null,
    basis,
    weekdays,
    weekpart: { weekday: part(false), weekend: part(true) },
    spikes,
    positiveDays,
    negativeDays,
    change: last && prev ? { key: last.key, previousKey: prev.key, spend: change(last.spend, prev.spend), revenue: sameRevenueBasis ? change(last.revenue, prev.revenue) : null } : null,
  };
}

export type AdReturnInsightTone = "good" | "bad" | "warn" | "info";
export interface AdReturnInsight {
  id: string;
  tone: AdReturnInsightTone;
  text: string;
}

export interface AdReturnFormat {
  money: (n: number) => string;
  /** A fraction as a percentage, unsigned: 0.18 → "18%". */
  pct: (n: number) => string;
  /** A ratio: 4.32 → "4.32×". */
  times: (n: number) => string;
  /** A period's name: "October 2026", "the week of 2 Nov", "12 Nov 2026". */
  period: (p: { key: string; from: string; to: string }, grain: AdReturnGrain) => string;
}

const GRAIN_WORD: Record<AdReturnGrain, string> = { day: "day", week: "week", month: "month", year: "year" };

/**
 * The analysis in plain sentences, from its own figures only: a figure not known leaves its sentence
 * out. With no attributed revenue the comparison is worded as the store's sales against the spend
 * (blended), never as what the ads brought.
 */
export function adReturnInsights(a: AdReturnAnalysis, f: AdReturnFormat): AdReturnInsight[] {
  const out: AdReturnInsight[] = [];
  const t = a.total;
  if (!a.coverage.reportedDays) return out;
  out.push({ id: "spent", tone: "info", text: `You spent ${f.money(t.spend)} on advertising over the ${a.coverage.reportedDays} reported day${a.coverage.reportedDays === 1 ? "" : "s"} in these dates.` });
  if (t.revenue !== null) {
    out.push({ id: "revenue", tone: "info", text: `Your ads are credited with ${f.money(t.revenue)} in sales by the ad platforms.` });
    if (t.contribution !== null) {
      const c = t.contribution;
      out.push({
        id: "contribution",
        tone: c > 0 ? "good" : c < 0 ? "bad" : "info",
        text: c >= 0
          ? `After their cost, your ads brought in ${f.money(c)}, before your other business costs.`
          : `Your ads cost ${f.money(-c)} more than the sales credited to them, before your other business costs.`,
      });
    }
  } else if (t.salesPerSpend !== null) {
    out.push({ id: "blended", tone: "info", text: `The files and accounts carry no sales credited to the ads, so this is your whole store: ${f.money(t.sales!)} in sales against ${f.money(t.salesSpend)} of ad spend, ${f.times(t.salesPerSpend)} (not only what the ads brought).` });
  }
  if (a.averages.perReportedDay !== null) out.push({ id: "daily", tone: "info", text: `Your average daily advertising cost was ${f.money(a.averages.perReportedDay)}${a.averages.perActiveDay !== null && a.averages.perActiveDay !== a.averages.perReportedDay ? ` (${f.money(a.averages.perActiveDay)} on the days the ads ran)` : ""}.` });
  if (a.change && a.change.spend !== null) {
    const s = a.change.spend;
    const word = GRAIN_WORD[a.grain];
    const rev = a.change.revenue;
    out.push({
      id: "change",
      tone: rev !== null && rev < s ? "warn" : "info",
      text: `You spent ${f.pct(Math.abs(s))} ${s >= 0 ? "more" : "less"} on advertising in the latest ${word} than the ${word} before${rev !== null ? `, while credited sales ${rev >= 0 ? "rose" : "fell"} ${f.pct(Math.abs(rev))}` : ""}.`,
    });
  }
  const top = [...a.months].filter((m) => m.spend > 0).sort((x, y) => y.spend - x.spend)[0];
  if (top && a.months.filter((m) => m.spend > 0).length >= 2) out.push({ id: "top_month", tone: "info", text: `Your highest-spending month was ${f.period(top, "month")} (${f.money(top.spend)}).` });
  if (a.bestMonth && a.worstMonth && a.basis === "contribution") {
    out.push({ id: "best_month", tone: "good", text: `Your ads did best in ${f.period(a.bestMonth, "month")}${a.bestMonth.roas !== null ? `, at ${f.times(a.bestMonth.roas)} return on spend` : ""}.` });
    out.push({ id: "worst_month", tone: a.worstMonth.status === "loss" ? "bad" : "warn", text: `Your weakest month was ${f.period(a.worstMonth, "month")}${a.worstMonth.roas !== null ? `, at ${f.times(a.worstMonth.roas)}` : ""}.` });
  }
  if (a.positiveDays + a.negativeDays > 0) {
    if (a.negativeDays) out.push({ id: "negative_days", tone: "bad", text: `Your ads cost more than the sales credited to them on ${a.negativeDays} day${a.negativeDays === 1 ? "" : "s"}.` });
    if (a.positiveDays) out.push({ id: "positive_days", tone: "good", text: `They brought in more than they cost on ${a.positiveDays} day${a.positiveDays === 1 ? "" : "s"}.` });
  }
  const wd = a.weekpart.weekday.averageSpend;
  const we = a.weekpart.weekend.averageSpend;
  if (wd !== null && we !== null && wd > 0 && Math.abs(we - wd) / wd >= 0.2) out.push({ id: "weekend", tone: "info", text: `You spend ${f.pct(Math.abs(we - wd) / wd)} ${we > wd ? "more" : "less"} a day on weekends (${f.money(we)}) than on weekdays (${f.money(wd)}).` });
  if (a.spikes[0]) out.push({ id: "spike", tone: "warn", text: `Spend jumped to ${f.money(a.spikes[0].spend)} on ${f.period({ key: a.spikes[0].day, from: a.spikes[0].day, to: a.spikes[0].day }, "day")}, well above a usual day.` });
  if (a.coverage.estimatedDays) out.push({ id: "estimated", tone: "warn", text: `${a.coverage.estimatedDays} day${a.coverage.estimatedDays === 1 ? "'s" : "s'"} spend came from monthly or longer totals, spread evenly: those days are estimates.` });
  if (!a.coverage.complete) out.push({ id: "coverage", tone: "warn", text: `Only ${a.coverage.reportedDays} of the ${a.coverage.days} days have advertising figures: the others aren't counted as days without spend.` });
  return out;
}
