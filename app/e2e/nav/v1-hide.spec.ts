/**
 * V1-HIDE-b (A-V1-NO-SYNC-PLUGINS), in the mock app built with the shipped flags: v1 has no Sync
 * anywhere in the main window. No toolbar button, ⌘⇧Y / Ctrl+Shift+Y opens nothing, and the
 * palette offers no Sync action. The sync code is never even fetched.
 */
import { expect, test } from "@playwright/test";
import { modKey } from "../keys";
import { openSmooth, waitForScreen } from "../smooth/helpers";

test("v1 shows no way into sync", async ({ page }) => {
  const fetched: string[] = [];
  page.on("request", (request) => fetched.push(request.url()));
  await openSmooth(page);
  await waitForScreen(page, "Today");
  // Every post-paint chunk has loaded once the network is quiet: the sync button's would be one.
  await page.waitForLoadState("networkidle");
  expect(fetched.filter((url) => /\/(SyncMount|SyncDialogs|PluginRuntime)\./.test(url))).toEqual(
    [],
  );

  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sync\b/ })).toHaveCount(0);

  const mod = await modKey(page);
  await page.keyboard.press(`${mod}+Shift+Y`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/Sync isn.t available/)).toHaveCount(0);

  await page.keyboard.press(`${mod}+K`);
  const input = page.getByRole("combobox", { name: "Search actions and screens" });
  await expect(input).toBeFocused();
  await page.keyboard.type("sync");
  await expect(input).toHaveValue("sync");
  const options = page.getByRole("option");
  for (const text of await options.allTextContents()) expect(text.startsWith("Sync")).toBe(false);
});
