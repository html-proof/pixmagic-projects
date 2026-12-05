import { describe, expect, it } from "vitest";
import {
  adImportInput,
  categoryLabel,
  categorySection,
  detectDateFormat,
  detectMapping,
  expenseTotals,
  findHeaderRow,
  headerCurrency,
  isReady,
  isSkipped,
  parseAmount,
  parseCsv,
  parseDay,
  readRows,
  recordKey,
  spreadCents,
  trendOf,
  type ReadOptions,
} from "../src/index.js";

/**
 * Advertising costs imported from CSV files (@app/shared/adCostImport): reading Meta's and Google's
 * exports, every row the import won't take with its reason, currencies at the merchant's rate, and
 * how imported spend counts among the owner's advertising costs.
 */

const META = [
  "Reporting starts,Reporting ends,Campaign name,Ad set name,Amount spent (AUD),Impressions,Link clicks,Purchases conversion value",
  "2025-03-01,2025-03-01,Spring sale,Lookalike,120.50,10000,250,480.00",
  "2025-03-02,2025-03-02,Spring sale,Lookalike,\"1,080.25\",9000,240,",
  "2025-03-02,2025-03-02,Spring sale,Lookalike,80.00,9000,240,",
  "2025-03-03,2025-03-03,Retargeting,,0,100,2,",
  "2025-03-04,2025-03-04,Retargeting,,abc,100,2,",
  "2099-01-01,2099-01-01,Future,,10,1,1,",
  "2025-02-01,2025-02-28,Brand,,280.00,,,",
].join("\n");

const GOOGLE = [
  "Campaign performance report",
  '"March 1, 2025 - March 31, 2025"',
  "Day,Campaign,Campaign ID,Currency code,Cost,Impr.,Clicks,Conv. value",
  "2025-03-01,Search - Brand,111,USD,50.00,1000,40,300",
  "2025-03-01,Shopping,222,USD,--,0,0,0",
  "Total: Account,,,USD,50.00,1000,40,300",
].join("\r\n");

const opts = (over: Partial<ReadOptions> = {}): ReadOptions => {
  const rows = parseCsv(over.platform === "google" ? GOOGLE : META);
  const header = findHeaderRow(rows);
  return { platform: "meta", mapping: detectMapping(rows[header]!), dateFormat: "ymd", fileCurrency: "AUD", storeCurrency: "AUD", rates: {}, today: "2025-12-05", ...over };
};
const read = (text: string, o: ReadOptions) => {
  const rows = parseCsv(text);
  return readRows(rows, findHeaderRow(rows), o);
};

describe("reading the file", () => {
  it("parses quotes, doubled quotes, line breaks in quotes and semicolon files", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n"two\nlines",3')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["two\nlines", "3"],
    ]);
    expect(parseCsv("﻿Day;Cost\n2025-01-01;1,50")).toEqual([
      ["Day", "Cost"],
      ["2025-01-01", "1,50"],
    ]);
  });

  it("finds Google's header row under the report's title, and the columns of both platforms", () => {
    const g = parseCsv(GOOGLE);
    expect(findHeaderRow(g)).toBe(2);
    const gm = detectMapping(g[2]!);
    expect(gm).toMatchObject({ date: 0, campaign: 1, campaignId: 2, currency: 3, spend: 4, impressions: 5, clicks: 6, conversionValue: 7 });
    const m = parseCsv(META);
    const mm = detectMapping(m[0]!);
    expect(mm).toMatchObject({ date: 0, endDate: 1, campaign: 2, adSet: 3, spend: 4, impressions: 5, clicks: 6, conversionValue: 7, currency: null });
    expect(headerCurrency(m[0]![4]!)).toBe("AUD");
  });

  it("reads days in every format, and says when a format can't be told", () => {
    expect(parseDay("2025-03-01", null)).toBe("2025-03-01");
    expect(parseDay("01/03/2025", "dmy")).toBe("2025-03-01");
    expect(parseDay("03/01/2025", "mdy")).toBe("2025-03-01");
    expect(parseDay("Mar 1, 2025", null)).toBe("2025-03-01");
    expect(parseDay("Sat, Mar 1, 2025", null)).toBe("2025-03-01");
    expect(parseDay("1 March 2025", null)).toBe("2025-03-01");
    expect(parseDay("31/02/2025", "dmy")).toBeNull();
    expect(parseDay("01/03/2025", null)).toBeNull();
    expect(detectDateFormat(["13/01/2025", "01/02/2025"])).toEqual({ format: "dmy", ambiguous: false });
    expect(detectDateFormat(["01/13/2025"])).toEqual({ format: "mdy", ambiguous: false });
    expect(detectDateFormat(["01/02/2025", "03/04/2025"])).toEqual({ format: null, ambiguous: true });
    expect(detectDateFormat(["2025-01-02"])).toEqual({ format: "ymd", ambiguous: false });
  });

  it("reads amounts with symbols, thousands and decimal commas", () => {
    expect(parseAmount("$1,234.56")).toBe(1234.56);
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("12,50")).toBe(12.5);
    expect(parseAmount("1,234")).toBe(1234);
    expect(parseAmount("AUD 99")).toBe(99);
    expect(parseAmount("(12.00)")).toBe(-12);
    expect(parseAmount("--")).toBe("empty");
    expect(parseAmount("twelve")).toBeNull();
  });
});

