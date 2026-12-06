"use client";
/**
 * The dashboard's "Ad spend and returns" (docs/kpis.md "Advertising analytics"): what the store spent
 * on ads, whatever it came from (a connected Meta Ads or Google Ads account, or a CSV file imported on
 * Profit & Loss), what the platforms credit to it, and the store's own sales and net profit beside it,
 * never mixed up with it. The figures and sentences are worked out by the API (core's adReturns, the
 * analysis in @app/shared/adReturns): this only lays them out. It follows the dashboard's dates, asks
 * again on the dashboard's beat and at once after an import (liveDataChanged), and drills from a week,
 * month or year down to its days.
 */
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileUp, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { adReturnInsights, type AdReturnAnalysis, type AdReturnDayView, type AdReturnGrain, type AdReturnPeriod, type AdReturnStatus } from "@app/shared/adReturns";
import { fmtMoney, fmtNum, useLiveApi } from "@/lib/api";
import { ComboChart, type ComboGroup } from "./ComboChart";
import { fmtDay, fmtMoneyCompact, fmtMoneyWhole, fmtRange, fmtRelative } from "./format";

type Platform = "meta" | "google";
const PLATFORM_NAME: Record<Platform, string> = { meta: "Meta Ads", google: "Google Ads" };

/** The API's answer (core's AdReturns). */
export interface AdReturnsAnswer {
  currency: string;
  today: string;
  range: { from: string; to: string };
  grain: AdReturnGrain;
  platform: Platform | null;
  sources: {
    connected: Array<{ platform: Platform; accounts: number; from: string | null; through: string | null }>;
    connectedLeftOut: "demo" | "other_currency" | null;
    connectedUpdatedAt: string | null;
    imported: Array<{ platform: Platform; from: string; to: string }>;
    lastImportAt: string | null;
  };
  attributionOverlap: boolean;
  showsSales: boolean;
  analysis: AdReturnAnalysis;
  platforms: Array<{ platform: Platform; spend: number; revenue: number | null; conversions: number | null; roas: number | null; contribution: number | null; reportedDays: number }>;
  campaigns: Array<{ platform: Platform; source: "connected" | "imported"; name: string; spend: number; revenue: number | null; conversions: number | null; roas: number | null }>;
  campaignCount: number;
  averagePerCampaign: number | null;
}

const SPEND = "var(--viz-cat-2)";
const REVENUE = "var(--viz-cat-3)";
const GRAINS: Array<{ id: AdReturnGrain; label: string }> = [
  { id: "day", label: "Daily" },
  { id: "week", label: "Weekly" },
  { id: "month", label: "Monthly" },
  { id: "year", label: "Yearly" },
];

const STATUS: Record<AdReturnStatus, { word: string; cls: string }> = {
  profit: { word: "Positive", cls: "bg-good/10 text-good" },
  loss: { word: "Negative", cls: "bg-danger/10 text-danger" },
  even: { word: "Break-even", cls: "bg-bg text-muted" },
  unknown: { word: "No credited sales", cls: "bg-bg text-muted" },
};
const toneOf = (n: number | null) => (n === null ? "text-text" : n > 0 ? "text-good" : n < 0 ? "text-danger" : "text-text");
const pct = (n: number) => new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(n);
const times = (n: number) => `${n.toFixed(2)}×`;
const signedPct = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${pct(n)}`);

/** A period's name: "October 2026", "Week of 2 Nov", "12 Nov 2026", "2026". */
function periodName(p: { key: string; from: string; to: string }, grain: AdReturnGrain): string {
  if (grain === "day") return fmtDay(p.from, { year: true });
  if (grain === "month") return new Date(`${p.key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  if (grain === "year") return p.key;
  return `Week of ${fmtDay(p.from)}`;
}
const shortName = (p: AdReturnPeriod, grain: AdReturnGrain) =>
  grain === "month" ? new Date(`${p.key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }) : grain === "year" ? p.key : fmtDay(p.from);

/** A tile of the summary: the figure, what it is, and one line of plain words under it. */
function Tile({ label, value, note, tone = "text-text", testId }: { label: string; value: string; note?: string | null; tone?: string; testId?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-bg/40 p-3" data-testid={testId}>
      <p className="truncate text-xs text-muted">{label}</p>
      <p className={`mt-1 truncate text-lg font-bold tabular-nums tracking-tight sm:text-xl ${tone}`}>{value}</p>
      {note && <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted">{note}</p>}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${on ? "bg-surface text-text shadow-[var(--shadow)]" : "text-muted hover:text-text"}`}>
      {children}
    </button>
  );
}

