"use client";
import { ChevronRight, CircleCheck, Lightbulb, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { gradeRefundRate, gradeShipping, gradeStock } from "@app/shared/health";
import { biggestDropOff } from "@app/shared/journey";
import { fmtMoney, fmtNum, fmtPct } from "@/lib/api";
import { DROP_OFF_HINT } from "./Explain";
import { STEP_LABEL } from "./Funnel";
import { plural } from "./format";
import type { Topic } from "./topics";
import type { Overview } from "./types";

// ---------------------------------------------------------------------------
// "What needs your attention" (the owner, 2026-12-04): the Home's first answer to "what should I
// do?", in a few plain sentences. Each line comes from a figure the page already has, graded by
// the same rules as the Business overview (@app/shared/health), worst first, with where to go
// about it. No comparison with earlier dates: the owner took those off every page.
// ---------------------------------------------------------------------------

export type AttentionLevel = "attention" | "watch" | "tip";

export interface AttentionItem {
  id: string;
  level: AttentionLevel;
  text: string;
  /** Where to see what's behind it, and the words on that link. */
  topic: Topic;
  action: string;
}

/** At most this many lines: the card is a summary, the Business overview has the rest. */
const MAX_ITEMS = 3;
/** Tracked visits a store needs before the funnel's biggest drop-off is worth pointing at. */
const MIN_FUNNEL_VISITS = 50;

const ORDER: Record<AttentionLevel, number> = { attention: 0, watch: 1, tip: 2 };

/** What needs doing, worst first; and which areas were checked (for "nothing to do" words). */
export function attentionItems(ov: Overview, currency: string): { items: AttentionItem[]; checked: string[] } {
  const m = ov.modules;
  const items: AttentionItem[] = [];
  const checked: string[] = [];

  const inv = m.inventory?.current;
  if (inv && inv.trackedVariants > 0) {
    checked.push("stock");
    const g = gradeStock(inv.outOfStock, inv.lowStock);
    if (g !== "good") {
      const out = inv.outOfStock > 0 ? `${plural(inv.outOfStock, "product variant is", "product variants are")} sold out` : "";
      const low = inv.lowStock > 0 ? `${fmtNum(inv.lowStock)} ${inv.outOfStock > 0 ? "more" : inv.lowStock === 1 ? "product variant is" : "product variants are"} running low` : "";
      const why = inv.outOfStock > 0 ? " Customers can't buy what's sold out." : " Reorder before they sell out.";
      items.push({ id: "stock", level: g, text: `${[out, low].filter(Boolean).join(" and ")}.${why}`, topic: "stock", action: "See what to reorder" });
    }
  }

  const ful = m.fulfillment;
  if (ful) {
    checked.push("shipping");
    const g = gradeShipping(ful.openNow, ful.oldestOpenDays);
    if (g !== "good") {
      const oldest = ful.oldestOpenDays !== null && ful.oldestOpenDays > 0 ? `, the oldest for ${plural(ful.oldestOpenDays, "day")}` : "";
      items.push({ id: "shipping", level: g, text: `${plural(ful.openNow, "order is", "orders are")} waiting to ship${oldest}.`, topic: "shipping", action: "See open orders" });
    }
  }

  const r = m.refunds?.current;
  if (r && r.refundRate !== null) {
    checked.push("refunds");
    const g = gradeRefundRate(r.refundRate);
    if (g !== "good") {
      items.push({
        id: "refunds",
        level: g,
        text: `Refunds and cancellations took back ${fmtPct(r.refundRate)} of sales (${fmtMoney(r.refunds, currency)} on ${plural(r.refundedOrders, "order")}). Check why customers are returning them.`,
        topic: "sales",
        action: "See sales and refunds",
      });
    }
  }

  // A tip rather than a problem: where most shoppers leave, and what usually helps there.
  const f = m.funnel;
  if (f && f.visits >= MIN_FUNNEL_VISITS) {
    const leak = biggestDropOff(f.steps);
    const hint = leak ? DROP_OFF_HINT[leak.step] : undefined;
    if (leak && leak.left > 0 && hint) {
      items.push({
        id: "funnel",
        level: "tip",
        text: `Most shoppers who leave stop at "${STEP_LABEL[leak.step].toLowerCase()}" (${plural(leak.left, "visit")}). To keep more of them, ${hint}.`,
        topic: "shoppers",
        action: "See where shoppers leave",
      });
    }
  }

  return { items: items.sort((a, b) => ORDER[a.level] - ORDER[b.level]).slice(0, MAX_ITEMS), checked };
}

/** Each level's icon, colours and word; the WhatsApp page's own attention list draws its rows with them. */
export const LOOK: Record<AttentionLevel | "good", { icon: LucideIcon; row: string; disc: string; word: string }> = {
  attention: { icon: OctagonAlert, row: "border-red-200/70 bg-red-50/60 dark:border-red-400/20 dark:bg-red-400/[0.07]", disc: "bg-red-100 text-red-700 dark:bg-red-400/15 dark:text-red-300", word: "Needs attention" },
  watch: { icon: TriangleAlert, row: "border-amber-200/70 bg-amber-50/60 dark:border-amber-400/20 dark:bg-amber-400/[0.07]", disc: "bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300", word: "Keep an eye on" },
  tip: { icon: Lightbulb, row: "border-sky-200/70 bg-sky-50/60 dark:border-sky-400/20 dark:bg-sky-400/[0.07]", disc: "bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300", word: "Tip" },
  good: { icon: CircleCheck, row: "border-emerald-200/70 bg-emerald-50/60 dark:border-emerald-400/20 dark:bg-emerald-400/[0.07]", disc: "bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300", word: "All good" },
};

/** "stock, shipping and refunds" */
const list = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/**
 * The card. `canOpen`: whether this member may open a topic (Team & Access); a line they can't
 * follow still says what's wrong, without the link. Nothing checked (no stock, shipping, refund or
 * funnel figures for this member): no card.
 */
export function NeedsAttention({ ov, currency, onOpen, canOpen }: { ov: Overview; currency: string; onOpen: (t: Topic) => void; canOpen: (t: Topic) => boolean }) {
  const { items, checked } = attentionItems(ov, currency);
  if (items.length === 0 && checked.length === 0) return null;
  const problems = items.filter((i) => i.level !== "tip").length;
  return (
    <section aria-labelledby="attention-h" className="card animate-rise" data-testid="home-attention">
      <h2 id="attention-h" className="home-h2">
        What needs your attention
      </h2>
      <p className="mt-1 text-xs text-muted">
        {problems === 0 ? `Nothing urgent: ${list(checked)} look fine.` : `${plural(problems, "thing")} to look at, most urgent first.`}
      </p>
      <ul className="mt-4 space-y-2.5">
        {items.length === 0 && (
          <li className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${LOOK.good.row}`} data-testid="attention-none">
            <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${LOOK.good.disc}`}>
              <CircleCheck className="h-4 w-4" strokeWidth={2.2} />
            </span>
            <span className="text-sm">Nothing needs doing right now. We&apos;ll list it here when something does.</span>
          </li>
        )}
        {items.map((i) => {
          const look = LOOK[i.level];
          const body = (
            <>
              <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${look.disc}`}>
                <look.icon className="h-4 w-4" strokeWidth={2.2} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-muted">{look.word}</span>
                <span className="mt-0.5 block text-sm leading-relaxed">{i.text}</span>
                {canOpen(i.topic) && <span className="mt-1 block text-xs font-medium text-accent">{i.action}</span>}
              </span>
              {canOpen(i.topic) && <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted" />}
            </>
          );
          return (
            <li key={i.id} data-testid={`attention-${i.id}`} data-level={i.level}>
              {canOpen(i.topic) ? (
                <button type="button" onClick={() => onOpen(i.topic)} className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:border-accent/40 ${look.row}`}>
                  {body}
                </button>
              ) : (
                <div className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${look.row}`}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