describe("the rows of a file", () => {
  it("imports the good rows and gives every other row its reason: nothing is dropped silently", () => {
    const rows = read(META, opts());
    expect(rows).toHaveLength(7);
    const by = (line: number) => rows.find((r) => r.line === line)!;
    expect(by(2)).toMatchObject({ day: "2025-03-01", endDay: null, spend: 120.5, currency: "AUD", amount: 120.5, conversionValue: 480, problems: [] });
    expect(by(3)).toMatchObject({ spend: 1080.25, problems: [] });
    // The same campaign, ad set and day as line 3.
    expect(by(4).problems).toEqual(["duplicate_in_file"]);
    expect(by(5).problems).toEqual(["no_spend"]);
    expect(by(6).problems).toEqual(["invalid_spend"]);
    expect(by(7).problems).toEqual(["future_date"]);
    // A month in one row: kept as a run of days.
    expect(by(8)).toMatchObject({ day: "2025-02-01", endDay: "2025-02-28", spend: 280, problems: [] });
    expect(rows.filter(isReady)).toHaveLength(3);
    expect(rows.filter(isSkipped).map((r) => r.line)).toEqual([4, 5]);
  });

  it("leaves Google's totals row and its no-data rows out, each said why", () => {
    const rows = read(GOOGLE, opts({ platform: "google", storeCurrency: "USD", fileCurrency: "USD" }));
    expect(rows.map((r) => [r.line, r.problems])).toEqual([
      [4, []],
      [5, ["no_spend"]],
      [6, ["summary_row"]],
    ]);
  });

  it("converts other currencies at the merchant's rate, and asks for one when missing", () => {
    const without = read(GOOGLE, opts({ platform: "google" }));
    expect(without[0]).toMatchObject({ currency: "USD", spend: 50, amount: null, problems: ["no_rate"] });
    const withRate = read(GOOGLE, opts({ platform: "google", rates: { USD: 1.5321 } }));
    expect(withRate[0]).toMatchObject({ currency: "USD", spend: 50, rate: 1.5321, amount: 76.61, conversionValue: 300, problems: [] });
  });

  it("asks for the date format when the file's dates could be read either way", () => {
    const text = "Day,Cost\n01/02/2025,10\n03/04/2025,12";
    const rows = parseCsv(text);
    const o = { ...opts(), mapping: detectMapping(rows[0]!), dateFormat: null };
    expect(readRows(rows, 0, o).map((r) => r.problems)).toEqual([["ambiguous_date"], ["ambiguous_date"]]);
    expect(readRows(rows, 0, { ...o, dateFormat: "dmy" }).map((r) => r.day)).toEqual(["2025-02-01", "2025-04-03"]);
  });

  it("knows the same spend whatever the spacing or case of its names", () => {
    const a = recordKey("meta", { account: "Acme ", campaign: "Spring  Sale", campaignId: null, adSet: null, ad: null, day: "2025-03-01", endDay: null });
    const b = recordKey("meta", { account: "acme", campaign: "spring sale", campaignId: null, adSet: null, ad: null, day: "2025-03-01", endDay: "2025-03-01" });
    expect(a).toBe(b);
    expect(recordKey("google", { account: "acme", campaign: "spring sale", campaignId: null, adSet: null, ad: null, day: "2025-03-01", endDay: null })).not.toBe(a);
  });
});

describe("imported spend among the costs", () => {
  it("spreads a run of days to the cent", () => {
    const s = spreadCents(1000, "2025-03-01", "2025-03-03");
    expect(s).toEqual([
      { day: "2025-03-01", cents: 333 },
      { day: "2025-03-02", cents: 333 },
      { day: "2025-03-03", cents: 334 },
    ]);
    expect(s.reduce((a, d) => a + d.cents, 0)).toBe(1000);
  });

  it("counts as advertising, under a category of its own per platform", () => {
    expect(categorySection("imported_ads:meta")).toBe("advertising");
    expect(categoryLabel("imported_ads:google")).toBe("Google ads (imported)");
    const t = expenseTotals(
      [
        { category: "imported_ads:meta", amount: 120.5, cadence: "once", startsOn: "2025-03-01", endsOn: "2025-03-01" },
        { category: "imported_ads:google", amount: 50, cadence: "once", startsOn: "2025-03-02", endsOn: "2025-03-02" },
        { category: "rent", amount: 310, cadence: "monthly", startsOn: "2025-03-01", endsOn: null },
      ],
      { from: "2025-03-01", to: "2025-03-31" },
    );
    expect(t.bySection.advertising).toBe(170.5);
    expect(t.total).toBe(480.5);
    expect(t.byCategory.map((c) => c.category)).toEqual(["rent", "imported_ads:meta", "imported_ads:google"]);
  });

  it("adds up months and years per platform", () => {
    const t = trendOf([
      { platform: "meta", day: "2024-12-31", cents: 100 },
      { platform: "meta", day: "2025-01-01", cents: 250 },
      { platform: "google", day: "2025-01-15", cents: 50 },
    ]);
    expect(t.monthly).toEqual([
      { period: "2024-12", meta: 1, google: 0, total: 1 },
      { period: "2025-01", meta: 2.5, google: 0.5, total: 3 },
    ]);
    expect(t.yearly.map((y) => [y.period, y.total])).toEqual([
      ["2024", 1],
      ["2025", 3],
    ]);
  });

  it("refuses what isn't a sensible upload", () => {
    const ok = { platform: "meta", fileName: "a.csv", content: "Day,Cost\n2025-01-01,1" };
    expect(adImportInput.safeParse(ok).success).toBe(true);
    expect(adImportInput.safeParse({ ...ok, platform: "tiktok" }).success).toBe(false);
    expect(adImportInput.safeParse({ ...ok, rates: { USD: -1 } }).success).toBe(false);
    expect(adImportInput.safeParse({ ...ok, content: "x".repeat(5 * 1024 * 1024 + 1) }).success).toBe(false);
    expect(adImportInput.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
