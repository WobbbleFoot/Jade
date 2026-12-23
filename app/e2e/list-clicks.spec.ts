/// <reference lib="dom" />
/**
 * Clicks that did nothing (LIST-CLICKS), where only a real browser tells: which element gets the
 * click when a drag ends on another row, and a paste. The rest is in the components' own tests.
 */
import { type Locator, type Page, expect, test } from "./impact";

/** Presses on `from`, moves to `to` in steps and lets go there, nearer its start than its end. */
async function drag(page: Page, from: Locator, to: Locator) {
  // `hover` waits until the screen change is over and the row stands still.
  await from.hover();
  const b = await to.boundingBox();
  if (!b) throw new Error("nowhere to drop");
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 4, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
}

test("the first click after dragging a deck opens a deck", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("treeitem", { name: "Decks", exact: true }).click();
  const tree = page.getByRole("main").getByRole("tree");
  const rows = tree.locator('[role="treeitem"][aria-level="1"]');
  await expect(rows.nth(1)).toBeVisible();
  // The last top-level deck, onto the first one: a drop that moves it.
  await drag(page, rows.last(), rows.first());
  await expect(tree.locator("[data-dragging]")).toHaveCount(0);
  const row = rows.first();
  const name = (await row.locator("[data-tree-label]").textContent()) ?? "";
  await row.locator("[data-tree-label]").click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
});

test("the first click after dragging a column sorts", async ({ page }) => {
  await page.goto("/?window=browse");
  const headers = page.getByRole("grid", { name: "Cards" }).getByRole("columnheader");
  await expect(headers.nth(2)).toBeVisible({ timeout: 45_000 });
  const names = await headers.allTextContents();
  await drag(page, headers.nth(2).getByRole("button"), headers.nth(1).getByRole("button"));
  await expect(headers.nth(1)).toHaveText(names[2] ?? "");
  const moved = headers.nth(1);
  await expect(moved).toHaveAttribute("aria-sort", "none");
  await moved.getByRole("button").click();
  await expect(moved).not.toHaveAttribute("aria-sort", "none");
});

/** The mock answers this text with 50 000 cards, and the sidebar row's own search with none. */
const MANY = "__50k__";

async function openBrowse(page: Page) {
  await page.goto("/?window=browse");
  const box = page.getByRole("combobox", { name: "Search cards" });
  const row = page.getByRole("treeitem", { name: "Suspended", exact: true });
  await expect(row).toBeVisible({ timeout: 45_000 });
  // Not by role: while the suggestions are open the rest of the page is hidden from roles.
  const shown = page.locator('[role="status"]').filter({ hasText: /shown/ });
  return {
    /** One input event with the whole text, as a paste sends it. */
    pasteMany: async () => {
      await box.selectText();
      await page.keyboard.insertText(MANY);
      await expect(box).toHaveValue(MANY);
      await expect(shown).toHaveText(/^50,000 /);
    },
    clickRow: async () => {
      await row.click();
      await expect(box).toHaveValue(/suspended/);
      await expect(shown).toHaveText(/^0 /);
    },
  };
}

test("Browse: the sidebar row clicked last searches again", async ({ page }) => {
  const { pasteMany, clickRow } = await openBrowse(page);
  await clickRow();
  await pasteMany();
  await clickRow();
});

test("Browse: pasting the previous query after a sidebar click searches", async ({ page }) => {
  const { pasteMany, clickRow } = await openBrowse(page);
  await pasteMany();
  await clickRow();
  await pasteMany();
});
