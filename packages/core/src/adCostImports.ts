import { createHash } from "node:crypto";
import { Prisma, type AdCostImport, type AdCostRecord, type Tx } from "@app/db";
import {
  accountCoverage,
  AD_IMPORT_PLATFORMS,
  detectDateFormat,
  detectMapping,
  findHeaderRow,
  headerCurrency,
  IMPORT_FIELDS,
  IMPORTED_AD_CATEGORY,
  isReady,
  isSkipped,
  localDay,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  MAX_LISTED_PROBLEMS,
  MAX_PREVIEW_ROWS,
  missingFields,
  parseCsv,
  readRows,
  recordKey,
  spreadCents,
  trendOf,
  type AdImportInput,
  type AdImportPlatform,
  type AdRecordUpdate,
  type ColumnMapping,
  type ImportRow,
  type ProfitCost,
  type RowChange,
} from "@app/shared";
import { AppError } from "./errors.js";
import { dailyRows } from "./reports/sales.js";

/**
 * Advertising costs imported from CSV files (Profit & Loss → Expenses → Import advertising costs,
 * docs/kpis.md "Imported advertising costs"; the file's rules in @app/shared/adCostImport). A preview
 * reads the file and says what would be imported and what wouldn't, and why; the import reads it again
 * (nothing is kept between the two) and keeps each row as a record of its batch. A batch is rolled
 * back as a whole; a record is changed or removed one by one.
 *
 * Imported spend counts in profit as the owner's own advertising costs (`importedAdCosts`, read by
 * expenseTerms): one category per platform, in the store's currency. A day that a connected,
 * enabled ad account of the same platform covers (its stored history, `accountCoverage`) is counted
 * from that account, never from the file as well, unless the file's row names another account.
 *
 * Reconciling (`reconcile`, the rules the page shows in @app/shared RECONCILE_RULES): an upload is
 * matched row by row to the records earlier imports hold, by fingerprint. A new row is added; a row
 * with the same values is left out ("already_imported"); a row whose values changed replaces them
 * (the latest upload wins); a row now with nothing spent takes its record to 0; and with `replace`,
 * the records on the file's days that it no longer has are taken to 0 too. A record changed or taken
 * to 0 moves to the new import, keeping the values it had in `history`, so rolling that import back
 * puts them back (from the last import of its history that still stands) and never counts twice.
 *
 * `tx` is a tenant transaction (`withTenant`): RLS keeps every workspace to its own stores, and the
 * workspace is in every filter as well.
 */

export class AdImportError extends AppError {
  constructor(message: string, status: number, code: string, detail?: unknown) {
    super(message, status, code, detail);
    this.name = "AdImportError";
  }
}

type Scope = { ws: string; storeId: string };
/** What an import needs to know of its store. */
export type ImportStore = { currency: string; timezone: string };

const where = (scope: Scope) => ({ workspaceId: scope.ws, storeId: scope.storeId });
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const money = (n: unknown) => (n === null || n === undefined ? null : Number(n));
const ALLOWED_EXTENSIONS = /\.(csv|tsv|txt)$/i;

/** Bytes no text file has (NUL and the other control characters but tab, line feed and carriage return). */
function hasControlCharacters(s: string) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) return true;
  }
  return false;
}

/** The file read and checked, before anything is compared with what the store holds. */
function prepare(input: AdImportInput, store: ImportStore, today: string) {
  // The browser converts Excel and OpenDocument spreadsheets to CSV before they're sent (apps/web
  // spreadsheetToCsv.ts), so only text reaches here; anything else was sent around the dialog.
  if (!ALLOWED_EXTENSIONS.test(input.fileName)) throw new AdImportError("This file couldn't be read. Choose the report exported from Meta Ads or Google Ads again.", 400, "not_csv");
  if (Buffer.byteLength(input.content, "utf8") > MAX_IMPORT_FILE_BYTES) throw new AdImportError("The file is larger than 5 MB. Export fewer days or fewer columns.", 413, "file_too_large");
  // A spreadsheet saved as .xlsx, an image or anything else that isn't text.
  if (hasControlCharacters(input.content.slice(0, 64 * 1024))) throw new AdImportError("This file couldn't be read. Choose the report exported from Meta Ads or Google Ads again.", 400, "not_csv");
  const table = parseCsv(input.content);
  const headerRow = findHeaderRow(table);
  const headers = (table[headerRow] ?? []).map((h) => h.slice(0, 120));
  if (headers.length < 2) throw new AdImportError("No columns were found in this file. Check it is a CSV export of your ads report.", 400, "no_columns");
  if (table.length - headerRow - 1 > MAX_IMPORT_ROWS) throw new AdImportError(`The file has more than ${MAX_IMPORT_ROWS.toLocaleString("en")} rows. Split it into smaller date ranges.`, 413, "too_many_rows");
  const detected = detectMapping(headers);
  const mapping: ColumnMapping = { ...detected };
  if (input.mapping) {
    for (const f of IMPORT_FIELDS) {
      const v = input.mapping[f];
      if (v === undefined) continue;
      if (v !== null && v >= headers.length) throw new AdImportError("A chosen column isn't in the file.", 400, "invalid_mapping");
      mapping[f] = v;
    }
  }
  const missing = missingFields(mapping);
  const dateValues = mapping.date === null ? [] : table.slice(headerRow + 1).map((r) => r[mapping.date!] ?? "");
  const detectedFormat = detectDateFormat(dateValues);
  const dateFormat = input.dateFormat ?? detectedFormat.format;
  const fileCurrency = input.currency ?? (mapping.spend !== null ? headerCurrency(headers[mapping.spend] ?? "") : null) ?? store.currency;
  const rows = missing.length
    ? []
    : readRows(table, headerRow, { platform: input.platform, mapping, dateFormat, fileCurrency, storeCurrency: store.currency, rates: input.rates ?? {}, today });
  return { headers, headerRow, detected, mapping, missing, dateFormat, dateAmbiguous: !input.dateFormat && detectedFormat.ambiguous, fileCurrency, rows, fileHash: sha256(input.content) };
}