/** Where the figures come from, in a line: which accounts and files, and when they were last brought up to date. */
function SourcesLine({ a }: { a: AdReturnsAnswer }) {
  const parts: string[] = [];
  for (const c of a.sources.connected) parts.push(`${PLATFORM_NAME[c.platform]} connected${c.from ? ` (from ${fmtDay(c.from, { year: true })})` : ""}`);
  const byPlatform = new Map<Platform, { from: string; to: string }>();
  for (const r of a.sources.imported) {
    const was = byPlatform.get(r.platform);
    byPlatform.set(r.platform, { from: was && was.from < r.from ? was.from : r.from, to: was && was.to > r.to ? was.to : r.to });
  }
  for (const [p, r] of byPlatform) parts.push(`${PLATFORM_NAME[p]} CSV ${fmtRange(r.from, r.to)}`);
  const synced = fmtRelative(a.sources.connectedUpdatedAt);
  const imported = fmtRelative(a.sources.lastImportAt);
  return (
    <p className="text-xs text-muted" data-testid="ad-returns-sources">
      {parts.join(" · ")}
      {synced && <> · synced {synced}</>}
      {imported && <> · last import {imported}</>}
    </p>
  );
}

export function AdReturnsPanel({ ws, storeId, qs, everyMs, manageCosts }: { ws: string; storeId: string; qs: string; everyMs: number; manageCosts: boolean }) {
  const [grain, setGrain] = useState<AdReturnGrain>("month");
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const path = `/workspaces/${ws}/stores/${storeId}/ad-returns?${qs}&grain=${grain}${platform ? `&platform=${platform}` : ""}`;
  const { data, error } = useLiveApi<AdReturnsAnswer>(path, everyMs);
  // Without permission for the ads the panel isn't the member's: it stays out of the way.
  if (error && (error.status === 403 || error.status === 404)) return null;
  const a = data;
  const cur = a?.currency ?? "USD";
  const money = (n: number | null | undefined) => fmtMoney(n ?? null, cur);

  return (
    <section id="ad-returns" aria-labelledby="ad-returns-h" data-testid="home-ad-returns" className="card animate-rise flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start gap-3">
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-600 text-white dark:bg-sky-500">
          <Wallet size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="ad-returns-h" className="home-h2">Ad spend and returns</h2>
          <p className="mt-1 text-xs text-muted">What you spent on ads, what the ad platforms credit to them, and your store&apos;s own sales and profit beside them, never mixed in.</p>
          {a && <div className="mt-1"><SourcesLine a={a} /></div>}
        </div>
        <div className="flex flex-wrap gap-2">
          <div role="group" aria-label="Ad platform" className="flex gap-1 rounded-xl bg-bg p-1">
            <Chip on={platform === null} onClick={() => setPlatform(null)}>All</Chip>
            <Chip on={platform === "meta"} onClick={() => setPlatform("meta")}>Meta</Chip>
            <Chip on={platform === "google"} onClick={() => setPlatform("google")}>Google</Chip>
          </div>
          <div role="group" aria-label="Group by" className="flex gap-1 rounded-xl bg-bg p-1">
            {GRAINS.map((g) => (
              <Chip key={g.id} on={grain === g.id} onClick={() => { setGrain(g.id); setOpen(null); }}>{g.label}</Chip>
            ))}
          </div>
        </div>
      </div>

      {!a && !error && <div className="h-40 animate-pulse rounded-xl bg-bg" aria-hidden />}
      {!a && error && <p className="text-sm text-muted">Couldn&apos;t load the ad figures just now. They&apos;ll load by themselves when the connection is back.</p>}
      {a && !a.analysis.coverage.reportedDays && <NoSpend a={a} manageCosts={manageCosts} />}
      {a && a.analysis.coverage.reportedDays > 0 && <Figures a={a} money={money} grain={grain} open={open} setOpen={setOpen} manageCosts={manageCosts} />}
    </section>
  );
}

