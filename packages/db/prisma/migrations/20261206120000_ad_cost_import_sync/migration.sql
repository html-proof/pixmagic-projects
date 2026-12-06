-- Advertising cost imports kept in step with the latest upload (@app/shared/adCostImport, core
-- adCostImports.ts "Reconciling"): a file uploaded again with changed amounts updates the records it
-- shares with earlier imports instead of leaving them out. Expand-only: new columns with defaults,
-- which the code live before this release never reads.

-- AlterTable
ALTER TABLE "ad_cost_imports" ADD COLUMN     "replace_missing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rows_removed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rows_updated" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ad_cost_records" ADD COLUMN     "history" JSONB NOT NULL DEFAULT '[]';
