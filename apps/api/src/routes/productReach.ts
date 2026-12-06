import { z } from "zod";
import { withTenant } from "@app/db";
import { allows, hasCapability, seesModule } from "@app/shared";
import { productReach, storeLimits } from "@app/core/reports";
import { HttpError, requireWorkspace, type Deps } from "../context.js";
import type { App } from "../app.js";
import { datesQuery, funnelQuery, funnelViewOf, resolveQueryDates } from "./dashboard.js";

/**
 * What Product Analytics asks: the dashboard's dates, the Shopping Funnel's visit filter (device,
 * new or returning, country, traffic source), a collection, one product by its storefront handle,
 * and a UTM campaign (orders only).
 */
const query = z.object({
  ...datesQuery,
  ...funnelQuery,
  collection: z.string().regex(/^\d{1,20}$/).optional(),
  product: z.string().min(1).max(200).regex(/^[^\s/?#]+$/).optional(),
  campaign: z.string().min(1).max(120).optional(),
});

/**
 * Product Analytics (core reports/productReach.ts, docs/product-reach.md): each product's reach,
 * views, adds to cart, checkouts and purchases from the storefront pixel's tracked visits, with its
 * sales from the store's orders beside them.
 *
 * Needs "View conversion rates" (the pixel's visits, as the Shopping Funnel). Product sales need
 * "View product performance" too, sources "View traffic sources", campaigns "View conversion
 * attribution"; without them those figures are left out of the answer, and a `source` or `campaign`
 * asked for is not applied (the answer's `filter` and `campaign` say what was).
 */
export function productReachRoutes(app: App, deps: Deps) {
  app.get("/workspaces/:ws/stores/:storeId/analytics/product-reach", async (c) => {
    const { ws, storeId } = c.req.param();
    const { access } = await requireWorkspace(c, deps, ws, "analytics.conversion");
    return c.json(
      await withTenant(ws, async (tx) => {
        const store = await tx.store.findFirst({ where: { id: storeId, workspaceId: ws } });
        if (!store) throw new HttpError(404, "Not found", "not_found");
        // The question is read once the store is known to be this workspace's (another's answers 404, not 400).
        const q = query.parse(c.req.query());
        const dates = resolveQueryDates(q, new Date(), store.timezone, await storeLimits(tx, { ws, storeId }, store));
        const tracking = hasCapability(store.grantedScopes, "funnel", { pixelInstalled: true });
        const funnelView = funnelViewOf(q, access);
        const productSales = funnelView.productSales && hasCapability(store.grantedScopes, "top_products");
        const report = await productReach(tx, { ws, storeId }, dates.range, store, {
          filter: funnelView.filter,
          collectionId: q.collection,
          product: q.product,
          campaign: q.campaign,
          productSales,
          sources: funnelView.sources,
          campaigns: allows(access, "marketing.attribution") && seesModule(access, "traffic"),
        });
        return {
          store: { id: store.id, currency: store.currency, timezone: store.timezone, shopDomain: store.shopDomain, status: store.status, pixelInstalled: store.pixelInstalled },
          /** Whether the store granted the pixel's access (write_pixels, read_customer_events); without it no visit is tracked. */
          tracking,
          preset: q.preset,
          ...report,
        };
      }),
    );
  });
}
