# Encryption and data-protection audit, 2026-12-06

An audit of bizinsights against an "enterprise-grade encryption" brief, on production as it runs
since 2026-11-13: the iKorex server, Docker Compose, PostgreSQL, Cloudflare in front. The fixes
are in PR #476. Nothing here claims more than was read in the code or run in a test. What only the
server can answer is taken from [SERVER_CAPACITY_REPORT.md](../ikorex-migration/SERVER_CAPACITY_REPORT.md),
the read-only inspection of 2026-11-08 and 2026-11-12. That inspection is not repeated here.

Note: [docs/security.md](../security.md) still describes the AWS setup (Cognito, WAF, Secrets
Manager). Its application-level rows are still accurate; the infrastructure rows are history.

## What was already in place (checked, not changed)

| Brief item | State | Where |
| --- | --- | --- |
| AES-256-GCM for sensitive fields | Yes: 96-bit random nonce, full 16-byte tag required, a versioned keyring (`v<n>.<iv>.<tag>.<data>`), and each value bound to its row by AAD (store id, provider, sub…), so a value copied to another row doesn't open | `packages/shared/src/crypto.ts` |
| What is field-encrypted | Shopify access/refresh tokens, Meta/Google/AdSense tokens (connections and waiting logins), WhatsApp customer numbers, names, message texts and webhook bodies, the stock alerts' WhatsApp numbers, invitation links, two-step verification secrets, session refresh-token cookies | the `reencrypt*` functions listed in `packages/core/src/keyRotation.ts` |
| Passwords | argon2id (19 MiB, t=2, p=1, OWASP minimum), PHC strings, rehash when settings rise, constant-time compare, timing-equal "no such account" | `apps/api/src/passwords.ts` |
| Tokens we issue | API keys, invitation and refresh tokens are 240–256-bit random and stored as SHA-256 only; sign-in codes as HMAC with a pepper | `apps/api/src/localAuth.ts`, `routes/workspaces.ts` |
| Key rotation | Versioned keys: the first encrypts, all decrypt; `reencryptAllTokens` re-seals every part, fails loudly on a row it can't open | `packages/core/src/keyRotation.ts` |
| Customer PII minimisation | No customer names, emails or addresses stored; customer ids kept as a keyed HMAC; contact details fetched live, `no-store` | `persist.ts`, `routes/contacts.ts` |
| Tenant isolation | Membership check, workspace filter on every query, PostgreSQL RLS on every tenant table for `app_rls`; `app_system` has no BYPASSRLS and names its scope | `packages/db`, `docs/system-database-role.md` |
| Backups | pgBackRest, every backup and WAL segment encrypted (`aes-256-cbc`, the cipher pgBackRest offers), passphrase also in the owner's password manager, weekly restore test | `infra/ikorex/postgres/pgbackrest.conf` |
| Transport | Browser → Cloudflare over HTTPS (HSTS); Cloudflare → server through the outbound-only tunnel; no published ports on the server | `infra/ikorex/docker-compose.yml` |
| Logs | Credential fields redacted at any depth; tokens, JWTs, OAuth parameters and email addresses scrubbed from messages | `packages/core/src/logger.ts` |
| Webhooks, CSRF, CORS, rate limits | HMAC on raw bodies (constant-time), Origin checks, no CORS except the pixel, per-IP and per-route limits | `docs/security.md` |
| Uploaded files | None: the app takes no file uploads (CSV is export-only, generated per request) | `apps/api/src/routes/*` |

## Fixed in PR #476

