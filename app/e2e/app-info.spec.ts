import { expect, test } from "./impact";
import { APP_NAME } from "../src/config/brand";
import { modKey } from "./keys";

/**
 * Smoke tests of the main window against the mock backend. The in-app About page that used to
 * show app info is gone (A-Q8, FRAME-WIRE-1): About is its own window (P16.01).
 */
test("the main window starts on Today against the mock backend", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
});

test("mock latency doesn't block the frame, and the palette has no About page", async ({
  page,
}) => {
  await page.goto("/?latency=1500");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await page.keyboard.press(`${await modKey(page)}+K`);
  const input = page.getByRole("combobox", { name: "Search actions and screens" });
  await expect(input).toBeFocused();
  await input.fill("statistics");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Statistics");
  await page.keyboard.press(`${await modKey(page)}+K`);
  await input.fill(`about ${APP_NAME.toLowerCase()}`);
  await expect(page.getByRole("option", { name: /About/ })).toHaveCount(0);
});

test("a file opened from outside opens the Import sheet at launch, the next one after it", async ({
  page,
}) => {
  const link = (file: string) => `jade://import?file=${encodeURIComponent(file)}`;
  await page.goto(`/?deepLink=${encodeURIComponent(link("/home/user/French.apkg"))}`);
  const sheet = page.getByRole("dialog", { name: "Import" });
  await expect(sheet.getByText("French.apkg")).toBeVisible();
  // While running, the shell's `deep_link` event: a file behind the open sheet waits for it.
  await page.evaluate(async (url) => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> };
    };
    await w.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "deep_link",
      payload: { url },
    });
  }, link("/home/user/backup.colpkg"));
  await expect(page.getByText("Close Import to open backup.colpkg.").first()).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet.getByText("backup.colpkg")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Replace/ })).toBeVisible();
});
