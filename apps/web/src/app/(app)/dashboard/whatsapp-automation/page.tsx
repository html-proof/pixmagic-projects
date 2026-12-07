"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { canManage, StoresPending, useApp } from "@/components/AppContext";
import { SectionLayout, Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Badge } from "@/components/dashboard/Primitives";
import { Alert } from "@/components/ui";
import { useApi } from "@/lib/api";
import { Analytics } from "@/components/whatsapp/Analytics";
import { Automations } from "@/components/whatsapp/Automations";
import { Carts } from "@/components/whatsapp/Carts";
import { Festivals } from "@/components/whatsapp/Festivals";
import { History } from "@/components/whatsapp/History";
import { QuickStart } from "@/components/whatsapp/QuickStart";
import { Segments } from "@/components/whatsapp/Segments";
import { Visitors } from "@/components/whatsapp/Visitors";
import { Campaigns } from "@/components/whatsapp/Campaigns";
import { Customers } from "@/components/whatsapp/Customers";
import { Messages } from "@/components/whatsapp/Messages";
import { Overview } from "@/components/whatsapp/Overview";
import { Settings } from "@/components/whatsapp/Settings";
import { Setup } from "@/components/whatsapp/Setup";
import { Templates } from "@/components/whatsapp/Templates";
import type { WaOverview } from "@/components/whatsapp/types";
import { CONNECTION_TONE, useWa, waHref, WhatsappIcon } from "@/components/whatsapp/WaUi";
import { WA_OFF } from "@/components/whatsapp/waErrors";

// WhatsApp Automation (docs/whatsapp.md): one page, its tabs in ?tab=. The page keeps the routing and
// the overview every tab shares; each tab is a component in components/whatsapp/.

const TABS = [
  ["overview", "Overview"],
  ["start", "Get started"],
  ["setup", "WhatsApp connection"],
  ["automations", "Automations"],
  ["campaigns", "Campaigns"],
  ["festivals", "Festival marketing"],
  ["carts", "Abandoned carts"],
  ["templates", "Templates"],
  ["customers", "Customers"],
  ["segments", "Segments"],
  ["visitors", "Website visitors"],
  ["analytics", "Analytics"],
  ["history", "Automation history"],
  ["messages", "Messages"],
  ["settings", "Settings"],
] as const;
type Tab = (typeof TABS)[number][0];
const LABEL = Object.fromEntries(TABS) as Record<Tab, string>;

// The side menu: six entries (the owner, 2026-12-07: "make it more easy", fewer choices). Each entry
// opens its first page; its other pages are tabs along the top of the page, so no page is lost and
// every ?tab= link still opens. `also`: pages that light the entry without a tab of their own (Get
// started is reached from the overview).
const MENU: Array<{ label: string; pages: Tab[]; also?: Tab[] }> = [
  { label: "Overview", pages: ["overview"], also: ["start"] },
  { label: "Automations", pages: ["automations", "carts"] },
  { label: "Campaigns", pages: ["campaigns", "festivals"] },
  { label: "Customers", pages: ["customers", "segments", "visitors"] },
  { label: "Messages", pages: ["messages", "analytics", "history"] },
  { label: "Settings", pages: ["settings", "setup", "templates"] },
];

export default function WhatsappAutomationPage() {
  return (
    <Suspense fallback={<Skeleton lines={6} />}>
      <WhatsappAutomation />
    </Suspense>
  );
}

