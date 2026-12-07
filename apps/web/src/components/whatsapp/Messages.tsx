"use client";
import { useEffect, useId, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Paperclip, Send, Trash2 } from "lucide-react";
import { ROW, TableCard, TableHead, TD, Th } from "./MarketingKit";
import { FigureTile } from "@/components/PageKit";
import { WA_ATTACHMENT_MAX_BYTES, WA_ATTACHMENT_TYPES, WA_SEND_REASONS, WA_SEND_REASON_INFO, WA_TEXT_MAX, type WaSendReason } from "@app/shared/whatsapp";
import { ConfirmDialog, Dialog, Skeleton } from "@/components/AppUi";
import { Drawer, plural, usePagedList } from "./ListUi";
import { Alert, EmptyState } from "@/components/ui";
import { LoadError } from "@/components/LoadError";
import { api, useApi } from "@/lib/api";
import { LiveStatus } from "./Setup";
import type { WaMessage, WaMessageEvent, WaOverview, WaStats, WaTemplatesResponse } from "./types";
import { fmtAgo, fmtShare, MessageStatus, newIdempotencyKey, SOURCE_LABEL, useWaAction, WaBubble, waHref } from "./WaUi";

// Message history (searchable, filtered, paged), each message's delivery reports, Retry, and the
// composer. Customers' texts show only to people who may see contact information. Laid out as the
// Stitch design's Results screen (17): the filters in a row, what WhatsApp reported of the messages
// they pick as a few numbers (all time by default), then the history as a table. Someone who may
// manage WhatsApp can delete a message from the history: bizinsights' copy only (DeleteMessage).

/** A message still waiting to go can't be deleted (it would still be sent): the API says so too. */
const deletable = (m: Pick<WaMessage, "status">) => m.status !== "queued" && m.status !== "sending";

const STATUS_FILTERS: Array<[string, string]> = [
  ["", "Any status"],
  ["waiting", "Waiting"],
  ["sent", "Sent (no report yet)"],
  ["delivered", "Delivered"],
  ["read", "Read"],
  ["failed", "Failed"],
  ["not_sent", "Not sent"],
  ["received", "Received"],
];