| # | Finding | Severity | Fix | Test |
| --- | --- | --- | --- | --- |
| 1 | The two-step verification secrets (`auth_accounts.totp_secret`, `totp_pending`) are sealed with `TOKEN_ENCRYPTION_KEYS`, but key rotation never re-sealed them. Following the runbook, removing the old key would have locked every account that uses two-step verification out of sign-in | High (availability of sign-in) | Sealing moved to `packages/core/src/authSecrets.ts` (same AAD, so existing values open unchanged) and added as a part of `reencryptAllTokens`; the rewrite applies only if the row is unchanged since it was read | `apps/worker/test/keyRotation.test.ts` |
| 2 | On the iKorex server there was no way to run the re-encryption: `ops:reencrypt` is a vitest script for a development checkout | Medium (rotation impossible in practice) | `docker compose --profile admin run --rm admin reencrypt` | `apps/aws` typecheck and tests |
| 3 | `parseKeyring` accepted one key version twice; the later key silently replaced the earlier, and everything sealed with it would stop opening | Low | Refused at start | `packages/shared/test/shared.test.ts` |
| 4 | The runbook's rotation steps described AWS (Secrets Manager, Lambda) | Low | Server steps in [RUNBOOK.md](../RUNBOOK.md#rotate-the-token-encryption-key), with an `auth_accounts` check and a note to keep the old key until a newer backup exists | — |

New tests also prove what the brief asked to verify: one flipped ciphertext bit is refused, an
unknown key version is refused, and nonces don't repeat (200 encryptions of one plaintext).

## Not done, and why

| Brief item | Decision |
| --- | --- |
| Envelope encryption with a KMS-held KEK | Not implemented. The keys are in `env/app.env` (mode 600) on the same server as the database and its only backups. A KEK kept on that same server would add a layer without adding separation, which is the "placeholder security" the brief rules out. Real separation needs a key service off the server, such as a cloud KMS, which goes against the move off AWS. That is the owner's call. |
| Encrypting financial data (orders, sales, expenses, profit, inventory) | Not field-encrypted, by design. The dashboards aggregate it in SQL (sums, groupings, date ranges), and encrypting it would remove that. It is protected by RLS, the database roles and the network (no public port). The server disk isn't encrypted (below), so a copy of the disk would expose this data. |
| Argon2id / TLS 1.3 | Argon2id: in place. TLS: Cloudflare terminates it; its minimum TLS version setting was not checked here (Cloudflare dashboard → SSL/TLS → Edge Certificates). |
| Penetration test, load and performance tests, dependency scan | Not run in this audit. CI runs `pnpm audit --audit-level high` on every PR. The encryption changes don't touch any request path. |

## Remaining risks (owner's or the server administrator's call)

1. **The server disk isn't encrypted** (inspection O4: no `crypto_LUKS`). A copy of the disk would
   hold the database, its plaintext columns and `env/app.env`, which has the keys for the encrypted
   columns. The backups are encrypted, but their passphrase is also on the server.
2. **Keys, database and backups are on one host.** If the `deployer` account is compromised, all of
   them are exposed. `deployer` is the only member of the `docker` group (O1), and it also runs
   other programs (O2). A separate Linux user with rootless Docker is with the administrator.
3. **SSH root login and the firewall** (O5) need `sudo` to confirm. Asked of the administrator.
4. Image tags are not all pinned by digest (O7).

## Key rotation and recovery

- **Token encryption key**: [RUNBOOK.md, "Rotate the token encryption key"](../RUNBOOK.md#rotate-the-token-encryption-key):
  add the new key first, restart `web` and `worker`, then `admin reencrypt` until it prints 0, run
  the SQL checks, and only then remove the old key. Keep the old key offline until a backup taken
  after the rotation exists, because restoring an older backup needs it.
- **OTP pepper / customer hash key**: RUNBOOK.md, "Rotate the OTP pepper" (order matters: STOP
  opt-outs).
- **Lost `TOKEN_ENCRYPTION_KEYS`**: every encrypted column becomes unreadable. Stores, ad accounts
  and WhatsApp need reconnecting, and two-step verification has to be set up again. Unencrypted
  data, such as orders and figures, is not affected. Keep a copy of `env/app.env`'s keys in the
  owner's password manager, as the backup passphrase already is.
- **Database restore**: [PRODUCTION_DEPLOYMENT_GUIDE.md](../ikorex-migration/PRODUCTION_DEPLOYMENT_GUIDE.md), "Backups".
