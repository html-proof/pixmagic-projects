/**
 * Which of a store's customers' numbers are on WhatsApp (docs/whatsapp.md, "Numbers on WhatsApp").
 * Most answers come by themselves: a customer who writes, a message WhatsApp delivered, a send it
 * refused because the number isn't on WhatsApp. The merchant can also ask, for numbers not checked
 * yet, through a linked phone (Evolution's number check). Meta's Cloud API has no such check.
 *
 * Only numbers the store already holds are checked, never numbers made up or found elsewhere; a few
 * at a time and a capped number a day, since bulk look-ups are what WhatsApp bans linked phones for.
 */
import { systemDb, type Store } from "@app/db";
import { WA_NUMBER_CHECK_BATCH, WA_NUMBER_CHECK_DAILY } from "@app/shared";
import { audit } from "../notify.js";
import { liveConnection, waDecrypt, WhatsappError, type WaDeps } from "./common.js";
import { clientFor, instanceToken, providerProblem } from "./connection.js";

export interface NumberCheckResult {
  checked: number;
  onWhatsapp: number;
  notOnWhatsapp: number;
  /** Numbers still not checked after this one. */
  left: number;
  /** How many more numbers can be checked in the next 24 hours. */
  allowance: number;
}

const DAY_MS = 86_400_000;
const digitsOf = (s: string | null | undefined) => (s ?? "").split("@")[0]!.replace(/\D/g, "");

/** Numbers bizinsights hasn't heard about from WhatsApp yet and hasn't asked about. */
const uncheckedWhere = (storeId: string) => ({ storeId, onWhatsappAt: null, notOnWhatsappAt: null, whatsappCheckedAt: null });

/** How many of the store's numbers can still be checked in the next 24 hours. */
export async function numberCheckAllowance(storeId: string, now = new Date()): Promise<number> {
  const used = await systemDb.wappContact.count({ where: { storeId, whatsappCheckedAt: { gte: new Date(now.getTime() - DAY_MS) } } });
  return Math.max(0, WA_NUMBER_CHECK_DAILY - used);
}

/** Asks WhatsApp, through the linked phone, about up to WA_NUMBER_CHECK_BATCH numbers not checked yet. */
export async function checkCustomerNumbers(deps: Pick<WaDeps, "fetchImpl">, store: Pick<Store, "id" | "workspaceId">, actor: { userId: string; ip?: string }): Promise<NumberCheckResult> {
  const conn = await liveConnection(store.id);
  if (!conn || conn.status !== "connected") throw new WhatsappError("Connect WhatsApp first: numbers are checked through your connected WhatsApp.", 409, "not_connected");
  if (conn.provider !== "qr") {
    throw new WhatsappError("Meta's Cloud API can't check a number before it is messaged. A number shows as on WhatsApp once the customer writes to you or a message to them is delivered.", 409, "check_unavailable");
  }
  const now = new Date();
  const allowance = await numberCheckAllowance(store.id, now);
  if (allowance === 0) {
    throw new WhatsappError(`${WA_NUMBER_CHECK_DAILY} numbers were checked in the last 24 hours, the most bizinsights checks in a day to keep your WhatsApp safe. Try again tomorrow.`, 429, "check_limit");
  }
  const rows = await systemDb.wappContact.findMany({ where: uncheckedWhere(store.id), orderBy: { createdAt: "desc" }, take: Math.min(WA_NUMBER_CHECK_BATCH, allowance), select: { id: true, phoneEnc: true } });
  if (!rows.length) return { checked: 0, onWhatsapp: 0, notOnWhatsapp: 0, left: 0, allowance };

  const numbers = rows.map((r) => ({ id: r.id, digits: waDecrypt(store.id, "phone", r.phoneEnc).replace(/\D/g, "") }));
  let answers;
  try {
    answers = await clientFor(conn, deps).checkNumbers(conn.instanceName!, instanceToken(conn), numbers.map((n) => n.digits));
  } catch (e) {
    throw providerProblem(e);
  }
  const exists = new Map<string, boolean>();
  for (const a of answers) {
    const d = digitsOf(a.number) || digitsOf(a.jid);
    if (d) exists.set(d, a.exists);
  }
  const on = numbers.filter((n) => exists.get(n.digits) === true).map((n) => n.id);
  const off = numbers.filter((n) => exists.get(n.digits) === false).map((n) => n.id);
  await systemDb.$transaction([
    systemDb.wappContact.updateMany({ where: { storeId: store.id, id: { in: on } }, data: { onWhatsappAt: now, notOnWhatsappAt: null } }),
    systemDb.wappContact.updateMany({ where: { storeId: store.id, id: { in: off } }, data: { notOnWhatsappAt: now, onWhatsappAt: null } }),
    // Every number asked about counts against the day's checks, answered or not, and isn't asked again.
    systemDb.wappContact.updateMany({ where: { storeId: store.id, id: { in: numbers.map((n) => n.id) } }, data: { whatsappCheckedAt: now } }),
  ]);
  await audit({ workspaceId: store.workspaceId, actorUserId: actor.userId, action: "whatsapp.numbers_checked", targetType: "store", targetId: store.id, ip: actor.ip, metadata: { checked: numbers.length, onWhatsapp: on.length, notOnWhatsapp: off.length } });
  const left = await systemDb.wappContact.count({ where: uncheckedWhere(store.id) });
  return { checked: numbers.length, onWhatsapp: on.length, notOnWhatsapp: off.length, left, allowance: Math.max(0, allowance - numbers.length) };
}