export function Messages({ base, overview }: { base: string; overview: WaOverview }) {
  const id = useId();
  const params = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [direction, setDirection] = useState("");
  const [source, setSource] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneQuery, setPhoneQuery] = useState("");
  const campaignId = params.get("campaign") ?? "";
  const automationId = params.get("automation") ?? "";
  const [open, setOpen] = useState<string | null>(null);
  const [compose, setCompose] = useState(params.get("compose") === "1");
  const [deleting, setDeleting] = useState<WaMessage | null>(null);
  const canDelete = overview.can.manage;
  // The filters but the status: the figures count by status, so they follow every other filter.
  const filters = useMemo(() => {
    const q = new URLSearchParams();
    if (direction) q.set("direction", direction);
    if (source) q.set("source", source);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (phoneQuery) q.set("phone", phoneQuery);
    if (campaignId) q.set("campaignId", campaignId);
    if (automationId) q.set("automationId", automationId);
    return q.toString();
  }, [direction, source, from, to, phoneQuery, campaignId, automationId]);
  const path = useMemo(() => {
    const s = [status ? `status=${encodeURIComponent(status)}` : "", filters].filter(Boolean).join("&");
    return `${base}/messages${s ? `?${s}` : ""}`;
  }, [base, filters, status]);
  const list = usePagedList<WaMessage>(path, "messages");
  const counted = useApi<{ counts: WaStats }>(`${base}/message-counts${filters ? `?${filters}` : ""}`);
  const canSend = overview.can.manage && overview.connection?.status === "connected";
  const n = counted.data?.counts;
  const when = from || to ? "In the dates picked" : "All time";
  /** A send or a retry: the history and its figures. (A delete changes only the history: the figures keep counting it.) */
  const reload = () => {
    void list.reload();
    void counted.reload();
  };

  return (
    <div className="space-y-4">
      <section aria-labelledby={`${id}-h`} className="home-card animate-rise space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 id={`${id}-h`} className="home-h2">
              Message history
            </h2>
            <p className="text-sm text-muted">Every message sent and received, with WhatsApp&apos;s reports as they arrive.</p>
          </div>
          {(campaignId || automationId) && (
            <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={() => router.replace(waHref("messages"))}>
              Showing one {campaignId ? "campaign" : "automation"}'s messages · Show all
            </button>
          )}
          {overview.can.manage && (
            <button type="button" className="btn-primary" onClick={() => setCompose(true)} disabled={!canSend} title={canSend ? undefined : "Connect WhatsApp first"}>
              <Send size={16} aria-hidden /> Send a message
            </button>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Select id={`${id}-status`} label="Status" value={status} onChange={setStatus} options={STATUS_FILTERS} />
          <Select id={`${id}-dir`} label="Direction" value={direction} onChange={setDirection} options={[["", "Both"], ["out", "Sent by the store"], ["in", "From customers"]]} />
          <Select id={`${id}-src`} label="Source" value={source} onChange={setSource} options={[["", "Any"], ...Object.entries(SOURCE_LABEL)]} />
          <div>
            <label className="label" htmlFor={`${id}-from`}>
              From
            </label>
            <input id={`${id}-from`} type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor={`${id}-to`}>
              To
            </label>
            <input id={`${id}-to`} type="date" className="input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </div>
          {overview.can.contacts && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPhoneQuery(phone.trim());
              }}
            >
              <label className="label" htmlFor={`${id}-phone`}>
                Number
              </label>
              <div className="flex gap-2">
                <input id={`${id}-phone`} className="input min-w-0 flex-1" type="search" inputMode="tel" placeholder="+61412345678" value={phone} onChange={(e) => (e.target.value ? setPhone(e.target.value) : (setPhone(""), setPhoneQuery("")))} />
                {/* A phone's number keypad has no Return key: the filter needs a button of its own. */}
                <button type="submit" className="btn-secondary shrink-0">
                  Search
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* The history's messages in numbers, counted from each message's record over the same filters (all but the status, which they break down). */}
      <div role="group" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="The messages in numbers">
        <FigureTile testId="wa-figure-delivered" title="Delivered" value={n ? n.delivered : "–"} sub={`${when}, from WhatsApp's reports`} />
        <FigureTile testId="wa-figure-read" title="Read" value={n ? n.read : "–"} sub={`Read rate ${fmtShare(n?.readRate ?? null)}`} />
        <FigureTile testId="wa-figure-failed" title="Failed" value={n ? n.failed : "–"} sub={n?.notSent ? `${n.notSent} not sent, each with its reason` : when} />
        <FigureTile testId="wa-figure-rate" title="Delivery rate" value={fmtShare(n?.deliveryRate ?? null)} sub="Delivered or read, of what reached WhatsApp." />
      </div>

      {list.error ? (
        <LoadError what="the message history" error={list.error} onRetry={() => void list.reload()} busy={list.loading} />
      ) : !list.rows ? (
        <Skeleton lines={5} />
      ) : list.rows.length === 0 ? (
        <EmptyState title="No messages" body={status || direction || source || from || to || phoneQuery ? "Nothing matches these filters." : "Messages appear here as soon as one is sent or received."} />
      ) : (
        <TableCard id="wa-history" testId="wa-history">
          <table className="w-full min-w-[640px] text-sm" aria-label="Messages">
            <TableHead>
              <Th>When</Th>
              <Th>Number</Th>
              <Th>Source</Th>
              <Th>Message</Th>
              <Th>Status</Th>
              {canDelete && (
                <th scope="col" className="w-12">
                  <span className="sr-only">Delete</span>
                </th>
              )}
            </TableHead>
            <tbody>
              {list.rows.map((m) => (
                <tr key={m.id} className={`${ROW} cursor-pointer hover:bg-home-soft/60`} onClick={() => setOpen(m.id)}>
                  <td className={`${TD} whitespace-nowrap text-muted`}>{fmtAgo(m.createdAt)}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {m.direction === "in" ? "← " : "→ "}
                    {m.phone ?? "–"}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-muted`}>{SOURCE_LABEL[m.source] ?? m.source}</td>
                  <td className={`${TD} max-w-xs truncate`}>
                    <button type="button" className="max-w-full truncate text-left hover:underline" onClick={() => setOpen(m.id)}>
                      {m.preview ?? (overview.can.contacts ? <span className="text-muted">(text no longer kept)</span> : <span className="text-muted">Open for details</span>)}
                    </button>
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <MessageStatus m={m} />
                  </td>
                  {canDelete && (
                    <td className={`${TD} w-12 text-right`}>
                      {deletable(m) && (
                        <button
                          type="button"
                          className="rounded p-1.5 text-muted transition hover:bg-home-soft hover:text-danger focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                          aria-label={`Delete the message of ${fmtAgo(m.createdAt)}`}
                          title="Delete from the history"
                          data-testid="wa-message-delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleting(m);
                          }}
                        >
                          <Trash2 size={16} aria-hidden />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {list.cursor && (
            <div className="border-t border-home-line p-3 text-center">
              <button type="button" className="btn-secondary" onClick={list.loadMore} disabled={list.loading}>
                {list.loading ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </TableCard>
      )}

      {open && <MessageDrawer base={base} id={open} overview={overview} onClose={() => setOpen(null)} onChanged={reload} onDelete={
            canDelete
              ? (m) => {
                  // The drawer closes first: one dialog at a time, and focus goes back to the page.
                  setOpen(null);
                  setDeleting(m);
                }
              : undefined
          } />}
      {deleting && (
        <DeleteMessage
          base={base}
          m={deleting}
          onCancel={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            void list.reload();
          }}
        />
      )}
      {compose && (
        <Composer
          base={base}
          overview={overview}
          onClose={() => {
            setCompose(false);
            if (params.get("compose")) router.replace(waHref("messages"));
          }}
          onSent={reload}
        />
      )}
    </div>
  );
}

function Select({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * "Delete this message?": bizinsights' own record only. WhatsApp keeps it in the customer's chat
 * (the Cloud API can't take a message back, and a linked phone only for a short while after
 * sending), so the dialog says so rather than promising more.
 */
function DeleteMessage({ base, m, onCancel, onDeleted }: { base: string; m: WaMessage; onCancel: () => void; onDeleted: () => void }) {
  const { busy, run } = useWaAction();
  return (
    <ConfirmDialog
      open
      title="Delete this message from the history?"
      confirmLabel="Delete message"
      danger
      busy={busy === "delete"}
      onCancel={onCancel}
      onConfirm={() =>
        void run("delete", "delete the message", async () => {
          await api(`${base}/messages/${m.id}`, { method: "DELETE" });
          onDeleted();
          return "Message deleted from the history.";
        })
      }
    >
      <p>
        {m.direction === "in" ? "The message from" : "The message to"} {m.phone ?? "this customer"} of {new Date(m.createdAt).toLocaleString()} goes from bizinsights&apos; message history, with its text and any attachment. This can&apos;t be undone.
      </p>
      <p>It stays in the customer&apos;s WhatsApp chat and on the store&apos;s phone: WhatsApp doesn&apos;t let bizinsights take it back. The figures and daily limits still count it.</p>
    </ConfirmDialog>
  );
}

function MessageDrawer({ base, id, overview, onClose, onChanged, onDelete }: { base: string; id: string; overview: WaOverview; onClose: () => void; onChanged: () => void; onDelete?: (m: WaMessage) => void }) {
  const r = useApi<{ message: WaMessage; events: WaMessageEvent[] }>(`${base}/messages/${id}`);
  const { busy, run } = useWaAction();
  const m = r.data?.message;
  return (
    <Drawer title={m ? (m.direction === "in" ? `From ${m.phone ?? "a customer"}` : `To ${m.phone ?? "–"}`) : "Message"} sub={m ? `${SOURCE_LABEL[m.source] ?? m.source} · ${new Date(m.createdAt).toLocaleString()}` : undefined} onClose={onClose}>
      {r.error ? (
        <LoadError what="the message" error={r.error} onRetry={() => void r.reload()} busy={r.loading} />
      ) : !m ? (
        <Skeleton lines={4} />
      ) : (
        <>
          <div className="flex items-center gap-2">
            <MessageStatus m={m} />
            {m.category && <span className="text-xs text-muted">{m.category === "marketing" ? "Marketing" : "Order or service update"}</span>}
          </div>
          {m.preview ? <WaBubble mine={m.direction === "out"}>{m.preview}</WaBubble> : <p className="text-sm text-muted">{overview.can.contacts ? "The text is no longer kept (the store's retention)." : "You don't have permission to see what was said."}</p>}
          {m.reasonLabel && <Alert kind={m.status === "failed" ? "error" : "info"}>{m.reasonLabel}</Alert>}
          {m.errorDetail && <p className="text-sm text-danger">{m.errorDetail}</p>}
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-muted">Created</dt>
            <dd>{new Date(m.createdAt).toLocaleString()}</dd>
            {m.status === "queued" && (
              <>
                <dt className="text-muted">Sends at</dt>
                <dd>{new Date(m.sendAfter).toLocaleString()}</dd>
              </>
            )}
            <dt className="text-muted">Accepted by WhatsApp</dt>
            <dd>{m.acceptedAt ? new Date(m.acceptedAt).toLocaleString() : "–"}</dd>
            <dt className="text-muted">Sent</dt>
            <dd>{m.sentAt ? new Date(m.sentAt).toLocaleString() : "–"}</dd>
            <dt className="text-muted">Delivered</dt>
            <dd>{m.deliveredAt ? new Date(m.deliveredAt).toLocaleString() : "–"}</dd>
            <dt className="text-muted">Read</dt>
            <dd>{m.readAt ? new Date(m.readAt).toLocaleString() : "–"}</dd>
            <dt className="text-muted">Tries</dt>
            <dd>{m.attempts}</dd>
            {m.providerMessageId && (
              <>
                <dt className="text-muted">WhatsApp&apos;s id</dt>
                <dd className="break-all font-mono text-xs">{m.providerMessageId}</dd>
              </>
            )}
          </dl>
          <div>
            <h3 className="text-sm font-semibold">Reports from WhatsApp</h3>
            {r.data!.events.length === 0 ? (
              <p className="text-sm text-muted">None yet.</p>
            ) : (
              <ol className="mt-1 divide-y divide-home-line text-sm [&>li]:py-1.5">
                {r.data!.events.map((e) => (
                  <li key={`${e.status}-${e.at}`}>
                    <span className="font-medium">{e.status}</span> {e.providerStatus && <span className="text-xs text-muted">({e.providerStatus})</span>} · {new Date(e.at).toLocaleString()}
                  </li>
                ))}
              </ol>
            )}
          </div>
          {m.canRetry && overview.can.manage && (
            <button
              type="button"
              className="btn-primary"
              disabled={busy === "retry"}
              onClick={() =>
                void run("retry", "send the message again", async () => {
                  await api(`${base}/messages/${m.id}/retry`, { method: "POST", body: {} });
                  await r.reload();
                  onChanged();
                  return "Queued to send again.";
                })
              }
            >
              {busy === "retry" ? "Queuing…" : "Send again"}
            </button>
          )}
          {onDelete && deletable(m) && (
            <button type="button" className="btn-secondary text-danger" onClick={() => onDelete(m)}>
              <Trash2 size={16} aria-hidden /> Delete from the history
            </button>
          )}
        </>
      )}
    </Drawer>
  );
}

/** The file as base64 (without the data: prefix). */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(new Error("The file couldn't be read."));
    r.readAsDataURL(file);
  });
}

function Composer({ base, overview, onClose, onSent }: { base: string; overview: WaOverview; onClose: () => void; onSent: () => void }) {
  const id = useId();
  const templates = useApi<WaTemplatesResponse>(`${base}/templates`);
  const { busy, run } = useWaAction();
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("");
  const [reason, setReason] = useState<WaSendReason>("order_update");
  const [templateId, setTemplateId] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);
  const [sent, setSent] = useState<string | null>(null);
  const category = WA_SEND_REASON_INFO[reason].category;
  const usable = (templates.data?.templates ?? []).filter((t) => t.usable && t.category === category);
  const chosen = usable.find((t) => t.id === templateId) ?? null;
  useEffect(() => setTemplateId(""), [reason]);

  const ready = phone.trim().length >= 6 && (text.trim() || chosen || file) && !fileError;
  const send = () =>
    run("send", "send the message", async () => {
      const attachment = file ? { name: file.name, mime: file.type, data: await readAsBase64(file) } : null;
      const r = await api<{ message: WaMessage }>(`${base}/messages`, {
        method: "POST",
        body: { phone, country: country || null, reason, text: chosen ? "" : text, templateId: chosen?.id ?? null, attachment, customerAsked: asked, idempotencyKey: key },
      });
      setSent(r.message.id);
      setKey(newIdempotencyKey());
      onSent();
      return "Queued: it goes out within moments.";
    });

  return (
    <Dialog open title="Send a WhatsApp message" onClose={onClose}>
      {sent ? (
        <div className="space-y-3">
          <LiveStatus base={base} messageId={sent} />
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setSent(null);
                setText("");
                setFile(null);
              }}
            >
              Send another
            </button>
            {/* The form (and its focused Send button) just went: focus moves here, inside the dialog. */}
            <button type="button" className="btn-primary" onClick={onClose} autoFocus>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void send();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
            <div>
              <label className="label" htmlFor={`${id}-to`}>
                To (WhatsApp number)
              </label>
              <input id={`${id}-to`} className="input" inputMode="tel" placeholder="+61 412 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} required autoFocus />
            </div>
            <div>
              <label className="label" htmlFor={`${id}-cc`}>
                Country
              </label>
              <input id={`${id}-cc`} className="input uppercase" maxLength={2} placeholder="AU" value={country} onChange={(e) => setCountry(e.target.value.replace(/[^a-z]/gi, "").toUpperCase())} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted">With its country code, or pick the country for a local number.</p>
          <div>
            <label className="label" htmlFor={`${id}-why`}>
              Why you&apos;re messaging
            </label>
            <select id={`${id}-why`} className="input" value={reason} onChange={(e) => setReason(e.target.value as WaSendReason)}>
              {WA_SEND_REASONS.map((r) => (
                <option key={r} value={r}>
                  {WA_SEND_REASON_INFO[r].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={`${id}-tpl`}>
              Template (optional)
            </label>
            <select id={`${id}-tpl`} className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">Write my own</option>
              {usable.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {chosen ? (
            <WaBubble>{chosen.body}</WaBubble>
          ) : (
            <div>
              <label className="label" htmlFor={`${id}-text`}>
                Message
              </label>
              <textarea id={`${id}-text`} className="input min-h-28" maxLength={WA_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
              <p className="text-right text-xs text-muted">
                {text.length} / {WA_TEXT_MAX}
              </p>
            </div>
          )}
          <div>
            <label className="label" htmlFor={`${id}-file`}>
              <Paperclip size={14} className="mr-1 inline" aria-hidden />
              Attachment (optional)
            </label>
            <input
              id={`${id}-file`}
              type="file"
              className="text-sm"
              accept={Object.keys(WA_ATTACHMENT_TYPES).join(",")}
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setFile(f);
                setFileError(f && !(f.type in WA_ATTACHMENT_TYPES) ? "Attach a JPEG, PNG or WebP image, or a PDF." : f && f.size > WA_ATTACHMENT_MAX_BYTES ? "Attachments can be at most 3 MB." : null);
              }}
            />
            {fileError && <p className="text-xs text-danger">{fileError}</p>}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={asked} onChange={(e) => setAsked(e.target.checked)} />
            <span>
              The customer asked to be messaged on WhatsApp
              <span className="block text-xs text-muted">Recorded as their consent, with your name. Leave it unticked unless they did.</span>
            </span>
          </label>
          <p className="text-xs text-muted">
            bizinsights checks first that this customer hasn&apos;t opted out and that the reason allows it ({plural(overview.limits.dailyLimit - overview.limits.sentToday, "message")} left today).
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!ready || busy === "send"}>
              {busy === "send" ? "Sending…" : "Send"}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
