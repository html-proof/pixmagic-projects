"use client";
import Link from "next/link";
import { useId, useState } from "react";
import { Info } from "lucide-react";
import { WA_NUMBER_STATE_LABEL, WA_NUMBER_STATES, WA_ORDER_UPDATE_INFO, type WaNumberState } from "@app/shared/whatsapp";
import { ConfirmDialog, Dialog, Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { ROW, TableCard, TableHead, TD, Th } from "./MarketingKit";
import { Badge, Empty, type Tone } from "@/components/dashboard/Primitives";
import { Card } from "@/components/PageKit";
import { api, fmtNum, useApi } from "@/lib/api";
import { COUNTRY_CHOICES, countryName, plural, usePagedList } from "./ListUi";
import { TimelineDrawer } from "./Timeline";
import type { WaContact, WaNumberCheck, WaNumbers, WaOverview, WaSuppression } from "./types";
import { fmtAgo, useWaAction, waHref } from "./WaUi";

// ---------------------------------------------------------------------------
// Customers: each one's name and whole number (this tab is only for "View contact information"),
// whether the number is on WhatsApp as WhatsApp said (docs/whatsapp.md, "Numbers on WhatsApp"),
// who agreed to what ("Consent"), recording consent given another way, and the store's
// do-not-message list. It opens on the numbers confirmed on WhatsApp (the owner, 2026-12-07: "only
// the WhatsApp number, verify it"); a linked phone can check the rest. A customer is found by their
// full number (the API matches it by its keyed hash, nothing is decrypted to search).
// ---------------------------------------------------------------------------

const NUMBER_TONE: Record<WaNumberState, Tone> = { on_whatsapp: "good", unchecked: "neutral", not_on_whatsapp: "warn" };
const NUMBER_EMPTY: Record<WaNumberState, string> = {
  on_whatsapp: "No number is confirmed on WhatsApp yet. A number is confirmed when the customer writes to you, a message to them is delivered, or you check it with WhatsApp.",
  unchecked: "Every number has been checked.",
  not_on_whatsapp: "No number came back as not on WhatsApp.",
};

const MARKETING: Record<WaContact["marketing"], { tone: Tone; label: string }> = {
  opted_in: { tone: "good", label: "Agreed to marketing" },
  opted_out: { tone: "neutral", label: "Said no to marketing" },
  unknown: { tone: "neutral", label: "Marketing not asked" },
};

const SCOPE_LABEL: Record<string, string> = { all: "Every message", order_updates: "Order updates", marketing: "Marketing" };
const SUPPRESSION_SCOPE: Record<string, string> = { all: "Every message", marketing: "Marketing only" };
const SUPPRESSION_REASON: Record<string, string> = { stop_reply: "Replied STOP", merchant: "Added by your team", invalid_number: "Invalid number", redact: "Erased at the customer's request" };

export function Customers({ base, overview }: { base: string; overview: WaOverview }) {
  const [phone, setPhone] = useState("");
  const [search, setSearch] = useState("");
  const [consent, setConsent] = useState<"" | "opted_in" | "opted_out" | "unknown">("");
  const [whatsapp, setWhatsapp] = useState<WaNumberState | "">("on_whatsapp");
  const [recording, setRecording] = useState(false);
  // Bumped after a check, so the list reads the numbers' new answers.
  const [version, setVersion] = useState(0);
  const manage = overview.can.manage;
  const numbers = useApi<WaNumbers>(overview.can.contacts ? `${base}/contacts/numbers` : null);
  const { busy, run } = useWaAction();

  if (!overview.can.contacts) {
    return (
      <Card id="wa-customers" title="Customers">
        <p className="text-sm text-muted">You don&apos;t have permission to see customers&apos; contact details. Ask an owner or admin for &quot;View contact information&quot; in Team &amp; Access.</p>
      </Card>
    );
  }

  const params = new URLSearchParams();
  if (search) params.set("phone", search);
  if (consent) params.set("consent", consent);
  if (whatsapp) params.set("whatsapp", whatsapp);
  const q = params.toString();
  const path = `${base}/contacts${q ? `?${q}` : ""}`;
  const counts = numbers.data?.counts;
  const check = numbers.data?.check;
  const checkNumbers = () =>
    run("check", "check the numbers", async () => {
      const r = await api<WaNumberCheck>(`${base}/contacts/numbers/check`, { method: "POST", body: {} });
      void numbers.reload();
      setVersion((v) => v + 1);
      if (r.checked === 0) return "Every number has been checked already.";
      return `Checked ${plural(r.checked, "number")}: ${fmtNum(r.onWhatsapp)} on WhatsApp, ${fmtNum(r.notOnWhatsapp)} not.${r.left ? ` ${plural(r.left, "number")} still to check.` : ""}`;
    });

  return (
    <div className="space-y-4">
      <section aria-labelledby="wa-consent-h" className="home-card animate-rise space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="wa-consent-h" className="home-h2">
            Customers on WhatsApp
          </h2>
          {manage && (
            <button type="button" className="btn-primary" onClick={() => setRecording(true)}>
              Record consent
            </button>
          )}
        </div>
        <p className="flex gap-2.5 rounded bg-home-soft px-4 py-3 text-sm">
          <Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
          <span className="min-w-0">
            Order updates go out under your choice in Settings (now: {WA_ORDER_UPDATE_INFO[overview.settings.orderUpdates].label.toLowerCase()}); marketing only to customers who agreed to it. A customer who
            replies STOP gets nothing more until they reply START. Only messages from your store&apos;s customers are recorded: the rest of the phone&apos;s chats are never read.
          </span>
        </p>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(phone.trim());
          }}
        >
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <label className="label" htmlFor="wa-cust-phone">
              Find a number
            </label>
            <input id="wa-cust-phone" className="input" inputMode="tel" placeholder="+61 412 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="wa-cust-consent">
              Marketing consent
            </label>
            <select id="wa-cust-consent" className="input" value={consent} onChange={(e) => setConsent(e.target.value as typeof consent)}>
              <option value="">Everyone</option>
              <option value="opted_in">Agreed to marketing</option>
              <option value="unknown">Not asked</option>
              <option value="opted_out">Opted out</option>
            </select>
          </div>
          <button type="submit" className="btn-secondary">
            Search
          </button>
          {(search || consent) && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setPhone("");
                setSearch("");
                setConsent("");
              }}
            >
              Clear
            </button>
          )}
        </form>
        {/* Which numbers: on WhatsApp first, as WhatsApp said; the check for the rest. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-bg p-1" role="group" aria-label="Show numbers">
            {([...WA_NUMBER_STATES, ""] as const).map((s) => (
              <button
                key={s || "all"}
                type="button"
                aria-pressed={whatsapp === s}
                data-testid={`wa-number-filter-${s || "all"}`}
                onClick={() => setWhatsapp(s)}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition ${whatsapp === s ? "bg-surface font-medium shadow-sm" : "text-muted hover:text-text"}`}
              >
                {s ? WA_NUMBER_STATE_LABEL[s] : "Everyone"}
                {s && counts && <span className={`rounded-full px-1.5 text-xs tabular-nums ${whatsapp === s ? "bg-accent text-accent-ink" : "bg-border"}`}>{fmtNum(counts[s])}</span>}
              </button>
            ))}
          </div>
          {manage && check && counts && counts.unchecked > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {check.available ? (
                <>
                  <span>{check.allowance > 0 ? `Up to ${fmtNum(Math.min(check.batch, check.allowance))} at a time, ${fmtNum(check.allowance)} more today.` : "Today's checks are used up; more tomorrow."}</span>
                  <button type="button" className="btn-secondary h-9" data-testid="wa-check-numbers" onClick={() => void checkNumbers()} disabled={busy === "check" || check.allowance === 0}>
                    {busy === "check" ? "Checking…" : "Check numbers on WhatsApp"}
                  </button>
                </>
              ) : (
                <span data-testid="wa-check-unavailable">{check.unavailableReason}</span>
              )}
            </div>
          )}
        </div>
      </section>
      <ContactList
        key={version}
        base={base}
        timeZone={overview.store.timezone}
        path={path}
        empty={search || consent ? "No customer matches. Search with the full number, including its country code." : whatsapp ? NUMBER_EMPTY[whatsapp] : "No customers yet: a customer appears here once a message is sent to them or their consent is recorded."}
      />
      <DoNotMessage base={base} manage={manage} />
      {recording && <RecordConsentDialog base={base} onClose={() => setRecording(false)} />}
    </div>
  );
}

function ContactList({ base, timeZone, path, empty }: { base: string; timeZone: string; path: string; empty: string }) {
  const { rows, cursor, loading, error, loadMore, reload } = usePagedList<WaContact>(path, "contacts");
  const [timeline, setTimeline] = useState<string | null>(null);
  const timelineButton = (c: WaContact) => (
    <button type="button" className="home-btn h-7 px-2 text-xs" data-testid="wa-contact-timeline" onClick={() => setTimeline(c.id)}>
      Timeline
    </button>
  );
  if (error) return <LoadError what="the customers" error={error} onRetry={() => void reload()} busy={loading} />;
  if (!rows) return <Skeleton lines={4} />;
  if (!rows.length)
    return (
      <div className="home-card animate-rise p-5 sm:p-6">
        <Empty>{empty}</Empty>
      </div>
    );
  return (
    <TableCard id="wa-contacts" testId="wa-contacts">
      {/* Phones: each customer as a stacked row. */}
      <ul className="divide-y divide-home-line sm:hidden" aria-label="Customers">
        {rows.map((c) => (
          <li key={c.id} className="space-y-2 px-5 py-3">
            <div className="min-w-0">
              <p className="font-medium">{c.firstName ?? <span className="font-normal text-muted">No name</span>}</p>
              <p className="font-medium tabular-nums">{c.phone}</p>
              <p className="text-xs text-muted">
                {c.country ? countryName(c.country) : "Country unknown"} · {c.ordersCount} order{c.ordersCount === 1 ? "" : "s"} · last message from them {fmtAgo(c.lastInboundAt)} · last sent {fmtAgo(c.lastOutboundAt)}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <NumberBadge c={c} />
            </div>
            <ConsentBadges c={c} />
            <div className="flex flex-wrap items-center gap-2">
              <ConsentHistory c={c} />
              {timelineButton(c)}
            </div>
          </li>
        ))}
      </ul>
      <table className="hidden w-full min-w-[50rem] text-sm sm:table" aria-label="Customers">
        <TableHead>
          <Th>Name</Th>
          <Th>WhatsApp number</Th>
          <Th>On WhatsApp</Th>
          <Th right>Orders</Th>
          <Th>Consent</Th>
          <Th>Last messages</Th>
          <Th>
            <span className="sr-only">Timeline</span>
          </Th>
        </TableHead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className={ROW} data-testid="wa-contact">
              <td className={`${TD} font-medium whitespace-nowrap`}>{c.firstName ?? <span className="font-normal text-muted">No name</span>}</td>
              <td className={TD}>
                <p className="font-medium whitespace-nowrap tabular-nums" data-testid="wa-contact-phone">
                  {c.phone}
                </p>
                <p className="text-xs text-muted">{c.country ? countryName(c.country) : "Country unknown"}</p>
              </td>
              <td className={TD}>
                <NumberBadge c={c} />
              </td>
              <td className={`${TD} text-right tabular-nums`}>{c.ordersCount}</td>
              <td className={TD}>
                <ConsentBadges c={c} />
                <ConsentHistory c={c} />
              </td>
              <td className={`${TD} text-xs text-muted`}>
                <p>From them {fmtAgo(c.lastInboundAt)}</p>
                <p>Sent {fmtAgo(c.lastOutboundAt)}</p>
              </td>
              <td className={`${TD} text-right`}>{timelineButton(c)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cursor && (
        <div className="border-t border-home-line p-3 text-center">
          <button type="button" className="btn-secondary" onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : "Load more"}
          </button>
        </div>
      )}
      {timeline && <TimelineDrawer base={base} contactId={timeline} timeZone={timeZone} onClose={() => setTimeline(null)} />}
    </TableCard>
  );
}

