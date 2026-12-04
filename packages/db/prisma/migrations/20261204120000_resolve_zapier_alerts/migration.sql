-- Zapier was removed from the app on 2026-12-04. An alert it raised ("Some events didn't reach
-- Zapier") that is still open would stay in the bell with no page left to fix it on: it is marked
-- resolved here. No table changes: the zapier_* tables are left as they are for this release (nothing
-- reads or writes them any more) and are dropped by a later migration, once this release is the one
-- running (the release before it writes to them on every alert and audit row).
UPDATE "alerts"
SET "resolved_at" = now() AT TIME ZONE 'utc'
WHERE "resolved_at" IS NULL AND "code" = 'zapier_delivery_failed';
