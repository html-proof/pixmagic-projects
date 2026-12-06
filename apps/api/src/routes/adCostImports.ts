import { z } from "zod";
import { withTenant } from "@app/db";
import { AD_IMPORT_PLATFORMS, adImportInput, adRecordUpdate, localDay } from "@app/shared";
import { audit, commitImport, deleteRecord, importOverview, listRecords, logger, previewImport, rollbackImport, updateRecord } from "@app/core";
import { body, clientIp, HttpError, requireWorkspace, type Deps } from "../context.js";
import { limit, LIMITS } from "../rateLimit.js";
import type { App } from "../app.js";

/** The two requests that carry a whole CSV file: the body limit lets them up to 8 MB (app.ts). */
export const AD_COST_IMPORT_UPLOAD = /^\/workspaces\/[^/]+\/stores\/[^/]+\/ad-cost-imports(\/preview)?$/;

/**
 * Advertising costs imported from CSV files (Profit & Loss → Expenses → Import advertising costs,
 * docs/kpis.md "Imported advertising costs"; core's adCostImports.ts). They are costs of the store's,
 * as the owner's own costs are (routes/expenses.ts), and take the same permissions: reading needs
 * finance.breakdown, previewing and importing, changing and rolling back need "Manage costs"
 * (finance.costs). A preview changes nothing but reads a whole file, so it needs the same permission
 * as the import it prepares. Every change is in the audit log (counts and amounts, never the file).
 */
export function adCostImportRoutes(app: App, deps: Deps) {
  const base = "/workspaces/:ws/stores/:storeId/ad-cost-imports";

  /** The store, in this workspace (404 otherwise: ids can't be probed). Before any input is read. */
  const storeOf = async (ws: string, storeId: string) => {
    const store = await withTenant(ws, (tx) => tx.store.findFirst({ where: { id: storeId, workspaceId: ws }, select: { id: true, currency: true, timezone: true } }));
    if (!store) throw new HttpError(404, "Not found", "not_found");
    return store;
  };

  const record = (c: Parameters<typeof clientIp>[0], ws: string, userId: string | null, action: string, targetType: string, targetId: string, metadata: Record<string, unknown>) =>
    audit({ workspaceId: ws, actorUserId: userId, action, targetType, targetId, metadata, ip: clientIp(c) }).catch((err: unknown) => logger.warn({ err }, "audit failed"));

  /** Imported spend by platform, month and year, the return on it where known, and every import. */
  app.get(base, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireWorkspace(c, deps, ws, "finance.breakdown");
    const store = await storeOf(ws, storeId);
    return c.json(await withTenant(ws, (tx) => importOverview(tx, { ws, storeId }, store, new Date())));
  });

  /** What a file would import, and every row it wouldn't with the reason. Changes nothing. */
  app.post(`${base}/preview`, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireWorkspace(c, deps, ws, "finance.costs");
    const store = await storeOf(ws, storeId);
    await limit(deps.coord, `rl:adimport:${storeId}`, LIMITS.adCostImport);
    const input = adImportInput.parse(await body(c));
    return c.json(await withTenant(ws, (tx) => previewImport(tx, { ws, storeId }, store, input, new Date())));
  });

  /** Imports a file, as its preview said. */
  app.post(base, async (c) => {
    const { ws, storeId } = c.req.param();
    const a = await requireWorkspace(c, deps, ws, "finance.costs");
    const store = await storeOf(ws, storeId);
    await limit(deps.coord, `rl:adimport:${storeId}`, LIMITS.adCostImport);
    const input = adImportInput.parse(await body(c));
    const userId = a.user?.id ?? null;
    const saved = await withTenant(ws, (tx) => commitImport(tx, { ws, storeId }, store, input, userId, new Date()));
    await record(c, ws, userId, "ad_costs.imported", "ad_cost_import", saved.id, {
      storeId,
      platform: saved.platform,
      rows: saved.rowsImported,
      updated: saved.rowsUpdated,
      removed: saved.rowsRemoved,
      replace: saved.replaceMissing,
      skipped: saved.rowsSkipped,
      invalid: saved.rowsInvalid,
      amount: saved.totalAmount,
      from: saved.firstDay,
      to: saved.lastDay,
    });
    return c.json({ import: saved }, 201);
  });

  /** Imported records, a page at a time: one import's, or one platform's. */
  app.get(`${base}/records`, async (c) => {
    const { ws, storeId } = c.req.param();
    await requireWorkspace(c, deps, ws, "finance.breakdown");
    await storeOf(ws, storeId);
    const q = z
      .object({
        importId: z.string().min(1).max(40).optional(),
        platform: z.enum(AD_IMPORT_PLATFORMS).optional(),
        page: z.coerce.number().int().min(0).max(10_000).default(0),
        pageSize: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(c.req.query());
    return c.json(await withTenant(ws, (tx) => listRecords(tx, { ws, storeId }, q)));
  });

  /** Changes one imported record (its amount, day or campaign). */
  app.patch(`${base}/records/:id`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireWorkspace(c, deps, ws, "finance.costs");
    const store = await storeOf(ws, storeId);
    const input = adRecordUpdate.parse(await body(c));
    const userId = a.user?.id ?? null;
    const { before, after } = await withTenant(ws, (tx) => updateRecord(tx, { ws, storeId }, id, input, userId, localDay(new Date(), store.timezone)));
    await record(c, ws, userId, "ad_costs.record_changed", "ad_cost_record", id, {
      storeId,
      platform: after.platform,
      before: { day: before.day, spend: before.spend, amount: before.amount },
      after: { day: after.day, spend: after.spend, amount: after.amount },
    });
    return c.json({ record: after });
  });

  /** Removes one imported record. */
  app.delete(`${base}/records/:id`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireWorkspace(c, deps, ws, "finance.costs");
    await storeOf(ws, storeId);
    const removed = await withTenant(ws, (tx) => deleteRecord(tx, { ws, storeId }, id));
    await record(c, ws, a.user?.id ?? null, "ad_costs.record_removed", "ad_cost_record", id, { storeId, platform: removed.platform, day: removed.day, amount: removed.amount });
    return c.json({ removed: id });
  });

  /** Rolls a whole import back: its records go (those it changed get their earlier values back), it stays in the history as rolled back. */
  app.post(`${base}/:id/rollback`, async (c) => {
    const { ws, storeId, id } = c.req.param();
    const a = await requireWorkspace(c, deps, ws, "finance.costs");
    await storeOf(ws, storeId);
    const userId = a.user?.id ?? null;
    const done = await withTenant(ws, (tx) => rollbackImport(tx, { ws, storeId }, id, userId));
    await record(c, ws, userId, "ad_costs.rolled_back", "ad_cost_import", id, { storeId, platform: done.import.platform, removed: done.removed, restored: done.restored, amount: done.amount });
    return c.json(done);
  });
}
