"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowRight, CalendarPlus, ChartColumn, CircleDollarSign, FileSpreadsheet, LayoutGrid, Plus, Scale, Target, TrendingUp, type LucideIcon } from "lucide-react";
import type { BusinessEvent } from "@app/shared/businessEvents";
import { useQueryParam } from "@/components/advertising/useAdvertising";
import { canManage as canManageStores, StoresPending, useApp } from "@/components/AppContext";
import { Skeleton } from "@/components/AppUi";
import { blankCost } from "@/components/costs/CostForm";
import { fmtRange } from "@/components/dashboard/format";
import { LoadError } from "@/components/LoadError";
import { SetupChecklist } from "@/components/profit/Checklist";
import { CategoriesDialog, ExpenseDialog, type Editing } from "@/components/profit/ExpenseDialog";
import { ExpenseTable } from "@/components/profit/ExpenseTable";
import { carriedQuery, ProfitHeader } from "@/components/profit/Header";
import { KpiCards } from "@/components/profit/Kpis";
import { OverviewTab } from "@/components/profit/Overview";
import { PaymentsDialog, RecurringCosts } from "@/components/profit/RecurringCosts";
import { ImportedAdCosts } from "@/components/profit/AdCostImports";
import { BreakEvenTab } from "@/components/profit/BreakEven";
import { AnalysisTab, ExpensesSummary, OperatingDays, RevenueTab } from "@/components/profit/Sections";
import { saveFile, statementCsv } from "@/components/profit/Statement";
import { useStatement, type ListedExpense } from "@/components/profit/useStatement";
import { EventDialog, type EventDraft } from "@/components/sheet/EventDialog";
import { SheetSection } from "@/components/sheet/SheetSection";
import { Alert, EmptyState } from "@/components/ui";
import { friendlyError, isTransient, useApi } from "@/lib/api";

/** The page's sections, in the brief's order. `?tab=` keeps the one open, so a link reproduces the view. */
const TABS: ReadonlyArray<{ id: Tab; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "revenue", label: "Revenue", icon: TrendingUp },
  { id: "expenses", label: "Expenses", icon: CircleDollarSign },
  // `analysis` (the Profit Analysis tab until 4 Dec 2026), so old links still open it.
  { id: "analysis", label: "Profit & Loss", icon: Scale },
  { id: "breakeven", label: "Break-Even", icon: Target },
];
type Tab = "overview" | "revenue" | "expenses" | "analysis" | "breakeven";
const isTab = (v: string): v is Tab => TABS.some((t) => t.id === v);

/**
 * Profit & Loss (docs/kpis.md "Profit & Loss page"), laid out on the owner's brief of 4 Dec 2026: a
 * business owner sees how much they made, how much they spent and whether the business is healthy
 * within five seconds. Four figures at the top (Revenue, Expenses, Net Profit, Profit Margin), then
 * four sections: Overview (what is still missing as a checklist, how profit is worked out, revenue
 * and profit over time, where the money went, what it means, the latest expenses), Revenue,
 * Expenses (the store's own costs, managed here), Profit & Loss (every step, the waterfall, margins
 * and ratios) and Break-Even (added the same day, before this layout). The
 * statement period by period and the day-by-day sheet are the detailed report, a page of their own
 * (/profit/report); an old `?tab=table` link lands there.
 *
 * A member shown the sales but not their breakdown gets the day-by-day sheet alone.
 */
export default function ProfitPage() {
  const { storesStatus, stores, store, workspace } = useApp();
  if (storesStatus !== "ready") return <StoresPending />;
  if (!stores.length || !store) {
    return (
      <EmptyState
        title="Connect your store to see its profit and loss"
        body="Once your Shopify store is connected, this page shows what you made, what you spent and what you kept, for any dates."
        action={canManageStores(workspace.role) ? <Link className="btn-primary" href={`/onboarding?ws=${encodeURIComponent(workspace.id)}`}>Continue with Shopify</Link> : undefined}
      />
    );
  }
  // A store's own page: switching stores starts again (the dates and the section stay in the address).
  return <ProfitView key={store.id} />;
}

