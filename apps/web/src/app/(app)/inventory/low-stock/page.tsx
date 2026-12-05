"use client";
import Link from "next/link";
import { PageHeader } from "@/components/AppUi";
import { StockStatus, SyncNote, useInventory } from "@/components/inventory/InventoryUi";
import { SettingsLink } from "@/components/inventory/StockKit";
import { StockTable } from "@/components/inventory/StockTable";

/** Low stock, in the Stitch design's "Needs attention" layout (screen 21) with the Low stock chip on. */
export default function LowStockPage() {
  const { status } = useInventory();
  return (
    <>
      <PageHeader
        title="Low stock"
        sub={
          <>
            Items that are running low: how long they&apos;ll last at your recent sales, and how many to order.{" "}
            {status?.can.alerts && (
              <Link href="/inventory/settings" className="underline">
                Change when items count as low
              </Link>
            )}
          </>
        }
        actions={
          status && (
            <>
              <StockStatus />
              <SettingsLink />
            </>
          )
        }
      />
      <SyncNote />
      <StockTable title="Low stock" fixed={{ status: "low" }} planning view="low" />
      <p className="text-xs text-muted">Suggested orders use the delivery time and the days a delivery should last, from Stock settings.</p>
    </>
  );
}
