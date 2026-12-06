/**
 * Advertising costs imported from a CSV file (Profit & Loss → Expenses → "Import advertising costs",
 * docs/kpis.md "Imported advertising costs"): for a store whose Meta Ads or Google Ads account can't be
 * connected, or whose spend from before the connection is wanted too. The merchant downloads a report
 * from Ads Manager or Google Ads, uploads it, says which platform it is from, and bizinsights reads it:
 * this module finds the header row and the columns, reads each row's day (or run of days), spend,
 * currency and campaign, and says what is wrong with every row it won't import. Nothing is dropped
 * without a reason the page shows.
 *
 * Uploading a file again, or a newer export over the same days, keeps the records in step with it
 * (`RECONCILE_RULES`, core adCostImports.ts): a row is matched to the record of an earlier import by
 * its fingerprint (`recordKey`: platform, account, campaign, ad set, ad and days, never the amount),
 * and the latest upload wins. Nothing is ever counted twice.
 *
 * Imported costs go into profit as the owner's own advertising costs (one category per platform,
 * `IMPORTED_AD_CATEGORY`), in the store's currency at the rate the merchant gave for each other
 * currency (the rate is kept with every record). A day a connected account of the same platform
 * already reports is counted from the account, not from the file (core adCostImports.ts), so no
 * spend counts twice.
 *
 * Pure: no I/O. The server parses and validates (the page shows what it says); the UI imports this
 * file for its labels and limits.
 */
// Extensionless imports: the web app imports this file directly (@app/shared/adCostImport).
import { addDays, daysBetweenInclusive, isDay } from "./dates";
import { z } from "./zod";

export const AD_IMPORT_PLATFORMS = ["meta", "google"] as const;
export type AdImportPlatform = (typeof AD_IMPORT_PLATFORMS)[number];
export const AD_IMPORT_PLATFORM_LABEL: Record<AdImportPlatform, string> = { meta: "Meta Ads", google: "Google Ads" };

/** The cost category each platform's imported spend counts under (advertising section). */
export const IMPORTED_AD_CATEGORY: Record<AdImportPlatform, string> = { meta: "imported_ads:meta", google: "imported_ads:google" };
/** Limits: a file of a few years of daily campaign rows fits well inside them. */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 50_000;
/** The longest run of days one row may cover (Meta's "Reporting starts" to "Reporting ends"). */
export const MAX_ROW_DAYS = 366;
/** The most problems listed one by one (every one is counted). */
export const MAX_LISTED_PROBLEMS = 1000;
export const MAX_PREVIEW_ROWS = 100;
const MAX_ROW_SPEND = 100_000_000;
const EARLIEST_DAY = "2000-01-01";

/** The columns bizinsights reads, in the order the mapping step shows them. */
export const IMPORT_FIELDS = ["date", "endDate", "spend", "currency", "campaign", "campaignId", "adSet", "ad", "account", "conversionValue", "conversions", "impressions", "clicks"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_FIELDS: readonly ImportField[] = ["date", "spend"];
export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  date: "Date (or start date)",
  endDate: "End date",
  spend: "Amount spent",
  currency: "Currency",
  campaign: "Campaign",
  campaignId: "Campaign ID",
  adSet: "Ad set / ad group",
  ad: "Ad",
  account: "Account",
  conversionValue: "Conversion value (attributed revenue)",
  conversions: "Conversions (purchases)",
  impressions: "Impressions",
  clicks: "Clicks",
};

/**
 * Header names as Meta's Ads Manager and Google Ads export them (lowercase, without a bracketed part
 * such as "(AUD)"), best first. Anything else is mapped by hand.
 */
