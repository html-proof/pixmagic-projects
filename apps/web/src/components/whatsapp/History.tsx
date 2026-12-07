"use client";
import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Badge, Empty } from "@/components/dashboard/Primitives";
import { useApi } from "@/lib/api";
import { FactsLine, TableCard, TableHead, Th, ROW, TD } from "./MarketingKit";
import { fmtWhen, usePagedList } from "./ListUi";
import type { WaHistoryRun, WaOverview } from "./types";
import { waHref } from "./WaUi";

// Automation history (docs/whatsapp.md, "Automations"): every automation's runs, newest first. A run
// is one automation meeting one order, checkout or customer, once: what it sent, or why it didn't.

interface HistoryHead {
  week: { queued: number; skipped: number };
  automations: Array<{ id: string; name: string; status: string }>;
}

export function History({ base, overview }: { base: string; overview: WaOverview }) {
  const [automationId, setAutomationId] = useState("");
  const [outcome, setOutcome] = useState<"" | "queued" | "skipped">("");
  const [tests, setTests] = useState(true);
  const head = useApi<HistoryHead>(`${base}/automation-runs?limit=1`);
  const q = new URLSearchParams({ ...(automationId ? { automationId } : {}), ...(outcome ? { outcome } : {}), ...(tests ? {} : { tests: "0" }) }).toString();
  const list = usePagedList<WaHistoryRun>(`${base}/automation-runs${q ? `?${q}` : ""}`, "runs");
  const tz = overview.store.timezone;

  return (
    <div className="space-y-4" data-testid="wa-history">
      {head.error ? (
        <LoadError what="the history" error={head.error} onRetry={() => void head.reload()} busy={head.loading} />
      ) : head.data ? (
        <FactsLine items={[`${head.data.week.queued} messages queued in 7 days`, `${head.data.week.skipped} not sent, each with its reason`]} />
      ) : null}
      <TableCard
        id="wa-history-list"
        title="Automation history"
        aside="Each automation runs once per order, checkout or customer: a repeat event never sends twice."
        actions={
          <>
            <select className="input h-9 w-auto py-1" aria-label="Automation" value={automationId} onChange={(e) => setAutomationId(e.target.value)}>
              <option value="">All automations</option>
              {head.data?.automations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select className="input h-9 w-auto py-1" aria-label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
              <option value="">Sent and not sent</option>
              <option value="queued">Sent</option>
              <option value="skipped">Not sent</option>
            </select>
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={tests} onChange={(e) => setTests(e.target.checked)} />
              Test mode runs
            </label>
          </>
        }
      >
        {list.error ? (
          <div className="px-5 pb-5">
            <LoadError what="the history" error={list.error} onRetry={() => void list.reload()} busy={list.loading} />
          </div>
        ) : !list.rows ? (
          <div className="px-5 pb-5">
            <Skeleton lines={4} />
          </div>
        ) : list.rows.length === 0 ? (
          <div className="px-5 pb-5 sm:px-6">
            <Empty>Nothing has triggered an automation yet.</Empty>
          </div>
        ) : (
          <table className="w-full min-w-[44rem] text-sm">
            <TableHead>
              <Th>When</Th>
              <Th>Automation</Th>
              <Th>About</Th>
              <Th>What happened</Th>
            </TableHead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.id} className={ROW}>
                  <td className={`${TD} whitespace-nowrap text-muted`}>{fmtWhen(r.at, tz)}</td>
                  <td className={TD}>
                    <p className="font-medium">{r.automation}</p>
                    <p className="text-xs text-muted">When: {r.triggerLabel}</p>
                  </td>
                  <td className={TD}>{r.subject ?? "—"}</td>
                  <td className={TD}>
                    {r.outcome === "queued" ? (
                      <Badge tone="good">{r.messageStatusLabel ?? "Queued"}</Badge>
                    ) : (
                      <Badge tone="warn">Not sent</Badge>
                    )}
                    {r.testMode && <span className="ml-1 text-xs text-muted">test mode</span>}
                    {r.outcome === "skipped" && <p className="mt-1 text-xs text-muted">{r.reasonLabel ?? r.reason}</p>}
                    {r.detail && <p className="mt-1 text-xs text-muted">{r.detail}</p>}
                    {r.messageId && (
                      <Link href={waHref("messages", { automation: r.automationId })} className="mt-1 block text-xs font-medium text-accent hover:underline">
                        Its messages
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list.cursor && (
          <div className="border-t border-home-line px-5 py-3 sm:px-6">
            <button type="button" className="home-btn h-8" onClick={list.loadMore} disabled={list.loading}>
              {list.loading ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
      </TableCard>
    </div>
  );
}