/** The values of a record an upload may change, as kept in its `history`. */
type Snapshot = { importId: string; spend: number; currency: string; rate: number; amount: number; revenue: number | null; conversions?: number | null; impressions: number | null; clicks: number | null; line: number; at: string };
const MAX_HISTORY = 20;

const snapshotOf = (r: AdCostRecord): Snapshot => ({
  importId: r.importId,
  spend: Number(r.spend),
  currency: r.currency,
  rate: Number(r.rate),
  amount: Number(r.amount),
  revenue: money(r.revenue),
  conversions: money(r.conversions),
  impressions: r.impressions,
  clicks: r.clicks,
  line: r.line,
  at: new Date().toISOString(),
});
const historyOf = (r: AdCostRecord): Snapshot[] => (Array.isArray(r.history) ? (r.history as unknown as Snapshot[]) : []);
const pushHistory = (r: AdCostRecord) => [...historyOf(r), snapshotOf(r)].slice(-MAX_HISTORY) as unknown as Prisma.InputJsonValue;

/** A row's revenue in the store's currency, as kept. */
const revenueOf = (r: ImportRow) => (r.conversionValue === null || r.rate === null ? null : Math.round(r.conversionValue * r.rate * 100) / 100);

/** Whether a ready row holds exactly what its record already does. */
function sameValues(rec: AdCostRecord, r: ImportRow) {
  return (
    Number(rec.spend) === r.spend &&
    rec.currency === r.currency &&
    // The rate is kept to 8 decimals: a longer one given again is the same rate.
    r.rate !== null && Math.abs(Number(rec.rate) - r.rate) < 5e-9 &&
    Number(rec.amount) === r.amount &&
    money(rec.revenue) === revenueOf(r) &&
    money(rec.conversions) === r.conversions &&
    rec.impressions === r.impressions &&
    rec.clicks === r.clicks
  );
}

/** A record an upload takes to 0, and why: the file's row now has nothing spent, or (replace) it has no row for it. */
type Removal = { rec: AdCostRecord; row: ImportRow | null };

/**
 * Matches a file's rows with the records earlier imports hold (the rules at the top of this file).
 * Marks every ready row whose record holds the same values as "already_imported" (it is then left
 * out); says which ready rows are new and which update a record, which records a row with nothing
 * spent takes to 0, and which records on the file's days the file no longer has (`stale`: taken to 0
 * only when the upload replaces).
 */
async function reconcile(tx: Tx, scope: Scope, platform: AdImportPlatform, rows: ImportRow[]) {
  const ready = rows.filter(isReady);
  // A row with nothing spent can still take an earlier record to 0, unless the file has the same
  // spend again in a ready row.
  const zero = rows.filter((r) => r.key && r.problems.length === 1 && r.problems[0] === "no_spend");
  const fpOf = new Map<ImportRow, string>([...ready, ...zero].map((r) => [r, sha256(r.key)]));
  const prints = [...new Set(fpOf.values())];
  const byFp = new Map<string, AdCostRecord>();
  for (let i = 0; i < prints.length; i += 5000) {
    const found = await tx.adCostRecord.findMany({ where: { ...where(scope), fingerprint: { in: prints.slice(i, i + 5000) } } });
    for (const f of found) byFp.set(f.fingerprint, f);
  }

  const creates: ImportRow[] = [];
  const updates: Array<{ row: ImportRow; rec: AdCostRecord }> = [];
  const readyPrints = new Set<string>();
  for (const r of ready) {
    const fp = fpOf.get(r)!;
    readyPrints.add(fp);
    const rec = byFp.get(fp);
    if (!rec) creates.push(r);
    else if (sameValues(rec, r)) r.problems.push("already_imported");
    else updates.push({ row: r, rec });
  }
  const zeroed: Removal[] = [];
  for (const r of zero) {
    const fp = fpOf.get(r)!;
    const rec = byFp.get(fp);
    if (rec && !readyPrints.has(fp) && Number(rec.amount) !== 0) zeroed.push({ rec, row: r });
  }

  // The file's days and accounts: every row it has for a day (with or without spend), errors aside.
  const inFile = rows.filter((r) => r.key && r.day && r.problems.every((x) => SKIP_ROW.has(x)));
  const filePrints = new Set(inFile.map((r) => sha256(r.key)));
  const days = inFile.flatMap((r) => [r.day!, r.endDay ?? r.day!]).sort();
  const accounts = new Set(inFile.map((r) => norm(r.account)).filter(Boolean));
  let stale: Removal[] = [];
  if (days.length) {
    const from = days[0]!;
    const to = days.at(-1)!;
    const candidates = await tx.adCostRecord.findMany({
      where: { ...where(scope), platform, day: { gte: from, lte: to }, OR: [{ endDay: null }, { endDay: { lte: to } }], NOT: { amount: 0 } },
      take: MAX_IMPORT_ROWS,
    });
    const zeroPrints = new Set(zeroed.map((z) => z.rec.id));
    stale = candidates
      .filter((c) => !filePrints.has(c.fingerprint) && !zeroPrints.has(c.id))
      // A file that names its accounts replaces only theirs.
      .filter((c) => !accounts.size || accounts.has(norm(c.account)))
      .map((rec) => ({ rec, row: null }));
  }
  return { creates, updates, zeroed, stale, fpOf };
}
type Reconciled = Awaited<ReturnType<typeof reconcile>>;
const SKIP_ROW = new Set<string>(["no_spend", "duplicate_in_file", "already_imported"]);

