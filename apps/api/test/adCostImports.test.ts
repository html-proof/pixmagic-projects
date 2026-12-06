import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { systemDb, type Store } from "@app/db";
import { clean, createStore, createWorkspace, setup, signIn, teardown, type TestCtx } from "./helpers.js";

/**
 * Advertising costs imported from CSV files (…/ad-cost-imports), end to end: the preview and every row
 * it won't import with its reason, the import, the same file or rows again, other currencies at the
 * merchant's rate, the imported spend in profit and loss (and never twice with a connected account),
 * changing and removing records, rolling an import back, and who may do what.
 */

let ctx: TestCtx;
beforeAll(async () => (ctx = await setup()));
afterAll(async () => teardown(ctx));
beforeEach(async () => clean(ctx));

type Headers = Record<string, string>;
const call = (method: string, url: string, headers: Headers = {}, payload?: unknown) => ctx.app.inject({ method, url, headers, payload });
function ok<T = any>(res: Awaited<ReturnType<typeof call>>, status = 200): T { // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(res.statusCode, res.body).toBe(status);
  return res.json();
}

const MONTH = "2026-09";
const DAY = "2026-09-02";

async function owner(name = "owner") {
  const a = await signIn(ctx, `adimp-${name}`, `${name}@adimp.test`);
  const ws = await createWorkspace(ctx, a.headers, `Ads ${name}`);
  const store = await createStore(ws, `adimp-${name}.myshopify.com`, ["read_orders", "read_products"], { timezone: "UTC", currency: "INR", name: "Ads Shop", ordersHistoryFrom: new Date(0) });
  return { a, ws, store };
}

/** ₹10,000 of sales on `day`. */
async function sell(store: Store, day: string) {
  await systemDb.dailyStoreMetrics.create({ data: { workspaceId: store.workspaceId, storeId: store.id, day, grossSales: 10_000, totalSales: 10_000, orders: 1, units: 10, orderValue: 10_000 } });
}

const url = (ws: string, storeId: string, rest = "") => `/workspaces/${ws}/stores/${storeId}/ad-cost-imports${rest}`;

const META_CSV = [
  "Reporting starts,Reporting ends,Account name,Campaign name,Amount spent (INR),Purchases conversion value",
  `${DAY},${DAY},Acme,Spring,1500,6000`,
  `2026-09-03,2026-09-03,Acme,Spring,500,`,
  `2026-09-03,2026-09-03,Acme,Spring,500,`,
  `2026-09-04,2026-09-04,Acme,Spring,oops,`,
  `2026-09-05,2026-09-05,Acme,Spring,0,`,
].join("\n");
const meta = (over: Record<string, unknown> = {}) => ({ platform: "meta", fileName: "meta-sept.csv", content: META_CSV, ...over });

