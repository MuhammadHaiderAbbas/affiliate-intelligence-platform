import { expect, test } from "@playwright/test";

const ADMIN = "http://127.0.0.1:4173";

test("the dashboard requires sign-in and is never indexed", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${ADMIN}/admin/products`);
  await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect(errors).toEqual([]);
});

test("unknown dashboard paths go to the sign-in screen", async ({ page }) => {
  await page.goto(`${ADMIN}/somewhere-else`);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible();
});
