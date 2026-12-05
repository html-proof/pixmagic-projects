"use client";
import { useState } from "react";
import { FUNNEL_STEPS } from "@app/shared/journey";
import { ChartChoice, Empty } from "@/components/dashboard/Primitives";
import { LineChart, type LineSeries } from "@/components/dashboard/LineChart";
import type { FunnelPageModule } from "@/components/dashboard/types";
import { fmtNum, fmtPct } from "@/lib/api";
import { count, FunnelSection } from "./FunnelUi";
import { STAGES } from "./stageGuide";

type Grain = "day" | "week";
type Measure = "visits" | "share";

/** Days past which the chart groups them into weeks, so a long range stays readable. */
const WEEKS_FROM = 93;

/** The days, or weeks of seven days from the first, with visits reached per step added up (null: none of its days recorded). */
function periods(daily: FunnelPageModule["daily"], grain: Grain) {
  if (grain === "day") return daily;
  const out: FunnelPageModule["daily"] = [];
  for (let i = 0; i < daily.length; i += 7) {
    const week = daily.slice(i, i + 7);
    const known = week.filter((d) => d.reached);
    out.push({ day: week[0]!.day, reached: known.length ? FUNNEL_STEPS.map((_, k) => known.reduce((a, d) => a + d.reached![k]!, 0)) : null });
  }
  return out;
}

const COLORS = ["var(--viz-cat-1)", "var(--viz-cat-2)", "var(--viz-cat-3)", "var(--viz-tier-2)", "var(--viz-total)"];

/**
 * How the funnel changed over the dates, in words a shop owner reads at a glance: visits reaching
 * each step (or the percent of visits) day by day, and how many visits buy. Days before visits were
 * counted are gaps, never 0; with fewer than two days of visits the cards say there is no trend yet.
 */
export function FunnelTrends({ f, today }: { f: FunnelPageModule; today: string }) {
  const long = f.daily.length >= WEEKS_FROM;
  const [grainChoice, setGrain] = useState<Grain>("day");
  const [measure, setMeasure] = useState<Measure>("visits");
  const grain: Grain = long ? "week" : grainChoice;
  const rows = periods(f.daily, grain);
  const days = rows.map((d) => d.day);
  const any = rows.some((d) => d.reached && d.reached[0]! > 0);
  const series: LineSeries[] = FUNNEL_STEPS.map((step, k) => ({
    key: step,
    label: STAGES[step].name,
    color: COLORS[k]!,
    values: rows.map((d) => (!d.reached ? null : measure === "visits" ? d.reached[k]! : d.reached[0]! > 0 ? d.reached[k]! / d.reached[0]! : null)),
  }));
  const conversion: LineSeries[] = [
    { key: "conversion", label: "Visits that bought", color: "var(--viz-cat-1)", values: rows.map((d) => (d.reached && d.reached[0]! > 0 ? d.reached[4]! / d.reached[0]! : null)) },
    { key: "checkout", label: "Checkouts finished", color: "var(--viz-cat-2)", values: rows.map((d) => (d.reached && d.reached[3]! > 0 ? d.reached[4]! / d.reached[3]! : null)) },
  ];
  const unit = grain === "week" ? "week" : "day";
  // A trend needs at least two points; with fewer, the chart is a lone dot, so say so.
  const points = rows.filter((d) => d.reached && d.reached[0]! > 0).length;
  const tooFew = points < 2 && (
    <p className="mt-2 rounded-lg bg-home-soft px-3 py-2 text-xs text-muted" data-testid="funnel-trend-too-few">
      Only {points} {unit} with visits so far, so there is no trend to see yet. Pick longer dates, or come back in a few days.
    </p>
  );
  const note = grain === "week" ? "Each dot is one week, starting on the date below it." : "Each dot is one day. Today is still being counted.";
  // The whole dates in one plain sentence: out of every 100 visits, how many bought.
  const sum = (k: number) => rows.reduce((a, d) => a + (d.reached?.[k] ?? 0), 0);
  const [visits, checkouts, bought] = [sum(0), sum(3), sum(4)];
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <FunnelSection
        id="trend"
        title="Shopping steps over time"
        sub="Each line is one step a shopper takes, from visiting your store to paying. If a line drops, fewer shoppers got to that step."
        aside={
          <>
            <ChartChoice<Measure> label="Show" value={measure} options={[["visits", "Number of visits"], ["share", "% of all visits"]]} onChange={setMeasure} />
            {!long && <ChartChoice<Grain> label="Group by" value={grainChoice} options={[["day", "By day"], ["week", "By week"]]} onChange={setGrain} />}
          </>
        }
      >
        {any ? (
          <>
            <LineChart
              days={days}
              series={series}
              label={`${measure === "visits" ? "Visits" : "Percent of visits"} reaching each step, ${unit} by ${unit}`}
              format={(v) => (measure === "visits" ? count(v, "visit") : fmtPct(v))}
              fmtAxis={(v) => (measure === "visits" ? fmtNum(v) : fmtPct(v))}
              integer={measure === "visits"}
              today={grain === "day" ? today : undefined}
              height={220}
              grid
            />
            {tooFew}
            <p className="mt-2 text-xs text-muted">
              {measure === "visits" ? "The height is how many visits reached each step." : "The height is the percent of that day's visits that reached each step: 100% is everyone who visited."} {note}
            </p>
          </>
        ) : (
          <Empty>No visits recorded in these dates yet.</Empty>
        )}
      </FunnelSection>
      <FunnelSection id="conversion-trend" title="How many visitors buy" sub="Is your store getting better or worse at turning visits into sales?">
        {any ? (
          <>
            {visits > 0 && (
              <p className="mb-3 text-sm" data-testid="funnel-trend-summary">
                In these dates, <strong>{fmtPct(bought / visits)}</strong> of visits ended in a purchase
                {checkouts > 0 && (
                  <>
                    , and <strong>{fmtPct(bought / checkouts)}</strong> of shoppers who started checkout finished paying
                  </>
                )}
                .
              </p>
            )}
            <LineChart
              days={days}
              series={conversion}
              label={`Visits that bought and checkouts finished, ${unit} by ${unit}`}
              format={fmtPct}
              fmtAxis={(v) => fmtPct(v)}
              today={grain === "day" ? today : undefined}
              height={220}
              grid
            />
            {tooFew}
            <p className="mt-2 text-xs text-muted">
              <strong className="font-medium text-text">Visits that bought</strong>: out of every 100 visits, how many paid. <strong className="font-medium text-text">Checkouts finished</strong>: out of every 100 shoppers who started checkout, how many paid. Higher is better for both. A {unit} with no visits is left blank. {note}
            </p>
          </>
        ) : (
          <Empty>No visits recorded in these dates yet.</Empty>
        )}
      </FunnelSection>
    </div>
  );
}
