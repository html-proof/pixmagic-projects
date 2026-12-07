"use client";
import Link from "next/link";
import { useState } from "react";
import { CalendarDays, Plus } from "lucide-react";
import { ConfirmDialog, Dialog, Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Badge, Empty } from "@/components/dashboard/Primitives";
import { Card } from "@/components/PageKit";
import { Alert } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { countryName } from "./ListUi";
import { Chip } from "./MarketingKit";
import type { WaCalendar, WaCalendarCampaign, WaOverview } from "./types";
import { CAMPAIGN_DISPLAY_TONE, useWaAction, waHref } from "./WaUi";

// Festival marketing (docs/whatsapp.md, "Festivals and seasons"): the year ahead with its festivals
// (lunar ones only for the years bizinsights checked, marked approximate) and the store's own events,
// each with its campaigns and a button that plans one through the quick start. Nothing is sent from
// here: a campaign still goes through its review, its exact recipient count and consent checks.

const fmtDay = (day: string) => new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const monthOf = (day: string) => new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const daysUntil = (today: string, day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

interface Row {
  key: string;
  label: string;
  date: string | null;
  sortDay: string;
  approximate: boolean;
  note: string | null;
  suggestedSendDay: string | null;
  campaigns: WaCalendarCampaign[];
  /** A festival (WA_OCCASIONS) or the id of the store's own event. */
  occasion: string;
  own?: { id: string; name: string; date: string; yearly: boolean; note: string | null };
}

export function Festivals({ base, overview }: { base: string; overview: WaOverview }) {
  const cal = useApi<WaCalendar>(`${base}/calendar`);
  const [editing, setEditing] = useState<Row["own"] | "new" | null>(null);
  const manage = overview.can.manage;
  const c = cal.data;

  let body;
  if (cal.error) body = <LoadError what="the calendar" error={cal.error} onRetry={() => void cal.reload()} busy={cal.loading} />;
  else if (!c) body = <Skeleton lines={6} />;
  else {
    const rows: Row[] = [
      ...c.festivals.map((f) => ({
        key: `${f.key}-${f.year}`,
        label: f.label,
        date: f.date,
        sortDay: f.date ?? `${f.year}-12-31`,
        approximate: f.approximate,
        note: f.date ? (f.approximate ? "The date follows a lunar calendar and may differ where you are." : null) : `${f.when}. bizinsights doesn't know ${f.year}'s date yet: add it as your own event when it's announced.`,
        suggestedSendDay: f.suggestedSendDay,
        campaigns: f.campaigns,
        occasion: f.key,
      })),
      ...c.events.map((e) => ({ key: `own-${e.id}-${e.date}`, label: e.name, date: e.date, sortDay: e.date, approximate: false, note: e.note, suggestedSendDay: null, campaigns: e.campaigns, occasion: e.id, own: { id: e.id, name: e.name, date: e.date, yearly: e.yearly, note: e.note } })),
    ].sort((a, b) => a.sortDay.localeCompare(b.sortDay) || a.label.localeCompare(b.label));
    const months = new Map<string, Row[]>();
    for (const r of rows) months.set(monthOf(r.sortDay), [...(months.get(monthOf(r.sortDay)) ?? []), r]);
    body = (
      <>
        <p className="text-sm text-muted">
          The next 12 months{c.country ? ` (dates for ${countryName(c.country)})` : ""}. Plan a campaign ahead: it goes only to customers who agreed to marketing, after you confirm the exact number of recipients.
        </p>
        {[...months.entries()].map(([month, list]) => (
          <Card key={month} id={`wa-month-${month.replace(/\W+/g, "-")}`} title={month}>
            <ul className="divide-y divide-home-line">
              {list.map((r) => {
                const until = r.date ? daysUntil(c.today, r.date) : null;
                return (
                  <li key={r.key} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0" data-testid="wa-occasion">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {r.label}
                        {r.own && <Chip>Your event</Chip>}
                        {r.approximate && <Chip tone="warn">Approximate date</Chip>}
                      </p>
                      <p className="text-sm text-muted">
                        {r.date ? `${fmtDay(r.date)}${until != null ? (until === 0 ? " · today" : ` · in ${until} day${until === 1 ? "" : "s"}`) : ""}` : "Date not known yet"}
                      </p>
                      {r.suggestedSendDay && r.suggestedSendDay >= c.today && <p className="text-xs text-muted">Usually sent around {fmtDay(r.suggestedSendDay)}.</p>}
                      {r.note && <p className="text-xs text-muted">{r.note}</p>}
                      {r.campaigns.length > 0 && (
                        <ul className="mt-1 flex flex-wrap gap-2">
                          {r.campaigns.map((x) => (
                            <li key={x.id}>
                              <Link href={waHref("campaigns", { campaign: x.id })} className="inline-flex items-center gap-1 text-xs hover:underline">
                                <Badge tone={CAMPAIGN_DISPLAY_TONE[x.display] ?? "neutral"}>{x.displayLabel}</Badge> {x.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {manage && r.date && (
                        <Link href={waHref("start", { occasion: r.occasion })} className="home-btn h-8">
                          Plan a campaign
                        </Link>
                      )}
                      {manage && r.own && (
                        <button type="button" className="home-btn h-8" onClick={() => setEditing(r.own)}>
                          Edit
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
        {rows.length === 0 && <Empty>Nothing on the calendar.</Empty>}
      </>
    );
  }

  return (
    <div className="space-y-4" data-testid="wa-festivals">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="home-h2 flex items-center gap-2">
          <CalendarDays size={18} /> Festival and seasonal marketing
        </h2>
        {manage && (
          <button type="button" className="btn-primary h-9" onClick={() => setEditing("new")}>
            <Plus size={16} /> Add your own event
          </button>
        )}
      </div>
      {body}
      {editing && (
        <OccasionDialog
          base={base}
          occasion={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void cal.reload();
          }}
        />
      )}
    </div>
  );
}

function OccasionDialog({ base, occasion, onClose, onSaved }: { base: string; occasion: Row["own"] | null; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState({ name: occasion?.name ?? "", date: occasion?.date ?? "", yearly: occasion?.yearly ?? false, note: occasion?.note ?? "" });
  const [deleting, setDeleting] = useState(false);
  const { busy, run } = useWaAction();
  const save = () =>
    run("save", "save the event", async () => {
      const payload = { name: d.name, date: d.date, yearly: d.yearly, note: d.note.trim() || null };
      if (occasion) await api(`${base}/occasions/${occasion.id}`, { method: "PUT", body: payload });
      else await api(`${base}/occasions`, { method: "POST", body: payload });
      onSaved();
      return "Event saved.";
    });
  return (
    <Dialog open title={occasion ? "Edit your event" : "Add your own event"} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="block">
          <span className="label">Name</span>
          <input className="input" required maxLength={80} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Store anniversary sale" />
        </label>
        <label className="block">
          <span className="label">Date</span>
          <input className="input" type="date" required value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={d.yearly} onChange={(e) => setD({ ...d, yearly: e.target.checked })} />
          Every year on this day
        </label>
        <label className="block">
          <span className="label">Note (optional)</span>
          <input className="input" maxLength={300} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />
        </label>
        <Alert kind="info">Adding an event sends nothing. Plan a campaign for it when you&apos;re ready.</Alert>
        <div className="flex flex-wrap justify-between gap-2">
          {occasion ? (
            <button type="button" className="btn-secondary h-9 text-danger" onClick={() => setDeleting(true)}>
              Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary h-9" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary h-9" disabled={busy === "save" || !d.name.trim() || !d.date}>
              {busy === "save" ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={deleting}
        title="Delete this event?"
        confirmLabel="Delete"
        danger
        busy={busy === "delete"}
        onCancel={() => setDeleting(false)}
        onConfirm={() =>
          void run("delete", "delete the event", async () => {
            await api(`${base}/occasions/${occasion!.id}`, { method: "DELETE" });
            onSaved();
            return "Event deleted.";
          })
        }
      >
        <p>Campaigns planned for it are kept.</p>
      </ConfirmDialog>
    </Dialog>
  );
}