function ProfitView() {
  const s = useStatement();
  const router = useRouter();
  const { allowed, me } = useApp();
  const [tabParam, setTab] = useQueryParam("tab", isTab);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [payments, setPayments] = useState<{ expense: ListedExpense; focus: string | null } | null>(null);
  const [eventDraft, setEventDraft] = useState<EventDraft | null>(null);
  const { data } = s;
  const today = s.costs?.today ?? data?.today ?? s.dates.today;
  const tab: Tab = tabParam ?? "overview";

  // The Detailed Table was a tab until 4 Dec 2026: its links open the detailed report.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "table") router.replace(`/profit/report${carriedQuery()}`);
  }, [router]);

  // The business events of the dates on screen: how many there are is one of the Overview's insights.
  const events = useApi<{ events: BusinessEvent[] }>(s.base && data ? `${s.base}/business-events?from=${data.range.from}&to=${data.range.to}` : null);
  // Whoever sees the sales marks events, signed in to the account (not from a shared link).
  const canAddEvent = allowed("analytics.sales") && !me.shared;
  const download = data && s.canExport ? () => saveFile(`profit-and-loss-${data.range.from}-to-${data.range.to}-${data.grain}.csv`, statementCsv(data)) : null;
  const addExpense = s.canManage && s.costs ? () => setEditing({ expense: null, draft: blankCost(today) }) : null;
  const addEvent = () => setEventDraft({ from: s.dates.today, to: s.dates.today });
  const openReport = () => router.push(`/profit/report${carriedQuery()}`);
  const reportLink = (
    <button type="button" className="home-btn border border-home-line bg-surface" onClick={openReport} data-testid="pl-open-report">
      <FileSpreadsheet aria-hidden className="h-4 w-4" />
      Detailed report
    </button>
  );
  const checklist = data && <SetupChecklist s={s} onAddExpense={addExpense} />;

  return (
    <div className="space-y-5" data-print-root data-testid="pl-page">
      <ProfitHeader s={s} onDownload={download} icon={<ChartColumn className="h-5 w-5" />} title="Profit & Loss" link={s.sees ? reportLink : undefined} />

      {!s.sees ? (
        <>
          <section className="home-card p-5 text-sm text-muted" data-testid="profit-no-access">
            <h2 className="font-semibold text-text">Profit and loss isn&apos;t shared with you</h2>
            <p className="mt-1">
              It is worked out from the sales breakdown (shipping, fees and tax) and the store&apos;s costs. Ask an owner or admin for &ldquo;View gross sales, discounts, tax, shipping and total sales&rdquo; in Team &amp; Access. The day-by-day
              sheet below is yours to use meanwhile.
            </p>
          </section>
          <SheetSection dates={s.dates} by={s.grain === "year" ? "month" : (s.grain ?? null)} eventsVersion={0} onEventsChanged={() => undefined} />
        </>
      ) : (
        <>
          {s.error && !data && <LoadError what="your profit and loss" error={s.error} onRetry={() => window.dispatchEvent(new Event("insights:retry"))} busy={s.loading} />}
          {s.error && data && s.older && (
            <Alert kind={isTransient(s.error) ? "info" : "error"}>
              Couldn&apos;t load {s.dates.asking?.label}, so the figures below are still for {fmtRange(data.range.from, data.range.to)}. {friendlyError(s.error)}
            </Alert>
          )}
          {!data && !s.error && (
            <div className="home-card p-5">
              <p className="sr-only" role="status">
                Loading your profit and loss…
              </p>
              <Skeleton lines={8} />
            </div>
          )}
          {data && <KpiCards a={data} />}

          <Tabs
            tab={tab}
            onTab={setTab}
            actions={
              <>
                {s.canManage && (
                  <button type="button" className="home-btn border border-home-line bg-surface" onClick={addExpense ?? undefined} disabled={!addExpense} data-testid="pl-add-expense">
                    <Plus aria-hidden className="h-4 w-4" />
                    Add Expense
                  </button>
                )}
                {canAddEvent && (
                  <button type="button" className="home-btn border border-home-line bg-surface" onClick={addEvent} data-testid="pl-add-event">
                    <CalendarPlus aria-hidden className="h-4 w-4" />
                    Add Business Event
                  </button>
                )}
              </>
            }
          />

          <div role="tabpanel" id="pl-panel" aria-labelledby={`pl-tab-${tab}`} className="space-y-4" data-testid={`pl-panel-${tab}`}>
            {data && tab === "overview" && <OverviewTab a={data} events={events.data ? events.data.events.length : null} onAddEvent={canAddEvent ? addEvent : null} onAddExpense={addExpense} onViewExpenses={() => goTo(setTab, "expenses")} checklist={checklist} />}
            {data && tab === "revenue" && <RevenueTab a={data} />}
            {tab === "expenses" && (
              <>
                {checklist}
                {data && (
                  <>
                    <ExpensesSummary a={data} s={s} onCategories={() => setCategoriesOpen(true)} />
                    <ExpenseTable s={s} a={data} onEdit={setEditing} onPayment={(expense, due) => setPayments({ expense, focus: due })} />
                  </>
                )}
                <RecurringCosts s={s} onEdit={setEditing} onPayments={(expense) => setPayments({ expense, focus: null })} />
                {s.base && <ImportedAdCosts base={s.base} canManage={s.canManage} onChanged={s.changed} />}
                {data && <OperatingDays a={data} s={s} />}
              </>
            )}
            {data && tab === "breakeven" && <BreakEvenTab a={data} />}
            {data && tab === "analysis" && (
              <AnalysisTab
                a={data}
                report={
                  <section className="home-card flex flex-wrap items-center justify-between gap-3 p-5" data-testid="pl-report-card">
                    <div className="min-w-0 text-sm">
                      <h2 className="home-h2">Need every figure?</h2>
                      <p className="mt-0.5 text-muted">The detailed report has the full statement period by period, and every day side by side with your business events.</p>
                    </div>
                    <button type="button" className="btn-primary h-9 gap-1.5 px-3 text-[13px]" onClick={openReport} data-testid="pl-view-details">
                      Open the detailed report
                      <ArrowRight aria-hidden className="h-4 w-4" />
                    </button>
                  </section>
                }
              />
            )}
          </div>
        </>
      )}

      {s.base && s.sees && (
        <>
          <ExpenseDialog
            editing={editing}
            setEditing={setEditing}
            base={s.base}
            currency={s.costs?.currency ?? data?.currency ?? "USD"}
            today={today}
            categories={s.costs?.categories ?? data?.categories ?? []}
            onSaved={s.changed}
            onCategoryAdded={s.changed}
          />
          <CategoriesDialog open={categoriesOpen} onClose={() => setCategoriesOpen(false)} base={s.base} categories={s.costs?.categories ?? []} canManage={s.canManage} onChanged={s.changed} />
          <PaymentsDialog s={s} expense={payments?.expense ?? null} focus={payments?.focus ?? null} onClose={() => setPayments(null)} />
        </>
      )}
      {s.base && <EventDialog draft={eventDraft} base={s.base} today={s.dates.today} onClose={() => setEventDraft(null)} onSaved={() => void events.reload()} onRemoved={() => void events.reload()} />}
    </div>
  );
}

