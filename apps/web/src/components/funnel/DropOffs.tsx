"use client";
import { TriangleAlert } from "lucide-react";
import { largestDropOff, type FunnelTransition } from "@app/shared/funnel";
import type { FunnelPageModule } from "@/components/dashboard/types";
import { fmtNum, fmtPct } from "@/lib/api";
import { FunnelSection, InfoTip } from "./FunnelUi";
import { FORMULAS, STAGES } from "./stageGuide";

/** What one transition's result means, in a sentence. */
function meaning(t: FunnelTransition): string {
  if (!t.fromCount) return `No visits reached "${STAGES[t.from].name.toLowerCase()}" in these dates.`;
  return `${fmtNum(t.lost)} of ${fmtNum(t.fromCount)} visits left after "${STAGES[t.from].name.toLowerCase()}" and didn't ${STAGES[t.to].wentOn.replace(/^went on to /, "")}.`;
}

/**
 * "Where you lose potential customers": every step to the next, with the visits at each, the visits
 * lost, the drop-off and progression rates, the largest drop-off marked in words.
 * One set of visits throughout, so the counts are exact, not approximations from two sources.
 */
export function DropOffs({ f }: { f: FunnelPageModule }) {
  const worst = largestDropOff(f.transitions);
  const tip = (
    <InfoTip label="How these are worked out">
      <p>Kept = {FORMULAS.progression}.</p>
      <p className="mt-1">Left = {FORMULAS.dropOff}.</p>
      <p className="mt-1">Visits that bought = {FORMULAS.conversion}.</p>
    </InfoTip>
  );
  return (
    <FunnelSection id="drop-offs" title="Where you lose potential customers" sub="At each step, how many shoppers carried on and how many left. Start fixing where the most leave." aside={tip}>
      {/* Phones: one card per step. */}
      <ul className="space-y-3 md:hidden">
        {f.transitions.map((t, i) => (
          <li key={t.from} className={`rounded-xl border p-3 ${worst === i ? "border-danger/40 bg-danger/5" : "border-border"}`}>
            <p className="text-sm font-medium">
              {STAGES[t.from].name} → {STAGES[t.to].name}
            </p>
            {worst === i && (
              <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-danger">
                <TriangleAlert aria-hidden className="h-3.5 w-3.5" />
                Most shoppers lost here
              </p>
            )}
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-xs text-muted">Got to this step</dt><dd className="tabular-nums">{fmtNum(t.fromCount)}</dd></div>
              <div><dt className="text-xs text-muted">Carried on</dt><dd className="tabular-nums">{fmtNum(t.toCount)} ({fmtPct(t.progression)})</dd></div>
              <div><dt className="text-xs text-muted">Left</dt><dd className="tabular-nums">{fmtNum(t.lost)} ({fmtPct(t.dropOff)})</dd></div>
            </dl>
            <p className="mt-2 text-xs text-muted">{meaning(t)}</p>
          </li>
        ))}
      </ul>
      <div className="-mx-1 hidden overflow-x-auto md:block">
        <table className="w-full min-w-[52rem] text-sm" data-testid="funnel-drop-off-table">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="px-2 pb-2 font-normal">Step</th>
              <th className="px-2 pb-2 text-right font-normal">Got to this step</th>
              <th className="px-2 pb-2 text-right font-normal">Carried on</th>
              <th className="px-2 pb-2 text-right font-normal">Left</th>
              <th className="px-2 pb-2 text-right font-normal">% who left</th>
              <th className="px-2 pb-2 text-right font-normal">% who carried on</th>
              <th className="px-2 pb-2 font-normal">What it means</th>
            </tr>
          </thead>
          <tbody>
            {f.transitions.map((t, i) => (
              <tr key={t.from} className={`border-t border-border align-top ${worst === i ? "bg-danger/5" : ""}`} data-testid={`funnel-drop-${t.from}`}>
                <td className="px-2 py-2.5">
                  <span className="font-medium">
                    {STAGES[t.from].name} → {STAGES[t.to].name}
                  </span>
                  {worst === i && (
                    <span className="mt-1 flex items-center gap-1 text-xs font-medium text-danger">
                      <TriangleAlert aria-hidden className="h-3.5 w-3.5" />
                      Most shoppers lost here
                    </span>
                  )}
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{fmtNum(t.fromCount)}</td>
                <td className="px-2 py-2.5 text-right tabular-nums">{fmtNum(t.toCount)}</td>
                <td className="px-2 py-2.5 text-right tabular-nums">{fmtNum(t.lost)}</td>
                <td className="px-2 py-2.5 text-right tabular-nums">
                  <span className="flex items-center justify-end gap-2">
                    <span aria-hidden className="hidden h-1.5 w-16 rounded-full bg-bg lg:block">
                      <span className="block h-1.5 rounded-full bg-danger/60" style={{ width: `${(t.dropOff ?? 0) * 100}%` }} />
                    </span>
                    {fmtPct(t.dropOff)}
                  </span>
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{fmtPct(t.progression)}</td>
                <td className="max-w-[18rem] px-2 py-2.5 text-xs text-muted">{meaning(t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">
        Overall: <strong className="text-text">{fmtPct(f.conversionRate)}</strong> of visits ended in a purchase ({fmtNum(f.purchases)} of {fmtNum(f.visits)}).
      </p>
    </FunnelSection>
  );
}
