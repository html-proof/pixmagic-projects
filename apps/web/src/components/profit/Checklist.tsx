"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CircleCheck, CircleDashed, ExternalLink, ListChecks } from "lucide-react";
import { useApp } from "@/components/AppContext";
import { useAction } from "@/components/AppUi";
import { fmtDay } from "@/components/dashboard/format";
import { api, fmtMoney } from "@/lib/api";
import { PlCard } from "./PlKit";
import type { StatementState } from "./useStatement";

// ---------------------------------------------------------------------------
// What Profit & Loss still needs (the owner's brief, 4 Dec 2026: "explain exactly what information
// is missing and provide a clear action to fix it"): one checklist with its progress in place of a
// "Missing data" on every card and the "Is your expenses list complete?" banner. Each step says what
// is missing, why it matters to the profit, and the one thing that fixes it. Every step comes from
// the statement's own gaps and setup (docs/kpis.md "Profit and loss"); the card is gone once all
// are done.
// ---------------------------------------------------------------------------

interface Step {
  key: string;
  done: boolean;
  /** Not needed for a true profit (an ad account, when ads are paid elsewhere): counted done either way. */
  optional?: boolean;
  title: string;
  body: ReactNode;
  action?: ReactNode;
}

const linkBtn = "home-btn border border-home-line bg-surface";