const ALIASES: Record<ImportField, string[]> = {
  date: ["day", "date", "reporting starts", "reporting start", "start date", "date start", "starts"],
  endDate: ["reporting ends", "reporting end", "end date", "date stop", "ends"],
  spend: ["amount spent", "spend", "cost", "amount spent total", "total spent", "spent", "amount"],
  currency: ["currency", "currency code", "account currency"],
  campaign: ["campaign name", "campaign"],
  campaignId: ["campaign id"],
  adSet: ["ad set name", "ad set", "ad group", "ad group name"],
  ad: ["ad name", "ad"],
  account: ["account name", "account", "customer name", "account id", "customer id"],
  conversionValue: [
    "purchases conversion value",
    "website purchases conversion value",
    "purchase conversion value",
    "conv. value",
    "conversion value",
    "conversions value",
    "total conv. value",
    "all conv. value",
  ],
  conversions: ["purchases", "website purchases", "conversions", "conv.", "all conv."],
  impressions: ["impressions", "impr."],
  clicks: ["link clicks", "clicks", "clicks (all)"],
};

/** A header as the aliases are written: lowercase, single spaces, any bracketed part removed. */
export const normalizeHeader = (h: string) =>
  h
    .replace(/^\uFEFF/, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** The currency a header names in brackets ("Amount spent (AUD)", "Cost (USD)"). */
export function headerCurrency(h: string): string | null {
  const m = /\(([A-Za-z]{3})\)/.exec(h);
  return m ? m[1]!.toUpperCase() : null;
}

/** Column index per field; null: not in the file (or not mapped). */
export type ColumnMapping = Record<ImportField, number | null>;

/** CSV text as rows of cells (RFC 4180: quotes, doubled quotes, line breaks in quotes), its delimiter guessed. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLines = src.split(/\r?\n/, 20).join("\n");
  const delimiter = [",", ";", "\t"].map((d) => ({ d, n: firstLines.split(d).length })).sort((a, b) => b.n - a.n)[0]!.d;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim()));
}

const isBlank = (r: readonly string[]) => r.every((c) => c === "");

/**
 * The header row: Google Ads puts a report title and its dates above it, so the first of the first 15
 * rows that names a spend column and one other known column. Otherwise the first row that isn't empty.
 */
export function findHeaderRow(rows: readonly string[][]): number {
  const known = new Set(Object.values(ALIASES).flat());
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i]!.map(normalizeHeader);
    const hasSpend = cells.some((c) => ALIASES.spend.includes(c));
    if (hasSpend && cells.filter((c) => known.has(c)).length >= 2) return i;
  }
  return Math.max(
    0,
    rows.findIndex((r) => !isBlank(r)),
  );
}

/** The columns found by their names; each column is given to one field at most. */
export function detectMapping(headers: readonly string[]): ColumnMapping {
  const norm = headers.map(normalizeHeader);
  const taken = new Set<number>();
  const mapping = Object.fromEntries(IMPORT_FIELDS.map((f) => [f, null])) as ColumnMapping;
  for (const f of IMPORT_FIELDS) {
    for (const alias of ALIASES[f]) {
      const i = norm.findIndex((h, idx) => h === alias && !taken.has(idx));
      if (i >= 0) {
        mapping[f] = i;
        taken.add(i);
        break;
      }
    }
  }
  return mapping;
}

export const missingFields = (m: ColumnMapping): ImportField[] => REQUIRED_FIELDS.filter((f) => m[f] === null);

/** How a file writes its days: year first, day first (Australia, UK) or month first (US). */
export const DATE_FORMATS = ["ymd", "dmy", "mdy"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export const DATE_FORMAT_LABEL: Record<DateFormat, string> = { ymd: "2025-01-31 (year first)", dmy: "31/01/2025 (day first)", mdy: "01/31/2025 (month first)" };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const validDay = (y: number, m: number, d: number) => {
  if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1) return null;
  const s = `${y}-${pad(m)}-${pad(d)}`;
  return isDay(s) ? s : null;
};
const year = (s: string) => {
  const n = Number(s);
  return s.length === 2 ? 2000 + n : n;
};