function NoSpend({ a, manageCosts }: { a: AdReturnsAnswer; manageCosts: boolean }) {
  const why = a.sources.connectedLeftOut === "other_currency" ? " Your connected ad accounts report in another currency than your store's, so they aren't added up here." : a.sources.connectedLeftOut === "demo" ? " The Google Ads demo's simulated figures are never set against your store." : "";
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-8 text-center">
      <FileUp aria-hidden className="text-muted" size={22} />
      <p className="max-w-md text-sm text-muted">
        No ad spend is reported for these dates.{why} Import the report you export from Meta Ads Manager (CSV or Excel), or connect your ad account, and this fills in by itself.
      </p>
      {manageCosts ? (
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/profit?tab=expenses" className="btn-primary text-xs">Import a Meta Ads CSV</Link>
          <Link href="/settings/integrations" className="btn-secondary text-xs">Connect ad accounts</Link>
        </div>
      ) : (
        <p className="text-xs text-muted">A workspace admin can import or connect them.</p>
      )}
    </div>
  );
}

function Figures({ a, money, grain, open, setOpen, manageCosts }: { a: AdReturnsAnswer; money: (n: number | null | undefined) => string; grain: AdReturnGrain; open: string | null; setOpen: (k: string | null) => void; manageCosts: boolean }) {
  const an = a.analysis;
  const t = an.total;
  const attributed = t.revenue !== null;
  const insights = useMemo(
    () => adReturnInsights(an, { money: (n) => fmtMoney(n, a.currency), pct, times, period: (p, g) => periodName(p, g) }),
    [an, a.currency],
  );

  return (
    <>
      {/* The ads' own account: spend, what the platforms credit to it, and what that leaves. */}
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Advertising</h3>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <Tile testId="ad-returns-spend" label="Total ad spend" value={money(t.spend)} note={`${fmtNum(an.coverage.reportedDays)} reported day${an.coverage.reportedDays === 1 ? "" : "s"}, ${fmtNum(t.activeDays)} with spend`} />
          {attributed ? (
            <Tile testId="ad-returns-revenue" label="Credited sales" value={money(t.revenue)} note={a.attributionOverlap ? "As Meta and Google each claim them: one order can be in both." : "As the ad platforms credit them to your ads."} />
          ) : (
            <Tile testId="ad-returns-revenue" label="Credited sales" value="—" note="Your files and accounts carry no conversion value." />
          )}
          <Tile
            testId="ad-returns-contribution"
            label={t.contribution !== null && t.contribution < 0 ? "Ad loss" : "Ad contribution"}
            value={t.contribution === null ? "—" : money(t.contribution)}
            tone={toneOf(t.contribution)}
            note={t.contribution === null ? "Needs credited sales." : "Credited sales minus their ad spend, before your other costs."}
          />
          <Tile testId="ad-returns-roas" label="Return on ad spend" value={t.roas === null ? "—" : times(t.roas)} tone={t.roas === null ? "text-text" : t.roas >= 1 ? "text-good" : "text-danger"} note={t.roas === null ? null : `Every ${fmtMoneyWhole(1, a.currency)} spent brought ${money(t.roas)} in credited sales.`} />
          <Tile testId="ad-returns-daily" label="Average daily ad spend" value={money(an.averages.perReportedDay)} note={an.averages.perActiveDay !== null && an.averages.perActiveDay !== an.averages.perReportedDay ? `${money(an.averages.perActiveDay)} on days the ads ran` : "Over the reported days"} />
          <Tile testId="ad-returns-monthly" label="Average monthly ad spend" value={money(an.averages.perMonth)} note={`Over ${an.averages.months} month${an.averages.months === 1 ? "" : "s"} with figures`} />
          <Tile testId="ad-returns-best" label="Best month" value={an.bestMonth ? periodName(an.bestMonth, "month") : "—"} tone={an.bestMonth ? "text-good" : "text-text"} note={an.bestMonth ? bestNote(an.bestMonth, an.basis, money) : "Needs two months with spend."} />
          <Tile testId="ad-returns-worst" label="Worst month" value={an.worstMonth ? periodName(an.worstMonth, "month") : "—"} tone={an.worstMonth?.status === "loss" ? "text-danger" : "text-text"} note={an.worstMonth ? bestNote(an.worstMonth, an.basis, money) : "Needs two months with spend."} />
        </div>
        {(t.costPerConversion !== null || a.averagePerCampaign !== null) && (
          <p className="mt-2 text-xs text-muted">
            {t.conversions !== null && <>{fmtNum(t.conversions)} conversions{t.costPerConversion !== null && <>, {money(t.costPerConversion)} each</>}. </>}
            {a.averagePerCampaign !== null && <>{fmtNum(a.campaignCount)} campaign{a.campaignCount === 1 ? "" : "s"}, {money(a.averagePerCampaign)} each on average.</>}
          </p>
        )}
      </div>

      {/* The business: the store's sales and net profit, kept apart from the ads' credited sales. */}
      {a.showsSales && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Your business, same dates</h3>
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            <Tile testId="ad-returns-store-sales" label="Store sales (Shopify)" value={money(t.sales)} note="Net sales on the days with ad figures, whatever brought them." />
            <Tile testId="ad-returns-ad-share" label="Ad spend vs sales" value={t.spendShareOfSales === null ? "—" : pct(t.spendShareOfSales)} note={t.salesPerSpend === null ? null : `${times(t.salesPerSpend)} sales per unit of spend (blended).`} />
            <Tile testId="ad-returns-net-profit" label="Net profit after all costs" value={t.netProfit === null ? "—" : money(t.netProfit)} tone={toneOf(t.netProfit)} note={t.netProfit === null ? "Not every cost of these dates is known: see Profit & Loss." : "Every known cost taken off, ad spend included."} />
            <Tile testId="ad-returns-result" label="Ads this period" value={STATUS[t.status].word} tone={t.status === "profit" ? "text-good" : t.status === "loss" ? "text-danger" : "text-text"} note={attributed ? "By their credited sales, not your whole profit." : "No credited sales to judge by."} />
          </div>
        </div>
      )}

      <SpendChart a={a} money={money} grain={grain} />

      {insights.length > 0 && (
        <ul className="grid gap-1.5 sm:grid-cols-2" data-testid="ad-returns-insights">
          {insights.map((i) => (
            <li key={i.id} className="flex gap-2 text-sm">
              <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.tone === "good" ? "bg-good" : i.tone === "bad" ? "bg-danger" : i.tone === "warn" ? "bg-warn" : "bg-muted/50"}`} />
              <span>{i.text}</span>
            </li>
          ))}
        </ul>
      )}

      <PeriodTable a={a} money={money} grain={grain} open={open} setOpen={setOpen} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Weekdays a={a} money={money} />
        <Campaigns a={a} money={money} />
      </div>

      {manageCosts && (
        <p className="text-xs text-muted">
          Spend from a file? <Link className="font-semibold text-text underline-offset-2 hover:underline" href="/profit?tab=expenses">Import or replace a Meta Ads CSV</Link>. Days a connected account reports are always counted from the account, never twice.
        </p>
      )}
    </>
  );
}

function bestNote(m: AdReturnPeriod, basis: AdReturnAnalysis["basis"], money: (n: number | null) => string) {
  if (basis === "contribution") return `${money(m.contribution)} after ${money(m.revenueSpend)} of spend${m.roas !== null ? `, ${times(m.roas)}` : ""}`;
  return `${m.salesPerSpend !== null ? times(m.salesPerSpend) : "—"} store sales per spend (blended)`;
}

function SpendChart({ a, money, grain }: { a: AdReturnsAnswer; money: (n: number | null | undefined) => string; grain: AdReturnGrain }) {
  const periods = a.analysis.periods;
  const attributed = a.analysis.total.revenue !== null;
  const groups: ComboGroup[] = useMemo(() => {
    let running = 0;
    return periods.map((p) => {
      const reported = p.reportedDays > 0;
      if (reported) running += p.spend;
      const sat = new Date(`${p.from}T00:00:00Z`).getUTCDay();
      return {
        key: p.key,
        bars: [
          { value: reported ? p.spend : null, fill: SPEND },
          ...(attributed ? [{ value: reported ? (p.revenue ?? 0) : null, fill: REVENUE }] : []),
        ],
        running: reported ? Math.round(running * 100) / 100 : null,
        tick: { top: shortName(p, grain), weekend: grain === "day" && (sat === 0 || sat === 6) },
      };
    });
  }, [periods, attributed, grain]);
  const tip = (i: number) => {
    const p = periods[i]!;
    return (
      <div className="space-y-0.5 text-xs">
        <p className="font-semibold">{periodName(p, grain)}</p>
        {p.reportedDays ? (
          <>
            <p>Ad spend {money(p.spend)}</p>
            {p.revenue !== null && <p>Credited sales {money(p.revenue)}{p.roas !== null && ` · ${times(p.roas)}`}</p>}
            {p.contribution !== null && <p className={toneOf(p.contribution)}>Contribution {money(p.contribution)}</p>}
            {p.sales !== null && <p>Store sales {money(p.sales)}</p>}
          </>
        ) : (
          <p className="text-muted">No ad figures reported</p>
        )}
      </div>
    );
  };
  return (
    <div>
      <div className="mb-1 flex flex-wrap gap-3 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: SPEND }} />Ad spend</span>
        {attributed && <span className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: REVENUE }} />Credited sales</span>}
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3" style={{ background: "var(--viz-running)" }} />Spend so far</span>
      </div>
      <ComboChart
        groups={groups}
        label={`Ad spend${attributed ? " and credited sales" : ""} by ${grain}, ${fmtRange(a.range.from, a.range.to)}, with the spend so far`}
        fmtAxis={(v) => fmtMoneyCompact(v, a.currency)}
        fmtRunning={(v) => fmtMoneyCompact(v, a.currency)}
        tooltip={tip}
        describe={(i) => {
          const p = periods[i]!;
          return p.reportedDays ? `${periodName(p, grain)}: ad spend ${money(p.spend)}${p.revenue !== null ? `, credited sales ${money(p.revenue)}` : ""}` : `${periodName(p, grain)}: no ad figures reported`;
        }}
        missingLabel="No ad figures"
        plotHeight={200}
      />
    </div>
  );
}

function StatusPill({ s }: { s: AdReturnStatus }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS[s].cls}`}>{STATUS[s].word}</span>;
}

/** The periods at the chosen grain, newest first; a week, month or year opens on its days. */
function PeriodTable({ a, money, grain, open, setOpen }: { a: AdReturnsAnswer; money: (n: number | null | undefined) => string; grain: AdReturnGrain; open: string | null; setOpen: (k: string | null) => void }) {
  const rows = [...a.analysis.periods].filter((p) => p.reportedDays > 0).reverse();
  const daysOf = (p: AdReturnPeriod) => a.analysis.daily.filter((d) => d.key >= p.from && d.key <= p.to && d.reportedDays > 0).reverse();
  const drill = grain !== "day";
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 12);
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">{grain === "day" ? "Day by day" : grain === "week" ? "Week by week" : grain === "month" ? "Month by month" : "Year by year"}</h3>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[640px] text-sm" data-testid="ad-returns-table">
          <thead className="bg-bg/60 text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Period</th>
              <th className="px-3 py-2 text-right font-medium">Ad spend</th>
              <th className="px-3 py-2 text-right font-medium">Credited sales</th>
              <th className="px-3 py-2 text-right font-medium">Contribution</th>
              <th className="px-3 py-2 text-right font-medium">ROAS</th>
              {a.showsSales && <th className="px-3 py-2 text-right font-medium">Store sales</th>}
              {a.showsSales && <th className="px-3 py-2 text-right font-medium">Net profit</th>}
              <th className="px-3 py-2 font-medium">Ads result</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const isOpen = open === p.key;
              return (
                <Fragment key={p.key}>
                  <tr className="border-t border-border">
                    <td className="px-3 py-2">
                      {drill ? (
                        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.key)} className="flex items-center gap-1 font-medium hover:underline">
                          {isOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                          {periodName(p, grain)}
                        </button>
                      ) : (
                        <span className="font-medium">{periodName(p, grain)}</span>
                      )}
                      {p.reportedDays < p.days && <span className="ml-1 text-[11px] text-muted">({p.reportedDays} of {p.days} days)</span>}
                    </td>
                    <PeriodCells p={p} money={money} showsSales={a.showsSales} />
                    <td className="px-3 py-2"><StatusPill s={p.status} /></td>
                  </tr>
                  {isOpen && daysOf(p).map((d) => <DayRow key={d.key} d={d} money={money} showsSales={a.showsSales} />)}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > 12 && (
        <button type="button" className="mt-2 text-xs font-semibold text-muted hover:text-text" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

function PeriodCells({ p, money, showsSales }: { p: AdReturnPeriod; money: (n: number | null | undefined) => string; showsSales: boolean }) {
  return (
    <>
      <td className="px-3 py-2 text-right tabular-nums">{money(p.spend)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{p.revenue === null ? "—" : money(p.revenue)}</td>
      <td className={`px-3 py-2 text-right tabular-nums ${toneOf(p.contribution)}`}>{p.contribution === null ? "—" : money(p.contribution)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{p.roas === null ? "—" : times(p.roas)}</td>
      {showsSales && <td className="px-3 py-2 text-right tabular-nums">{money(p.sales)}</td>}
      {showsSales && <td className={`px-3 py-2 text-right tabular-nums ${toneOf(p.netProfit)}`}>{money(p.netProfit)}</td>}
    </>
  );
}

/** One day of a period opened: its figures, its conversions, and how its spend compares. */
function DayRow({ d, money, showsSales }: { d: AdReturnDayView; money: (n: number | null | undefined) => string; showsSales: boolean }) {
  return (
    <tr className="border-t border-border/60 bg-bg/30 text-xs" data-testid="ad-returns-day">
      <td className="py-1.5 pl-8 pr-3">
        <span className="font-medium">{fmtDay(d.from, { year: true })}</span>
        <span className="ml-1 text-muted">
          {d.conversions !== null && `${fmtNum(d.conversions)} conv. · `}
          vs day before {signedPct(d.vsPreviousDay)} · vs same weekday {signedPct(d.vsSameWeekday)}
        </span>
      </td>
      <PeriodCells p={d} money={money} showsSales={showsSales} />
      <td className="px-3 py-1.5"><StatusPill s={d.status} /></td>
    </tr>
  );
}

function Weekdays({ a, money }: { a: AdReturnsAnswer; money: (n: number | null | undefined) => string }) {
  const w = a.analysis.weekdays;
  // Monday first.
  const order = [1, 2, 3, 4, 5, 6, 0].map((i) => w[i]!);
  const max = Math.max(0, ...order.map((d) => d.averageSpend ?? 0));
  const { weekday, weekend } = a.analysis.weekpart;
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">Average spend by weekday</h3>
      <ul className="space-y-1.5">
        {order.map((d) => (
          <li key={d.weekday} className="flex items-center gap-2 text-xs">
            <span className={`w-9 shrink-0 ${d.weekday === 0 || d.weekday === 6 ? "text-warn" : "text-muted"}`}>{d.name.slice(0, 3)}</span>
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-bg">
              <span className="block h-full rounded-full" style={{ width: `${max > 0 && d.averageSpend ? (d.averageSpend / max) * 100 : 0}%`, background: SPEND }} />
            </span>
            <span className="w-20 shrink-0 text-right tabular-nums">{d.averageSpend === null ? "—" : money(d.averageSpend)}</span>
            <span className="w-12 shrink-0 text-right tabular-nums text-muted">{d.roas === null ? "" : times(d.roas)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        Weekdays {money(weekday.averageSpend)} a day{weekday.roas !== null && ` at ${times(weekday.roas)}`}; weekends {money(weekend.averageSpend)}{weekend.roas !== null && ` at ${times(weekend.roas)}`}.
      </p>
    </div>
  );
}

function Campaigns({ a, money }: { a: AdReturnsAnswer; money: (n: number | null | undefined) => string }) {
  if (!a.campaigns.length) return null;
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold">Campaigns by spend</h3>
      <ul className="divide-y divide-border rounded-xl border border-border" data-testid="ad-returns-campaigns">
        {a.campaigns.slice(0, 8).map((c) => (
          <li key={`${c.platform}:${c.source}:${c.name}`} className="flex items-center gap-2 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-sm">{c.name}</span>
              <span className="text-muted">{PLATFORM_NAME[c.platform]} · {c.source === "imported" ? "CSV" : "connected"}</span>
            </span>
            <span className="text-right tabular-nums">
              <span className="block font-medium">{money(c.spend)}</span>
              <span className={c.roas === null ? "text-muted" : c.roas >= 1 ? "text-good" : "text-danger"}>
                {c.roas === null ? "no credited sales" : (
                  <>
                    {c.roas >= 1 ? <TrendingUp size={11} className="mr-0.5 inline" aria-hidden /> : <TrendingDown size={11} className="mr-0.5 inline" aria-hidden />}
                    {times(c.roas)}
                  </>
                )}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
