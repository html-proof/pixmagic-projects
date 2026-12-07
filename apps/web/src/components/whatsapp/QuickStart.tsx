"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { renderWaText, waSampleValues, waTemplateIssues, WA_MAX_DELAY_MINUTES, WA_STARTER_TEMPLATES, WA_TRIGGER_INFO, type WaTemplateCategory } from "@app/shared/whatsapp";
import {
  recipeNeedsApproval,
  waitLabel,
  WA_ALWAYS_CHECKED,
  WA_BUILT_IN_CHECKS,
  WA_MARKETING_STARTERS,
  WA_OCCASIONS,
  WA_OCCASION_INFO,
  WA_QUICK_START_LABEL,
  WA_QUICK_START_STEPS,
  WA_RECIPES,
  WA_STARTER_PURPOSE,
  WA_WAIT_PRESETS,
  type WaOccasion,
  type WaRecipe,
  type WaTemplatePurpose,
} from "@app/shared/whatsappMarketing";
import { Badge } from "@/components/dashboard/Primitives";
import { Card } from "@/components/PageKit";
import { Alert } from "@/components/ui";
import { api, fmtNum, useApi } from "@/lib/api";
import { SoftBox, StepNumber } from "./MarketingKit";
import { plural } from "./ListUi";
import type { WaAutomation, WaCampaign, WaOverview, WaSegmentsResponse, WaTemplate, WaTemplatesResponse } from "./types";
import { problemsOf, useWaAction, WaBubble, waError, waHref } from "./WaUi";

// Get started (docs/whatsapp.md, "Quick start"): five steps from nothing to a working automation or a
// campaign draft. It only uses what the rest of the page does (templates, automations, campaigns) and
// the same checks: automations are made in test mode (messages go to the store's own test number
// until the merchant switches it off), a campaign is saved as a draft that still needs its exact
// recipient count confirmed, and on the Cloud API every template waits for Meta's approval.

interface MessageDraft {
  name: string;
  category: WaTemplateCategory;
  purpose: WaTemplatePurpose | null;
  body: string;
}

/** A starter's text by its key: the general starters, the marketing ones, or a festival's. */
function starter(key: string): MessageDraft {
  const s = [...WA_STARTER_TEMPLATES, ...WA_MARKETING_STARTERS].find((x) => x.key === key);
  if (s) return { name: s.name, category: s.category, purpose: WA_STARTER_PURPOSE[s.key] ?? null, body: s.body };
  if ((WA_OCCASIONS as readonly string[]).includes(key)) {
    const t = WA_OCCASION_INFO[key as WaOccasion].template;
    return { name: t.name, category: "marketing", purpose: "festival", body: t.body };
  }
  return { name: "Message", category: "marketing", purpose: null, body: "" };
}

/** A festival's own recipe (the Festivals tab's "Plan a campaign"), or the store's own event's. */
function occasionRecipe(occasion: string): WaRecipe {
  const known = (WA_OCCASIONS as readonly string[]).includes(occasion);
  const label = known ? WA_OCCASION_INFO[occasion as WaOccasion].label : "your event";
  return { key: `occasion:${occasion}`, label: `A ${label} campaign`, description: `An offer for ${label} to customers who agreed to marketing.`, kind: "campaign", campaign: { objective: "festival", occasion, template: known ? occasion : "discount_offer" } };
}

