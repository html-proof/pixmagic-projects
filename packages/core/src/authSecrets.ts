import { systemDb } from "@app/db";
import { decrypt, encrypt, keyVersionOf } from "@app/shared";
import { keyring } from "./tokens.js";

/**
 * The app's own sign-in keeps each account's authenticator-app secret (two-step verification) in
 * auth_accounts, AES-256-GCM under TOKEN_ENCRYPTION_KEYS and bound to the account's sub, so a
 * secret copied onto another account's row doesn't open. Sealing lives here, next to the other
 * encrypted columns, so key rotation (keyRotation.ts) can re-seal them: before it did, removing the
 * old key left every account with two-step verification unable to sign in.
 */
const aad = (sub: string) => `totp-secret-v1:${sub}`;

export const sealTotpSecret = (sub: string, secret: string) => encrypt(secret, keyring(), aad(sub));
export const openTotpSecret = (sub: string, sealed: string) => decrypt(sealed, keyring(), aad(sub));

/** Key rotation: the authenticator secrets (set up, and waiting for their first code) under the active key. Returns the rows rewritten. */
export async function reencryptAuthSecrets(): Promise<number> {
  const ring = keyring();
  const rows = await systemDb.authAccount.findMany({
    where: { OR: [{ totpSecret: { not: null } }, { totpPending: { not: null } }] },
    select: { sub: true, totpSecret: true, totpPending: true },
  });
  const again = (sub: string, v: string | null) => (v && keyVersionOf(v) !== ring.active ? encrypt(decrypt(v, ring, aad(sub)), ring, aad(sub)) : undefined);
  let n = 0;
  for (const r of rows) {
    const totpSecret = again(r.sub, r.totpSecret);
    const totpPending = again(r.sub, r.totpPending);
    if (totpSecret === undefined && totpPending === undefined) continue;
    // Only if the row still holds what was read: a secret set up or removed meanwhile stays as it is.
    const w = await systemDb.authAccount.updateMany({
      where: { sub: r.sub, totpSecret: r.totpSecret, totpPending: r.totpPending },
      data: { ...(totpSecret !== undefined && { totpSecret }), ...(totpPending !== undefined && { totpPending }) },
    });
    n += w.count;
  }
  return n;
}
