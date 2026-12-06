import { z } from "zod";
import { withTenant } from "@app/db";
import { AD_RETURN_GRAINS, allows, isMonth, localDay, seesModule, STATEMENT_GRAINS, type MemberAccess } from "@app/shared";
import { adReturns, profitReport, profitStatement, storeLimits, type ProfitSees } from "@app/core/reports";
import { HttpError, requireWorkspace, type Deps } from "../context.js";
import type { App } from "../app.js";
import { datesQuery, resolveQueryDates } from "./dashboard.js";

/**
 * Profit and loss (docs/kpis.md "Profit and loss"), from the store's sales, its products' costs, the
 * ad spend and the owner's costs (core's profitReport and profitStatement). Revenue takes shipping and
 * fees, so it needs "View gross sales, discounts, tax, shipping and total sales" (finance.breakdown,
 * which shows the costs list too) with the sales; product costs and the ad spend each need their own
 * permission, and without it the profit they would give away isn't given (the answer says they're
 * hidden). Read-only: a shared link and API keys may read it as they read the dashboard.
 */
export function profitRoutes(app: App, deps: Deps) {
  const sees = (access: MemberAccess): ProfitSees => ({ productCosts: seesModule(access, "product_costs"), ads: seesModule(access, "ads"), refunds: allows(access, "finance.refunds") });
  const authorize = async (c: Parameters<typeof requireWorkspace>[0], ws: string) => {
    const { access } = await requireWorkspace(c, deps, ws, "finance.breakdown");
    if (!allows(access, "analytics.sales")) throw new HttpError(403, "You don't have permission to do that", "forbidden");
    return access;
  };

  /** The Profit sheet's: a month's days, the month, and the 12 months ending with it. */
  app.get("/workspaces/:ws/stores/:storeId/profit", async (c) => {
    const { ws, storeId } = c.req.param();
    const access = await authorize(c, ws);
    return c.json(
      await withTenant(ws, async (tx) => {
        // The store first: another workspace's store is a 404, whatever the question.
        const store = await tx.store.findFirst({ where: { id: storeId, workspaceId: ws } });
        if (!store) throw new HttpError(404, "Not found", "not_found");
        const now = new Date();
        const thisMonth = localDay(now, store.timezone).slice(0, 7);
        const { month } = z.object({ month: z.string().refine((m) => isMonth(m) && m >= "2000-01", "A month, YYYY-MM").optional() }).parse(c.req.query());
        if (month && month > thisMonth) throw new HttpError(400, "That month hasn't started yet.", "invalid_month");
        return profitReport(tx, store, month ?? thisMonth, now, sees(access));
      }),
    );
  });

  /**
   * The Profit & Loss page's statement: the dashboard's dates (`preset`, `from`, `to`), a column per
   * day, week, month or year (`grain`), each day for the trend, and the owner's costs in the dates a
   * line each.
   */
  app.get("/workspaces/:ws/stores/:storeId/profit/statement", async (c) => {
    const { ws, storeId } = c.req.param();
    const access = await authorize(c, ws);
    return c.json(
      await withTenant(ws, async (tx) => {
        const store = await tx.store.findFirst({ where: { id: storeId, workspaceId: ws } });
        if (!store) throw new HttpError(404, "Not found", "not_found");
        const q = z.object({ ...datesQuery, grain: z.enum(STATEMENT_GRAINS).optional() }).parse(c.req.query());
        const now = new Date();
        const dates = resolveQueryDates(q, now, store.timezone, await storeLimits(tx, { ws, storeId }, store));
        return profitStatement(tx, store, dates.range, now, sees(access), q.grain);
      }),
    );
  });

  /**
   * The dashboard's "Ad spend and returns" (core's adReturns, docs/kpis.md "Advertising analytics"):
   * every ad source's spend in the dashboard's dates (`preset`, `from`, `to`), by `grain`, one `platform` or both, with what the
   * platforms credit to it. Needs the ads ("View ads", marketing.ads, and the ads module shown); the
   * store's sales and net profit are in it only for a member who may see them (finance.breakdown with
   * analytics.sales), as on Profit & Loss.
   */
  app.get("/workspaces/:ws/stores/:storeId/ad-returns", async (c) => {
    const { ws, storeId } = c.req.param();
    const { access } = await requireWorkspace(c, deps, ws, "marketing.ads");
    if (!seesModule(access, "ads")) throw new HttpError(403, "You don't have permission to do that", "forbidden");
    return c.json(
      await withTenant(ws, async (tx) => {
        const store = await tx.store.findFirst({ where: { id: storeId, workspaceId: ws } });
        if (!store) throw new HttpError(404, "Not found", "not_found");
        const q = z.object({ ...datesQuery, grain: z.enum(AD_RETURN_GRAINS).default("month"), platform: z.enum(["meta", "google"]).optional() }).parse(c.req.query());
        const now = new Date();
        const dates = resolveQueryDates(q, now, store.timezone, await storeLimits(tx, { ws, storeId }, store));
        const salesShown = allows(access, "finance.breakdown") && allows(access, "analytics.sales");
        return adReturns(tx, store, dates.range, q.grain, now, { ...sees(access), sales: salesShown }, q.platform ?? null);
      }),
    );
  });
}
