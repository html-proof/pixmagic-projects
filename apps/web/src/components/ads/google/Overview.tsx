"use client";
import type { AdsMetrics } from "@app/shared/adsAnalytics";
import { Stat } from "@/components/dashboard/Primitives";
import { Section, figureWriters } from "./ui";

/** Section 1: the eight headline figures for the dates. */
export function OverviewSection({ current, currency, demo }: { current: AdsMetrics; currency: string; demo: boolean }) {
  const w = figureWriters(currency);
  return (
    <Section id="overview" title="Overview" help={`In ${currency}. "Sales & sign-ups" are the results Google counted from your ads (Google calls them conversions). Sales vs spend (ROAS) is the value of those sales divided by what you spent: higher is better.`} demo={demo}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="ga-overview-cards">
        <Stat label="Total spend" value={w.money(current.spend)} />
        <Stat label="Times your ads were shown" value={w.num(current.impressions)} />
        <Stat label="Clicks" value={w.num(current.clicks)} />
        <Stat label="% of people who clicked" value={w.pct(current.ctr)} />
        <Stat label="Cost per click" value={w.money(current.cpc)} />
        <Stat label="Sales & sign-ups" value={w.num(current.conversions)} />
        <Stat label="% of clicks that converted" value={w.pct(current.conversionRate)} />
        <Stat label="Sales vs spend (ROAS)" value={w.times(current.roas)} />
      </div>
      <p className="mt-3 text-xs text-muted">
        Value of those sales {w.money(current.conversionValue)} · cost per sale or sign-up {w.money(current.costPerConversion)} · cost per 1,000 views {w.money(current.cpm)}.
      </p>
    </Section>
  );
}
