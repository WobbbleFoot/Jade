import { expect, test, type Page } from "@playwright/test";
import { axeViolations } from "../a11y/helpers";
import { modKey } from "../keys";

/**
 * WIRE-WINDOWS (R27 reopened): load each secondary window through its real entry point,
 * `index.html?window=<label>`, the same URL the Rust window manager opens, and check the
 * screen is there (never "This window is coming soon.") and axe-clean. The main-window routes
 * were always fine; only the windows were never mounted.
 *
 * Stable hooks for other suites: `<main data-window="<label>">`, the window title as its
 * `h1`, and each screen's own landmark named below.
 */
const PLACEHOLDER = "This window is coming soon.";

interface Case {
  label: string;
  title: string;
  /** Something only the real screen renders. */
  proof: (page: Page) => ReturnType<Page["locator"]>;
}

const CASES: Case[] = [
  {
    label: "add",
    title: "Add",
    // The picker is a text input plus a toggle button, both named "Note type": take the input.
    proof: (p) => p.getByRole("combobox", { name: "Note type" }).first(),
  },
  { label: "settings", title: "Settings", proof: (p) => p.getByRole("tablist") },
  {
    label: "note-types",
    title: "Note Types",
    proof: (p) => p.getByRole("heading", { level: 2, name: "Basic" }),
  },
  {
    label: "browse",
    title: "Browse",
    proof: (p) => p.getByRole("tree", { name: "Browser sidebar" }),
  },
  {
    label: "deck-options",
    title: "Deck Options",
    proof: (p) => p.getByRole("combobox", { name: "Preset" }),
  },
  { label: "card-info", title: "Card Info", proof: (p) => p.getByText("No card selected") },
];

for (const c of CASES) {
  test(`window ${c.label} shows its screen and is axe-clean`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`/?window=${c.label}`);
    await expect(c.proof(page)).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(PLACEHOLDER)).toHaveCount(0);
    await expect(page.locator(`main[data-window="${c.label}"]`)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: c.title }).first()).toBeAttached();
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("window stats stays a placeholder: Statistics is a main-window screen (A-Q24)", async ({
  page,
}) => {
  await page.goto("/?window=stats");
  await expect(page.getByText(PLACEHOLDER)).toBeVisible();
});

test("the Add window starts on the current deck and adds a note", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?window=add");
  const deck = page.getByRole("combobox", { name: "Deck" }).first();
  await expect(deck).toBeVisible({ timeout: 45_000 });
  await expect(deck).toHaveValue("Default");

  // The first field takes focus; type a note and add it with ⌘/Ctrl+Enter.
  const front = page.getByRole("textbox").first();
  await front.click();
  await page.keyboard.type("What is 2 + 2?");
  await page.keyboard.press(`${await modKey(page)}+Enter`);
  // The toast and its live-region copy both carry the text.
  await expect(page.getByText("Added", { exact: true }).first()).toBeVisible();
});
