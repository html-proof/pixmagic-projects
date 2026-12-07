"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { PROVIDER_INFO, WA_AUTOMATION_STATE_LABEL, WA_SETUP_STEP_INFO } from "@app/shared/whatsapp";
import { TableCard } from "./MarketingKit";
import { LOOK, type AttentionLevel } from "@/components/dashboard/Attention";
import { plural } from "@/components/dashboard/format";
import { Badge, Dot, Empty, type Tone } from "@/components/dashboard/Primitives";
import { MoreDetail } from "@/components/MoreDetail";
import { Card, FigureTile } from "@/components/PageKit";
import { api, fmtMoney, fmtNum, useApi } from "@/lib/api";
import type { WaAnalytics, WaOverview, WaStats } from "./types";
import { CONNECTION_TONE, fmtAgo, fmtShare, MessageStatus, SOURCE_LABEL, waHref, useWaAction } from "./WaUi";

// The page's first tab, kept to what matters (the owner, 2026-12-07: "only important updates"): what
// stops messages, four numbers, what needs the merchant (as the Home's attention card lists it), the
// latest messages. The connection's details and the 7- and 30-day counts are folded below.

const STATE_TONE: Record<string, Tone> = { not_connected: "neutral", paused: "warn", setup: "warn", needs_attention: "danger", idle: "neutral", active: "good" };

/** At most this many lines: the list is a summary; each line's page has the rest. */
const MAX_ITEMS = 5;
const ORDER: Record<AttentionLevel, number> = { attention: 0, watch: 1, tip: 2 };

export interface WaAttentionItem {
  id: string;
  level: AttentionLevel;
  text: string;
  href: string;
  action: string;
}

/**
 * What needs the merchant, worst first: what stops or holds messages, and what they might not know
 * (automations in test mode reach only the test number). A connection that is down is the red row
 * above the list, so it isn't repeated here.
 */
export function waAttention(o: WaOverview): WaAttentionItem[] {
  const items: WaAttentionItem[] = [];
  if (o.setup.current) {
    items.push({
      id: "setup",
      level: "watch",
      text: `Setup isn't finished: nothing is sent to customers until it is. Next step, ${WA_SETUP_STEP_INFO[o.setup.current].label}: ${WA_SETUP_STEP_INFO[o.setup.current].help}`,
      href: waHref("setup"),
      action: "Continue setup",
    });
  }
  for (const b of o.automation.blocked) {
    items.push({ id: `blocked-${b.id}`, level: "attention", text: `“${b.name}” is on but can't send. ${b.problems.join(" ")}`, href: waHref("automations"), action: "Open automations" });
  }
  const failed = o.queue.failures.reduce((n, f) => n + f.count, 0);
  if (failed > 0) {
    const top = o.queue.failures[0];
    const why = top ? (top.label ?? top.reason) : null;
    items.push({
      id: "failed",
      level: "attention",
      text: `${plural(failed, "message")} failed in the last 7 days${why ? `. Most often: ${why}` : ""}.`,
      href: waHref("messages", { status: "failed" }),
      action: "See failed messages",
    });
  }
  const held = o.queue.held.reduce((n, h) => n + h.count, 0);
  if (held > 0) {
    const why = o.queue.held.map((h) => h.label ?? h.reason).filter(Boolean);
    items.push({ id: "held", level: "watch", text: `${plural(held, "message is", "messages are")} held${why.length ? `: ${why.join(", ")}` : ""}.`, href: waHref("messages"), action: "See messages" });
  }
  const { sentToday, dailyLimit } = o.limits;
  if (dailyLimit > 0 && sentToday >= dailyLimit) {
    items.push({ id: "limit", level: "attention", text: `Today's limit of ${plural(dailyLimit, "message")} is used up. The rest wait until tomorrow.`, href: waHref("settings"), action: "See the daily limit" });
  } else if (dailyLimit > 0 && sentToday >= dailyLimit * 0.8) {
    items.push({ id: "limit", level: "watch", text: `${fmtNum(sentToday)} of today's ${plural(dailyLimit, "message")} are sent.`, href: waHref("settings"), action: "See the daily limit" });
  }
  if (o.automation.testMode > 0) {
    items.push({
      id: "test-mode",
      level: "tip",
      text: `${plural(o.automation.testMode, "automation is", "automations are")} in test mode: ${o.automation.testMode === 1 ? "its" : "their"} messages go to your test number, not to customers.`,
      href: waHref("automations"),
      action: "Review automations",
    });
  }
  return items.sort((a, b) => ORDER[a.level] - ORDER[b.level]).slice(0, MAX_ITEMS);
}

