import { type Page, expect, test } from "@playwright/test";
import { modKey } from "./keys";

/** App info lives in the frame's About view (P10.08), reached through the command palette. */
async function openAbout(page: Page) {
  await page.keyboard.press(`${await modKey(page)}+K`);
  const input = page.getByRole("combobox", { name: "Search actions and screens" });
  await expect(input).toBeFocused();
  await input.fill("about");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("About Athena");
}

test("app info renders against the mock backend", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");
  await openAbout(page);
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText("Athena");
  await expect(page.getByText("mock", { exact: true })).toBeVisible();
});

test("mock latency keeps the loading state visible", async ({ page }) => {
  await page.goto("/?latency=1500");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");
  await openAbout(page);
  await expect(page.getByText("Loading…")).toBeVisible();
  await expect(page.getByText("mock", { exact: true })).toBeVisible();
});