/** The three numbers of a numeric date ("31/01/2025", "2025-01-31", "1.2.25"), or null. */
function numericParts(v: string): [string, string, string] | null {
  const m = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[ T].*)?$/.exec(v.trim());
  return m ? [m[1]!, m[2]!, m[3]!] : null;
}

/** A day as YYYY-MM-DD, or null when `v` isn't one. Month names ("Jan 5, 2025", "5 January 2025", "Mon, Jan 5, 2025") need no format. */
export function parseDay(v: string, format: DateFormat | null): string | null {
  const s = v.trim();
  if (!s) return null;
  const n = numericParts(s);
  if (n) {
    const [a, b, c] = n;
    if (a.length === 4) return validDay(Number(a), Number(b), Number(c));
    if (c.length !== 4 && c.length !== 2) return null;
    if (format === "dmy") return validDay(year(c), Number(b), Number(a));
    if (format === "mdy") return validDay(year(c), Number(a), Number(b));
    return null;
  }
  const words = s.toLowerCase().replace(/,/g, " ").split(/\s+/).filter(Boolean);
  const mi = words.findIndex((w) => MONTHS.includes(w.slice(0, 3)) && /^[a-z]+\.?$/.test(w));
  if (mi < 0) return null;
  const nums = words.filter((w) => /^\d{1,4}$/.test(w));
  const y = nums.find((w) => w.length === 4);
  const d = nums.find((w) => w.length <= 2);
  if (!y || !d) return null;
  return validDay(Number(y), MONTHS.indexOf(words[mi]!.slice(0, 3)) + 1, Number(d));
}

/**
 * The date format the file's values show: year first when that's what they are; day first when a
 * first number is above 12, month first when a second is. Null `format` with `ambiguous`: every date
 * could be either, and the merchant says which.
 */
export function detectDateFormat(values: readonly string[]): { format: DateFormat | null; ambiguous: boolean } {
  let dayFirst = false;
  let monthFirst = false;
  let any = false;
  for (const v of values) {
    const n = numericParts(v);
    if (!n) continue;
    if (n[0].length === 4) return { format: "ymd", ambiguous: false };
    any = true;
    if (Number(n[0]) > 12) dayFirst = true;
    if (Number(n[1]) > 12) monthFirst = true;
  }
  if (!any) return { format: null, ambiguous: false };
  if (dayFirst && !monthFirst) return { format: "dmy", ambiguous: false };
  if (monthFirst && !dayFirst) return { format: "mdy", ambiguous: false };
  return { format: null, ambiguous: true };
}

/**
 * An amount as a number: currency signs and codes, spaces and thousands separators taken out; "1.234,56"
 * and "1 234,56" read as European; "(12.50)" is negative. "", "-" and "--" (Google's "no data") are
 * `empty`; anything else that isn't a number is null.
 */
