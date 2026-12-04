import { expect, test } from "@playwright/test";
import pg from "pg";
import { E2E_ENV } from "../playwright.config";
import { createWorkspace, insertStore, signUp, uniqueEmail } from "./helpers";

/**
 * The Home's "What needs your attention" card (components/dashboard/Attention.tsx): refunds of 20%
 * of sales are over the 10% line (@app/shared/health), so it says so in words and opens the Sales
 * page. The Business overview under the charts starts folded and opens on a click.
 */

const db = new pg.Pool({ connectionString: E2E_ENV.OWNER_DATABASE_URL });
test.afterAll(() => db.end());

const today = () => new Date().toISOString().slice(0, 10);

test("the Home says what needs attention, and keeps the Business overview folded", async ({ page }) => {
  await signUp(page, uniqueEmail("attention"));
  const ws = await createWorkspace(page, "Attention Co");
  const storeId = await insertStore(db, ws, `attention-${Date.now()}.myshopify.com`);
  // $500 of sales today, $100 of it refunded on one order: 20% taken back.
  await db.query(
    `INSERT INTO daily_store_metrics (workspace_id, store_id, day, gross_sales, discounts, refunds, shipping, taxes, total_sales, orders, units, orders_with_customer, returning_customer_orders, refunded_orders)
     VALUES ($1, $2, $3, 500, 0, 100, 0, 0, 400, 2, 2, 0, 0, 1)`,
    [ws, storeId, today()],
  );

  await page.goto("/dashboard?preset=mtd");
  const card = page.getByTestId("home-attention");
  await expect(card).toBeVisible();
  const refunds = card.getByTestId("attention-refunds");
  await expect(refunds).toHaveAttribute("data-level", "attention");
  await expect(refunds).toContainText("Needs attention");
  await expect(refunds).toContainText("20");
  await expect(card).toContainText("1 thing to look at");

  // Folded: its row names what's inside, and a click opens it.
  const fold = page.getByTestId("more-detail-home-business-overview");
  await expect(fold).toBeVisible();
  await expect(fold).toContainText("How each part of your business is doing");
  await expect(fold).not.toHaveAttribute("open", "");
  // Its own row (the glossary inside has a fold of its own).
  await fold.locator("> summary").click();
  await expect(fold).toHaveAttribute("open", "");

  // The refunds line opens the Sales details.
  await refunds.getByRole("button").click();
  await expect(page.getByTestId("detail-panel")).toBeVisible();
});
