"use client";
import type { ReactNode } from "react";
import { Ban, Check, Link2, MessageCircle, Reply, ShoppingBag, ShoppingCart, ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Badge, Empty } from "@/components/dashboard/Primitives";
import { fmtMoney, useApi } from "@/lib/api";
import { countryName, Drawer, fmtWhen } from "./ListUi";
import type { WaTimeline } from "./types";
import { fmtAgo } from "./WaUi";

// One customer's WhatsApp story (GET …/contacts/:id/timeline), newest first: messages both ways,
// consent changes and where they came from, checkouts, links opened, orders credited to a message,
// and automations that chose not to message them, with why. Only for people who may see contacts.

const ICON: Record<WaTimeline["items"][number]["kind"], ReactNode> = {
  message_out: <MessageCircle size={14} />,
  message_in: <Reply size={14} />,
  consent: <ShieldCheck size={14} />,
  cart: <ShoppingCart size={14} />,
  cart_finished: <Check size={14} />,
  order: <ShoppingBag size={14} />,
  link_click: <Link2 size={14} />,
  not_sent: <Ban size={14} />,
};

const CONSENT_LABEL = { opted_in: "Agreed to marketing", opted_out: "Said no to marketing", unknown: "Marketing: not asked" } as const;

export function TimelineDrawer({ base, contactId, timeZone, onClose }: { base: string; contactId: string; timeZone: string; onClose: () => void }) {
  const t = useApi<WaTimeline>(`${base}/contacts/${contactId}/timeline`);
  const c = t.data?.contact;
  return (
    <Drawer title={c ? (c.firstName ? `${c.firstName} · ${c.phone}` : c.phone) : "Customer"} sub={c ? `${countryName(c.country)} · on WhatsApp since ${fmtWhen(c.createdAt, timeZone)}` : undefined} onClose={onClose}>
      {t.error ? (
        <LoadError what="this customer's timeline" error={t.error} onRetry={() => void t.reload()} busy={t.loading} />
      ) : !t.data || !c ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2" data-testid="wa-timeline-facts">
            {c.optedOut ? <Badge tone="danger">Opted out of all messages</Badge> : <Badge tone={c.marketing === "opted_in" ? "good" : "neutral"}>{CONSENT_LABEL[c.marketing]}</Badge>}
            {c.notOnWhatsappAt && <Badge tone="warn">Not on WhatsApp</Badge>}
            <Badge tone="neutral">{c.ordersCount === 1 ? "1 order" : `${c.ordersCount} orders`}</Badge>
            {c.totalSpent != null && c.ordersCount > 0 && <Badge tone="neutral">{fmtMoney(c.totalSpent, c.currency)} spent</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <Fact k="Last message from them" v={fmtAgo(c.lastInboundAt)} />
            <Fact k="Last message to them" v={fmtAgo(c.lastOutboundAt)} />
            <Fact k="Last order" v={c.lastOrderAt ? fmtWhen(c.lastOrderAt, timeZone) : "—"} />
          </dl>
          {t.data.items.length === 0 ? (
            <Empty>Nothing has happened with this customer on WhatsApp yet.</Empty>
          ) : (
            <ol className="relative space-y-3 border-l border-home-line pl-5" data-testid="wa-timeline">
              {t.data.items.map((i, n) => (
                <li key={`${i.kind}-${i.at}-${n}`} className="relative">
                  <span aria-hidden className={`absolute top-0.5 -left-[1.95rem] flex h-6 w-6 items-center justify-center rounded-full border border-home-line bg-surface ${i.kind === "not_sent" ? "text-warn" : i.kind === "order" || i.kind === "cart_finished" ? "text-good" : "text-muted"}`}>
                    {ICON[i.kind]}
                  </span>
                  <p className="text-sm font-medium">{i.title}</p>
                  {i.detail && <p className="text-xs break-words whitespace-pre-wrap text-muted">{i.detail}</p>}
                  <p className="text-[11px] text-muted">{fmtWhen(i.at, timeZone)}</p>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </Drawer>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="rounded bg-home-soft px-3 py-2">
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}
