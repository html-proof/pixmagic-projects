import { crossTenant, dbReachable, systemDb, type StoreStatus } from "@app/db";
import { SIGN_IN_ACTIVITY_DAYS, SIGN_IN_EVENT, SIGN_IN_FAILED_EVENT } from "@app/shared";
import {
  publishChange,
  type ChangeTopic,
  AdsRateLimitedError,
  AdSyncBusyError,
  backoffSeconds,
  flagStaleSessions,
  logger,
  MAX_ATTEMPTS,
  pruneAdSyncRuns,
  pruneShopifyReports,
  pruneTeamRecords,
  raiseAlert,
  recordAdSyncFailure,
  type AdsSyncData,
  type AggregateJobData,
  type Producer,
  type QueueName,
  setWebhookEventAside,
  sweepWhatsapp,
  type EmailJob,
  type ShopifyMarketingJob,
  type ShopifyReportsJob,
  type SyncJobData,
  type VerifyJob,
  type WebhookJobData,
  pruneReconciliations,
  recordDuePaymentsEverywhere,
  failInventoryPass,
  failHistoryWindows,
  type WhatsappJob,
} from "@app/core";
import {
  AccessRevokedError,
  NotApprovedError,
  failStaleJobs,
  processWebhook,
  pruneInventory,
  sweepInventory,
  refreshExpiringTokens,
  rememberFailedAggregate,
  runAdsSync,
  runAggregate,
  runEmailJob,
  runWhatsappJob,
  runSync,
  scheduleAdsSync,
  scheduleReconcile,
  seedSalesRereads,
  sweepAdConnectionAlerts,
  checkWaitingAdLogins,
  UnrecoverableError,
  type WorkerDeps,
} from "./handlers.js";
import { runShopifyReports } from "./shopifyReports.js";
import { runShopifyMarketing, scheduleShopifyMarketing } from "./shopifyMarketing.js";

import { inJobScope, jobWorkspace } from "./rowScope.js";
import { failVerify, runVerify } from "./verify.js";

export * from "./handlers.js";
export { inJobScope, jobWorkspace } from "./rowScope.js";
export { runVerify, startChecks } from "./verify.js";
export { runShopifyReports } from "./shopifyReports.js";
export { runShopifyMarketing, scheduleShopifyMarketing } from "./shopifyMarketing.js";