/** Whether the number is on WhatsApp, and since when WhatsApp said so. */
function NumberBadge({ c }: { c: WaContact }) {
  const when = c.whatsapp === "on_whatsapp" ? c.onWhatsappAt : c.whatsapp === "not_on_whatsapp" ? c.notOnWhatsappAt : null;
  return (
    <span className="inline-flex flex-col gap-0.5" data-testid="wa-contact-whatsapp" data-state={c.whatsapp}>
      <Badge tone={NUMBER_TONE[c.whatsapp]}>{c.whatsapp === "on_whatsapp" ? "Verified on WhatsApp" : WA_NUMBER_STATE_LABEL[c.whatsapp]}</Badge>
      {when && <span className="text-xs text-muted">{fmtAgo(when)}</span>}
    </span>
  );
}

function ConsentBadges({ c }: { c: WaContact }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {c.optedOut ? <Badge tone="danger">Opted out of everything</Badge> : <Badge tone={MARKETING[c.marketing].tone}>{MARKETING[c.marketing].label}</Badge>}
      {!c.optedOut && c.optedIn && <Badge tone="good">Agreed to order updates</Badge>}
    </div>
  );
}

function ConsentHistory({ c }: { c: WaContact }) {
  if (!c.history.length) return null;
  return (
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer text-muted hover:text-text">Consent history</summary>
      <ol className="mt-2 space-y-1 border-l border-home-line pl-3">
        {c.history.map((h, i) => (
          <li key={i}>
            <span className="font-medium">
              {SCOPE_LABEL[h.scope] ?? h.scope}: {h.status === "opted_in" ? "agreed" : "opted out"}
            </span>{" "}
            <span className="text-muted">
              · {h.sourceLabel} · {fmtAgo(h.at)}
            </span>
            {h.note && <span className="block text-muted">“{h.note}”</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}

function CountrySelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">The number includes its country code (+…)</option>
      {COUNTRY_CHOICES.map((c) => (
        <option key={c} value={c}>
          {countryName(c)}
        </option>
      ))}
    </select>
  );
}

function RecordConsentDialog({ base, onClose }: { base: string; onClose: () => void }) {
  const id = useId();
  const { busy, run } = useWaAction();
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("");
  const [scope, setScope] = useState<"all" | "order_updates" | "marketing">("marketing");
  const [status, setStatus] = useState<"opted_in" | "opted_out">("opted_in");
  const [note, setNote] = useState("");
  return (
    <Dialog open title="Record consent" onClose={onClose}>
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || phone.trim().length < 6) return;
          void run("consent", "record the consent", async () => {
            await api(`${base}/contacts/consent`, { method: "POST", body: { phone: phone.trim(), country: country || null, scope, status, note: note.trim() || null } });
            onClose();
            return status === "opted_in" ? "Recorded: the customer agreed." : "Recorded: the customer opted out. Messages waiting for them are not sent.";
          });
        }}
      >
        <p className="text-sm text-muted">For consent given some other way: in your store, by email, on a form. It is recorded with your name and the note.</p>
        <div>
          <label className="label" htmlFor={`${id}-phone`}>
            Customer&apos;s WhatsApp number
          </label>
          <input id={`${id}-phone`} className="input" inputMode="tel" placeholder="+61 412 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${id}-country`}>
            Country (for a number without +)
          </label>
          <CountrySelect id={`${id}-country`} value={country} onChange={setCountry} />
        </div>
        <fieldset>
          <legend className="label">For</legend>
          <div className="space-y-1 text-sm">
            {(["marketing", "order_updates", "all"] as const).map((s) => (
              <label key={s} className="flex items-center gap-2">
                <input type="radio" name={`${id}-scope`} className="accent-[var(--accent)]" checked={scope === s} onChange={() => setScope(s)} />
                {s === "all" ? "Every message from the store" : s === "order_updates" ? "Order updates" : "Marketing messages"}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">The customer</legend>
          <div className="space-y-1 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name={`${id}-status`} className="accent-[var(--accent)]" checked={status === "opted_in"} onChange={() => setStatus("opted_in")} />
              Agreed to receive them
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name={`${id}-status`} className="accent-[var(--accent)]" checked={status === "opted_out"} onChange={() => setStatus("opted_out")} />
              Asked not to receive them
            </label>
          </div>
        </fieldset>
        <div>
          <label className="label" htmlFor={`${id}-note`}>
            Note (optional)
          </label>
          <input id={`${id}-note`} className="input" maxLength={300} placeholder="Signed up at the counter on 22 Oct" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={!!busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!!busy || phone.trim().length < 6}>
            {busy ? "Recording…" : "Record consent"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DoNotMessage({ base, manage }: { base: string; manage: boolean }) {
  const list = useApi<{ suppressions: WaSuppression[] }>(`${base}/suppressions`);
  const { busy, run } = useWaAction();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<WaSuppression | null>(null);
  return (
    <TableCard
      id="wa-do-not-message"
      title="Do not message"
      aside={
        <>
          Numbers your store never messages, or never sends marketing to. Customers who replied STOP are here until they reply START.
          {list.data && list.data.suppressions.length > 0 && <span className="ml-1 font-medium text-text">· {plural(list.data.suppressions.length, "number")}</span>}
        </>
      }
      actions={
        manage ? (
          <button type="button" className="btn-secondary" onClick={() => setAdding(true)}>
            Add a number
          </button>
        ) : undefined
      }
    >
      {list.error ? (
        <div className="px-5 pb-5 sm:px-6">
          <LoadError what="the do-not-message list" error={list.error} onRetry={() => void list.reload()} busy={list.loading} />
        </div>
      ) : !list.data ? (
        <div className="px-5 pb-5 sm:px-6">
          <div className="skeleton h-16" />
        </div>
      ) : !list.data.suppressions.length ? (
        <div className="px-5 pb-5 sm:px-6">
          <Empty>Nobody is on the list.</Empty>
        </div>
      ) : (
        <ul className="divide-y divide-home-line border-t border-home-line">
          {list.data.suppressions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm sm:px-6">
              <div className="min-w-0">
                <p className="font-medium">{s.phone}</p>
                <p className="text-xs text-muted">
                  {SUPPRESSION_SCOPE[s.scope] ?? s.scope} · {SUPPRESSION_REASON[s.reason] ?? s.reason.replace(/_/g, " ")} · {fmtAgo(s.createdAt)}
                  {s.note ? ` · “${s.note}”` : ""}
                </p>
              </div>
              {manage && (
                <button type="button" className="home-btn h-8" onClick={() => setRemoving(s)} disabled={!!busy}>
                  Remove<span className="sr-only"> {s.phone}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && <AddSuppressionDialog base={base} onClose={(done) => {
            setAdding(false);
            if (done) void list.reload();
          }} />}
      <ConfirmDialog
        open={!!removing}
        title={removing ? `Take ${removing.phone} off the list?` : ""}
        confirmLabel="Remove"
        busy={busy === "remove"}
        onCancel={() => setRemoving(null)}
        onConfirm={() =>
          void run("remove", "remove the number from the list", async () => {
            await api(`${base}/suppressions/${removing!.id}`, { method: "DELETE" });
            setRemoving(null);
            void list.reload();
            return "Removed from the list.";
          }).then((ok) => {
            if (!ok) setRemoving(null);
          })
        }
      >
        <p>Messages can go to this number again, under the store&apos;s consent rules. A customer who replied STOP can only be taken off by replying START.</p>
      </ConfirmDialog>
    </TableCard>
  );
}

function AddSuppressionDialog({ base, onClose }: { base: string; onClose: (done: boolean) => void }) {
  const id = useId();
  const { busy, run } = useWaAction();
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("");
  const [scope, setScope] = useState<"all" | "marketing">("all");
  const [note, setNote] = useState("");
  return (
    <Dialog open title="Add to Do not message" onClose={() => onClose(false)}>
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || phone.trim().length < 6) return;
          void run("add", "add the number", async () => {
            await api(`${base}/suppressions`, { method: "POST", body: { phone: phone.trim(), country: country || null, scope, note: note.trim() || null } });
            onClose(true);
            return "Added. Messages waiting for this number are not sent.";
          });
        }}
      >
        <div>
          <label className="label" htmlFor={`${id}-phone`}>
            WhatsApp number
          </label>
          <input id={`${id}-phone`} className="input" inputMode="tel" placeholder="+61 412 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${id}-country`}>
            Country (for a number without +)
          </label>
          <CountrySelect id={`${id}-country`} value={country} onChange={setCountry} />
        </div>
        <fieldset>
          <legend className="label">Never send</legend>
          <div className="space-y-1 text-sm">
            {(["all", "marketing"] as const).map((s) => (
              <label key={s} className="flex items-center gap-2">
                <input type="radio" name={`${id}-scope`} className="accent-[var(--accent)]" checked={scope === s} onChange={() => setScope(s)} />
                {s === "all" ? "Any message, order updates included" : "Marketing messages"}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label className="label" htmlFor={`${id}-note`}>
            Note (optional)
          </label>
          <input id={`${id}-note`} className="input" maxLength={300} placeholder="Asked by phone" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={() => onClose(false)} disabled={!!busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!!busy || phone.trim().length < 6}>
            {busy ? "Adding…" : "Add to the list"}
          </button>
        </div>
      </form>
      <p className="mt-3 text-xs text-muted">
        To see what was sent to a number, search for it in <Link className="underline" href={waHref("messages")}>Messages</Link>.
      </p>
    </Dialog>
  );
}
