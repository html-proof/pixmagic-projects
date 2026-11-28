import { expect, test } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { fillCode, fillSignUp, latestCode, uniqueEmail } from "./helpers";

test("signup funnel events omit emails, codes, and query strings", async ({ page }) => {
  const email = uniqueEmail("posthog");
  const payloads: string[] = [];

  await page.route("https://us.i.posthog.com/**", async (route) => {
    const request = route.request();
    const payload = request.postDataBuffer();
    if (payload) {
      const decoded = payload[0] === 0x1f && payload[1] === 0x8b ? gunzipSync(payload) : payload;
      payloads.push(decoded.toString("utf8"));
    }
    await route.fulfill({
      status: request.method() === "OPTIONS" ? 204 : 200,
      headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" },
      contentType: "application/json",
      body: "{}",
    });
  });

  await page.goto("/signup?secret=must-not-be-tracked&code=123456");
  await fillSignUp(page, email);
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page.getByRole("heading", { name: "Verify your email" })).toBeVisible();
  await fillCode(page, await latestCode(email));
  await expect(page).toHaveURL(/\/onboarding/);

  await expect.poll(() => payloads.join("\n"), { timeout: 15_000 }).toContain("signup_verification_sent");
  const captured = payloads.join("\n");
  expect(captured).toContain("email_verification_completed");
  expect(captured).toContain("signup_completed");
  expect(captured).toContain("page_path");
  expect(captured).toContain("/signup");

  const leakedKeys: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (typeof value === "string" && (value.includes(email) || value.includes("must-not-be-tracked") || value.includes("123456"))) leakedKeys.push(path);
    else if (Array.isArray(value)) value.forEach((item, index) => visit(item, `${path}[${index}]`));
    else if (value && typeof value === "object") Object.entries(value).forEach(([key, item]) => visit(item, path ? `${path}.${key}` : key));
  };
  for (const payload of payloads) {
    try { visit(JSON.parse(payload), ""); } catch { /* Ignore non-JSON SDK requests. */ }
  }
  expect(leakedKeys).toEqual([]);
});