/** A queue message as the consumer sees it: SQS's (apps/aws/src/consumer.ts), the local queues', or a test's. */
export interface QueueMessage<T = unknown> {
  readonly id: string;
  readonly body: T;
  readonly attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface ConsumeDeps extends WorkerDeps {
  /** Whether the database answers right now. Defaults to `dbReachable()`; tests inject an outage. */
  dbHealthy?: () => Promise<boolean>;
}

/**
 * Carried in the body of a message that was re-sent because the database was unreachable
 * (see deferForDb). It has to travel in the body: the re-send is a new message, so its
 * `attempts` starts again at 1.
 */
interface DbDeferral {
  /** Re-sends so far, for the backoff. */
  count: number;
  /** When the first one happened (epoch ms), for the give-up cap. */
  since: number;
}

/** Ceiling on the delay between re-sends while the database is unreachable. */
const DB_DEFER_MAX_DELAY_S = 300;
/**
 * How long a message keeps waiting for the database before it is let through to insights-dlq.
 * The database lives on a PC that can sleep for hours, so this is generous.
 */
const DB_DEFER_MAX_MS = 24 * 3600_000;

/**
 * Carried in the body of an ad sync re-sent because the platform asked bizinsights to wait (see
 * deferForRateLimit); like DbDeferral, it travels in the body because the re-send is a new message.
 */
interface RateDeferral {
  count: number;
  since: number;
}

/** Shortest and longest wait between re-sends while a platform asks to wait (Meta's lockouts last up to an hour). */
const RATE_DEFER_MIN_DELAY_S = 30;
const RATE_DEFER_MAX_DELAY_S = 3600;
/** Past this the sync is let through to the ordinary retries, so it is recorded rather than waiting for good. */
const RATE_DEFER_MAX_MS = 6 * 3600_000;

/**
 * Shortest and longest wait between re-sends while another sync of the same ad account runs (see
 * deferWhileBusy): a window takes seconds to a few minutes, a Meta report job longer.
 */
const BUSY_DEFER_MIN_DELAY_S = 15;
const BUSY_DEFER_MAX_DELAY_S = 300;
/**
 * A sync holds its account for 16 minutes at most (ADS_SYNC_LOCK_MS): one still finding it taken after
 * this long is a fault to see, so it is let through to the ordinary retries.
 */
const BUSY_DEFER_MAX_MS = 2 * 3600_000;

/**
 * Process one message. Success acks; failure retries with exponential backoff
 * until MAX_ATTEMPTS (or immediately fails on UnrecoverableError), then records
 * the failure and raises an alert. A failure while the database is unreachable
 * is not the job's fault and spends none of that budget (see deferForDb). Never
 * throws, so one bad message does not redeliver the rest of its batch. `systemDb` sees only the
 * job's own workspace (rowScope.ts).
 */
export async function consume(queue: QueueName, msg: QueueMessage, deps: ConsumeDeps): Promise<void> {
  return inJobScope(queue, msg.body, () => consumeInScope(queue, msg, deps));
}

async function consumeInScope(queue: QueueName, msg: QueueMessage, deps: ConsumeDeps): Promise<void> {
  // The deferral is consume's bookkeeping, not part of the job. Handlers re-enqueue
  // `{ ...data, ... }` (the next page, a halved page, the next bulk phase), so passing it through
  // would start every follow-up message part-way through an outage it never saw.
  const { dbDeferral, rateDeferral, busyDeferral, ...job } = (msg.body ?? {}) as { dbDeferral?: DbDeferral; rateDeferral?: RateDeferral; busyDeferral?: RateDeferral };
  // Ad platforms rate-limit per app: jitter keeps many accounts' retries from landing together.
  const jitter = queue === "sync" && (job as { kind?: string }).kind === "ads" ? Math.floor(Math.random() * 30) : 0;
  let result: unknown;
  try {
    // Ad account syncs ride the sync queue too (see adsQueue), told apart by their kind.
    const kind = (job as { kind?: string }).kind;
    // A job of the SMS or email module (removed 2026-11-13) or of Zapier (removed 2026-12-04) that was still on its queue: nothing sends it any more.
    if ((queue === "sync" && (kind === "sms" || kind === "zapier")) || (queue === "email" && kind !== "team_invitation")) logger.info({ queue, kind, messageId: msg.id }, "a removed module's job was dropped");
    else if (queue === "sync" && kind === "ads") await runAdsSync(job as AdsSyncData, deps);
    // The check against Shopify rides the sync queue too; its run's row is its record.
    else if (queue === "sync" && kind === "verify") await runVerify(job as VerifyJob, deps);
    // Shopify's report figures for the dashboard ride the sync queue too; the kept rows carry their state.
    else if (queue === "sync" && kind === "shopify_reports") await runShopifyReports(job as ShopifyReportsJob, deps);
    // What the store's marketing apps report to Shopify rides the sync queue too; its sync row carries its state.
    else if (queue === "sync" && kind === "shopify_marketing") await runShopifyMarketing(job as ShopifyMarketingJob, deps);
    else if (queue === "sync") result = await runSync(job as SyncJobData, deps);
    else if (queue === "webhooks") await processWebhook(job as WebhookJobData, deps);
    else if (queue === "email") await runEmailJob(job as EmailJob, deps);
    // WhatsApp Automation: sends, Evolution API's events, campaign batches; the rows carry their own state.
    else if (queue === "whatsapp") await runWhatsappJob(job as WhatsappJob, deps);
    else await runAggregate(job as AggregateJobData, deps);
    msg.ack();
    await announceJob(queue, job, result, deps).catch((err: unknown) => logger.warn({ err, queue }, "could not announce a finished job"));
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    if (queue === "sync" && (job as { kind?: string }).kind === "ads" && err instanceof AdsRateLimitedError && (await deferForRateLimit(msg, job, rateDeferral, err, deps))) return;
    if (queue === "sync" && (job as { kind?: string }).kind === "ads" && err instanceof AdSyncBusyError && (await deferWhileBusy(msg, job, busyDeferral, rateDeferral, deps))) return;
    if (!(err instanceof UnrecoverableError) && !(await (deps.dbHealthy ?? dbReachable)())) {
      await deferForDb(queue, msg, job, dbDeferral, err, deps);
      return;
    }
    const final = err instanceof UnrecoverableError || msg.attempts >= MAX_ATTEMPTS;
    logger.error({ err, queue, messageId: msg.id, attempts: msg.attempts, final }, `${queue} job failed`);
    try {
      await onFailure(queue, job, err, final, deps);
      // A sync that gave up changes the store's status (its sync problem): the pages showing it are told.
      if (final && queue === "sync") await announceJob(queue, job, { failed: true }, deps).catch(() => {});
    } catch (hookErr) {
      // Acking now would drop the message with nothing recorded: no failed row, no alert. Retry
      // instead - past the queue's maxReceiveCount SQS moves it to the dead-letter queue rather than deleting it.
      logger.error({ err: hookErr, queue }, "failure bookkeeping failed");
      msg.retry({ delaySeconds: backoffSeconds(msg.attempts) });
      return;
    }
    if (final) msg.ack();
    else msg.retry({ delaySeconds: backoffSeconds(msg.attempts) + jitter });
  }
}

/**
 * Live updates (docs/live-updates.md): a sync job that finished tells the pages open on its
 * workspace. Webhooks and the aggregate job announce their own (webhooks.ts, aggregate.ts), and
 * only when something changed. A store sync's page that continues on another message says nothing
 * yet; nor does the 2-second live pull of recent orders (`sinceDays` under a day), which re-reads
 * orders that mostly haven't changed: what it did change reaches the pages through the aggregate.
 */
export async function announceJob(queue: QueueName, job: object, result: unknown, deps: Pick<WorkerDeps, "changes">) {
  if (!deps.changes || queue !== "sync") return;
  const j = job as { kind?: string; storeId?: string; sinceDays?: number };
  if ((result as { continued?: boolean; skipped?: boolean } | undefined)?.continued || (result as { skipped?: boolean } | undefined)?.skipped) return;
  const topic: ChangeTopic | null =
    j.kind === "ads" || j.kind === "shopify_marketing"
      ? "ads"
      : j.kind === "verify" || j.kind === "shopify_reports"
        ? "sales"
        : j.kind === "products" || j.kind === "variants" || j.kind === "collections"
          ? "products"
          : j.kind === "inventory"
            ? "inventory"
            : j.kind === "orders"
              ? j.sinceDays !== undefined && j.sinceDays < 1
                ? null
                : "orders"
              : "store";
  if (!topic) return;
  const workspaceId = await jobWorkspace(queue, job);
  if (workspaceId) publishChange(deps.changes, { workspaceId, storeId: j.kind === "ads" ? null : (j.storeId ?? null), topic });
}

/**
 * A job failed while the database was unreachable, so the failure says nothing about the job:
 * every handler starts with a database read, and a database outage can last minutes. Counted against MAX_ATTEMPTS, a 5-minute outage spent the whole budget (5+10+20+40+80s
 * of backoff) and onFailure could not record anything either, so the message was acked and lost.
 *
 * Instead the job is re-sent as a new message (the queue does not depend on the database), backing
 * off to every 5 minutes, and the original is acked only once the copy is enqueued. onFailure is
 * skipped: it could not write anyway. Past DB_DEFER_MAX_MS the message is retried normally
 * instead, so it ends up in the dead-letter queue rather than circling forever.
 */
async function deferForDb(queue: QueueName, msg: QueueMessage, job: object, prev: DbDeferral | undefined, err: Error, deps: WorkerDeps) {
  const now = Date.now();
  const since = prev?.since ?? now;
  const count = prev?.count ?? 0;
  const log = { err, queue, messageId: msg.id, attempts: msg.attempts, deferrals: count, deferredSince: new Date(since).toISOString() };
  if (now - since >= DB_DEFER_MAX_MS) {
    logger.error(log, `${queue} job gave up waiting for the database`);
    msg.retry({ delaySeconds: backoffSeconds(msg.attempts) });
    return;
  }
  const delaySeconds = Math.min(DB_DEFER_MAX_DELAY_S, 30 * 2 ** count);
  logger.warn({ ...log, delaySeconds }, `${queue} job deferred: database unreachable`);
  try {
    await (deps.queues[queue] as Producer<unknown>).send({ ...job, dbDeferral: { count: count + 1, since } }, { delaySeconds });
  } catch (sendErr) {
    logger.error({ err: sendErr, queue, messageId: msg.id }, "re-sending a deferred job failed");
    msg.retry({ delaySeconds: 60 });
    return;
  }
  msg.ack();
}

/**
 * An ad platform asked bizinsights to wait (Meta's throttling, a Google rate limit): that says nothing
 * about the account, so it spends none of the job's retries. The job is re-sent as a new message after
 * the wait the platform gave (or a growing one), the way deferForDb does for the database, and the
 * original is acked once the copy is queued. False: it has waited long enough already; the ordinary
 * retries take over, so the account ends up marked rather than waiting for good.
 */
async function deferForRateLimit(msg: QueueMessage, job: object, prev: RateDeferral | undefined, err: AdsRateLimitedError, deps: WorkerDeps): Promise<boolean> {
  const now = Date.now();
  const since = prev?.since ?? now;
  const count = prev?.count ?? 0;
  if (now - since >= RATE_DEFER_MAX_MS) return false;
  const wait = err.retryAfterS ?? 60 * 2 ** count;
  const delaySeconds = Math.min(RATE_DEFER_MAX_DELAY_S, Math.max(RATE_DEFER_MIN_DELAY_S, Math.ceil(wait))) + Math.floor(Math.random() * 30);
  logger.warn({ connectionId: (job as AdsSyncData).connectionId, messageId: msg.id, deferrals: count, delaySeconds, errorCode: err.errorCode }, "ad sync waiting: the platform asked to slow down");
  try {
    await (deps.queues.sync as Producer<unknown>).send({ ...job, rateDeferral: { count: count + 1, since } }, { delaySeconds });
  } catch (sendErr) {
    logger.error({ err: sendErr, messageId: msg.id }, "re-sending a rate-limited ad sync failed");
    return false;
  }
  msg.ack();
  return true;
}

/**
 * Another sync of the same ad account is running (AdSyncBusyError): this one read nothing, and comes
 * again shortly, as a new message carrying its deferral like deferForRateLimit's, spending none of the
 * job's retries. A wait for the platform the job had begun goes on with it, so waiting for another sync
 * doesn't start that count again. False: it has waited long enough already; the ordinary retries take over.
 */
async function deferWhileBusy(msg: QueueMessage, job: object, prev: RateDeferral | undefined, rate: RateDeferral | undefined, deps: WorkerDeps): Promise<boolean> {
  const now = Date.now();
  const since = prev?.since ?? now;
  const count = prev?.count ?? 0;
  if (now - since >= BUSY_DEFER_MAX_MS) return false;
  const delaySeconds = Math.min(BUSY_DEFER_MAX_DELAY_S, BUSY_DEFER_MIN_DELAY_S * 2 ** count) + Math.floor(Math.random() * 15);
  logger.info({ connectionId: (job as AdsSyncData).connectionId, messageId: msg.id, deferrals: count, delaySeconds }, "ad sync waiting: another sync of this account is running");
  try {
    await (deps.queues.sync as Producer<unknown>).send({ ...job, ...(rate ? { rateDeferral: rate } : {}), busyDeferral: { count: count + 1, since } }, { delaySeconds });
  } catch (sendErr) {
    logger.error({ err: sendErr, messageId: msg.id }, "re-sending an ad sync that waits for another failed");
    return false;
  }
  msg.ack();
  return true;
}

async function onFailure(queue: QueueName, body: unknown, err: Error, final: boolean, deps: WorkerDeps) {
  const error = err.message.slice(0, 500);
  const kind = (body as { kind?: string })?.kind;
  if (queue === "email") {
    // The invitation's delivery row is the record: it counts its own attempts and queues the next.
    return;
  }
  if (queue === "whatsapp") {
    // The rows are the record: a message stays queued or failed with its reason, a campaign's batch
    // chain is picked up again by the sweep, and an event that kept failing is set aside here or by the sweep.
    if (final && kind === "wapp_event") await setWebhookEventAside((body as { eventId: string }).eventId, error);
    return;
  }
  if (queue === "sync" && kind === "verify") {
    if (final) await failVerify(body as VerifyJob, err);
    return;
  }
  if (queue === "sync" && kind === "shopify_reports") {
    // Nothing to mark: the dashboard asks again for whatever is still missing or stale.
    return;
  }
  if (queue === "sync" && kind === "shopify_marketing") {
    // The store's sync row already says the read failed (and how many times in a row); the schedule reads again.
    return;
  }
  if (queue === "sync" && (body as { kind?: string })?.kind === "ads") {
    // An ad account, not the store's import: never touches the store's status or raises a store
    // alert. The account's own state is marked from what the last attempt met, as a code and the
    // platform's cleaned reason (never the error's own text); its alerts come from the cron's sweep.
    if (final) await recordAdSyncFailure(body as AdsSyncData, err instanceof UnrecoverableError && err.cause !== undefined ? err.cause : err);
    return;
  }
  if (queue === "sync") {
    const data = body as SyncJobData;
    if (!data?.syncJobId) return;
    // Only a final failure settles the status; a retry is the same run carrying on. Rewriting it to
    // "queued" stranded it there: only a chain's first message marks the job running (later pages
    // carry a cursor), so if the chain then died the row looked like an import still waiting to
    // start, and kept its store "syncing" with nothing behind it.
    await systemDb.syncJob.update({ where: { id: data.syncJobId }, data: final ? { status: "failed", error } : { error } }).catch(() => {});
    if (!final) return;
    if (data.kind === "inventory") await failInventoryPass(data.inventory?.runId, error).catch(() => {});
    // A full history's year that was being read failed with it; the import resumes there next time.
    if (data.kind === "orders") await failHistoryWindows(data.syncJobId, error).catch(() => {});
    // The jobs seeded to wait for this one's time zone (orders, a stock pass) will never be sent:
    // left queued, they read as an import or a stock check about to start until the stale-job
    // sweep gave up on them hours later.
    if (data.kind === "shop" && data.waitingJobIds?.length) {
      await systemDb.syncJob
        .updateMany({
          where: { id: { in: data.waitingJobIds }, status: "queued", startedAt: null },
          data: { status: "failed", finishedAt: new Date(), error: `Not started: reading the store's details from Shopify failed first (${error})`.slice(0, 500) },
        })
        .catch(() => {});
    }
    const store = await systemDb.store.findUnique({ where: { id: data.storeId } });
    if (!store || store.status === "uninstalled") return;
    // `error` means "this store's data has stopped": the dashboard offers Reconnect and stops
    // claiming an import is running. That is true when credentials are gone (every job fails), or
    // when the store's import was in progress and this was part of it. A catalog refresh, a daily
    // reconcile or a pixel install giving up on an otherwise healthy store is not that: flipping it
    // turned one Shopify 5xx streak into a "your store is broken" banner and a critical alert.
    // An inventory pass isn't part of the import either: its failure is its own alert.
    // Shopify not having approved the app for protected customer data stops every orders job too,
    // but nothing the merchant does fixes it: its own code (worded as such in @app/shared/alerts,
    // resolved by the next good run like a failure) and never critical.
    const notApproved = err instanceof NotApprovedError;
    const flippable: StoreStatus[] =
      err instanceof AccessRevokedError || notApproved ? ["active", "syncing"] : data.kind === "install_pixel" || data.kind === "inventory" ? [] : ["syncing"];
    const flipped = flippable.length
      ? await systemDb.store.updateMany({ where: { id: store.id, status: { in: flippable } }, data: { status: "error" } })
      : { count: 0 };
    await raiseAlert(
      {
        workspaceId: store.workspaceId,
        storeId: store.id,
        severity: !notApproved && (flipped.count || store.status === "error") ? "critical" : "warning",
        code: `sync_${data.kind}_${notApproved ? "not_approved" : "failed"}`,
        message: `We couldn't sync ${data.kind} for ${store.shopDomain}: ${err.message}`,
      },
      deps.mailer,
      deps.fetchImpl,
    );
  } else if (queue === "webhooks") {
    const data = body as WebhookJobData;
    await systemDb.webhookEvent.update({ where: { id: data.eventId }, data: { status: final ? "failed" : "queued", error } }).catch(() => {});
    if (!final) return;
    const ev = await systemDb.webhookEvent.findUnique({ where: { id: data.eventId } });
    if (ev?.workspaceId) {
      await raiseAlert(
        { workspaceId: ev.workspaceId, storeId: ev.storeId, severity: "warning", code: "webhook_failed", message: `Processing ${ev.topic} failed: ${err.message}` },
        deps.mailer,
        deps.fetchImpl,
      );
    }
    if (data.payloadKey) await deps.payloads.delete(data.payloadKey).catch(() => {});
  } else if (queue === "aggregate" && final) {
    // Those days keep totals that are now wrong: the next reconcile recomputes them.
    await rememberFailedAggregate(deps, body as AggregateJobData).catch((e: unknown) =>
      logger.error({ err: e, storeId: (body as AggregateJobData)?.storeId }, "could not record the days of a failed aggregate"),
    );
  }
}

/** Cron schedules (keep in sync with the EventBridge schedules in infra/cdk/lib/app-stack.ts). */
export const CRON = {
  reconcile: "15 3 * * *",
  refreshTokens: "*/15 * * * *",
} as const;

/**
 * The pixel's dedupe ids only matter while an event could still be accepted (production refuses
 * events older than two days), so older ones go, a bounded batch per tick. Without this the table
 * grew with every storefront event forever.
 */
const PIXEL_DEDUPE_KEEP_MS = 3 * 86_400_000;
export async function prunePixelDedupe(batch = 20_000): Promise<number> {
  const cutoff = new Date(Date.now() - PIXEL_DEDUPE_KEEP_MS);
  return systemDb.$executeRaw`
    DELETE FROM pixel_events_seen WHERE ctid IN (SELECT ctid FROM pixel_events_seen WHERE seen_at < ${cutoff} LIMIT ${batch})`;
}

/**
 * Settings → Security's records: a device row a month after its session ended (signed out, removed,
 * or expired), and the sign-in activity (auth_events signed_in / sign_in_failed) after
 * SIGN_IN_ACTIVITY_DAYS, a bounded batch per tick. The account's other auth_events stay: they are
 * its security trail (and some of them are checked at sign-in).
 */
const ENDED_SESSION_KEEP_MS = 30 * 86_400_000;
export async function pruneSignIns(batch = 5_000) {
  const now = Date.now();
  const ended = new Date(now - ENDED_SESSION_KEEP_MS);
  const activity = new Date(now - SIGN_IN_ACTIVITY_DAYS * 86_400_000);
  const sessions = await systemDb.$executeRaw`
    DELETE FROM user_sessions WHERE id IN (SELECT id FROM user_sessions WHERE ended_at < ${ended} OR expires_at < ${ended} LIMIT ${batch})`;
  const events = await systemDb.$executeRaw`
    DELETE FROM auth_events WHERE id IN (
      SELECT id FROM auth_events WHERE type IN (${SIGN_IN_EVENT}, ${SIGN_IN_FAILED_EVENT}) AND created_at < ${activity} LIMIT ${batch})`;
  return { sessions, events };
}

/**
 * Team & Access retention (core's pruneTeamRecords) once a day, on whichever tick first gets the
 * day's lease: it scans the audit log, which no tick needs to do more often. A failed run gives the
 * lease back, so the next tick tries again.
 */
const TEAM_RETENTION_LEASE_MS = 23 * 3_600_000;
export async function pruneTeamDaily(deps: Pick<WorkerDeps, "coord">) {
  if (!(await deps.coord.acquire("sweep:team-retention", TEAM_RETENTION_LEASE_MS))) return null;
  try {
    return await pruneTeamRecords();
  } catch (err) {
    await deps.coord.release("sweep:team-retention").catch(() => {});
    throw err;
  }
}

/** Ad sync records past their keeping (core's pruneAdSyncRuns) once a day, like the team retention above. */
export async function pruneAdSyncRunsDaily(deps: Pick<WorkerDeps, "coord">) {
  if (!(await deps.coord.acquire("sweep:ad-sync-runs", TEAM_RETENTION_LEASE_MS))) return null;
  try {
    return await pruneAdSyncRuns();
  } catch (err) {
    await deps.coord.release("sweep:ad-sync-runs").catch(() => {});
    throw err;
  }
}

/** One cron tick. Its sweeps work across every store, so `systemDb` sees every workspace (the `sweep` reason). */
export async function runScheduled(cron: string, deps: WorkerDeps) {
  return crossTenant("sweep", () => runSweeps(cron, deps));
}

async function runSweeps(cron: string, deps: WorkerDeps) {
  if (cron === CRON.reconcile) return { reconciled: await scheduleReconcile(deps) };
  // Shares the */15 trigger rather than adding a schedule: both are cheap sweeps, and a stale
  // job only needs noticing within the window it has already been stuck for.
  if (cron === CRON.refreshTokens) {
    // Each sweep fails on its own: one that throws is logged and the rest still run this tick.
    const refreshed = await refreshExpiringTokens(deps).catch((err: unknown) => {
      logger.error({ err }, "token refresh sweep failed; the next tick tries again");
      return null;
    });
    const staleJobsFailed = await failStaleJobs(deps).catch((err: unknown) => {
      logger.error({ err }, "stale job sweep failed; the next tick tries again");
      return null;
    });
    // The reconcile rides on every tick too: run once at 03:15, a database that was unreachable
    // then (the PC asleep or offline, as it often is at that hour) skipped the day's safety net
    // with nothing to catch up, and in production it went four days without once getting through.
    // Per-store leases make this a no-op for stores already reconciled (see scheduleReconcile).
    // Last and on its own, so its failure holds up neither token refresh nor the reaper; the next
    // tick takes over.
    const reconciled = await scheduleReconcile(deps).catch((err: unknown) => {
      logger.error({ err }, "reconcile failed; the next tick picks up the stores it did not reach");
      return null;
    });
    // Orders whose sales records were never read (see seedSalesRereads); daily per store.
    const salesRereads = await seedSalesRereads(deps).catch((err: unknown) => {
      logger.error({ err }, "sales re-read sweep failed; the next tick tries again");
      return null;
    });
    // Ad accounts on their own leases, after everything the store itself depends on.
    const adsSynced = await scheduleAdsSync(deps).catch((err: unknown) => {
      logger.error({ err }, "ad sync scheduling failed; the next tick tries again");
      return null;
    });
    // Ad accounts that need someone (access ended or ending, the account gone, syncs that keep failing).
    const adAlerts = await sweepAdConnectionAlerts(deps).catch((err: unknown) => {
      logger.error({ err }, "ad alert sweep failed; the next tick tries again");
      return null;
    });
    // Sign-ins connected with no ad account yet: asked again, and their accounts connected once listed.
    const adLogins = await checkWaitingAdLogins(deps).catch((err: unknown) => {
      logger.error({ err }, "waiting ad login check failed; the next tick tries again");
      return null;
    });
    // WhatsApp Automation: due messages, webhook retries, campaigns, health checks, retention. On its own leases.
    const whatsapp = await sweepWhatsapp(deps).catch((err: unknown) => {
      logger.error({ err }, "whatsapp sweep failed; the next tick tries again");
      return null;
    });
    // Staff: shifts left open past the organization's limit ("forgot to clock out?").
    const staffOpenShifts = await flagStaleSessions(deps.mailer, deps.fetchImpl).catch((err: unknown) => {
      logger.error({ err }, "open-shift sweep failed; the next tick tries again");
      return null;
    });
    const pixelDedupePruned = await prunePixelDedupe().catch((err: unknown) => {
      logger.error({ err }, "pixel dedupe prune failed; the next tick tries again");
      return null;
    });
    const signInsPruned = await pruneSignIns().catch((err: unknown) => {
      logger.error({ err }, "sign-in records prune failed; the next tick tries again");
      return null;
    });
    const teamPruned = await pruneTeamDaily(deps).catch((err: unknown) => {
      logger.error({ err }, "team retention sweep failed; the next tick tries again");
      return null;
    });
    const checksPruned = await pruneReconciliations().catch((err: unknown) => {
      logger.error({ err }, "pruning old checks against Shopify failed; the next tick tries again");
      return null;
    });
    // What the stores' marketing apps report to Shopify (their ad spend): on its own leases.
    const shopifyMarketing = await scheduleShopifyMarketing(deps).catch((err: unknown) => {
      logger.error({ err }, "shopify marketing scheduling failed; the next tick tries again");
      return null;
    });
    const shopifyReportsPruned = await pruneShopifyReports().catch((err: unknown) => {
      logger.error({ err }, "shopify reports prune failed; the next tick tries again");
      return null;
    });
    // Inventory: the scheduled checks against Shopify, the day's stock records, stock alerts.
    const inventory = await sweepInventory(deps).catch((err: unknown) => {
      logger.error({ err }, "inventory sweep failed; the next tick tries again");
      return null;
    });
    const inventoryPruned = await pruneInventory().catch((err: unknown) => {
      logger.error({ err }, "inventory prune failed; the next tick tries again");
      return null;
    });
    const adSyncRunsPruned = await pruneAdSyncRunsDaily(deps).catch((err: unknown) => {
      logger.error({ err }, "ad sync records prune failed; the next tick tries again");
      return null;
    });
    // Profit & Loss: each recurring cost's payments that fell due, recorded once (a retry records none twice).
    const expensePayments = await recordDuePaymentsEverywhere().catch((err: unknown) => {
      logger.error({ err }, "recurring cost payments sweep failed; the next tick tries again");
      return null;
    });
    return { refreshed, staleJobsFailed, reconciled, salesRereads, adsSynced, adAlerts, adLogins, whatsapp, staffOpenShifts, pixelDedupePruned, signInsPruned, teamPruned, checksPruned, shopifyMarketing, shopifyReportsPruned, inventory, inventoryPruned, adSyncRunsPruned, expensePayments };
  }
  logger.warn({ cron }, "unknown cron trigger");
  return {};
}
