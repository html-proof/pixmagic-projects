-- The conversions (purchases) a platform credits to an imported row of ad spend, when the file has
-- them: the ad analytics' cost per conversion (docs/kpis.md "Advertising analytics"). Null: not in
-- the file.
ALTER TABLE "ad_cost_records" ADD COLUMN "conversions" DECIMAL(18,2);
