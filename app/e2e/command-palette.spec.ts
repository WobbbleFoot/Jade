import { expect, test } from "@playwright/test";
import { modKey } from "./keys";

// DESIGN_SYSTEM §4, §5.11: ⌘K opens the palette, Escape closes it and focus returns.
test("command palette opens with ⌘K/Ctrl+K and closes with Escape", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

  await page.keyboard.press(`${await modKey(page)}+K`);
  const dialog = page.getByRole("dialog", { name: "Command Palette" });
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole("combobox", { name: "Search actions and screens" });
  await expect(input).toBeFocused();
  await expect(dialog.getByRole("group", { name: "Go To" })).toBeVisible();

  await input.fill("deck");
  await expect(dialog.getByRole("option").first()).toContainText("Decks");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Reopen and run: navigation happens and the palette closes.
  await page.keyboard.press(`${await modKey(page)}+K`);
  await expect(input).toBeFocused();
  await input.fill("stat");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Statistics");
});
