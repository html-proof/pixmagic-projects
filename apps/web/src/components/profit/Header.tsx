"use client";
import type { ReactNode } from "react";
import { Download, Printer } from "lucide-react";
import { useApp } from "@/components/AppContext";
import { CustomDates, DateRangeSelect } from "@/components/dashboard/DateRange";
import { fmtRange } from "@/components/dashboard/format";
import type { StatementState } from "./useStatement";

/** The address bar's dates, grain and section, carried to the other Profit & Loss page (the tab stays behind). */
export function carriedQuery(): string {
  const q = new URLSearchParams(window.location.search);
  q.delete("tab");
  const s = q.toString();
  return s ? `?${s}` : "";
}

/**
 * The head of both Profit & Loss pages (/profit and its detailed report): the title, the store, the
 * dates (the columns follow their length), Export and Print, and the link to the other page.
 */
export function ProfitHeader({ s, onDownload, icon, title, sub, link }: { s: StatementState; onDownload: (() => void) | null; icon: ReactNode; title: string; sub?: string; link?: ReactNode }) {
  const { stores, store, setStoreId } = useApp();
  const { dates, shown, data } = s;
  return (
    <header className="animate-rise space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent/12 text-accent">
            {icon}
          </span>
          <div className="min-w-0">
            <h1 className="page-title">{title}</h1>
            {sub && <p className="mt-1 max-w-2xl text-sm text-muted">{sub}</p>}
            {shown && (
              <p className="mt-1 hidden text-sm print:block">
                {store?.name ?? store?.shopDomain} · {fmtRange(shown.range.from, shown.range.to)}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-print-hide>
          {stores.length > 1 && (
            <select className="input h-9 w-auto max-w-[14rem] py-0 text-sm" aria-label="Store" value={store?.id ?? ""} onChange={(e) => setStoreId(e.target.value)} data-testid="pl-store">
              {stores.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name ?? x.shopDomain}
                </option>
              ))}
            </select>
          )}
          <DateRangeSelect r={dates} shown={shown} id="pl-dates" label="Dates" size="sm" />
          {onDownload && (
            <button type="button" className="home-btn border border-home-line bg-surface" onClick={onDownload} title="Download the profit and loss statement as a CSV file" data-testid="pl-export">
              <Download aria-hidden className="h-4 w-4" />
              Export
            </button>
          )}
          <button type="button" className="home-btn border border-home-line bg-surface" onClick={() => window.print()} aria-label="Print">
            <Printer aria-hidden className="h-4 w-4" />
          </button>
          {link}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 empty:hidden" data-print-hide>
        {dates.preset === "custom" && <CustomDates r={dates} />}
      </div>
      {data && !s.older && s.picked && data.grain !== s.picked &&<p className="text-xs text-muted">Too many columns for those dates, so they are shown a period coarser.</p>}
    </header>
  );
}
