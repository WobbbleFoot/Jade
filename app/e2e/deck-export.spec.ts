/// <reference lib="dom" />
/**
 * Exporting one deck, in the mock app (WIRE-P12.08, DECKS-ROW-EXPORT-SCOPE): from the deck page's
 * ••• menu and from a Decks row, Export… offers that deck, already chosen, and the package it
 * writes is scoped to it. The native save dialog and reveal are answered by an init script that
 * wraps the mock's `invoke` (as `insights/helpers.ts` `recordIpc` does) and records `export_apkg`.
 */
import { type Page, expect, test } from "./impact";

const SAVED = "/home/user/Exports/Japanese.apkg";
const JAPANESE = 1001;

interface Recorded {
  outPath: string;
  options: { scope: unknown };
}

/** `saveAs` is what the save dialog answers (`null` = cancelled). Call before the first goto. */
async function fakeNative(page: Page, saveAs: string | null) {
  await page.addInitScript((answer) => {
    const w = window as unknown as {
      __exports: unknown[];
      __TAURI_INTERNALS__?: Record<string, unknown>;
    };
    w.__exports = [];
    const internals: Record<string, unknown> = w.__TAURI_INTERNALS__ ?? {};
    let inner: unknown;
    Object.defineProperty(internals, "invoke", {
      configurable: true,
      enumerable: true,
      get: () => inner,
      set: (fn: (cmd: string, args?: unknown, ...rest: unknown[]) => unknown) => {
        inner = (cmd: string, args?: unknown, ...rest: unknown[]) => {
          if (cmd === "plugin:dialog|save") return Promise.resolve(answer);
          if (cmd === "plugin:opener|reveal_item_in_dir") return Promise.resolve(null);
          if (cmd === "export_apkg") w.__exports.push(args);
          return fn(cmd, args, ...rest);
        };
      },
    });
    w.__TAURI_INTERNALS__ = internals;
  }, saveAs);
}

const exportsMade = (page: Page) =>
  page.evaluate(() => (window as unknown as { __exports: Recorded[] }).__exports);

/** Today → the Japanese tile → its deck page → ••• → Export…; returns the sheet. */
async function exportFromDeckPage(page: Page) {
  await page.goto("/");
  await page
    .getByRole("article", { name: "Japanese" })
    .getByRole("button", { name: "Japanese", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Japanese" })).toBeVisible();
  await page.getByRole("button", { name: "More actions for Japanese" }).click();
  await page.getByRole("menuitem", { name: "Export…" }).click();
  return page.getByRole("dialog", { name: "Export" });
}

test("the deck page's Export… writes a package of that deck", async ({ page }) => {
  await fakeNative(page, SAVED);
  const sheet = await exportFromDeckPage(page);
  await expect(sheet.getByRole("radio", { name: "Deck “Japanese”" })).toBeChecked();
  await sheet.getByRole("button", { name: "Export…" }).click();
  await expect(sheet.getByText("Export complete")).toBeVisible();
  await expect(sheet.getByText(SAVED)).toBeVisible();
  const made = await exportsMade(page);
  expect(made).toHaveLength(1);
  expect(made[0]?.options.scope).toEqual({ deck: JAPANESE });
  expect(made[0]?.outPath).toMatch(/\.apkg$/);
});

test("a cancelled save leaves the form open and writes nothing", async ({ page }) => {
  await fakeNative(page, null);
  const sheet = await exportFromDeckPage(page);
  const start = sheet.getByRole("button", { name: "Export…" });
  await start.click();
  await expect(start).toBeEnabled();
  await expect(sheet.getByRole("radio", { name: "Deck “Japanese”" })).toBeVisible();
  expect(await exportsMade(page)).toHaveLength(0);
});

test("a Decks row's Export… writes a package of that deck (DECKS-ROW-EXPORT-SCOPE)", async ({
  page,
}) => {
  await fakeNative(page, SAVED);
  await page.goto("/");
  await page.getByRole("treeitem", { name: "Decks", exact: true }).click();
  const main = page.getByRole("main", { name: "Decks" });
  await expect(main).toBeVisible();
  // The row's context menu. Its ••• menu also opens the deck today (ROW-MENU-BUBBLE, reported).
  await main.getByRole("treeitem", { name: /^Japanese/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Export…" }).click();
  const sheet = page.getByRole("dialog", { name: "Export" });
  await expect(sheet.getByRole("radio", { name: "Deck “Japanese”" })).toBeChecked();
  await sheet.getByRole("button", { name: "Export…" }).click();
  await expect(sheet.getByText("Export complete")).toBeVisible();
  const made = await exportsMade(page);
  expect(made).toHaveLength(1);
  expect(made[0]?.options.scope).toEqual({ deck: JAPANESE });
});