function WhatsappAutomation() {
  const params = useSearchParams();
  const { storesStatus, store, workspace, allowed } = useApp();
  const { base } = useWa();
  const overview = useApi<WaOverview>(base);
  const data = overview.data;
  const shown = (key: Tab) => (key !== "customers" || !!data?.can.contacts) && (key !== "visitors" || allowed("analytics.conversion"));
  const tabs = TABS.filter(([key]) => shown(key));
  const asked = params.get("tab");
  // Without ?tab=, the page opens on the setup until its four steps are done, else the overview: chosen
  // once per store, so finishing a step (which reloads the overview) doesn't move the page away.
  const [opened, setOpened] = useState<{ base: string; tab: Tab } | null>(null);
  if (data && base && opened?.base !== base) setOpened({ base, tab: data.setup.current ? "setup" : "overview" });
  const fallback: Tab = opened?.base === base ? opened.tab : data?.setup.current ? "setup" : "overview";
  const tab: Tab = tabs.some(([key]) => key === asked) ? (asked as Tab) : fallback;
  const items = MENU.flatMap(({ label, pages, also }) => {
    const first = pages.find(shown);
    return first ? [{ href: waHref(first), label, active: pages.includes(tab) || !!also?.includes(tab) }] : [];
  });
  const entry = MENU.find(({ pages, also }) => pages.includes(tab) || also?.includes(tab));
  const row = entry ? entry.pages.filter(shown) : [];
  const title = "WhatsApp Automation";

  let body;
  if (storesStatus !== "ready") body = <StoresPending />;
  else if (!store || !base)
    body = (
      <div className="home-card animate-rise p-5 sm:p-6">
        <h1 className="card-title">{title}</h1>
        <p className="mt-1 text-sm text-muted">Connect a Shopify store first: WhatsApp messages are about a store&apos;s orders and customers.</p>
        {canManage(workspace.role) && (
          <Link href="/onboarding" className="btn-primary mt-3 inline-flex">
            Connect a store
          </Link>
        )}
      </div>
    );
  else if (overview.error) body = <LoadError what="WhatsApp Automation" error={overview.error} onRetry={() => void overview.reload()} busy={overview.loading} />;
  else if (!data) body = <Skeleton lines={6} />;
  else {
    const reload = () => void overview.reload();
    const conn = data.connection && data.connection.status !== "disconnected" ? data.connection : null;
    const off = !data.platform.evolution;
    body = (
      <>
        {/* The page's header as the Stitch design heads Marketing (screens 14–18): the title, one line, and the connection's one status word on the right. */}
        <div className="animate-rise pb-1">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h1 className="page-title flex items-center gap-2">
                <WhatsappIcon size={22} /> {title}
              </h1>
              <p className="mt-1 text-sm text-muted">
                {conn
                  ? `Automated and personal WhatsApp messages for ${data.store.name}${conn.phone ? `, from ${conn.phone}` : ""}.`
                  : `Connect ${data.store.name}'s WhatsApp to message customers about their orders, automatically and safely.`}
              </p>
            </div>
            {off ? (
              <Badge tone="neutral">Switched off</Badge>
            ) : conn ? (
              <Badge tone={CONNECTION_TONE[conn.status] ?? "neutral"}>{conn.statusLabel}</Badge>
            ) : (
              <Link href={waHref("setup")} className="btn-primary h-10">
                <WhatsappIcon size={18} /> Connect WhatsApp
              </Link>
            )}
          </div>
        </div>
        {/* The service is off on purpose (docs/whatsapp.md, "Cost"): said once, above every tab, so no button below reads as an outage. */}
        {off && (
          <div data-testid="wa-off">
            <Alert kind="info">{WA_OFF} Nothing can be connected and no message is sent until it is back on. Your automations, templates and message history are kept.</Alert>
          </div>
        )}
        {/* The menu entry's own pages, as tabs; an entry with one page has none. */}
        {entry && row.length > 1 && (
          <nav aria-label={`${entry.label} pages`} data-testid="wa-subtabs" className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-xl border border-border bg-bg p-1">
            {row.map((key) => (
              <Link
                key={key}
                href={waHref(key)}
                aria-current={key === tab ? "page" : undefined}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition ${key === tab ? "bg-surface font-medium shadow-sm" : "text-muted hover:text-text"}`}
              >
                {LABEL[key]}
              </Link>
            ))}
          </nav>
        )}
        {tab === "overview" && <Overview base={base} overview={data} reload={reload} />}
        {tab === "setup" && <Setup base={base} overview={data} reload={reload} />}
        {tab === "messages" && <Messages base={base} overview={data} />}
        {tab === "automations" && <Automations base={base} overview={data} reload={reload} />}
        {tab === "templates" && <Templates base={base} overview={data} reload={reload} />}
        {tab === "campaigns" && <Campaigns base={base} overview={data} />}
        {tab === "customers" && <Customers base={base} overview={data} />}
        {tab === "settings" && <Settings base={base} overview={data} reload={reload} />}
        {tab === "start" && <QuickStart key={`${params.get("recipe")}-${params.get("occasion")}`} base={base} overview={data} recipe={params.get("recipe")} occasion={params.get("occasion")} />}
        {tab === "festivals" && <Festivals base={base} overview={data} />}
        {tab === "carts" && <Carts base={base} overview={data} />}
        {tab === "segments" && <Segments base={base} overview={data} />}
        {tab === "visitors" && <Visitors base={base} />}
        {tab === "analytics" && <Analytics base={base} />}
        {tab === "history" && <History base={base} overview={data} />}
      </>
    );
  }
  return (
    <SectionLayout title="WhatsApp" icon={<WhatsappIcon size={18} />} items={items}>
      {body}
    </SectionLayout>
  );
}
