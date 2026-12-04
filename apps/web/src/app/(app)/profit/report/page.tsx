"use client";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";
import { StoresPending, useApp } from "@/components/AppContext";
import { Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { carriedQuery, ProfitHeader } from "@/components/profit/Header";
import { saveFile, Statement, statementCsv } from "@/components/profit/Statement";
import { useStatement } from "@/components/profit/useStatement";
import { SheetSection } from "@/components/sheet/SheetSection";
import { EmptyState } from "@/components/ui";

/**
 * The detailed report of Profit & Loss (docs/kpis.md "Profit & Loss page"): the statement a column
 * per period, then the day-by-day sheet with the team's business events. It was the page's Detailed
 * Table tab until the owner's brief of 4 Dec 2026 moved the detailed reports to a page of their own,
 * so the main page stays simple. Same dates and grain as /profit (both in the address bar).
 */
export default function ProfitReportPage() {
  const { storesStatus, stores, store } = useApp();
  if (storesStatus !== "ready") return <StoresPending />;
  if (!stores.length || !store) return <EmptyState title="Connect your store to see its profit and loss" body="Once your Shopify store is connected, its detailed profit and loss report shows here." />;
  return <ReportView key={store.id} />;
}

function ReportView() {
  const s = useStatement();
  const router = useRouter();
  const { data } = s;
  const download = data && s.canExport ? () => saveFile(`profit-and-loss-${data.range.from}-to-${data.range.to}-${data.grain}.csv`, statementCsv(data)) : null;
  const back = (
    <button type="button" className="home-btn border border-home-line bg-surface" onClick={() => router.push(`/profit${carriedQuery()}`)} data-testid="pl-back">
      <ArrowLeft aria-hidden className="h-4 w-4" />
      Back to overview
    </button>
  );
  return (
    <div className="space-y-5" data-print-root data-testid="pl-report">
      <ProfitHeader s={s} onDownload={download} icon={<FileSpreadsheet className="h-5 w-5" />} title="Profit & Loss: Detailed Report" sub="Every figure, period by period and day by day." link={back} />
      {data && (
        <p className="text-xs text-muted">
          Days in the store&apos;s time zone ({data.timezone}), in {data.currency}; weeks run Monday to Sunday.
        </p>
      )}
      {s.sees && s.error && !data && <LoadError what="your profit and loss" error={s.error} onRetry={() => window.dispatchEvent(new Event("insights:retry"))} busy={s.loading} />}
      {s.sees && !data && !s.error && (
        <div className="home-card p-5">
          <Skeleton lines={8} />
        </div>
      )}
      {data && <Statement a={data} onDownload={download} />}
      <SheetSection dates={s.dates} by={s.grain === "year" ? "month" : (s.grain ?? null)} eventsVersion={0} onEventsChanged={() => undefined} />
    </div>
  );
}
