import { expect, test } from "@playwright/test";

test("app info renders against the mock backend", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Athena");
  await expect(page.getByText("mock", { exact: true })).toBeVisible();
});

test("mock latency keeps the loading state visible", async ({ page }) => {
  await page.goto("/?latency=1500", { waitUntil: "commit" });
  await expect(page.getByText("Loading…")).toBeVisible();
  await expect(page.getByText("mock", { exact: true })).toBeVisible();
});