export function parseAmount(v: string): number | "empty" | null {
  let s = v.trim();
  if (s === "" || s === "-" || s === "--" || s === "—") return "empty";
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[A-Za-z$€£¥₹\s\u00a0']/g, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // The later one is the decimal mark.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    // "12,50" is a decimal comma; "1,234" and "1,234,567" are thousands.
    const parts = s.split(",");
    s = parts.length === 2 && parts[1]!.length !== 3 ? `${parts[0]}.${parts[1]}` : parts.join("");
  } else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const CURRENCY = /^[A-Z]{3}$/;

/** Why a row isn't imported. */
export type RowProblem =
  | "missing_date"
  | "invalid_date"
  | "ambiguous_date"
  | "future_date"
  | "too_old"
  | "invalid_end_date"
  | "range_too_long"
  | "missing_spend"
  | "invalid_spend"
  | "negative_spend"
  | "spend_too_large"
  | "invalid_currency"
  | "no_rate"
  | "summary_row"
  | "no_spend"
  | "duplicate_in_file"
  | "already_imported";

export const ROW_PROBLEM_WORDS: Record<RowProblem, string> = {
  missing_date: "There's no date in this row.",
  invalid_date: "The date can't be read as a date.",
  ambiguous_date: "The date could be day-first or month-first: choose the file's date format.",
  future_date: "The date is in the future.",
  too_old: "The date is before 2000.",
  invalid_end_date: "The end date can't be read, or is before the start date.",
  range_too_long: "The row covers more than a year: export it by day or by month.",
  missing_spend: "There's no amount spent in this row.",
  invalid_spend: "The amount spent isn't a number.",
  negative_spend: "The amount spent is below zero.",
  spend_too_large: "The amount spent is too large.",
  invalid_currency: "The currency isn't a three-letter code such as AUD or USD.",
  no_rate: "Give an exchange rate for this currency.",
  summary_row: "A totals row, not a day's spend: not imported.",
  no_spend: "Nothing was spent: not imported.",
  duplicate_in_file: "The same platform, account, campaign and date as an earlier row of this file.",
  already_imported: "Already imported with the same amount: nothing to change.",
};

/**
 * How an upload is reconciled with what earlier imports hold, row by row (the import page shows
 * these words; docs/kpis.md "Imported advertising costs").
 */
export const RECONCILE_RULES = [
  "A row is matched to an earlier record by platform, account, campaign, ad set, ad and date: never by its amount.",
  "A new row is added. A row with the same amount is left as it is. A row whose amount, currency rate, conversion value, impressions or clicks changed replaces the earlier values: the latest upload wins.",
  "A row that now has nothing spent takes the earlier record to 0.",
  "With \"Replace earlier rows on these dates\", earlier records on the file's dates that it no longer has are taken to 0 too.",
  "Rolling an upload back puts back the values it replaced.",
] as const;

/** What an upload does to one row's record: added, changed, or taken to 0. */
export type RowChange = "new" | "updated" | "removed";

/** Problems that are information, not errors: the row is left out on purpose and needs nothing done. */
export const SKIP_PROBLEMS: readonly RowProblem[] = ["summary_row", "no_spend", "duplicate_in_file", "already_imported"];

/** One row read from the file. */
export interface ImportRow {
  /** The file's own line number (1 = the first line), for the merchant to find it. */
  line: number;
  day: string | null;
  endDay: string | null;
  spend: number | null;
  currency: string | null;
  /** In the store's currency at the given rate; null without one. */
  amount: number | null;
  rate: number | null;
  campaign: string;
  campaignId: string | null;
  adSet: string | null;
  ad: string | null;
  account: string | null;
  conversionValue: number | null;
  /** The conversions (purchases) the platform credits to the row; null when the file has none. */
  conversions: number | null;
  impressions: number | null;
  clicks: number | null;
  /** What keeps the same spend from counting twice: platform, account, campaign, ad set, ad and days. */
  key: string;
  problems: RowProblem[];
}

export interface ReadOptions {
  platform: AdImportPlatform;
  mapping: ColumnMapping;
  dateFormat: DateFormat | null;
  /** The currency rows without one are in: the file's (chosen, or from a header), else the store's. */
  fileCurrency: string;
  storeCurrency: string;
  /** 1 unit of each other currency in the store's currency. */
  rates: Readonly<Record<string, number>>;
  /** The store's today: later days are refused. */
  today: string;
}

const text = (v: string | undefined, max: number) => {
  const s = (v ?? "").trim();
  return s ? s.slice(0, max) : null;
};
const count = (v: string | undefined) => {
  const n = parseAmount(v ?? "");
  return typeof n === "number" && n >= 0 ? Math.round(n) : null;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The key that says two rows are the same spend. */
export function recordKey(platform: AdImportPlatform, r: { account: string | null; campaign: string; campaignId: string | null; adSet: string | null; ad: string | null; day: string; endDay: string | null }): string {
  const k = (s: string | null) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return [platform, k(r.account), r.campaignId ? `id:${k(r.campaignId)}` : k(r.campaign), k(r.adSet), k(r.ad), r.day, r.endDay ?? r.day].join("|");
}

/** Reads every data row (the rows after the header), each with its problems; duplicates within the file are marked. */
export function readRows(rows: readonly string[][], headerRow: number, o: ReadOptions): ImportRow[] {
  const m = o.mapping;
  const cell = (r: readonly string[], f: ImportField) => (m[f] === null ? undefined : r[m[f]!]);
  const seen = new Set<string>();
  const out: ImportRow[] = [];
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i]!;
    if (isBlank(r)) continue;
    const problems: RowProblem[] = [];
    const firstText = r.find((c) => c !== "") ?? "";
    const summary = /^total\b/i.test(firstText) || /^totals?:?$/i.test((cell(r, "campaign") ?? "").trim()) || /^total\b/i.test((cell(r, "date") ?? "").trim());

    // The days.
    const rawDay = (cell(r, "date") ?? "").trim();
    let day: string | null = null;
    if (!rawDay) problems.push("missing_date");
    else {
      day = parseDay(rawDay, o.dateFormat);
      if (!day) problems.push(o.dateFormat === null && numericParts(rawDay) && numericParts(rawDay)![0].length !== 4 ? "ambiguous_date" : "invalid_date");
      else if (day > o.today) problems.push("future_date");
      else if (day < EARLIEST_DAY) problems.push("too_old");
    }
    let endDay: string | null = null;
    const rawEnd = (cell(r, "endDate") ?? "").trim();
    if (rawEnd && day) {
      endDay = parseDay(rawEnd, o.dateFormat);
      if (!endDay || endDay < day) problems.push("invalid_end_date");
      else if (endDay > o.today) problems.push("future_date");
      else if (daysBetweenInclusive(day, endDay) > MAX_ROW_DAYS) problems.push("range_too_long");
      if (endDay === day) endDay = null;
    }

    // The spend and its currency.
    let spend: number | null = null;
    const amountCell = parseAmount(cell(r, "spend") ?? "");
    if (amountCell === "empty") problems.push(m.spend === null ? "missing_spend" : "no_spend");
    else if (amountCell === null) problems.push("invalid_spend");
    else if (amountCell < 0) problems.push("negative_spend");
    else if (amountCell > MAX_ROW_SPEND) problems.push("spend_too_large");
    else if (round2(amountCell) === 0) problems.push("no_spend");
    else spend = round2(amountCell);
    const rawCurrency = (cell(r, "currency") ?? "").trim().toUpperCase();
    const currency = rawCurrency || o.fileCurrency;
    let rate: number | null = null;
    if (!CURRENCY.test(currency)) problems.push("invalid_currency");
    else if (currency === o.storeCurrency) rate = 1;
    else if (o.rates[currency] && o.rates[currency]! > 0) rate = o.rates[currency]!;
    else if (spend !== null) problems.push("no_rate");
    const amount = spend !== null && rate !== null ? round2(spend * rate) : null;

    const conversion = parseAmount(cell(r, "conversionValue") ?? "");
    const conversions = parseAmount(cell(r, "conversions") ?? "");
    const row: ImportRow = {
      line: i + 1,
      day,
      endDay,
      spend,
      currency: CURRENCY.test(currency) ? currency : null,
      amount,
      rate,
      campaign: text(cell(r, "campaign"), 200) ?? "(no campaign)",
      campaignId: text(cell(r, "campaignId"), 100),
      adSet: text(cell(r, "adSet"), 200),
      ad: text(cell(r, "ad"), 200),
      account: text(cell(r, "account"), 200),
      conversionValue: typeof conversion === "number" && conversion >= 0 ? round2(conversion) : null,
      conversions: typeof conversions === "number" && conversions >= 0 ? round2(conversions) : null,
      impressions: count(cell(r, "impressions")),
      clicks: count(cell(r, "clicks")),
      key: "",
      problems: [...new Set(problems)],
    };
    if (summary) row.problems = ["summary_row"];
    if (day) row.key = recordKey(o.platform, { ...row, day });
    if (!row.problems.length) {
      if (seen.has(row.key)) row.problems.push("duplicate_in_file");
      else seen.add(row.key);
    }
    out.push(row);
  }
  return out;
}

