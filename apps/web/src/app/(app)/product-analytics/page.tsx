"use client";
import Link from "next/link";
import { useState } from "react";
import { canManage, StoresPending, useApp } from "@/components/AppContext";
import { fmtDay, fmtRange } from "@/components/dashboard/format";
import { FunnelSection } from "@/components/funnel/FunnelUi";
import { LoadError } from "@/components/LoadError";
import { ReachDetail } from "@/components/productReach/ReachDetail";
import { ReachHeader } from "@/components/productReach/ReachHeader";
import { ReachInsights, ReachJourney, ReachLeaders, ReachSources, ReachSummary } from "@/components/productReach/ReachOverview";
import { ReachCompare, ReachTable, type ReachSortKey } from "@/components/productReach/ReachTable";
import { useProductReach, type ProductReachAnswer } from "@/components/productReach/useProductReach";
import { Alert, EmptyState } from "@/components/ui";
import { friendlyError, isTransient } from "@/lib/api";
import { FunnelSkeleton } from "@/components/funnel/FunnelStates";

/**
 * Product Analytics: how far each product reaches shoppers and what they do with it (docs/product-reach.md).
 * Every figure comes from GET …/analytics/product-reach; nothing here is estimated.
 */
export default function ProductAnalyticsPage() {
  const { storesStatus, stores, store, workspace } = useApp();
  if (storesStatus !== "ready") return <StoresPending />;
  if (!stores.length || !store) {
    return (
      <EmptyState
        title="Connect your store to see how your products reach shoppers"
        body="Once your Shopify store is connected and storefront tracking is on, this page shows how many shoppers see, open, add and buy each product."
        action={canManage(workspace.role) ? <Link className="btn-primary" href={`/onboarding?ws=${encodeURIComponent(workspace.id)}`}>Continue with Shopify</Link> : undefined}
      />
    );
  }
  return <ProductAnalytics key={store.id} />;
}

/** The table's sort for a journey step clicked. */
const STEP_SORT: Record<string, ReachSortKey> = { listed: "listed", views: "views", added: "added", checkouts: "abandoned", purchased: "purchased" };

function ProductAnalytics() {
  const s = useProductReach();
  const d = s.data;
  const [sort, setSort] = useState<{ key: ReachSortKey; desc: boolean }>({ key: "reach", desc: true });
  const [compared, setCompared] = useState<string[]>([]);
  const pickStep = (key: string) => {
    const k = STEP_SORT[key];
    if (k) setSort({ key: k, desc: true });
  };

  return (
    <div className="space-y-5" data-print-root>
      <ReachHeader s={s} />

      {s.error && !d && <LoadError what="your product analytics" error={s.error} onRetry={s.refresh} busy={s.loading} />}
      {s.error && d && s.older && (
        <Alert kind={isTransient(s.error) ? "info" : "error"}>
          Couldn&apos;t load {s.dates.asking?.label}, so the figures below are still for {fmtRange(d.range.from, d.range.to)}. {friendlyError(s.error)}
        </Alert>
      )}
      {!d && !s.error && (
        <>
          <p className="sr-only" role="status">
            Loading your product analytics…
          </p>
          <FunnelSkeleton />
        </>
      )}

      {d && !d.tracking && (
        <Alert kind="info">
          Storefront tracking isn&apos;t allowed for this store yet, so no product views can be counted. Reconnect the store from Settings → Integrations to allow it. Sales from your orders are shown below.
        </Alert>
      )}
      {d && d.tracking && !d.store.pixelInstalled && <Alert kind="info">Storefront tracking is allowed but hasn&apos;t reported a visit yet. Figures appear within a minute of the first shopper who accepts tracking.</Alert>}

      {d && d.detail && <ReachDetail d={d} onBack={() => s.openProduct(null)} />}

      {d && !d.detail && (
        <>
          <ReachSummary d={d} />
          <ReachInsights d={d} onOpen={s.openProduct} />
          <ReachJourney d={d} onPick={pickStep} />
          <ReachLeaders d={d} onOpen={s.openProduct} />
          <ReachTable d={d} sort={sort} setSort={setSort} onOpen={s.openProduct} compared={compared} setCompared={setCompared} />
          <ReachCompare d={d} handles={compared} onOpen={s.openProduct} />
          <ReachSources d={d} />
        </>
      )}

      {d && <AboutReach d={d} />}
    </div>
  );
}

/** What is measured, what isn't, and from when. */
function AboutReach({ d }: { d: ProductReachAnswer }) {
  const from = (day: string | null, what: string) => (day ? `${what} from ${fmtDay(day, { year: true })}.` : `${what}: not recorded yet.`);
  return (
    <FunnelSection id="about" title="How these numbers work" sub="Everything here is measured; nothing is estimated or scaled up.">
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
        <li>
          <strong className="text-text">Shoppers reached</strong> counts different browsers that saw a product, through storefront tracking. Only shoppers who accept tracking are counted, and one person on two devices is two browsers, so it is measured reach of tracked browsers, not of people.
        </li>
        <li>A visit is one shopper on your store on one day. Rates divide tracked visits by tracked visits, so no rate mixes two sources.</li>
        <li>Orders, items and sales come from your Shopify orders: every order, tracked or not. They are shown beside the visits and never divided by them.</li>
        <li>Where shoppers came from is read from the link they arrived on; for orders, from Shopify&apos;s record of the customer&apos;s last visit. Campaigns narrow orders only: visits don&apos;t carry their campaign.</li>
        <li>
          {from(d.history.visitsFrom, "Visits counted")} {from(d.history.cartsFrom, "Quick adds, checkouts and purchases per product")} {from(d.history.viewsFrom, "Each product page opening")} {from(d.history.listedFrom, "Collection and search impressions")} {from(d.history.mediumFrom, "Ad visits told from unpaid ones")}
        </li>
        <li>Figures update by themselves as shoppers browse and orders arrive. Repeated tracking events are counted once.</li>
      </ul>
    </FunnelSection>
  );
}