/** Opens a section from inside another (the Overview's "View all") and brings its top into view. */
function goTo(setTab: (t: Tab) => void, tab: Tab) {
  setTab(tab);
  window.requestAnimationFrame(() => document.getElementById("pl-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

/** The row of sections (the open one filled) with the page's quick actions on its right. */
function Tabs({ tab, onTab, actions }: { tab: Tab; onTab: (t: Tab) => void; actions: ReactNode }) {
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
    onTab(next.id);
    document.getElementById(`pl-tab-${next.id}`)?.focus();
  };
  return (
    <div id="pl-tabs" className="flex scroll-mt-20 flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-home-line pb-3" data-print-hide>
      <div role="tablist" aria-label="Profit and loss sections" className="-mx-4 flex max-w-[100vw] gap-1 overflow-x-auto px-4 sm:mx-0 sm:max-w-full sm:px-0" onKeyDown={keys}>
        {TABS.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`pl-tab-${t.id}`}
              aria-selected={on}
              aria-controls="pl-panel"
              tabIndex={on ? 0 : -1}
              className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 text-sm font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent ${on ? "bg-accent text-accent-ink shadow-sm" : "text-muted hover:bg-home-soft hover:text-text"}`}
              onClick={() => onTab(t.id)}
              data-testid={`pl-tab-${t.id}`}
            >
              <t.icon aria-hidden className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick actions" data-testid="pl-quick-actions">
        {actions}
      </div>
    </div>
  );
}