/** Whether a row is imported (it has no problem at all). */
export const isReady = (r: ImportRow) => r.problems.length === 0;
/** Whether a row's only problems are ones the merchant needn't fix. */
export const isSkipped = (r: ImportRow) => r.problems.length > 0 && r.problems.every((p) => SKIP_PROBLEMS.includes(p));

/**
 * A record's amount day by day, in cents: one day as it is, a run of days spread evenly (the cents
 * left over on the last days), so the run adds up to the record exactly.
 */
export function spreadCents(cents: number, day: string, endDay: string | null): Array<{ day: string; cents: number }> {
  if (!endDay || endDay <= day) return [{ day, cents }];
  const n = daysBetweenInclusive(day, endDay);
  const base = Math.floor(cents / n);
  const rest = cents - base * n;
  return Array.from({ length: n }, (_, i) => ({ day: addDays(day, i), cents: base + (i >= n - rest ? 1 : 0) }));
}

const mappingSchema = z.object(Object.fromEntries(IMPORT_FIELDS.map((f) => [f, z.number().int().min(0).max(500).nullable().optional()])) as Record<ImportField, z.ZodOptional<z.ZodNullable<z.ZodNumber>>>).strict();

/** What the preview and the import take: the file as text, the platform, and anything the merchant chose. */
export const adImportInput = z
  .object({
    platform: z.enum(AD_IMPORT_PLATFORMS),
    fileName: z.string().trim().min(1).max(200),
    content: z.string().min(1, "The file is empty").max(MAX_IMPORT_FILE_BYTES, "The file is larger than 5 MB"),
    /** Column indexes chosen by hand; absent: found by their names. */
    mapping: mappingSchema.optional(),
    dateFormat: z.enum(DATE_FORMATS).optional(),
    /** The currency of rows without one; absent: a header's, else the store's. */
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CURRENCY, "A three-letter currency code")
      .optional(),
    /** 1 unit of each other currency in the store's currency. */
    rates: z.record(z.string().regex(CURRENCY), z.number().positive().max(1_000_000)).optional(),
    /**
     * The file replaces what earlier imports hold on its days: their records for this platform (and
     * the file's accounts, when it names them) that the file no longer has are taken to 0.
     */
    replace: z.boolean().optional(),
  })
  .strict();