export function Overview({ base, overview: o, reload }: { base: string; overview: WaOverview; reload: () => void }) {
  const conn = o.connection && o.connection.status !== "disconnected" ? o.connection : null;
  const down = !!conn && (conn.status === "logged_out" || conn.status === "failed");
  // The numbers: the last 30 days from the message records and the orders credited to a message.
  const results = useApi<WaAnalytics>(`${base}/analytics?days=30`);
  const r = results.data;
  const cur = r?.currency ?? "USD";
  const waiting = results.error ? "—" : "…";
  const campaignsLive = (o.campaigns.sending ?? 0) + (o.campaigns.scheduled ?? 0) + (o.campaigns.paused ?? 0);

  return (
    <div className="space-y-4">
      {/* What stops messages first, with its one fix. */}
      {down && (
        <div role="alert" className="alert alert-error flex-wrap items-center justify-between" data-testid="wa-down">
          <p className="min-w-0 flex-1 font-medium">{conn.reason ?? conn.statusLabel}</p>
          <Link href={waHref("setup")} className="btn-primary h-9 shrink-0">
            Link the phone again
          </Link>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="wa-results">
        <FigureTile
          testId="wa-figure-automation"
          title="Automations"
          icon={<Dot tone={STATE_TONE[o.automation.state] ?? "neutral"} />}
          value={WA_AUTOMATION_STATE_LABEL[o.automation.state]}
          sub={`${o.automation.active} on${o.automation.testMode ? `, ${o.automation.testMode} in test mode` : ""} of ${o.automation.total}`}
        />
        <FigureTile
          testId="wa-figure-sent"
          title="Sent · 30 days"
          value={r ? fmtNum(r.messages.sent + r.messages.delivered + r.messages.read) : waiting}
          sub={r ? `${fmtNum(r.messages.delivered + r.messages.read)} delivered · ${plural(r.messages.received, "reply", "replies")}` : undefined}
        />
        <FigureTile
          testId="wa-figure-recovered"
          title="Recovered carts"
          value={r ? fmtNum(r.revenue.recoveredCarts.orders) : waiting}
          sub={r ? `${fmtMoney(r.revenue.recoveredCarts.revenue, cur)} recovered revenue` : undefined}
          help="Checkouts finished after a cart reminder reached WhatsApp, in the last 30 days. Cancelled orders are taken out."
        />
        <FigureTile
          testId="wa-figure-revenue"
          title="Revenue from WhatsApp"
          value={r ? fmtMoney(r.revenue.confident.revenue, cur) : waiting}
          sub={r ? `${plural(campaignsLive, "campaign")} running` : undefined}
          help="Orders that used a campaign's discount code or came after a tracked link was opened, in the last 30 days. Orders that only followed a message are on Analytics and not counted here."
        />
      </div>

      <NeedsAttention items={waAttention(o)} />

      {o.automation.total === 0 && o.can.manage && (
        <div className="home-card animate-rise flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5" data-testid="wa-get-started">
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">New here?</span> Set up cart reminders, order updates or a festival campaign in five short steps.
          </p>
          <Link href={waHref("start")} className="btn-primary h-9">
            Get started
          </Link>
        </div>
      )}

      <TableCard
        id="wa-recent"
        title="Latest messages"
        actions={
          <Link href={waHref("messages")} className="text-sm font-medium text-accent hover:underline">
            All messages
          </Link>
        }
      >
        {o.recent.length === 0 ? (
          <div className="px-5 pb-5 sm:px-6">
            <Empty>No messages yet.</Empty>
          </div>
        ) : (
          <ul className="divide-y divide-home-line border-t border-home-line">
            {o.recent.slice(0, 5).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm sm:px-6">
                <span className="min-w-0">
                  <span className="font-medium">{m.direction === "in" ? `From ${m.phone ?? "a customer"}` : `To ${m.phone ?? "–"}`}</span>
                  <span className="ml-2 text-xs text-muted">{SOURCE_LABEL[m.source] ?? m.source}</span>
                  {m.preview && <span className="block truncate text-xs text-muted">{m.preview}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <MessageStatus m={m} />
                  <span className="text-xs text-muted">{fmtAgo(m.createdAt)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </TableCard>

      {/* The rest, folded: the connection as WhatsApp last reported it, and the counts behind the numbers. */}
      <MoreDetail id="whatsapp-overview" holds={[...(conn ? ["Connection health"] : []), "Last 7 days", "Last 30 days"]}>
        {conn && <ConnectionHealth base={base} overview={o} reload={reload} />}
        <div className="grid gap-4 lg:grid-cols-2">
          <StatsPanel id="wa-week" title="Last 7 days" s={o.stats.week} />
          <StatsPanel id="wa-month" title="Last 30 days" s={o.stats.month} />
        </div>
      </MoreDetail>
    </div>
  );
}

/** The list under the numbers, drawn as the Home's "What needs your attention" card. */
function NeedsAttention({ items }: { items: WaAttentionItem[] }) {
  return (
    <section aria-labelledby="wa-attention-h" className="card animate-rise" data-testid="wa-attention">
      <h2 id="wa-attention-h" className="home-h2">
        What needs your attention
      </h2>
      <ul className="mt-4 space-y-2.5">
        {items.length === 0 && (
          <li className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${LOOK.good.row}`} data-testid="wa-attention-none">
            <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${LOOK.good.disc}`}>
              <LOOK.good.icon className="h-4 w-4" strokeWidth={2.2} />
            </span>
            <span className="text-sm">Nothing needs you right now. Messages are going out as set up.</span>
          </li>
        )}
        {items.map((i) => {
          const look = LOOK[i.level];
          return (
            <li key={i.id} data-testid={`wa-attention-${i.id}`} data-level={i.level}>
              <Link href={i.href} className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:border-accent/40 ${look.row}`}>
                <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${look.disc}`}>
                  <look.icon className="h-4 w-4" strokeWidth={2.2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-muted">{look.word}</span>
                  <span className="mt-0.5 block text-sm leading-relaxed">{i.text}</span>
                  <span className="mt-1 block text-xs font-medium text-accent">{i.action}</span>
                </span>
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ConnectionHealth({ base, overview: o, reload }: { base: string; overview: WaOverview; reload: () => void }) {
  const conn = o.connection!;
  const { busy, run } = useWaAction();
  const check = () =>
    run("check", "check the connection", async () => {
      await api(`${base}/connection/check`, { method: "POST", body: {} });
      reload();
      return "Checked with WhatsApp.";
    });
  return (
    <Card
      id="wa-health"
      title="Connection health"
      aside={
        <button type="button" className="home-btn h-8" onClick={() => void check()} disabled={busy === "check"}>
          {busy === "check" ? "Checking…" : "Check again"}
        </button>
      }
    >
      <p className="-mt-2 mb-3 text-xs text-muted">As WhatsApp&apos;s service last reported it.</p>
      <dl className="grid gap-x-6 text-sm sm:grid-cols-2">
        <Row k="How it connects" v={PROVIDER_INFO[conn.provider].label} />
        <Row k="Status" v={<Badge tone={CONNECTION_TONE[conn.status] ?? "neutral"}>{conn.statusLabel}</Badge>} />
        <Row k="Number" v={conn.phone ?? "–"} />
        <Row k="WhatsApp profile name" v={conn.profileName ?? "–"} />
        <Row k="Connected" v={conn.connectedAt ? fmtAgo(conn.connectedAt) : "–"} />
        <Row k="Last update from WhatsApp" v={fmtAgo(o.health.lastEventAt ?? o.health.lastWebhookAt)} />
        <Row k="Last checked" v={fmtAgo(o.health.lastCheckedAt)} />
        <Row k="Sent today" v={`${fmtNum(o.limits.sentToday)} of ${fmtNum(o.limits.dailyLimit)}`} />
        {conn.downSince && <Row k="Down since" v={fmtAgo(conn.downSince)} />}
      </dl>
      {conn.reason && <p className="mt-3 text-sm text-warn">{conn.reason}</p>}
    </Card>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-home-line py-2">
      <dt className="text-muted">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}

/** One count on a soft tile. */
function Count({ label, value, note, tone }: { label: string; value: ReactNode; note?: string; tone?: Tone }) {
  return (
    <div className="min-w-0 rounded bg-home-soft px-3 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-0.5 flex items-center gap-2 text-lg leading-6 font-semibold tabular-nums ${tone === "danger" ? "text-danger" : ""}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** Counts from the message records: what WhatsApp took, delivered, read; what failed or didn't go. */
function StatsPanel({ id, title, s }: { id: string; title: string; s: WaStats }) {
  const total = s.sent + s.delivered + s.read + s.failed + s.notSent + s.waiting;
  return (
    <Card id={id} title={title}>
      <p className="-mt-2 mb-3 text-xs text-muted">Counted from each message&apos;s own record. Delivered and read come only from WhatsApp&apos;s reports.</p>
      {total + s.received === 0 ? (
        <Empty>No messages in this period.</Empty>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Count label="Sent (no report yet)" value={s.sent} />
          <Count label="Delivered" value={s.delivered} />
          <Count label="Read" value={s.read} />
          <Count label="Failed" value={s.failed} tone={s.failed ? "danger" : undefined} />
          <Count label="Not sent" value={s.notSent} note="Skipped or cancelled, each with its reason." />
          <Count label="From customers" value={s.received} />
          <Count label="Delivery rate" value={fmtShare(s.deliveryRate)} note="Delivered or read, of what reached WhatsApp." />
          <Count label="Read rate" value={fmtShare(s.readRate)} />
          <Count label="Waiting" value={s.waiting} />
        </div>
      )}
    </Card>
  );
}
