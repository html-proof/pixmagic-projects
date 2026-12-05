-- Advertising costs imported from CSV files (Profit & Loss → Expenses → Import advertising costs,
-- @app/shared/adCostImport). Expand-only: two new tenant tables, which the code live before this
-- release never reads.
--
-- ad_cost_imports: each file imported (kept, as "rolled_back", once its records are taken out).
-- ad_cost_records: each row of a file, one per store and fingerprint, so the same spend is never
-- imported twice.

-- CreateTable
CREATE TABLE "ad_cost_imports" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_hash" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'imported',
    "rows_total" INTEGER NOT NULL,
    "rows_imported" INTEGER NOT NULL,
    "rows_skipped" INTEGER NOT NULL,
    "rows_invalid" INTEGER NOT NULL,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "first_day" TEXT,
    "last_day" TEXT,
    "mapping" JSONB NOT NULL,
    "date_format" TEXT,
    "rates" JSONB NOT NULL DEFAULT '{}',
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rolled_back_at" TIMESTAMP(3),
    "rolled_back_by_user_id" TEXT,

    CONSTRAINT "ad_cost_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_cost_records" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "import_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "end_day" TEXT,
    "account" TEXT,
    "campaign_id" TEXT,
    "campaign_name" TEXT NOT NULL,
    "ad_set" TEXT,
    "ad" TEXT,
    "spend" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "revenue" DECIMAL(18,2),
    "impressions" INTEGER,
    "clicks" INTEGER,
    "fingerprint" TEXT NOT NULL,
    "line" INTEGER NOT NULL,
    "edited_by_user_id" TEXT,
    "edited_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_cost_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ad_cost_imports_workspace_id_idx" ON "ad_cost_imports"("workspace_id");

-- CreateIndex
CREATE INDEX "ad_cost_imports_store_id_created_at_idx" ON "ad_cost_imports"("store_id", "created_at");

-- CreateIndex
CREATE INDEX "ad_cost_records_workspace_id_idx" ON "ad_cost_records"("workspace_id");

-- CreateIndex
CREATE INDEX "ad_cost_records_store_id_platform_day_idx" ON "ad_cost_records"("store_id", "platform", "day");

-- CreateIndex
CREATE INDEX "ad_cost_records_import_id_idx" ON "ad_cost_records"("import_id");

-- CreateIndex
CREATE UNIQUE INDEX "ad_cost_records_store_id_fingerprint_key" ON "ad_cost_records"("store_id", "fingerprint");

-- AddForeignKey
ALTER TABLE "ad_cost_imports" ADD CONSTRAINT "ad_cost_imports_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_cost_records" ADD CONSTRAINT "ad_cost_records_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "ad_cost_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_cost_records" ADD CONSTRAINT "ad_cost_records_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row level security, as for every tenant table (see 20261002070200_rls).
ALTER TABLE "ad_cost_imports" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ad_cost_imports" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
ALTER TABLE "ad_cost_records" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ad_cost_records" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