describe("advertising cost imports", () => {
  it("previews every row, imports the good ones, and counts them in profit and loss", async () => {
    const { a, ws, store } = await owner();
    await sell(store, DAY);
    const before = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/profit?month=${MONTH}`, a.headers));
    const dayBefore = before.days.find((d: { from: string }) => d.from === DAY);

    const p = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta()));
    expect(p.missing).toEqual([]);
    expect(p.fileCurrency).toBe("INR");
    expect(p.counts).toEqual({ rows: 5, ready: 2, invalid: 1, skipped: 2, awaitingRate: 0, duplicateInFile: 1, alreadyImported: 0, new: 2, updated: 0, removed: 0, notInFile: 0, editedOverwritten: 0 });
    expect(p.netChange).toBe(2000);
    expect(p.total).toBe(2000);
    expect(p.from).toBe(DAY);
    expect(p.to).toBe("2026-09-03");
    expect(p.problems.map((r: { line: number; problems: string[] }) => [r.line, r.problems])).toEqual([
      [4, ["duplicate_in_file"]],
      [5, ["invalid_spend"]],
      [6, ["no_spend"]],
    ]);
    // The preview changed nothing.
    expect(await systemDb.adCostRecord.count()).toBe(0);

    const done = ok(await call("POST", url(ws, store.id), a.headers, meta()), 201);
    expect(done.import).toMatchObject({ platform: "meta", status: "imported", rowsTotal: 5, rowsImported: 2, rowsSkipped: 2, rowsInvalid: 1, totalAmount: 2000, firstDay: DAY, lastDay: "2026-09-03" });

    const ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals).toEqual({ meta: 2000, google: 0, total: 2000 });
    expect(ov.monthly).toEqual([{ period: MONTH, meta: 2000, google: 0, total: 2000 }]);
    expect(ov.roas).toEqual({ revenue: 6000, spend: 1500, value: 4 });
    // The store's own sales against the same days' spend: ₹10,000 on the 2nd, none on the 3rd.
    expect(ov.mer).toEqual({ sales: 10_000, spend: 2000, value: 5, from: DAY, to: "2026-09-03" });
    expect(ov.imports).toHaveLength(1);

    // Profit and loss takes the ₹1,500 off that day, as an advertising cost of its own.
    const after = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/profit?month=${MONTH}`, a.headers));
    const day = after.days.find((d: { from: string }) => d.from === DAY);
    expect(day.advertising).toBe((dayBefore.advertising ?? 0) + 1500);
    expect(day.yours.byCategory).toContainEqual({ category: "imported_ads:meta", section: "advertising", amount: 1500 });
    expect(day.afterKnownCosts ?? day.operatingProfit).toBe((dayBefore.afterKnownCosts ?? dayBefore.operatingProfit) - 1500);
    // Imported costs aren't counted as costs the owner keeps.
    expect(after.setup.costsCount).toBe(0);
  });

  it("without a conversion value, sets the store's own sales against the spend, from its first day of sales", async () => {
    const { a, ws, store } = await owner("nomer");
    const csv = ["Day,Campaign,Cost", `2026-09-01,Search,400`, `${DAY},Search,1000`, `2026-09-03,Search,1000`].join("\n");
    ok(await call("POST", url(ws, store.id), a.headers, { platform: "google", fileName: "g.csv", content: csv }), 201);
    // No sales held for any of those days: nothing to set the spend against.
    let ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.roas).toBeNull();
    expect(ov.mer).toBeNull();
    // Sales from the 2nd on: the 1st's spend is left out on both sides.
    await sell(store, DAY);
    ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.roas).toBeNull();
    expect(ov.mer).toEqual({ sales: 10_000, spend: 2000, value: 5, from: DAY, to: "2026-09-03" });
  });

  it("never imports the same spend twice", async () => {
    const { a, ws, store } = await owner();
    ok(await call("POST", url(ws, store.id), a.headers, meta()), 201);
    const again = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta()));
    expect(again.warnings.sameFile).toMatchObject({ fileName: "meta-sept.csv" });
    expect(again.counts).toMatchObject({ ready: 0, alreadyImported: 2 });
    const refused = await call("POST", url(ws, store.id), a.headers, meta());
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("nothing_to_import");
    // Another file with one new day and one already imported: only the new day.
    const more = ["Day,Account,Campaign,Spend", `2026-09-03,acme,spring,500`, `2026-09-06,Acme,Spring,700`].join("\n");
    const second = ok(await call("POST", url(ws, store.id), a.headers, meta({ fileName: "more.csv", content: more })), 201);
    expect(second.import).toMatchObject({ rowsImported: 1, rowsSkipped: 1, totalAmount: 700 });
  });

  it("keeps imports in step with a newer upload: changed amounts replace, nothing counts twice, a roll back puts them back", async () => {
    const { a, ws, store } = await owner();
    await sell(store, DAY);
    const first = ["Day,Account,Campaign,Spend", `${DAY},Acme,Spring,1000`, `2026-09-03,Acme,Spring,500`, `2026-09-03,Acme,Summer,300`].join("\n");
    const one = ok(await call("POST", url(ws, store.id), a.headers, meta({ fileName: "v1.csv", content: first })), 201);
    expect(one.import).toMatchObject({ rowsImported: 3, totalAmount: 1800 });

    // The same report exported again later: the 2nd's spend went up, Summer now spent nothing, a new day.
    const second = ["Day,Account,Campaign,Spend", `${DAY},Acme,Spring,1250`, `2026-09-03,Acme,Spring,500`, `2026-09-03,Acme,Summer,0`, `2026-09-04,Acme,Spring,200`].join("\n");
    const p = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ fileName: "v2.csv", content: second })));
    expect(p.counts).toMatchObject({ ready: 2, new: 1, updated: 1, alreadyImported: 1, removed: 1, notInFile: 0 });
    // +200 new, +250 changed, −300 taken to 0.
    expect(p.netChange).toBe(150);
    expect(p.sample.find((r: { day: string }) => r.day === DAY)).toMatchObject({ change: "updated", amount: 1250, was: 1000 });
    expect(p.removals).toEqual([expect.objectContaining({ campaign: "Summer", was: 300, reason: "no_spend" })]);
    // The preview changed nothing.
    expect((await systemDb.adCostRecord.aggregate({ _sum: { amount: true } }))._sum.amount?.toNumber()).toBe(1800);

    const two = ok(await call("POST", url(ws, store.id), a.headers, meta({ fileName: "v2.csv", content: second })), 201);
    expect(two.import).toMatchObject({ rowsImported: 2, rowsUpdated: 1, rowsRemoved: 1, totalAmount: 1450 });
    let ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.meta).toBe(1950);
    // The first import keeps only what is still its own.
    expect(ov.imports.find((i: { id: string }) => i.id === one.import.id)).toMatchObject({ rowsImported: 1, totalAmount: 500 });
    // One record per campaign and day, however many uploads.
    expect(await systemDb.adCostRecord.count()).toBe(4);
    const pl = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/profit?month=${MONTH}`, a.headers));
    expect(pl.days.find((d: { from: string }) => d.from === DAY).yours.byCategory).toContainEqual({ category: "imported_ads:meta", section: "advertising", amount: 1250 });

    // The same newer file again: nothing changes.
    expect((await call("POST", url(ws, store.id), a.headers, meta({ fileName: "v2.csv", content: second }))).json().error).toBe("nothing_to_import");

    // A complete export of the 3rd and 4th only, without Spring on the 3rd: offered, replaced only when asked.
    const third = ["Day,Account,Campaign,Spend", `2026-09-04,Acme,Spring,200`, `2026-09-03,Acme,Winter,90`].join("\n");
    const offer = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ fileName: "v3.csv", content: third })));
    expect(offer.counts).toMatchObject({ new: 1, notInFile: 1, removed: 0 });
    expect(offer.netChange).toBe(90);
    const replacing = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ fileName: "v3.csv", content: third, replace: true })));
    expect(replacing.counts).toMatchObject({ new: 1, removed: 1 });
    expect(replacing.netChange).toBe(-410);
    const three = ok(await call("POST", url(ws, store.id), a.headers, meta({ fileName: "v3.csv", content: third, replace: true })), 201);
    expect(three.import).toMatchObject({ rowsImported: 1, rowsRemoved: 1, replaceMissing: true });
    ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.meta).toBe(1250 + 200 + 90);

    // Rolling the replacing upload back puts Spring on the 3rd back; rolling the second back puts the first's values back.
    const back3 = ok(await call("POST", url(ws, store.id, `/${three.import.id}/rollback`), a.headers));
    expect(back3).toMatchObject({ removed: 1, restored: 1 });
    expect(ok(await call("GET", url(ws, store.id), a.headers)).totals.meta).toBe(1950);
    const back2 = ok(await call("POST", url(ws, store.id, `/${two.import.id}/rollback`), a.headers));
    expect(back2).toMatchObject({ removed: 1, restored: 2 });
    ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.meta).toBe(1800);
    expect(ov.imports.find((i: { id: string }) => i.id === one.import.id)).toMatchObject({ rowsImported: 3, totalAmount: 1800 });
  });

  it("asks for a rate for another currency, and converts at it", async () => {
    const { a, ws, store } = await owner();
    const usd = ["Day,Campaign,Currency code,Cost", `${DAY},Search,USD,10.00`].join("\n");
    const p = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, { platform: "google", fileName: "g.csv", content: usd }));
    expect(p.needsRates).toEqual(["USD"]);
    expect(p.total).toBeNull();
    // Waiting for a rate isn't an error of the row: it isn't listed among the problems.
    expect(p.counts).toMatchObject({ awaitingRate: 1, invalid: 0 });
    expect(p.problems).toEqual([]);
    expect(p.currencies).toEqual([{ currency: "USD", rows: 1, spend: 10, rate: null, amount: null }]);
    const refused = await call("POST", url(ws, store.id), a.headers, { platform: "google", fileName: "g.csv", content: usd });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe("rates_needed");
    const done = ok(await call("POST", url(ws, store.id), a.headers, { platform: "google", fileName: "g.csv", content: usd, rates: { USD: 84.25 } }), 201);
    expect(done.import).toMatchObject({ totalAmount: 842.5, rates: { USD: 84.25 } });
    const rec = ok(await call("GET", url(ws, store.id, `/records?importId=${done.import.id}`), a.headers));
    expect(rec.records[0]).toMatchObject({ spend: 10, currency: "USD", rate: 84.25, amount: 842.5 });
  });

  it("asks for the date format and the columns it can't find", async () => {
    const { a, ws, store } = await owner();
    const p = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ content: "When,How much\n01/02/2026,10\n03/04/2026,5" })));
    expect(p.missing).toEqual(["date", "spend"]);
    expect(p.headers).toEqual(["When", "How much"]);
    const mapped = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ content: "When,How much\n01/02/2026,10\n03/04/2026,5", mapping: { date: 0, spend: 1 } })));
    expect(mapped.dateAmbiguous).toBe(true);
    expect((await call("POST", url(ws, store.id), a.headers, meta({ content: "When,How much\n01/02/2026,10", mapping: { date: 0, spend: 1 } }))).json().error).toBe("date_format_needed");
    const done = ok(await call("POST", url(ws, store.id), a.headers, meta({ content: "When,How much\n01/02/2026,10", mapping: { date: 0, spend: 1 }, dateFormat: "dmy" })), 201);
    expect(done.import.firstDay).toBe("2026-02-01");
    // Not a CSV file at all.
    expect((await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ fileName: "report.xlsx" }))).json().error).toBe("not_csv");
    expect((await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ content: "PK\u0003\u0004binary" }))).json().error).toBe("not_csv");
  });

  it("counts a day a connected account reports from the account, never from the file as well", async () => {
    const { a, ws, store } = await owner();
    await sell(store, DAY);
    await sell(store, "2026-08-15");
    ok(await call("PUT", `/workspaces/${ws}/stores/${store.id}/expenses/settings`, a.headers, { completeFrom: "2020-01-01" }));
    // A Meta account connected since September, reporting ₹1,500 on the 2nd.
    const c = await systemDb.adConnection.create({
      data: { workspaceId: ws, storeId: store.id, provider: "meta", accountId: "act_777", accountName: "Acme", currency: "INR", timezone: "UTC", accessTokenEnc: "x", tokenKeyVersion: 1, historyFrom: "2026-09-01", syncedThrough: "2026-10-31", lastSyncedAt: new Date() },
    });
    await systemDb.adCampaignDaily.create({ data: { workspaceId: ws, storeId: store.id, connectionId: c.id, provider: "meta", accountId: "act_777", campaignId: "1", campaignName: "Spring", day: DAY, spend: 1500 } });
    // A file of the same account for August and September, and a row of another Meta account in September.
    const csv = ["Day,Account name,Campaign name,Amount spent", `2026-08-15,Acme,Spring,400`, `${DAY},Acme,Spring,1500`, `${DAY},Other brand,Promo,250`].join("\n");
    const p = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ content: csv })));
    expect(p.warnings.coveredByConnection).toBe(1);
    ok(await call("POST", url(ws, store.id), a.headers, meta({ content: csv })), 201);

    const ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.meta).toBe(650);
    expect(ov.leftOut).toEqual({ meta: 1500 });

    const aug = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/profit?month=2026-08`, a.headers));
    // Before the account's history: the file stands in, so the day's profit is known.
    expect(aug.days.find((d: { from: string }) => d.from === "2026-08-15")).toMatchObject({ adSpend: 0, advertising: 400, gaps: [] });
    const sep = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/profit?month=${MONTH}`, a.headers));
    // The account's ₹1,500 and the other account's ₹250, never the file's ₹1,500 again.
    expect(sep.days.find((d: { from: string }) => d.from === DAY)).toMatchObject({ adSpend: 1500, advertising: 1750 });
  });

  it("changes, removes and rolls back what was imported", async () => {
    const { a, ws, store } = await owner();
    const done = ok(await call("POST", url(ws, store.id), a.headers, meta()), 201);
    const { records } = ok(await call("GET", url(ws, store.id, "/records"), a.headers));
    expect(records).toHaveLength(2);
    const first = records.find((r: { day: string }) => r.day === DAY);
    const changed = ok(await call("PATCH", url(ws, store.id, `/records/${first.id}`), a.headers, { spend: 1200 }));
    expect(changed.record).toMatchObject({ spend: 1200, amount: 1200, edited: true });
    // Moving it onto the other record's day and campaign would make two of the same spend.
    expect((await call("PATCH", url(ws, store.id, `/records/${first.id}`), a.headers, { day: "2026-09-03" })).statusCode).toBe(409);
    expect((await call("PATCH", url(ws, store.id, `/records/${first.id}`), a.headers, { day: "2999-01-01" })).statusCode).toBe(400);
    let ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.total).toBe(1700);
    expect(ov.imports[0]).toMatchObject({ totalAmount: 1700, rowsImported: 2 });

    ok(await call("DELETE", url(ws, store.id, `/records/${first.id}`), a.headers));
    ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.total).toBe(500);

    const back = ok(await call("POST", url(ws, store.id, `/${done.import.id}/rollback`), a.headers));
    expect(back).toMatchObject({ removed: 1, import: { status: "rolled_back" } });
    ov = ok(await call("GET", url(ws, store.id), a.headers));
    expect(ov.totals.total).toBe(0);
    expect(ov.imports[0].status).toBe("rolled_back");
    expect((await call("POST", url(ws, store.id, `/${done.import.id}/rollback`), a.headers)).statusCode).toBe(409);
    // Rolled back, the same file imports again.
    ok(await call("POST", url(ws, store.id), a.headers, meta()), 201);
    const audit = await systemDb.auditLog.findMany({ where: { workspaceId: ws, action: { startsWith: "ad_costs." } }, orderBy: { createdAt: "asc" } });
    expect(audit.map((e) => e.action)).toEqual(["ad_costs.imported", "ad_costs.record_changed", "ad_costs.record_removed", "ad_costs.rolled_back", "ad_costs.imported"]);
  });

  it("lets those who see the costs read imports, and only those who manage costs change them", async () => {
    const { a, ws, store } = await owner();
    ok(await call("POST", url(ws, store.id), a.headers, meta()), 201);
    const reader = await signIn(ctx, "adimp-reader", "reader@adimp.test");
    await systemDb.membership.create({ data: { workspaceId: ws, userId: reader.user.id, role: "custom", permissions: ["finance.breakdown"] } });
    ok(await call("GET", url(ws, store.id), reader.headers));
    expect((await call("POST", url(ws, store.id, "/preview"), reader.headers, meta())).statusCode).toBe(403);
    expect((await call("POST", url(ws, store.id), reader.headers, meta({ fileName: "x.csv" }))).statusCode).toBe(403);
    const other = await owner("other");
    expect((await call("GET", url(ws, store.id), other.a.headers)).statusCode).toBe(404);
    expect((await call("GET", url(other.ws, store.id), other.a.headers)).statusCode).toBe(404);
    const { records } = ok(await call("GET", url(ws, store.id, "/records"), a.headers));
    expect((await call("DELETE", url(other.ws, other.store.id, `/records/${records[0].id}`), other.a.headers)).statusCode).toBe(404);
  });

  it("adds the imported days to the dashboard's ad spend and returns, with conversions, and never a connected account's day twice", async () => {
    const { a, ws, store } = await owner("returns");
    await sell(store, DAY);
    const c = await systemDb.adConnection.create({
      data: { workspaceId: ws, storeId: store.id, provider: "meta", accountId: "act_888", accountName: "Acme", currency: "INR", timezone: "UTC", accessTokenEnc: "x", tokenKeyVersion: 1, historyFrom: "2026-09-03", syncedThrough: "2026-10-31", lastSyncedAt: new Date() },
    });
    await systemDb.adCampaignDaily.create({ data: { workspaceId: ws, storeId: store.id, connectionId: c.id, provider: "meta", accountId: "act_888", campaignId: "1", campaignName: "Spring", day: "2026-09-03", spend: 300, purchases: 1, purchaseValue: 900 } });
    // The 3rd is the account's (its history starts then): the file's row for it is left out. The 1st spent nothing.
    const csv = [
      "Day,Account name,Campaign name,Amount spent (INR),Purchases,Purchases conversion value",
      `2026-09-01,Acme,Spring,0,,`,
      `${DAY},Acme,Spring,1500,3,6000`,
      `2026-09-03,Acme,Spring,999,9,9999`,
    ].join("\n");
    const p = ok(await call("POST", url(ws, store.id, "/preview"), a.headers, meta({ content: csv })));
    expect(p.detected.conversions).toBe(4);
    ok(await call("POST", url(ws, store.id), a.headers, meta({ content: csv })), 201);
    const rec = await systemDb.adCostRecord.findFirst({ where: { storeId: store.id, day: DAY } });
    expect(Number(rec!.conversions)).toBe(3);

    const r = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/ad-returns?preset=custom&from=2026-09-01&to=2026-09-05&grain=day`, a.headers));
    expect(r.currency).toBe("INR");
    const t = r.analysis.total;
    // ₹1,500 from the file on the 2nd, ₹300 from the account on the 3rd (never the file's ₹999 as well).
    expect(t.spend).toBe(1800);
    expect(t.revenue).toBe(6900);
    expect(t.conversions).toBe(4);
    expect(t.roas).toBe(3.8333);
    expect(t.contribution).toBe(5100);
    expect(t.costPerConversion).toBe(450);
    // The store's sales are its own, never the ads' credited sales.
    expect(t.sales).toBe(10_000);
    // The 1st: no source reports it (the file's row spent nothing, so its days start on the 2nd), so it
    // isn't a day of 0 spend. The 4th and 5th: the account reports them, with nothing spent.
    expect(r.analysis.coverage).toMatchObject({ from: DAY, reportedDays: 4, days: 5, complete: false });
    const dayOf = (k: string) => r.analysis.daily.find((d: { key: string }) => d.key === k);
    expect(dayOf("2026-09-01")).toMatchObject({ reportedDays: 0, status: "unknown" });
    expect(dayOf("2026-09-04")).toMatchObject({ reportedDays: 1, spend: 0 });
    expect(r.campaigns.map((x: { source: string; spend: number }) => [x.source, x.spend])).toEqual([["imported", 1500], ["connected", 300]]);
    // One platform only.
    const google = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/ad-returns?preset=custom&from=2026-09-01&to=2026-09-05&platform=google`, a.headers));
    expect(google.analysis.total.spend).toBe(0);
    expect(google.analysis.coverage.reportedDays).toBe(0);

    // Someone who may see the ads but not the store's finances gets the ads without the sales.
    const marketer = await signIn(ctx, "adimp-marketer", "marketer@adimp.test");
    await systemDb.membership.create({ data: { workspaceId: ws, userId: marketer.user.id, role: "custom", permissions: ["marketing.ads"] } });
    const m = ok(await call("GET", `/workspaces/${ws}/stores/${store.id}/ad-returns?preset=custom&from=2026-09-01&to=2026-09-05`, marketer.headers));
    expect(m.showsSales).toBe(false);
    expect(m.analysis.total.sales).toBeNull();
    expect(m.analysis.total.spend).toBe(1800);
    const other = await owner("returns-other");
    expect((await call("GET", `/workspaces/${ws}/stores/${store.id}/ad-returns`, other.a.headers)).statusCode).toBe(404);
  });
});
