"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { ConfirmDialog, Dialog, Skeleton } from "@/components/AppUi";
import { LoadError } from "@/components/LoadError";
import { Empty } from "@/components/dashboard/Primitives";
import { Alert } from "@/components/ui";
import { api, fmtNum, useApi } from "@/lib/api";
import { audienceDraftOf, AudienceFields, audienceOf, audienceProblems, blankAudience, type AudienceDraft } from "./Campaigns";
import { TableCard, TableHead, Th, ROW, TD } from "./MarketingKit";
import type { WaOverview, WaSegment, WaSegmentsResponse } from "./types";
import { useWaAction, waHref } from "./WaUi";

// Customer segments (docs/whatsapp.md, "Segments"): saved audiences for campaigns, each counted as it
// stands now. Every segment is on top of "agreed to marketing messages, not opted out, not on the
// do-not-message list": a segment can only narrow who may be messaged, never widen it.

export function Segments({ base, overview }: { base: string; overview: WaOverview }) {
  const list = useApi<WaSegmentsResponse>(`${base}/segments`);
  const [editing, setEditing] = useState<{ id?: string; name: string; description: string; audience: AudienceDraft } | null>(null);
  const [deleting, setDeleting] = useState<WaSegment | null>(null);
  const { busy, run } = useWaAction();
  const manage = overview.can.manage;
  const d = list.data;

  return (
    <div className="space-y-4" data-testid="wa-segments">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted">
          Groups of customers to send a campaign to. Counts are customers who can receive marketing now: they agreed, didn&apos;t opt out and aren&apos;t on your do-not-message list.
        </p>
        {manage && (
          <button type="button" className="btn-primary shrink-0" onClick={() => setEditing({ name: "", description: "", audience: blankAudience() })}>
            <Plus aria-hidden className="h-4 w-4" /> New segment
          </button>
        )}
      </div>
      {list.error ? (
        <LoadError what="the segments" error={list.error} onRetry={() => void list.reload()} busy={list.loading} />
      ) : !d ? (
        <Skeleton lines={4} />
      ) : (
        <>
          <TableCard id="wa-segments-saved" title="Your segments">
            {d.segments.length === 0 ? (
              <div className="px-5 pb-5 sm:px-6">
                <Empty>No saved segments yet. Start from a ready-made one below, or make your own.</Empty>
              </div>
            ) : (
              <SegmentTable
                rows={d.segments.map((x) => ({ key: x.id, name: x.name, description: x.description, summary: x.summary, size: x.size }))}
                actions={(key) => {
                  const x = d.segments.find((s) => s.id === key)!;
                  return manage ? (
                    <div className="flex justify-end gap-2">
                      <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={() => setEditing({ id: x.id, name: x.name, description: x.description ?? "", audience: audienceDraftOf(x.audience) })}>
                        Edit
                      </button>
                      <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={() => setDeleting(x)}>
                        Delete
                      </button>
                    </div>
                  ) : null;
                }}
              />
            )}
          </TableCard>
          <TableCard id="wa-segments-presets" title="Ready-made segments" aside="Keep one to change it, or pick it when you write a campaign.">
            <SegmentTable
              rows={d.presets.map((x) => ({ key: x.key, name: x.name, description: x.description, summary: x.summary, size: x.size }))}
              actions={(key) => {
                const x = d.presets.find((p) => p.key === key)!;
                return manage ? (
                  <div className="flex justify-end">
                    <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={() => setEditing({ name: x.name, description: x.description, audience: audienceDraftOf(x.audience) })}>
                      Keep and edit
                    </button>
                  </div>
                ) : null;
              }}
            />
          </TableCard>
          <p className="text-xs text-muted">
            Use a segment from{" "}
            <Link href={waHref("campaigns")} className="font-medium text-accent hover:underline">
              Campaigns
            </Link>
            : &ldquo;Start from a segment&rdquo;.
          </p>
        </>
      )}
      {editing && (
        <SegmentDialog
          base={base}
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title={`Delete "${deleting?.name ?? ""}"?`}
        confirmLabel="Delete segment"
        danger
        busy={busy === "delete"}
        onCancel={() => setDeleting(null)}
        onConfirm={() =>
          void run("delete", "delete the segment", async () => {
            await api(`${base}/segments/${deleting!.id}`, { method: "DELETE" });
            setDeleting(null);
            void list.reload();
            return "Segment deleted.";
          })
        }
      >
        <p>Campaigns already made with it keep their audience.</p>
      </ConfirmDialog>
    </div>
  );
}

function SegmentTable({ rows, actions }: { rows: Array<{ key: string; name: string; description: string | null; summary: string; size: number }>; actions: (key: string) => ReactNode }) {
  return (
    <table className="w-full min-w-[36rem] text-sm">
      <TableHead>
        <Th>Segment</Th>
        <Th right>Customers now</Th>
        <Th right>
          <span className="sr-only">Actions</span>
        </Th>
      </TableHead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={ROW}>
            <td className={TD}>
              <p className="font-medium">{r.name}</p>
              {r.description && <p className="text-xs text-muted">{r.description}</p>}
              <p className="text-xs text-muted">{r.summary}</p>
            </td>
            <td className={`${TD} text-right font-semibold tabular-nums`}>{fmtNum(r.size)}</td>
            <td className={TD}>{actions(r.key)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SegmentDialog({ base, initial, onClose, onSaved }: { base: string; initial: { id?: string; name: string; description: string; audience: AudienceDraft }; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [a, setA] = useState<AudienceDraft>(initial.audience);
  const { busy, run } = useWaAction();
  const problems = audienceProblems(a);
  const save = () =>
    run("save", "save the segment", async () => {
      const body = { name: name.trim(), description: description.trim() || null, audience: audienceOf(a) };
      if (initial.id) await api(`${base}/segments/${initial.id}`, { method: "PUT", body });
      else await api(`${base}/segments`, { method: "POST", body });
      onSaved();
      return "Segment saved.";
    });
  return (
    <Dialog open title={initial.id ? "Edit segment" : "New segment"} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="block">
          <span className="label">Name</span>
          <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Description (optional)</span>
          <input className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <fieldset className="min-w-0 space-y-3">
          <legend className="label">Who is in it</legend>
          <Alert kind="info">Only customers who agreed to marketing messages; these narrow it further.</Alert>
          <AudienceFields a={a} set={(patch) => setA((x) => ({ ...x, ...patch }))} problems={problems} />
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary h-9" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary h-9" disabled={busy === "save" || !name.trim() || problems.length > 0}>
            {busy === "save" ? "Saving…" : "Save segment"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