/** What an upload changes in the imported spend (store's currency), and how many hand-changed records it overwrites. */
function changeOf(c: Reconciled, replace: boolean) {
  const removals = replace ? [...c.zeroed, ...c.stale] : c.zeroed;
  const cents = (n: number | null | undefined) => Math.round((n ?? 0) * 100);
  const net =
    c.creates.reduce((a, r) => a + cents(r.amount), 0) +
    c.updates.reduce((a, u) => a + cents(u.row.amount) - cents(Number(u.rec.amount)), 0) -
    removals.reduce((a, z) => a + cents(Number(z.rec.amount)), 0);
  return {
    removals,
    netChange: net / 100,
    editedOverwritten: [...c.updates, ...removals].filter((x) => x.rec.editedAt !== null).length,
  };
}

/** An account as compared: lowercase letters and digits only ("act_123" and "ACT 123" are the same). */
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** The connected, enabled ad accounts (the demo's aside), each with the days its stored history covers. */
async function liveAccounts(tx: Tx, scope: Scope, storeTimeZone: string, now: Date) {
  const conns = await tx.adConnection.findMany({
    where: { ...where(scope), enabled: true, isDemo: false, provider: { in: [...AD_IMPORT_PLATFORMS] } },
    select: { provider: true, accountId: true, accountName: true, historyFrom: true, syncedThrough: true, errorCode: true, accountStatus: true, timezone: true },
  });
  return conns.map((c) => ({
    provider: c.provider as AdImportPlatform,
    accountId: c.accountId,
    accountName: c.accountName,
    coverage: accountCoverage(c, localDay(now, c.timezone ?? storeTimeZone)),
  }));
}
type LiveAccount = Awaited<ReturnType<typeof liveAccounts>>[number];

/** Whether a record's account is this connected one: no account named in the file counts as the platform's connected ones. */
function sameAccount(account: string | null, live: LiveAccount): boolean {
  if (!account || !account.trim()) return true;
  const d = digits(account);
  if (d.length >= 5 && d === digits(live.accountId)) return true;
  const n = norm(account);
  return n === norm(live.accountId) || (!!live.accountName && n === norm(live.accountName));
}

/** The connected account that already reports this platform's spend on `day` for `account`, if any. */
const coveredBy = (live: readonly LiveAccount[], platform: string, account: string | null, day: string) =>
  live.find((a) => a.provider === platform && a.coverage.from !== null && a.coverage.through !== null && day >= a.coverage.from && day <= a.coverage.through && sameAccount(account, a)) ?? null;

/**
 * What a file would import, without importing it: the columns found (and those still to choose), the
 * date format, each currency with its rate, every row it won't import with the reason, the first
 * rows as they'd be kept, and what to look out for: the same file imported before, days a connected
 * account already reports (those count once, from the account), and the owner's own advertising costs
 * over the same dates (which may be the same spend entered by hand).
 */
export async function previewImport(tx: Tx, scope: Scope, store: ImportStore, input: AdImportInput, now: Date) {
  const today = localDay(now, store.timezone);
  const p = prepare(input, store, today);
  const rec = await reconcile(tx, scope, input.platform, p.rows);
  const ready = p.rows.filter(isReady);
  const { removals, netChange, editedOverwritten } = changeOf(rec, !!input.replace);
  const updated = new Map(rec.updates.map((u) => [u.row, Number(u.rec.amount)]));

  // Each currency's rows: what they spent, and (with a rate) what they come to, row by row as imported.
  const byCurrency = new Map<string, { rows: number; spend: number; amount: number }>();
  for (const r of p.rows) {
    if (r.spend === null || !r.currency || r.problems.some((x) => x !== "no_rate")) continue;
    const c = byCurrency.get(r.currency) ?? { rows: 0, spend: 0, amount: 0 };
    c.rows += 1;
    c.spend += Math.round(r.spend * 100);
    c.amount += Math.round((r.amount ?? 0) * 100);
    byCurrency.set(r.currency, c);
  }
  const currencies = [...byCurrency].map(([currency, c]) => {
    const rate = currency === store.currency ? 1 : (input.rates?.[currency] ?? null);
    return { currency, rows: c.rows, spend: c.spend / 100, rate, amount: rate === null ? null : c.amount / 100 };
  });
  const needsRates = currencies.filter((c) => c.rate === null).map((c) => c.currency);
  const days = ready.flatMap((r) => [r.day!, r.endDay ?? r.day!]).sort();
  const from = days[0] ?? null;
  const to = days.at(-1) ?? null;

  const [sameFile, live, ownAds] = await Promise.all([
    tx.adCostImport.findFirst({ where: { ...where(scope), fileHash: p.fileHash, status: "imported" }, select: { id: true, fileName: true, createdAt: true }, orderBy: { createdAt: "desc" } }),
    liveAccounts(tx, scope, store.timezone, now),
    from && to
      ? tx.storeExpense.findMany({
          where: { ...where(scope), category: { in: ["marketing", "fixed_ads", "ad_spend_adjustment"] }, startsOn: { lte: to }, OR: [{ endsOn: null }, { endsOn: { gte: from } }] },
          select: { id: true, name: true, category: true, startsOn: true },
          take: 20,
        })
      : Promise.resolve([]),
  ]);
  let coveredRows = 0;
  for (const r of ready) if (coveredBy(live, input.platform, r.account, r.day!) || (r.endDay && coveredBy(live, input.platform, r.account, r.endDay))) coveredRows += 1;

  // A row that only waits for its currency's rate isn't a problem of the row: the currencies ask for it.
  const awaitsRate = (r: ImportRow) => r.problems.length > 0 && r.problems.every((x) => x === "no_rate");
  const problems = p.rows.filter((r) => !isReady(r) && !awaitsRate(r));
  const view = (r: ImportRow) => ({
    line: r.line,
    day: r.day,
    endDay: r.endDay,
    campaign: r.campaign,
    adSet: r.adSet,
    account: r.account,
    spend: r.spend,
    currency: r.currency,
    amount: r.amount,
    conversionValue: r.conversionValue,
    problems: r.problems,
    change: (updated.has(r) ? "updated" : "new") as RowChange,
    /** What the record held before, for a row that updates one. */
    was: updated.get(r) ?? null,
  });
  const removalView = (z: Removal) => ({
    day: z.rec.day,
    endDay: z.rec.endDay,
    campaign: z.rec.campaignName,
    adSet: z.rec.adSet,
    account: z.rec.account,
    was: Number(z.rec.amount),
    line: z.row?.line ?? null,
    reason: z.row ? ("no_spend" as const) : ("not_in_file" as const),
  });
  return {
    platform: input.platform,
    fileName: input.fileName,
    storeCurrency: store.currency,
    headers: p.headers,
    headerRow: p.headerRow + 1,
    detected: p.detected,
    mapping: p.mapping,
    missing: p.missing,
    dateFormat: p.dateFormat,
    dateAmbiguous: p.dateAmbiguous,
    fileCurrency: p.fileCurrency,
    currencies,
    needsRates,
    counts: {
      rows: p.rows.length,
      ready: ready.length,
      invalid: problems.filter((r) => !isSkipped(r)).length,
      skipped: p.rows.filter(isSkipped).length,
      /** Rows ready but for their currency's exchange rate. */
      awaitingRate: p.rows.filter(awaitsRate).length,
      duplicateInFile: p.rows.filter((r) => r.problems.includes("duplicate_in_file")).length,
      /** Rows whose record holds the same values: nothing to change. */
      alreadyImported: p.rows.filter((r) => r.problems.includes("already_imported")).length,
      /** Ready rows no earlier import has. */
      new: rec.creates.length,
      /** Ready rows whose earlier record they change (the latest upload wins). */
      updated: rec.updates.length,
      /** Records this upload takes to 0 (rows now with nothing spent; with replace, those it no longer has). */
      removed: removals.length,
      /** Records on the file's dates the file no longer has: taken to 0 only with replace. */
      notInFile: rec.stale.length,
      /** Hand-changed records this upload overwrites. */
      editedOverwritten,
    },
    replace: !!input.replace,
    /** How much the imported spend changes, in the store's currency (null while a rate is missing). */
    netChange: needsRates.length ? null : netChange,
    total: needsRates.length ? null : Math.round(ready.reduce((a, r) => a + (r.amount ?? 0) * 100, 0)) / 100,
    revenue: ready.some((r) => r.conversionValue !== null) && !needsRates.length ? Math.round(ready.reduce((a, r) => a + (r.conversionValue ?? 0) * (r.rate ?? 0) * 100, 0)) / 100 : null,
    from,
    to,
    sample: ready.slice(0, MAX_PREVIEW_ROWS).map(view),
    problems: problems.slice(0, MAX_LISTED_PROBLEMS).map(view),
    /** The records taken to 0 (or, without replace, that would be with it): the first ones. */
    removals: (input.replace ? removals : [...rec.zeroed, ...rec.stale]).slice(0, MAX_PREVIEW_ROWS).map(removalView),
    warnings: {
      sameFile: sameFile ? { id: sameFile.id, fileName: sameFile.fileName, importedAt: sameFile.createdAt.toISOString() } : null,
      /** Rows on days a connected account of the platform already reports: those days count the account's spend. */
      coveredByConnection: coveredRows,
      /** The owner's own advertising costs over the same dates: the same spend may be entered by hand. */
      manualAdCosts: ownAds,
    },
  };
}


/**
 * Imports a file: reads it again exactly as the preview did and keeps every ready row. Refused while a
 * required column isn't chosen, the dates could be read two ways, or a currency has no rate; and when
 * nothing is left to import. A row another import holds is never imported twice (the store's unique
 * fingerprint, even when two imports meet).
 */
export async function commitImport(tx: Tx, scope: Scope, store: ImportStore, input: AdImportInput, userId: string | null, now: Date) {
  const today = localDay(now, store.timezone);
  const p = prepare(input, store, today);
  if (p.missing.length) throw new AdImportError("Choose the columns for the date and the amount spent first.", 400, "mapping_incomplete", { missing: p.missing });
  if (p.rows.some((r) => r.problems.includes("ambiguous_date"))) throw new AdImportError("Choose the file's date format first.", 400, "date_format_needed");
  const noRate = [...new Set(p.rows.filter((r) => r.problems.includes("no_rate")).map((r) => r.currency))];
  if (noRate.length) throw new AdImportError("Give an exchange rate for each currency first.", 400, "rates_needed", { currencies: noRate });
  const rec = await reconcile(tx, scope, input.platform, p.rows);
  const replace = !!input.replace;
  const { removals } = changeOf(rec, replace);
  const ready = p.rows.filter(isReady);
  if (!ready.length && !removals.length)
    throw new AdImportError("Nothing changed: every row in this file is already imported with the same amount, or has a problem.", 409, "nothing_to_import");

  const fileDays = [...ready, ...removals.map((z) => z.row).filter((r): r is ImportRow => r !== null)].flatMap((r) => [r.day!, r.endDay ?? r.day!]);
  const staleDays = replace ? rec.stale.flatMap((z) => [z.rec.day, z.rec.endDay ?? z.rec.day]) : [];
  const days = [...fileDays, ...staleDays].sort();
  const rowsSkipped = p.rows.filter(isSkipped).length - rec.zeroed.length;
  const batch = await tx.adCostImport.create({
    data: {
      ...where(scope),
      platform: input.platform,
      fileName: input.fileName,
      fileHash: p.fileHash,
      currency: store.currency,
      rowsTotal: p.rows.length,
      rowsImported: 0,
      rowsSkipped,
      rowsInvalid: p.rows.filter((r) => !isReady(r) && !isSkipped(r)).length,
      totalAmount: 0,
      firstDay: days[0]!,
      lastDay: days.at(-1)!,
      mapping: p.mapping,
      dateFormat: p.dateFormat,
      rates: Object.fromEntries(ready.filter((r) => r.currency !== store.currency).map((r) => [r.currency, r.rate])),
      replaceMissing: replace,
      createdByUserId: userId,
    },
  });

  // New records. Another import that meets this one may have added the same a moment ago: those are skipped.
  let created = 0;
  for (let i = 0; i < rec.creates.length; i += 2000) {
    const res = await tx.adCostRecord.createMany({
      data: rec.creates.slice(i, i + 2000).map((r) => ({
        ...where(scope),
        importId: batch.id,
        platform: input.platform,
        day: r.day!,
        endDay: r.endDay,
        account: r.account,
        campaignId: r.campaignId,
        campaignName: r.campaign,
        adSet: r.adSet,
        ad: r.ad,
        spend: r.spend!,
        currency: r.currency!,
        rate: r.rate!,
        amount: r.amount!,
        revenue: revenueOf(r),
        conversions: r.conversions,
        impressions: r.impressions,
        clicks: r.clicks,
        fingerprint: rec.fpOf.get(r)!,
        line: r.line,
      })),
      skipDuplicates: true,
    });
    created += res.count;
  }

  // Records this file changes or takes to 0 move to it, keeping what they held. Each only if it is
  // still as it was read (another import or a hand change in between leaves it alone).
  const touched = new Set<string>();
  const move = async (old: AdCostRecord, data: Prisma.AdCostRecordUpdateManyMutationInput) => {
    const res = await tx.adCostRecord.updateMany({
      where: { ...where(scope), id: old.id, importId: old.importId, amount: old.amount, spend: old.spend },
      data: { ...data, importId: batch.id, history: pushHistory(old) },
    });
    if (res.count) touched.add(old.importId);
    return res.count;
  };
  let updated = 0;
  for (const { row: r, rec: old } of rec.updates) {
    updated += await move(old, { spend: r.spend!, currency: r.currency!, rate: r.rate!, amount: r.amount!, revenue: revenueOf(r), conversions: r.conversions, impressions: r.impressions, clicks: r.clicks, line: r.line });
  }
  let removed = 0;
  for (const { row: r, rec: old } of removals) {
    removed += await move(old, r ? { spend: 0, amount: 0, revenue: revenueOf(r), conversions: r.conversions, impressions: r.impressions, clicks: r.clicks, line: r.line } : { spend: 0, amount: 0, revenue: null, conversions: null, impressions: null, clicks: null });
  }
  if (!created && !updated && !removed) throw new AdImportError("Everything in this file was imported a moment ago.", 409, "nothing_to_import");

  for (const id of touched) await refreshBatch(tx, id);
  const total = await tx.adCostRecord.aggregate({ where: { importId: batch.id }, _sum: { amount: true } });
  const saved = await tx.adCostImport.update({
    where: { id: batch.id },
    data: {
      rowsImported: created + updated,
      rowsUpdated: updated,
      rowsRemoved: removed,
      // Rows another import added or changed a moment ago are left out too.
      rowsSkipped: rowsSkipped + (rec.creates.length - created) + (rec.updates.length - updated),
      totalAmount: total._sum.amount ?? 0,
    },
  });
  return importView(saved);
}

const importView = (b: AdCostImport) => ({
  id: b.id,
  platform: b.platform as AdImportPlatform,
  fileName: b.fileName,
  currency: b.currency,
  status: b.status as "imported" | "rolled_back",
  rowsTotal: b.rowsTotal,
  rowsImported: b.rowsImported,
  rowsSkipped: b.rowsSkipped,
  rowsInvalid: b.rowsInvalid,
  rowsUpdated: b.rowsUpdated,
  rowsRemoved: b.rowsRemoved,
  replaceMissing: b.replaceMissing,
  totalAmount: Number(b.totalAmount),
  firstDay: b.firstDay,
  lastDay: b.lastDay,
  rates: b.rates as Record<string, number>,
  createdAt: b.createdAt.toISOString(),
  createdByUserId: b.createdByUserId,
  rolledBackAt: b.rolledBackAt?.toISOString() ?? null,
});

const recordView = (r: AdCostRecord) => ({
  id: r.id,
  importId: r.importId,
  platform: r.platform as AdImportPlatform,
  day: r.day,
  endDay: r.endDay,
  account: r.account,
  campaign: r.campaignName,
  adSet: r.adSet,
  ad: r.ad,
  spend: Number(r.spend),
  currency: r.currency,
  rate: Number(r.rate),
  amount: Number(r.amount),
  revenue: money(r.revenue),
  line: r.line,
  edited: r.editedAt !== null,
});

/**
 * Imported spend in the store's currency, day by day and platform by platform, each day counted once:
 * a day a connected account of the platform reports (for the record's account) is left out, with
 * what was left out. `revenueCents`: the attributed revenue on the days counted, where the file had it
 * (`revenueKnown`: some record of the day carried one); `conversions` (hundredths) likewise;
 * `estimated`: some of the day's spend is a share of a run of days.
 */
async function importedDays(tx: Tx, scope: Scope, storeTimeZone: string, now: Date) {
  const [groups, live] = await Promise.all([
    tx.adCostRecord.groupBy({ by: ["platform", "account", "day", "endDay"], where: where(scope), _sum: { amount: true, revenue: true, conversions: true }, _count: { revenue: true, conversions: true } }),
    liveAccounts(tx, scope, storeTimeZone, now),
  ]);
  type Counted = { platform: string; day: string; cents: number; revenueCents: number; revenueKnown: boolean; conversions: number; conversionsKnown: boolean; estimated: boolean };
  const counted = new Map<string, Counted>();
  const left = new Map<string, number>();
  for (const g of groups) {
    const cents = Math.round(Number(g._sum.amount ?? 0) * 100);
    const revenue = Math.round(Number(g._sum.revenue ?? 0) * 100);
    const conversions = Math.round(Number(g._sum.conversions ?? 0) * 100);
    const revenueByDay = new Map(spreadCents(revenue, g.day, g.endDay).map((x) => [x.day, x.cents]));
    const conversionsByDay = new Map(spreadCents(conversions, g.day, g.endDay).map((x) => [x.day, x.cents]));
    for (const d of spreadCents(cents, g.day, g.endDay)) {
      if (coveredBy(live, g.platform, g.account, d.day)) {
        left.set(g.platform, (left.get(g.platform) ?? 0) + d.cents);
        continue;
      }
      const k = `${g.platform}|${d.day}`;
      const was = counted.get(k) ?? { platform: g.platform, day: d.day, cents: 0, revenueCents: 0, revenueKnown: false, conversions: 0, conversionsKnown: false, estimated: false };
      was.cents += d.cents;
      was.revenueCents += revenueByDay.get(d.day) ?? 0;
      was.revenueKnown ||= g._count.revenue > 0;
      was.conversions += conversionsByDay.get(d.day) ?? 0;
      was.conversionsKnown ||= g._count.conversions > 0;
      // A run of days (a monthly or yearly total) spread evenly: the day's share is an estimate.
      was.estimated ||= g.endDay !== null;
      counted.set(k, was);
    }
  }
  return { days: [...counted.values()], leftOut: Object.fromEntries([...left].map(([p, c]) => [p, c / 100])) as Partial<Record<AdImportPlatform, number>> };
}

/**
 * Imported spend for the ad analytics (reports/adAnalytics.ts): each platform's days as profit counts
 * them (importedDays), and the days each platform's imports cover, first to last: a day in them
 * without a row is a day nothing was spent; a day outside them is not reported by any file.
 */
export async function importedAdDays(tx: Tx, scope: Scope, storeTimeZone: string, now: Date) {
  const [{ days }, batches] = await Promise.all([
    importedDays(tx, scope, storeTimeZone, now),
    tx.adCostImport.findMany({ where: { ...where(scope), status: "imported", rowsImported: { gt: 0 } }, select: { platform: true, firstDay: true, lastDay: true, createdAt: true } }),
  ]);
  const coverage = batches.filter((b) => b.firstDay && b.lastDay).map((b) => ({ platform: b.platform as AdImportPlatform, from: b.firstDay!, to: b.lastDay! }));
  const lastImportAt = batches.reduce<Date | null>((a, b) => (!a || b.createdAt > a ? b.createdAt : a), null);
  return { days, coverage, lastImportAt: lastImportAt?.toISOString() ?? null };
}

/**
 * Imported spend by campaign over `range`, as profit counts it: each record's days inside the range
 * (a run of days spread evenly), the days a connected account reports left out.
 */
export async function importedCampaigns(tx: Tx, scope: Scope, storeTimeZone: string, now: Date, range: { from: string; to: string }) {
  const [groups, live] = await Promise.all([
    tx.adCostRecord.groupBy({
      by: ["platform", "account", "campaignName", "day", "endDay"],
      where: { ...where(scope), day: { lte: range.to }, OR: [{ endDay: null, day: { gte: range.from } }, { endDay: { gte: range.from } }] },
      _sum: { amount: true, revenue: true, conversions: true },
      _count: { revenue: true, conversions: true },
    }),
    liveAccounts(tx, scope, storeTimeZone, now),
  ]);
  const by = new Map<string, { platform: AdImportPlatform; name: string; cents: number; revenueCents: number | null; conversions: number | null }>();
  for (const g of groups) {
    const share = (total: number) => new Map(spreadCents(total, g.day, g.endDay).map((x) => [x.day, x.cents]));
    const revenue = share(Math.round(Number(g._sum.revenue ?? 0) * 100));
    const conversions = share(Math.round(Number(g._sum.conversions ?? 0) * 100));
    const k = `${g.platform}|${g.campaignName.toLowerCase()}`;
    const c = by.get(k) ?? { platform: g.platform as AdImportPlatform, name: g.campaignName, cents: 0, revenueCents: null, conversions: null };
    for (const d of spreadCents(Math.round(Number(g._sum.amount ?? 0) * 100), g.day, g.endDay)) {
      if (d.day < range.from || d.day > range.to || coveredBy(live, g.platform, g.account, d.day)) continue;
      c.cents += d.cents;
      if (g._count.revenue > 0) c.revenueCents = (c.revenueCents ?? 0) + (revenue.get(d.day) ?? 0);
      if (g._count.conversions > 0) c.conversions = (c.conversions ?? 0) + (conversions.get(d.day) ?? 0);
    }
    by.set(k, c);
  }
  return [...by.values()]
    .filter((c) => c.cents > 0)
    .map((c) => ({ platform: c.platform, name: c.name, spend: c.cents / 100, revenue: c.revenueCents === null ? null : c.revenueCents / 100, conversions: c.conversions === null ? null : c.conversions / 100 }));
}

/**
 * Imported advertising costs as the owner's costs profit reads (expenseTerms): one cost paid once a
 * day per platform, in the advertising section, under the platform's imported category.
 */
export async function importedAdCosts(tx: Tx, scope: Scope, storeTimeZone: string, now = new Date()): Promise<ProfitCost[]> {
  const { days } = await importedDays(tx, scope, storeTimeZone, now);
  return days
    .filter((d) => d.cents !== 0)
    .map((d) => ({
      category: IMPORTED_AD_CATEGORY[d.platform as AdImportPlatform],
      section: "advertising" as const,
      method: "amount" as const,
      amount: d.cents / 100,
      cadence: "once" as const,
      startsOn: d.day,
      endsOn: d.day,
    }));
}

/**
 * The store's net sales against the imported spend on the same days (MER, as docs/kpis.md defines
 * it): every sale the store made, whatever brought it, per unit of spend. It answers where the files
 * carry no conversion value, so the return on the spend isn't left blank. Only days from the store's
 * first day of sales on (`daily_store_metrics`) count, on both sides: before that bizinsights holds no
 * sales to set the spend against. Null when no such day had spend.
 */
async function salesPerSpend(tx: Tx, scope: Scope, days: ReadonlyArray<{ day: string; cents: number }>) {
  const spent = new Map<string, number>();
  for (const d of days) if (d.cents > 0) spent.set(d.day, (spent.get(d.day) ?? 0) + d.cents);
  if (!spent.size) return null;
  const sorted = [...spent.keys()].sort();
  const rows = await dailyRows(tx, scope.ws, scope.storeId, { from: sorted[0]!, to: sorted[sorted.length - 1]! });
  if (!rows.length) return null;
  const firstSales = rows[0]!.day;
  const sales = new Map(rows.map((r) => [r.day, Math.round((r.grossSales - r.discounts - r.refunds) * 100)]));
  let spendCents = 0;
  let salesCents = 0;
  let from: string | null = null;
  for (const day of sorted) {
    if (day < firstSales) continue;
    from ??= day;
    spendCents += spent.get(day)!;
    salesCents += sales.get(day) ?? 0;
  }
  if (spendCents <= 0) return null;
  return { sales: salesCents / 100, spend: spendCents / 100, value: Math.round((salesCents / spendCents) * 100) / 100, from: from!, to: sorted[sorted.length - 1]! };
}

/**
 * The import page's figures and history: imported spend by platform and in all, month by month and
 * year by year (as profit counts it: days a connected account reports left out, and said how much),
 * the return on that spend where the files carried the attributed revenue, and every import, newest
 * first.
 */
export async function importOverview(tx: Tx, scope: Scope, store: ImportStore, now: Date) {
  const [{ days, leftOut }, imports] = await Promise.all([
    importedDays(tx, scope, store.timezone, now),
    tx.adCostImport.findMany({ where: where(scope), orderBy: { createdAt: "desc" }, take: 200 }),
  ]);
  const sum = (p?: string) => days.filter((d) => !p || d.platform === p).reduce((a, d) => a + d.cents, 0) / 100;
  // ROAS only over the days whose records carried a revenue.
  const withRevenue = days.filter((d) => d.revenueCents > 0);
  const revenue = withRevenue.reduce((a, d) => a + d.revenueCents, 0) / 100;
  const revenueSpend = withRevenue.reduce((a, d) => a + d.cents, 0) / 100;
  return {
    currency: store.currency,
    totals: { meta: sum("meta"), google: sum("google"), total: sum() },
    /** Imported spend not counted because a connected account reports those days. */
    leftOut,
    roas: withRevenue.length && revenueSpend > 0 ? { revenue, spend: revenueSpend, value: Math.round((revenue / revenueSpend) * 100) / 100 } : null,
    mer: await salesPerSpend(tx, scope, days),
    ...trendOf(days),
    imports: imports.map(importView),
  };
}

/** Imported records, newest day first, a page at a time: one import's, or one platform's. */
export async function listRecords(tx: Tx, scope: Scope, q: { importId?: string; platform?: AdImportPlatform; page: number; pageSize: number }) {
  const filter = { ...where(scope), ...(q.importId ? { importId: q.importId } : {}), ...(q.platform ? { platform: q.platform } : {}) };
  const [rows, total] = await Promise.all([
    tx.adCostRecord.findMany({ where: filter, orderBy: [{ day: "desc" }, { line: "asc" }], skip: q.page * q.pageSize, take: q.pageSize }),
    tx.adCostRecord.count({ where: filter }),
  ]);
  return { records: rows.map(recordView), total, page: q.page, pageSize: q.pageSize };
}

const notFound = () => new AdImportError("Not found", 404, "not_found");

/** Brings a batch's total and count in line with its records (after a record is changed or removed). */
async function refreshBatch(tx: Tx, importId: string) {
  const agg = await tx.adCostRecord.aggregate({ where: { importId, NOT: { amount: 0 } }, _sum: { amount: true }, _count: true });
  await tx.adCostImport.update({ where: { id: importId }, data: { totalAmount: agg._sum.amount ?? 0, rowsImported: agg._count } });
}

/**
 * Changes an imported record: its spend (in its own currency, at its own rate), its day, its campaign.
 * Its fingerprint follows, so a change that makes it another record's twin is refused.
 */
export async function updateRecord(tx: Tx, scope: Scope, id: string, input: AdRecordUpdate, userId: string | null, today: string) {
  const r = await tx.adCostRecord.findFirst({ where: { ...where(scope), id } });
  if (!r) throw notFound();
  if (input.day && input.day > today) throw new AdImportError("The day can't be in the future.", 400, "future_date");
  const day = input.day ?? r.day;
  // A run of days keeps its length when its first day moves.
  const endDay = r.endDay && input.day ? shiftEnd(r.day, r.endDay, day) : r.endDay;
  const campaign = input.campaign ?? r.campaignName;
  const spend = input.spend ?? Number(r.spend);
  const rate = Number(r.rate);
  const key = recordKey(r.platform as AdImportPlatform, { account: r.account, campaign, campaignId: input.campaign ? null : r.campaignId, adSet: r.adSet, ad: r.ad, day, endDay });
  try {
    const saved = await tx.adCostRecord.update({
      where: { id },
      data: {
        day,
        endDay,
        campaignName: campaign,
        ...(input.campaign ? { campaignId: null } : {}),
        spend,
        amount: Math.round(spend * rate * 100) / 100,
        fingerprint: sha256(key),
        editedByUserId: userId,
        editedAt: new Date(),
      },
    });
    await refreshBatch(tx, r.importId);
    return { before: recordView(r), after: recordView(saved) };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new AdImportError("Another imported record already has this campaign on this day.", 409, "duplicate_record");
    throw err;
  }
}

function shiftEnd(from: string, end: string, newFrom: string) {
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
  return new Date(ms(end) + (ms(newFrom) - ms(from))).toISOString().slice(0, 10);
}

/** Removes one imported record. */
export async function deleteRecord(tx: Tx, scope: Scope, id: string) {
  const r = await tx.adCostRecord.findFirst({ where: { ...where(scope), id } });
  if (!r) throw notFound();
  await tx.adCostRecord.delete({ where: { id } });
  await refreshBatch(tx, r.importId);
  return recordView(r);
}

/**
 * Rolls a whole import back: the records it added go; those it changed or took to 0 get back the
 * values they had, from the last import of their history that still stands (none left: they go too).
 * The import stays in the history as rolled back.
 */
export async function rollbackImport(tx: Tx, scope: Scope, id: string, userId: string | null) {
  const b = await tx.adCostImport.findFirst({ where: { ...where(scope), id } });
  if (!b) throw notFound();
  if (b.status === "rolled_back") throw new AdImportError("This import was already rolled back.", 409, "already_rolled_back");
  const owned = await tx.adCostRecord.findMany({ where: { ...where(scope), importId: id } });
  const earlier = [...new Set(owned.flatMap((r) => historyOf(r).map((h) => h.importId)))].filter((x) => x !== id);
  const standing = new Set(
    earlier.length ? (await tx.adCostImport.findMany({ where: { ...where(scope), id: { in: earlier }, status: "imported" }, select: { id: true } })).map((x) => x.id) : [],
  );
  const gone: string[] = [];
  const touched = new Set<string>();
  let restored = 0;
  for (const r of owned) {
    const h = historyOf(r);
    let at = h.length - 1;
    while (at >= 0 && !standing.has(h[at]!.importId)) at -= 1;
    if (at < 0) {
      gone.push(r.id);
      continue;
    }
    const was = h[at]!;
    await tx.adCostRecord.update({
      where: { id: r.id },
      data: {
        importId: was.importId,
        spend: was.spend,
        currency: was.currency,
        rate: was.rate,
        amount: was.amount,
        revenue: was.revenue,
        // Snapshots from before conversions were read have none.
        conversions: was.conversions ?? null,
        impressions: was.impressions,
        clicks: was.clicks,
        line: was.line,
        history: h.slice(0, at) as unknown as Prisma.InputJsonValue,
      },
    });
    touched.add(was.importId);
    restored += 1;
  }
  const { count } = gone.length ? await tx.adCostRecord.deleteMany({ where: { ...where(scope), id: { in: gone } } }) : { count: 0 };
  for (const t of touched) await refreshBatch(tx, t);
  const saved = await tx.adCostImport.update({ where: { id }, data: { status: "rolled_back", rolledBackAt: new Date(), rolledBackByUserId: userId } });
  return { import: importView(saved), removed: count, restored, amount: Number(b.totalAmount) };
}

/**
 * What profit needs to let an import stand in for a connected account on days that account has no
 * history for: the connected accounts' coverage, and the days each platform's imports cover (a file's
 * first to last day: a day in it without a row is a day nothing was spent).
 */
export async function importCoverage(tx: Tx, scope: Scope, storeTimeZone: string, now: Date) {
  const [live, batches] = await Promise.all([
    liveAccounts(tx, scope, storeTimeZone, now),
    tx.adCostImport.findMany({ where: { ...where(scope), status: "imported", rowsImported: { gt: 0 } }, select: { platform: true, firstDay: true, lastDay: true } }),
  ]);
  const imported = new Map<string, Array<{ from: string; to: string }>>();
  for (const b of batches) if (b.firstDay && b.lastDay) imported.set(b.platform, [...(imported.get(b.platform) ?? []), { from: b.firstDay, to: b.lastDay }]);
  /**
   * A day's connected spend by platform with the gaps an import fills: a platform no connected account
   * of covers on `day` whose imports do counts 0 from its accounts (the import's costs carry its
   * spend). Null when a gap is left.
   */
  return (day: string, by: Record<string, number | null>): Record<string, number | null> =>
    Object.fromEntries(
      Object.entries(by).map(([p, v]) => {
        if (v !== null) return [p, v];
        const accountCovers = live.some((a) => a.provider === p && a.coverage.from !== null && a.coverage.through !== null && day >= a.coverage.from && day <= a.coverage.through);
        const importCovers = (imported.get(p) ?? []).some((r) => day >= r.from && day <= r.to);
        return [p, !accountCovers && importCovers ? 0 : null];
      }),
    );
}
