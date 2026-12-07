-- WhatsApp marketing (docs/whatsapp.md, "Marketing"): what a template is for, tracked links, a
-- contact's order key (segments by what they bought), campaigns' objective, occasion, discount
-- code, link, cost and pause; and five new tables: saved segments, the store's own calendar
-- events, tracked links, the checkouts cart reminders know about, and orders credited to WhatsApp.
-- Additive: nothing existing changes meaning, and every new column is nullable or has a default.

-- AlterTable
ALTER TABLE "wapp_templates" ADD COLUMN "purpose" TEXT;

-- AlterTable
ALTER TABLE "wapp_settings" ADD COLUMN "track_links" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "wapp_contacts" ADD COLUMN "customer_key" TEXT;

-- AlterTable
ALTER TABLE "wapp_campaigns" ADD COLUMN "objective" TEXT NOT NULL DEFAULT 'sales',
ADD COLUMN "occasion" TEXT,
ADD COLUMN "discount_code" TEXT,
ADD COLUMN "link_url" TEXT,
ADD COLUMN "cost" DECIMAL(18,2),
ADD COLUMN "paused_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "wapp_segments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "audience" JSONB NOT NULL,
    "created_by_user_id" TEXT,
    "updated_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wapp_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wapp_occasions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "yearly" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wapp_occasions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wapp_links" (
    "token_hash" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "message_id" TEXT,
    "kind" TEXT NOT NULL,
    "subject_key" TEXT,
    "target_enc" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "first_clicked_at" TIMESTAMP(3),
    "last_clicked_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wapp_links_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "wapp_carts" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "contact_id" TEXT,
    "phone_masked" TEXT,
    "items_label" TEXT,
    "item_count" INTEGER NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2),
    "currency" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "started_at" TIMESTAMP(3) NOT NULL,
    "last_activity_at" TIMESTAMP(3) NOT NULL,
    "link_clicked_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "order_shopify_id" TEXT,
    "order_name" TEXT,
    "order_total" DECIMAL(18,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wapp_carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wapp_conversions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "order_shopify_id" TEXT NOT NULL,
    "order_name" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "attribution" TEXT NOT NULL,
    "contact_id" TEXT,
    "message_id" TEXT,
    "automation_id" TEXT,
    "campaign_id" TEXT,
    "recovered_cart" BOOLEAN NOT NULL DEFAULT false,
    "discount_code" TEXT,
    "ordered_at" TIMESTAMP(3) NOT NULL,
    "messaged_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wapp_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wapp_contacts_store_id_customer_key_idx" ON "wapp_contacts"("store_id", "customer_key");

-- CreateIndex
CREATE INDEX "wapp_segments_workspace_id_idx" ON "wapp_segments"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "wapp_segments_store_id_name_key" ON "wapp_segments"("store_id", "name");

-- CreateIndex
CREATE INDEX "wapp_occasions_store_id_date_idx" ON "wapp_occasions"("store_id", "date");

-- CreateIndex
CREATE INDEX "wapp_occasions_workspace_id_idx" ON "wapp_occasions"("workspace_id");

-- CreateIndex
CREATE INDEX "wapp_links_message_id_idx" ON "wapp_links"("message_id");

-- CreateIndex
CREATE INDEX "wapp_links_store_id_created_at_idx" ON "wapp_links"("store_id", "created_at");

-- CreateIndex
CREATE INDEX "wapp_links_workspace_id_idx" ON "wapp_links"("workspace_id");

-- CreateIndex
CREATE INDEX "wapp_carts_store_id_last_activity_at_idx" ON "wapp_carts"("store_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "wapp_carts_contact_id_idx" ON "wapp_carts"("contact_id");

-- CreateIndex
CREATE INDEX "wapp_carts_workspace_id_idx" ON "wapp_carts"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "wapp_carts_store_id_subject_key_key" ON "wapp_carts"("store_id", "subject_key");

-- CreateIndex
CREATE INDEX "wapp_conversions_store_id_ordered_at_idx" ON "wapp_conversions"("store_id", "ordered_at");

-- CreateIndex
CREATE INDEX "wapp_conversions_campaign_id_idx" ON "wapp_conversions"("campaign_id");

-- CreateIndex
CREATE INDEX "wapp_conversions_automation_id_idx" ON "wapp_conversions"("automation_id");

-- CreateIndex
CREATE INDEX "wapp_conversions_contact_id_idx" ON "wapp_conversions"("contact_id");

-- CreateIndex
CREATE INDEX "wapp_conversions_workspace_id_idx" ON "wapp_conversions"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "wapp_conversions_store_id_order_shopify_id_key" ON "wapp_conversions"("store_id", "order_shopify_id");

-- Row level security, as for every tenant table (see 20261002070200_rls).
ALTER TABLE "wapp_segments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "wapp_segments" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
ALTER TABLE "wapp_occasions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "wapp_occasions" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
ALTER TABLE "wapp_links" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "wapp_links" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
ALTER TABLE "wapp_carts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "wapp_carts" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
ALTER TABLE "wapp_conversions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "wapp_conversions" USING (workspace_id = current_setting('app.workspace_id', true)) WITH CHECK (workspace_id = current_setting('app.workspace_id', true));
