-- Product Analytics (docs/product-reach.md): how many times a visit opened a product's page and saw
-- it listed, and the medium (paid or not) of a visit's arrival. Existing rows keep 0 and NULL: they
-- were recorded before these were counted, and the page says so.
ALTER TABLE "funnel_product_visits" ADD COLUMN "views" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "funnel_product_visits" ADD COLUMN "listings" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "funnel_visits" ADD COLUMN "medium" TEXT;