/** A name no template of the store has yet ("Cart reminder (2)"). */
function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} (${n})`)) return `${name} (${n})`;
}

export function QuickStart({ base, overview, recipe: askedRecipe, occasion: askedOccasion }: { base: string; overview: WaOverview; recipe: string | null; occasion: string | null }) {
  const connected = overview.connection?.status === "connected";
  const provider = overview.connection?.provider ?? null;
  const [step, setStep] = useState(connected ? 1 : 0);
  const [recipe, setRecipe] = useState<WaRecipe | null>(() => (askedOccasion ? occasionRecipe(askedOccasion) : (WA_RECIPES.find((r) => r.key === askedRecipe) ?? null)));
  const [messages, setMessages] = useState<MessageDraft[]>([]);
  const [waits, setWaits] = useState<number[]>([]);
  const [campaignName, setCampaignName] = useState("");
  const [discountCode, setDiscountCode] = useState("");
  const [link, setLink] = useState("");
  const [segment, setSegment] = useState("");
  const [done, setDone] = useState<{ kind: "automation" | "campaign"; lines: string[]; problems: string[] } | null>(null);
  const templates = useApi<WaTemplatesResponse>(`${base}/templates`);
  const segments = useApi<WaSegmentsResponse>(recipe?.kind === "campaign" ? `${base}/segments` : null);
  const { busy, run } = useWaAction();
  const samples = useMemo(() => waSampleValues(overview.store.name) as Record<string, string>, [overview.store.name]);

  // Choosing a recipe fills its messages, waits and campaign defaults (once per recipe).
  const filled = useRef<string | null>(null);
  useEffect(() => {
    if (!recipe || filled.current === recipe.key) return;
    filled.current = recipe.key;
    if (recipe.kind === "automation") {
      setMessages((recipe.stages ?? []).map((s) => ({ ...starter(s.template), name: s.name })));
      setWaits((recipe.stages ?? []).map((s) => s.delayMinutes));
    } else {
      setMessages([starter(recipe.campaign!.template)]);
      setCampaignName(recipe.label.replace(/^(Launch|Promote|Re-engage) an? /i, "").replace(/^A /, ""));
      setSegment(recipe.campaign?.audience ? "recipe" : "");
    }
  }, [recipe]);

  const audienceOf = (): Record<string, unknown> => {
    if (segment === "recipe") return recipe?.campaign?.audience ?? {};
    const saved = segments.data?.segments.find((s) => s.id === segment) ?? segments.data?.presets.find((p) => p.key === segment);
    return saved?.audience ?? {};
  };

  const issues = messages.map((m) => waTemplateIssues({ body: m.body, category: m.category }).filter((i) => i.level === "error"));
  const needsCode = recipe?.kind === "campaign" && messages[0]?.body.includes("{{discount_code}}") && !discountCode.trim();
  const needsLink = recipe?.kind === "campaign" && messages[0]?.body.includes("{{campaign_link}}") && !link.trim();
  const messageReady = messages.length > 0 && messages.every((m) => m.name.trim() && m.body.trim()) && issues.every((x) => x.length === 0) && !needsCode && !needsLink;
  // Marketing messages (cart reminders, welcomes, campaigns) need "Send marketing messages" on in Settings.
  const marketingOff = !!recipe && !overview.settings.marketingEnabled && (recipe.kind === "campaign" || messages.some((m) => m.category === "marketing"));
  const unavailable = recipe?.kind === "automation" ? (recipe.stages ?? []).map((s) => overview.triggers[s.trigger]).find((t) => t && !t.available) : undefined;

  const create = () =>
    run("create", "set it up", async () => {
      if (!recipe) return;
      const taken = new Set((templates.data?.templates ?? []).map((t) => t.name));
      const made: WaTemplate[] = [];
      for (const m of messages) {
        const name = freeName(m.name.trim(), taken);
        taken.add(name);
        const r = await api<{ template: WaTemplate }>(`${base}/templates`, { method: "POST", body: { name, category: m.category, body: m.body, active: true, purpose: m.purpose } });
        made.push(r.template);
      }
      const lines: string[] = [`${plural(made.length, "template")} saved: ${made.map((t) => t.name).join(", ")}.`];
      const problems: string[] = [];
      if (provider === "cloud_api") {
        for (const t of made) {
          try {
            await api(`${base}/templates/${t.id}/submit`, { method: "POST" });
          } catch (e) {
            problems.push(`${t.name}: ${waError(e, "submit it to Meta")}`);
          }
        }
        lines.push("Submitted to Meta for review: messages can use them once Meta approves them (the Templates tab shows when).");
      }
      if (recipe.kind === "automation") {
        for (const [i, s] of (recipe.stages ?? []).entries()) {
          const r = await api<{ automation: WaAutomation }>(`${base}/automations`, {
            method: "POST",
            body: { name: messages[i]!.name.trim(), trigger: s.trigger, templateId: made[i]!.id, delayMinutes: waits[i] ?? s.delayMinutes, conditions: [], recipient: "customer", sendWindow: null, testMode: true, cooldownMinutes: null },
          });
          try {
            await api(`${base}/automations/${r.automation.id}/activate`, { method: "POST" });
            lines.push(`"${r.automation.name}" is on in test mode: its messages go to your test number until you switch test mode off.`);
          } catch (e) {
            const why = problemsOf(e);
            problems.push(`"${r.automation.name}" was saved but not switched on: ${why.length ? why.join(" ") : waError(e, "switch it on")}`);
          }
        }
        setDone({ kind: "automation", lines, problems });
      } else {
        const r = await api<{ campaign: WaCampaign }>(`${base}/campaigns`, {
          method: "POST",
          body: {
            name: campaignName.trim() || recipe.label,
            templateId: made[0]!.id,
            audience: audienceOf(),
            objective: recipe.campaign!.objective,
            occasion: recipe.campaign!.occasion ?? null,
            discountCode: discountCode.trim() || null,
            link: link.trim() || null,
            cost: null,
          },
        });
        lines.push(`The campaign "${r.campaign.name}" is saved as a draft. Nothing has been sent: launch it from Campaigns, where you confirm the exact number of recipients.`);
        setDone({ kind: "campaign", lines, problems });
      }
      return "Set up.";
    });

  const steps = WA_QUICK_START_STEPS.map((s, i) => ({ key: s, label: WA_QUICK_START_LABEL[s], done: i < step || (i === 0 && connected) }));
  return (
    <div className="space-y-4" data-testid="wa-quick-start">
      <Card id="wa-qs-steps" title="Get started in five steps">
        <ol className="grid gap-2 sm:grid-cols-5">
          {steps.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                className={`flex w-full gap-2 rounded p-2 text-left text-sm ${i === step ? "bg-accent/10" : "bg-home-soft"}`}
                disabled={done !== null || i > step || (i > 1 && !recipe)}
                onClick={() => setStep(i)}
                aria-current={i === step ? "step" : undefined}
              >
                <StepNumber n={s.done && i !== step ? <Check size={14} strokeWidth={2.5} /> : i + 1} done={s.done && i !== step} />
                <span className="font-medium">{s.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </Card>

      {!overview.can.manage && <Alert kind="info">Only the store&apos;s owners and admins can set up automations and campaigns.</Alert>}

      {done ? (
        <Card id="wa-qs-done" title={done.problems.length ? "Saved, with something left to do" : "All set"}>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {done.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {done.problems.length > 0 && (
            <Alert kind="error">
              <ul className="list-disc pl-5">
                {done.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Alert>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={waHref(done.kind === "automation" ? "automations" : "campaigns")} className="btn-primary h-9">
              {done.kind === "automation" ? "Open Automations" : "Open Campaigns"}
            </Link>
            <button
              type="button"
              className="btn-secondary h-9"
              onClick={() => {
                setDone(null);
                setRecipe(null);
                filled.current = null;
                setStep(1);
                void templates.reload();
              }}
            >
              Set up another
            </button>
          </div>
        </Card>
      ) : step === 0 ? (
        <Card id="wa-qs-connect" title="1. Connect WhatsApp">
          {connected ? (
            <p className="text-sm">
              Connected{overview.connection?.phone ? ` as ${overview.connection.phone}` : ""}, {provider === "cloud_api" ? "on Meta's Cloud API" : "with a linked phone"}.
            </p>
          ) : (
            <>
              <p className="text-sm text-muted">Connect the store&apos;s WhatsApp number first: by scanning a QR code with the phone, or through Meta&apos;s official Cloud API.</p>
              <Link href={waHref("setup")} className="btn-primary mt-3 inline-flex h-9">
                Connect WhatsApp
              </Link>
            </>
          )}
          {overview.setup.current && overview.setup.current !== "connect" && (
            <p className="mt-2 text-sm text-muted">
              Automations switch on once setup is finished (your test number verified and tested):{" "}
              <Link href={waHref("setup")} className="font-medium text-accent hover:underline">
                finish setup
              </Link>
              .
            </p>
          )}
          <Nav next={() => setStep(1)} nextDisabled={!connected} />
        </Card>
      ) : step === 1 ? (
        <Card id="wa-qs-choose" title="2. Choose what to set up">
          <ul className="grid gap-2 sm:grid-cols-2">
            {[...(askedOccasion ? [occasionRecipe(askedOccasion)] : []), ...WA_RECIPES].map((r) => {
              const blocked = r.kind === "automation" ? (r.stages ?? []).map((s) => overview.triggers[s.trigger]).find((t) => t && !t.available) : undefined;
              const on = recipe?.key === r.key;
              return (
                <li key={r.key}>
                  <button
                    type="button"
                    className={`h-full w-full rounded border p-3 text-left text-sm transition ${on ? "border-accent bg-accent/10" : "border-home-line bg-surface hover:bg-home-soft"}`}
                    onClick={() => {
                      setRecipe(r);
                      filled.current = filled.current === r.key ? r.key : null;
                    }}
                    aria-pressed={on}
                  >
                    <span className="flex items-center justify-between gap-2 font-medium">
                      {r.label}
                      <Badge tone="neutral">{r.kind === "automation" ? "Automation" : "Campaign"}</Badge>
                    </span>
                    <span className="mt-1 block text-xs text-muted">{r.description}</span>
                    {blocked && <span className="mt-1 block text-xs text-warn">{blocked.reason}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          <Nav back={() => setStep(0)} next={() => setStep(2)} nextDisabled={!recipe} />
        </Card>
      ) : step === 2 && recipe ? (
        <Card id="wa-qs-message" title="3. Customize the message">
          <p className="-mt-2 mb-3 text-sm text-muted">Change the words to sound like your store. {"{{…}}"} are filled in for each customer; the preview uses sample values.</p>
          <div className="space-y-4">
            {messages.map((m, i) => (
              <div key={i} className="grid gap-3 lg:grid-cols-2">
                <div className="space-y-2">
                  {recipe.kind === "automation" && <p className="text-xs font-semibold tracking-wide text-muted uppercase">{recipe.stages![i]!.name}</p>}
                  <label className="block">
                    <span className="label">Name</span>
                    <input className="input" maxLength={60} value={m.name} onChange={(e) => setMessages((xs) => xs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  </label>
                  <label className="block">
                    <span className="label">Message</span>
                    <textarea className="input min-h-[8rem]" maxLength={1024} value={m.body} onChange={(e) => setMessages((xs) => xs.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
                  </label>
                  {issues[i]!.length > 0 && <p className="text-xs text-danger">{issues[i]!.map((x) => x.message).join(" ")}</p>}
                  <p className="text-xs text-muted">{m.category === "marketing" ? "Marketing: goes only to customers who agreed, and says how to stop." : "Order update: goes to customers your consent setting allows."}</p>
                </div>
                <SoftBox className="p-4">
                  <WaBubble>{m.body.trim() ? renderWaText(m.body, { ...samples, discount_code: discountCode || samples.discount_code || "SAVE20", campaign_link: link || "https://your-store.com/…" }, { lenient: true }) : "…"}</WaBubble>
                </SoftBox>
              </div>
            ))}
            {recipe.kind === "campaign" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="label">Campaign name</span>
                  <input className="input" maxLength={80} value={campaignName} onChange={(e) => setCampaignName(e.target.value)} />
                </label>
                <label className="block">
                  <span className="label">Discount code</span>
                  <input className="input uppercase" maxLength={40} value={discountCode} onChange={(e) => setDiscountCode(e.target.value.replace(/[^A-Za-z0-9_-]/g, ""))} placeholder="Create it in Shopify first" />
                  {needsCode && <span className="mt-1 block text-xs text-warn">The message uses {"{{discount_code}}"}.</span>}
                </label>
                <label className="block">
                  <span className="label">Link to a page of your store</span>
                  <input className="input" maxLength={500} value={link} onChange={(e) => setLink(e.target.value)} placeholder="/collections/sale" />
                  {needsLink && <span className="mt-1 block text-xs text-warn">The message uses {"{{campaign_link}}"}.</span>}
                </label>
              </div>
            )}
          </div>
          <Nav back={() => setStep(1)} next={() => setStep(3)} nextDisabled={!messageReady} />
        </Card>
      ) : step === 3 && recipe ? (
        <Card id="wa-qs-audience" title="4. Audience and timing">
          {recipe.kind === "automation" ? (
            <div className="space-y-3">
              <p className="text-sm text-muted">Each message goes to the customer the event is about, if they may receive it. Choose how long to wait first.</p>
              {(recipe.stages ?? []).map((s, i) => (
                <WaitPicker key={i} label={`${messages[i]?.name ?? s.name}: after "${WA_TRIGGER_INFO[s.trigger].label.toLowerCase()}"`} value={waits[i] ?? s.delayMinutes} onChange={(v) => setWaits((ws) => ws.map((w, j) => (j === i ? v : w)))} />
              ))}
              {recipe.key === "recover_carts" && <p className="text-xs text-muted">Each reminder goes once per checkout. Buying, or the customer opting out, cancels the ones still waiting.</p>}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted">Always only customers who agreed to marketing messages and haven&apos;t opted out. You&apos;ll see and confirm the exact number before anything is sent.</p>
              <label className="block sm:max-w-md">
                <span className="label">Who</span>
                <select className="input" value={segment} onChange={(e) => setSegment(e.target.value)}>
                  <option value="">Everyone who agreed to marketing</option>
                  {recipe.campaign?.audience && <option value="recipe">{recipe.description}</option>}
                  {segments.data?.segments.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({fmtNum(s.size)})
                    </option>
                  ))}
                  {segments.data?.presets.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name} ({fmtNum(s.size)})
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-muted">You choose when to send it (now or a date) when you launch it from Campaigns.</p>
            </div>
          )}
          <Nav back={() => setStep(2)} next={() => setStep(4)} nextDisabled={!!unavailable} />
          {unavailable && <p className="mt-2 text-xs text-warn">{unavailable.reason}</p>}
        </Card>
      ) : step === 4 && recipe ? (
        <Card id="wa-qs-review" title="5. Review and activate">
          <dl className="space-y-3 text-sm">
            {recipe.kind === "automation" ? (
              (recipe.stages ?? []).map((s, i) => (
                <div key={i} className="rounded bg-home-soft p-3" data-testid="wa-qs-flow">
                  <p className="font-medium">{messages[i]?.name}</p>
                  <p className="text-xs text-muted">
                    <span className="font-semibold">When</span> {WA_TRIGGER_INFO[s.trigger].label.toLowerCase()} → <span className="font-semibold">Wait</span> {waitLabel(waits[i] ?? s.delayMinutes).toLowerCase()} →{" "}
                    <span className="font-semibold">Check</span> {WA_BUILT_IN_CHECKS[s.trigger] ? `${WA_BUILT_IN_CHECKS[s.trigger]!.toLowerCase()}; ` : ""}
                    {WA_ALWAYS_CHECKED.toLowerCase()} → <span className="font-semibold">Send</span> the message
                  </p>
                </div>
              ))
            ) : (
              <div className="rounded bg-home-soft p-3">
                <p className="font-medium">{campaignName || recipe.label}</p>
                <p className="text-xs text-muted">
                  {segment ? "A segment of" : "All"} customers who agreed to marketing{discountCode ? ` · code ${discountCode}` : ""}
                  {link ? ` · link ${link}` : ""}
                </p>
              </div>
            )}
          </dl>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">
            {recipe.kind === "automation" ? <li>Switched on in test mode: every message goes to your verified test number until you switch test mode off on the Automations tab.</li> : <li>Saved as a draft: nothing is sent until you launch it and confirm the number of recipients.</li>}
            {marketingOff && (
              <li className="text-warn">
                Marketing messages are off in{" "}
                <Link href={waHref("settings")} className="font-medium underline">
                  Settings
                </Link>
                : {recipe.kind === "automation" ? "these will be saved, and can be switched on once you turn them on there." : "the draft is saved, and can be launched once you turn them on there."}
              </li>
            )}
            {recipeNeedsApproval(provider) && <li>On the Cloud API, Meta reviews each new template first; messages wait until it is approved.</li>}
            {provider === "qr" && recipe.kind === "campaign" && <li>From a linked phone, campaigns are paced and capped: WhatsApp may restrict a number that sends unwanted bulk messages.</li>}
          </ul>
          <Nav
            back={() => setStep(3)}
            next={() => void create()}
            nextLabel={busy === "create" ? "Setting up…" : recipe.kind === "automation" ? "Create and switch on (test mode)" : "Save the campaign draft"}
            nextDisabled={!overview.can.manage || busy === "create" || !messageReady || !templates.data}
          />
        </Card>
      ) : null}
    </div>
  );
}

function Nav({ back, next, nextLabel = "Next", nextDisabled = false }: { back?: () => void; next: () => void; nextLabel?: string; nextDisabled?: boolean }) {
  return (
    <div className="mt-4 flex flex-wrap justify-between gap-2">
      {back ? (
        <button type="button" className="btn-secondary h-9" onClick={back}>
          Back
        </button>
      ) : (
        <span />
      )}
      <button type="button" className="btn-primary h-9" onClick={next} disabled={nextDisabled}>
        {nextLabel}
      </button>
    </div>
  );
}

/** A wait: the usual ones (30 minutes, 1 hour, 6 hours, 24 hours) or any number of minutes. */
export function WaitPicker({ label, value, onChange }: { label: string; value: number; onChange: (minutes: number) => void }) {
  const preset = WA_WAIT_PRESETS.some((p) => p.minutes === value);
  const [custom, setCustom] = useState(!preset);
  return (
    <fieldset className="min-w-0">
      <legend className="label">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {WA_WAIT_PRESETS.map((p) => (
          <button
            key={p.minutes}
            type="button"
            className={`rounded px-2.5 py-1 text-xs ${!custom && value === p.minutes ? "bg-accent/10 font-semibold text-accent" : "bg-home-soft hover:bg-home-soft-hover"}`}
            aria-pressed={!custom && value === p.minutes}
            onClick={() => {
              setCustom(false);
              onChange(p.minutes);
            }}
          >
            {p.label}
          </button>
        ))}
        <button type="button" className={`rounded px-2.5 py-1 text-xs ${custom ? "bg-accent/10 font-semibold text-accent" : "bg-home-soft hover:bg-home-soft-hover"}`} aria-pressed={custom} onClick={() => setCustom(true)}>
          Custom
        </button>
        {custom && (
          <label className="flex items-center gap-1 text-xs">
            <input className="input h-8 w-24 py-1" inputMode="numeric" value={String(value)} onChange={(e) => onChange(Math.min(Number(e.target.value.replace(/[^\d]/g, "") || 0), WA_MAX_DELAY_MINUTES))} aria-label="Minutes" />
            minutes ({waitLabel(value).toLowerCase()})
          </label>
        )}
      </div>
    </fieldset>
  );
}