export function SetupChecklist({ s, onAddExpense }: { s: StatementState; onAddExpense: (() => void) | null }) {
  const { store, allowed } = useApp();
  const data = s.data!;
  const t = data.total;
  const gaps = new Set(t.gaps);
  const [from, setFrom] = useState(data.setup.completeFrom ?? data.range.from);
  const { busy, run } = useAction();

  async function markComplete() {
    const ok = await run("complete", "mark your costs list complete", async () => {
      await api(`${s.base}/expenses/settings`, { method: "PUT", body: { completeFrom: from } });
      return `Costs list marked complete from ${fmtDay(from)}.`;
    });
    if (ok) await s.changed();
  }

  const products = store ? `https://${store.shopDomain}/admin/products` : null;
  const shopifyLink = (label: string) =>
    products && (
      <a className={linkBtn} href={products} target="_blank" rel="noopener noreferrer">
        {label}
        <ExternalLink aria-hidden className="h-3.5 w-3.5" />
      </a>
    );
  const canIntegrations = allowed("integrations.status");

  const steps: Step[] = [];

  if (gaps.has("sales_not_imported"))
    steps.push({
      key: "sales",
      done: false,
      title: "Some of these days have no sales yet",
      body: <>bizinsights has your orders from {data.historyFrom ? fmtDay(data.historyFrom) : "the day the store was connected"}. Days before that show no revenue, so profit can&apos;t be worked out for them.</>,
      action: <span className="text-xs text-muted">Pick dates from {data.historyFrom ? fmtDay(data.historyFrom) : "then"} onward in the dates menu above.</span>,
    });

  // What the products cost you: the one input every profit needs.
  const productGap = (["product_costs", "product_costs_hidden", "no_cost_recorded", "uncosted_sales"] as const).find((g) => t.grossGaps.includes(g) || gaps.has(g));
  steps.push({
    key: "products",
    done: !productGap,
    title: productGap === "uncosted_sales" ? "Some products have no cost" : "Add what your products cost you",
    body:
      productGap === "product_costs"
        ? "bizinsights reads each product's cost per item from Shopify, but this store doesn't share it yet. Without it, profit can't be worked out."
        : productGap === "product_costs_hidden"
          ? "Profit takes off what your products cost, which your access doesn't show. Ask an owner or admin for “View costs and stock value” in Team & Access."
          : productGap === "no_cost_recorded"
            ? "None of the products you sold has a “Cost per item” in Shopify. Add it on each product (under Pricing) and profit appears here within minutes."
            : productGap === "uncosted_sales"
              ? `You sold products with no “Cost per item” in Shopify${t.uncostedSales ? ` (${fmtMoney(t.uncostedSales, data.currency)} of sales)` : ""}, so their cost is missing. Add it under Pricing on each one.`
              : "Every product you sold has its cost per item from Shopify.",
    action: productGap === "product_costs" ? canIntegrations && <Link className={linkBtn} href="/settings/stores">Allow product costs</Link> : productGap === "no_cost_recorded" || productGap === "uncosted_sales" ? shopifyLink("Open products in Shopify") : undefined,
  });

  // Advertising: from the connected accounts, or the owner's own costs when ads are paid elsewhere.
  const ads = data.setup.ads;
  steps.push({
    key: "ads",
    done: ads === "known" && !gaps.has("ad_spend"),
    optional: ads === "none",
    title: ads === "none" ? "Connect your ad accounts (optional)" : ads === "hidden" ? "Ad spend isn't shown to you" : gaps.has("ad_spend") ? "Some ad spend is missing" : "Ad spend is counted",
    body:
      ads === "none"
        ? "Connect Meta or Google Ads and their spend is taken off automatically. If you don't advertise there, add your ad costs as expenses instead."
        : ads === "hidden"
          ? "Profit takes off your ad spend, which your access doesn't show. Ask an owner or admin for “View advertising analytics”."
          : gaps.has("ad_spend")
            ? "A connected ad account has no figures for some of these days, or reports in another currency. Reconnect it under Integrations."
            : "Your connected ad accounts' spend is taken off every day.",
    action: (ads === "none" || gaps.has("ad_spend")) && canIntegrations ? <Link className={linkBtn} href="/settings/integrations">{ads === "none" ? "Connect ads" : "Open Integrations"}</Link> : undefined,
  });

  steps.push({
    key: "costs",
    done: data.setup.costsCount > 0,
    title: "Add your running costs",
    body: "Rent, software, wages, shipping, packaging, payment fees: whatever Shopify doesn't know about. Add each once; monthly ones repeat by themselves.",
    action: onAddExpense ? (
      <button type="button" className={linkBtn} onClick={onAddExpense}>
        Add expense
      </button>
    ) : undefined,
  });

  steps.push({
    key: "complete",
    done: t.costsComplete,
    title: "Confirm your costs list is complete",
    body: data.setup.completeFrom ? `It is confirmed from ${fmtDay(data.setup.completeFrom)}, after these dates start. Confirm an earlier day if nothing is missing before it.` : "Once every cost is in, say so: you then know the profit here is the whole story.",
    action: s.canManage ? (
      <div className="flex flex-wrap items-center gap-2" data-testid="pl-complete">
        <label className="flex items-center gap-2 text-xs text-muted">
          Complete from
          <input aria-label="Complete from" className="input h-8 w-auto py-0 text-sm" type="date" value={from} max={data.today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <button type="button" className="btn-secondary h-8 px-3 text-sm" disabled={!from || busy === "complete"} onClick={markComplete} data-testid="pl-complete-save">
          {busy === "complete" ? "Saving…" : "Confirm"}
        </button>
      </div>
    ) : (
      <span className="text-xs text-muted">An owner or admin (or a member with “Manage costs”) confirms it.</span>
    ),
  });

  const counted = steps.filter((x) => x.done || x.optional).length;
  if (counted === steps.length) return null;
  const pct = Math.round((counted / steps.length) * 100);
  // The first step left open is the one to do now.
  const next = steps.find((x) => !x.done && !x.optional)?.key;

  return (
    <PlCard
      id="pl-checklist"
      icon={<ListChecks className="h-5 w-5" />}
      tone="var(--warn)"
      title="Finish Setting Up Your Profit"
      sub={`${counted} of ${steps.length} done. Each step makes the figures above more accurate.`}
      actions={
        <div className="hidden h-1.5 w-32 overflow-hidden rounded-full bg-home-soft sm:block" role="progressbar" aria-label="Setup progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-good transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
      }
      className="scroll-mt-20"
    >
      <ol className="divide-y divide-home-line overflow-hidden rounded-lg border border-home-line" data-testid="pl-checklist-steps">
        {steps.map((x) => (
          <ChecklistStep key={x.key} step={x} next={x.key === next} />
        ))}
      </ol>
    </PlCard>
  );
}

/**
 * One step, a line: the step to do now open with why it matters, the others its title and its one
 * action (their reason a click away), the done ones struck through. Keeps the checklist short, so
 * the figures and the chart stay near the top of the page.
 */
function ChecklistStep({ step: x, next }: { step: Step; next: boolean }) {
  const [shown, setShown] = useState(false);
  const open = !x.done && !x.optional;
  const why = !x.done && (next || shown);
  const bodyId = `pl-step-${x.key}-why`;
  return (
    <li className={`flex flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4 ${next ? "bg-warn/6 shadow-[inset_3px_0_0_var(--warn)]" : ""}`} data-testid={`pl-step-${x.key}`} data-done={x.done}>
      {x.done ? <CircleCheck aria-label="Done" className="mt-0.5 h-5 w-5 shrink-0 text-good" /> : <CircleDashed aria-label={x.optional ? "Optional" : "To do"} className={`mt-0.5 h-5 w-5 shrink-0 ${x.optional ? "text-muted" : "text-warn"}`} />}
      <div className="min-w-0 flex-1 basis-56 text-sm">
        <p className={`flex flex-wrap items-center gap-x-2 font-semibold ${x.done ? "text-muted line-through decoration-muted/50" : ""}`}>
          {x.title}
          {next && <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-semibold text-warn no-underline">Do this next</span>}
          {!x.done && !next && (
            <button type="button" className="text-xs font-normal text-muted underline-offset-2 hover:text-text hover:underline" aria-expanded={shown} aria-controls={bodyId} onClick={() => setShown((v) => !v)}>
              {shown ? "Hide" : "Why?"}
            </button>
          )}
        </p>
        {why && (
          <p id={bodyId} className="mt-0.5 text-xs text-muted">
            {x.body}
          </p>
        )}
      </div>
      {(open || x.optional) && x.action && <div className="ml-8 shrink-0 sm:ml-0">{x.action}</div>}
    </li>
  );
}
