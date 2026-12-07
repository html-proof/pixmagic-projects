/**
 * Tracked links (docs/whatsapp.md, "Tracked links"): with the store's "Track link clicks" on, a cart
 * reminder's {{checkout_url}} and a campaign's {{campaign_link}} become bizinsights' own address,
 * `API_URL/l/<token>`, one per message. Opening it counts a click (a person's: link previews and
 * crawlers are forwarded uncounted) and forwards to where the store's link led, so a purchase can be
 * credited to the message with more than "it came after" (attribution.ts).
 *
 * The token is 128 random bits, kept only as its SHA-256; the target is encrypted and was checked
 * when the link was made: Shopify's own checkout link (https), or a page of the store on its
 * myshopify.com address (storeLinkTarget). A link never forwards anywhere else, and stops working
 * after WA_LINK_DAYS (then it says so rather than forwarding to a stale checkout).
 */
import { randomBytes } from "node:crypto";
import { systemDb } from "@app/db";
import { isLinkPreviewAgent, sha256Hex, WA_LINK_DAYS } from "@app/shared";
import { env } from "../env.js";
import { logger } from "../logger.js";
import { waDecrypt, waEncrypt } from "./common.js";

export type LinkKind = "checkout" | "campaign";

/** A link made for a message that isn't stored yet: its address goes in the text, the row is linked to the message after. */
export interface PendingLink {
  url: string;
  tokenHash: string;
}

const tokenHashOf = (token: string) => sha256Hex(`wapp-link:${token}`);

/** Only https targets are ever kept: Shopify's checkout links and the store's own pages are. */
function safeTarget(target: string): string | null {
  try {
    const u = new URL(target);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Makes a tracked link for `target` (null: the target isn't a link bizinsights forwards to). */
export async function createLink(store: { id: string; workspaceId: string }, input: { kind: LinkKind; target: string; subjectKey?: string | null; now?: Date }): Promise<PendingLink | null> {
  const target = safeTarget(input.target);
  if (!target) return null;
  const token = randomBytes(16).toString("base64url");
  const tokenHash = tokenHashOf(token);
  const now = input.now ?? new Date();
  await systemDb.wappLink.create({
    data: {
      tokenHash,
      workspaceId: store.workspaceId,
      storeId: store.id,
      kind: input.kind,
      subjectKey: input.subjectKey ?? null,
      targetEnc: waEncrypt(store.id, "link", target),
      expiresAt: new Date(now.getTime() + WA_LINK_DAYS * 86_400_000),
    },
  });
  return { url: `${env().API_URL.replace(/\/$/, "")}/l/${token}`, tokenHash };
}

/** Ties a link to the message it went in; a link whose message wasn't made (it existed already) goes. */
export async function settleLink(link: PendingLink | null, messageId: string | null): Promise<void> {
  if (!link) return;
  if (messageId) await systemDb.wappLink.update({ where: { tokenHash: link.tokenHash }, data: { messageId } });
  else await systemDb.wappLink.delete({ where: { tokenHash: link.tokenHash } }).catch(() => {});
}

export type LinkOpen = { kind: "forward"; target: string; counted: boolean } | { kind: "expired" } | { kind: "unknown" };

/**
 * Someone opened a tracked link: where to send them, and whether it counted as a click. A person's
 * first click on a cart reminder's link is also the cart's (wapp_carts.link_clicked_at).
 */
export async function openLink(token: string, request: { userAgent: string | null; method: string; now?: Date }): Promise<LinkOpen> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return { kind: "unknown" };
  const now = request.now ?? new Date();
  const link = await systemDb.wappLink.findUnique({ where: { tokenHash: tokenHashOf(token) } });
  if (!link) return { kind: "unknown" };
  if (link.expiresAt <= now) return { kind: "expired" };
  let target: string;
  try {
    target = waDecrypt(link.storeId, "link", link.targetEnc);
  } catch {
    logger.warn({ storeId: link.storeId }, "whatsapp link target unreadable");
    return { kind: "unknown" };
  }
  const counted = request.method === "GET" && !isLinkPreviewAgent(request.userAgent);
  if (counted) {
    await systemDb.wappLink.update({ where: { tokenHash: link.tokenHash }, data: { clicks: { increment: 1 }, lastClickedAt: now, ...(link.firstClickedAt ? {} : { firstClickedAt: now }) } });
    if (link.kind === "checkout" && link.subjectKey) {
      await systemDb.wappCart.updateMany({ where: { storeId: link.storeId, subjectKey: link.subjectKey, linkClickedAt: null }, data: { linkClickedAt: now } });
    }
  }
  return { kind: "forward", target, counted };
}
