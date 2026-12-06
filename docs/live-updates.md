# Live updates

Every signed-in page updates by itself when its data changes on the server: a cost added in
another tab, an order Shopify sent, a stock level, an ad account's new figures, a teammate's
change. No page is reloaded and nothing the person is doing is lost: the page keeps its URL,
dates, filters, scroll position and open dialogs, and only what came back different redraws.

## How it works

```
a change ──► publish()  (packages/core changes.ts)
              ├─ on the server: Postgres NOTIFY on channel bizinsights_changes (apps/aws pgChanges.ts)
              └─ local server and tests: in memory (memoryChanges)
                         │
the web process: one LISTEN connection, opened when the first page subscribes
                         │  fan-out per workspace, gathered over 400 ms into one message
                         ▼
GET /api/workspaces/:ws/live   (apps/api routes/live.ts, Server-Sent Events)
                         │  "change" {stores, workspace, topics}: ids and kinds only, never data
                         ▼
the tab: one EventSource per workspace (apps/web lib/live.ts), shared by everything on the page
                         │
useApi / useLiveApi (hooks/useApi.ts): each answer of that workspace and store asks again,
quietly, and replaces what's shown only when the answer is different
```

One technology end to end (SSE), on what the server already has (PostgreSQL): no WebSocket
server, no Redis, no new container. SSE is server-to-browser only, which is all this needs:
changes go to the server through the ordinary API.

### What is announced

| Where | When | Kind |
| --- | --- | --- |
| Any `POST/PUT/PATCH/DELETE` under `/workspaces/:ws` (middleware in `apps/api/src/app.ts`) | after it succeeded (status < 400), so its writes have committed | from its path (`changeOfRequest` in routes/live.ts): costs, ads, inventory, products, sales, customers, staff, team, settings, store |
| A Shopify webhook processed (`apps/worker handlers/webhooks.ts`) | once applied | orders, products, inventory, customers, store |
| The aggregate job (`runAggregate`) | only when a day's totals really changed: `recomputeDays` skips (and doesn't count) days that came out the same | sales |
| A sync job that finished (`announceJob` in apps/worker index.ts): products, inventory, a full or 2-day orders pull, ad accounts, Shopify reports, the check against Shopify, a sync that gave up | at the end, not per page | by job kind |

The 2-second pull of recent orders while the dashboard is open (`AUTO_REFRESH.liveEverySec`) is
deliberately not announced by itself: it re-reads orders that mostly haven't changed. What it
did change reaches the pages through the aggregate, which announces only real changes.

### In the browser

- **One stream per tab and workspace**, however many things on the page listen. Closed while
  the tab has been hidden for a minute, opened again (with a full re-check) when it is shown.
- **What asks again**: every `useApi(path)` and `useLiveApi(path)` whose path is under
  `/workspaces/:ws`, when a change is of its store or of the whole workspace. Paths outside a
  workspace (`/me`, `/auth/*`) are not live. `useApi(path, { live: false })` opts a call out.
- **Quiet**: no loading state, no error toast for a failed re-check, and the data is replaced
  only when its JSON differs, so nothing redraws or jumps for a change that didn't touch it.
- **Bursts are one refresh**: the server gathers 400 ms, each answer waits 250 ms (plus a little
  random spread so many tabs don't ask at the same instant), never runs two refreshes at once, and
  leaves at least 3 s between two refreshes of one answer (`MIN_REFRESH_GAP_MS`): a busy store's
  stream of changes must not take a few tabs of one office past the API's per-address limit.
- **Never over an edit**: a refresh waits while this tab is saving something (`writesInFlight`
  in lib/apiClient.ts) and while the cursor is in a field of a form or dialog.
- **Optimistic edits** stay as each page already does them (`setData`, then the server's answer);
  the change event then confirms them with the server's data. Money and irreversible actions are
  shown only once the server has answered, as before.

### Connection and recovery

- The browser reconnects with backoff (2 s, 5 s, 10 s, 30 s, then every minute), at once when
  the network comes back. After any reconnect, every answer on the page is checked again:
  changes made meanwhile were never heard. The same happens when the server's listening
  connection to Postgres comes back after a drop.
- A stream ends after 5 minutes and the browser opens a new one, which passes the sign-in and
  permission checks again: a session that ended, or access taken away, stops it then.
- While there is no stream (reconnecting, or the server has none: `event: unavailable`),
  everything on the page is re-checked every minute instead.
- **"Reconnecting…" / "You're offline"**: a small notice at the bottom of every signed-in page
  (`components/LiveIndicator.tsx`) after 8 seconds without a stream, or at once when the browser
  is offline: figures may be out of date, and say so. The dashboard keeps its own live pill.
- A heartbeat comment every 25 s keeps Cloudflare (100 s idle limit) from closing an idle stream.
- When the web process stops (a deploy), it ends every stream first; the pages reconnect to the
  new release by themselves.

### Security

- `GET /workspaces/:ws/live` is a workspace route like any other: signed in, a member
  (`dashboard:read`), the row scope of its workspace. Nobody else gets in (401/404;
  apps/api/test/routeAccess.test.ts lists it among every member's routes).
- It carries no data at all: a workspace id, store ids and kinds of change. Every figure is
  read back through the ordinary routes with the reader's own permissions, so a member never
  learns through it anything they couldn't already read.
- A workspace's stream hears only its workspace. What arrives on the channel is checked
  (`decodeChange`: ids of a fixed shape, a known kind) before it is passed on.
- Nothing outside the server can publish: NOTIFY needs a database login.
- Limits: 600 streams per web process, 12 per person; past them a page polls every minute.

### What is not live

- **Shopify** is as live as Shopify tells us: webhooks within seconds when they arrive, the
  2-second pull while a dashboard is open, the 5-minute and nightly pulls otherwise.
- **Ad platforms** (Meta, Google Ads, AdSense) only report periodically; their figures change
  when bizinsights' ad sync reads them, and the pages show when that was.
- **The pixel's visits** (Shopping Funnel) are not announced one by one; the funnel page shows
  them when it is next loaded or another change of the store arrives.
- **Scheduled sweeps** (recurring costs' payments, token refreshes) don't announce; the pages
  pick them up on the next change or re-check.
- **Account-level pages** (`/me`, sign-in, the workspace list) are not live.

## Tests

- packages/core/test/changes.test.ts: the channel's format, coalescing, per-workspace delivery.
- apps/aws/test/pgChanges.test.ts: NOTIFY/LISTEN, reconnecting and the full re-check after a drop.
- apps/api/test/live.test.ts: the stream end to end (a cost added reaches another page; no data
  on the wire; other workspaces hear nothing; strangers refused).
- apps/worker/test/live.test.ts: aggregates announce only real changes; the 2-second pull doesn't.
- apps/web/test/live.test.mjs: which answers a change concerns.
