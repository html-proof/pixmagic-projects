-- Zapier was removed from the app on 2026-12-04 (20261204120000_resolve_zapier_alerts shipped with
-- that release). Since then nothing reads or writes its tables. The owner asked for Zapier to be
-- removed completely: they go here, with what they hold (the stores' Zapier connections and their
-- token hashes, the Zaps' triggers, and the outbox of events and deliveries).
--
-- Ships only after the release that removed the code is the one running: the release before it
-- writes to these tables on every alert and audit row, and would fail on a missing table.
--
-- One statement, so the foreign keys between these tables need no order, and no CASCADE: if
-- anything else still depended on one of them, this fails instead of taking that with it.
DROP TABLE
  "zapier_deliveries",
  "zapier_events",
  "zapier_hooks",
  "zapier_tokens",
  "zapier_grants";