export type AdImportInput = z.infer<typeof adImportInput>;

/** An imported record changed by hand: its amount in the original currency, its day, its campaign. */
export const adRecordUpdate = z
  .object({
    spend: z.number().positive().max(MAX_ROW_SPEND).optional(),
    day: z.string().refine(isDay, "A day as YYYY-MM-DD").optional(),
    campaign: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");
export type AdRecordUpdate = z.infer<typeof adRecordUpdate>;

/** Days of imported spend in the store's currency, by platform, as months and years (the import page's trend). */
export function trendOf(days: ReadonlyArray<{ platform: string; day: string; cents: number; revenueCents?: number }>) {
  const add = (m: Map<string, Record<string, number>>, key: string, platform: string, c: number) => {
    const row = m.get(key) ?? {};
    row[platform] = (row[platform] ?? 0) + c;
    m.set(key, row);
  };
  const months = new Map<string, Record<string, number>>();
  const years = new Map<string, Record<string, number>>();
  for (const d of days) {
    add(months, d.day.slice(0, 7), d.platform, d.cents);
    add(years, d.day.slice(0, 4), d.platform, d.cents);
  }
  const rows = (m: Map<string, Record<string, number>>) =>
    [...m.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([period, by]) => ({
        period,
        meta: (by.meta ?? 0) / 100,
        google: (by.google ?? 0) / 100,
        total: Object.values(by).reduce((a, c) => a + c, 0) / 100,
      }));
  return { monthly: rows(months), yearly: rows(years) };
}
