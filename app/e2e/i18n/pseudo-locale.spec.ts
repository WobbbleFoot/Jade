/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { type ScreenKey, SCREEN_TITLES, openApp } from "../a11y/helpers";
import { pseudoMessage } from "../../src/i18n/pseudo";
import { modKey } from "../keys";

/**
 * P15.05b: the screenshot pass, as assertions. Every main screen and every secondary window is
 * opened in the `en-XA` pseudo-locale (accented, about 30 % longer, each message wrapped in
 * `[` `]`) at its default and at its minimum window size, and must show no sideways page scroll
 * and no clipped label: the closing bracket of every message has to be on screen, not cut by an
 * `overflow: hidden` ancestor, an ellipsis, a line clamp or the window edge.
 *
 * Window sizes mirror `app/src-tauri/src/shell/windows.rs` (default, minimum).
 */
const SIZES = {
  main: { default: [1200, 800], min: [900, 600] },
  add: { default: [720, 640], min: [520, 420] },
  browse: { default: [1100, 720], min: [760, 480] },
  "note-types": { default: [820, 600], min: [640, 420] },
  settings: { default: [680, 560], min: [560, 420] },
  "card-info": { default: [560, 640], min: [420, 400] },
  "deck-options": { default: [760, 680], min: [600, 480] },
  stats: { default: [960, 720], min: [640, 480] },
  about: { default: [480, 640], min: [400, 480] },
} as const;
type WindowName = Exclude<keyof typeof SIZES, "main">;

const SCREENS = Object.keys(SCREEN_TITLES) as ScreenKey[];
const WINDOWS = Object.keys(SIZES).filter((w) => w !== "main") as WindowName[];
const SHOTS = process.env.A11Y_SHOTS;

/**
 * Documented exceptions (owner-reviewable): a screen or window that still fails here. Each entry
 * must still reproduce: when a fix lands the test fails and the entry is deleted.
 */
const KNOWN: Readonly<Record<string, string>> = {};

async function layout(page: Page) {
  return page.evaluate(() => {
    const clipped: string[] = [];
    let messages = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      // A whole catalogue message: the bracket at each end is the thing that must stay visible.
      if (!/^\[.*\]$/s.test(text)) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      messages++;
      const style = getComputedStyle(parent);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      const last = rects.at(-1);
      if (!last || (rects.length === 1 && last.width <= 1) || last.height <= 1) continue; // sr-only
      const label = `${parent.tagName.toLowerCase()}[${text.slice(0, 32)}]`;
      // Visually hidden text (sr-only is 1 px) is clipped on purpose; grid cells and column headers
      // truncate with an ellipsis by design (the Browser's virtualised grid), they are not controls.
      if (parent.closest('.sr-only, [role="grid"], [role="gridcell"], [role="columnheader"]'))
        continue;
      let hiddenOnPurpose = false;
      for (let el: Element | null = parent; el; el = el.parentElement) {
        const b = el.getBoundingClientRect();
        if (b.width <= 1 || b.height <= 1) hiddenOnPurpose = true;
      }
      if (hiddenOnPurpose) continue;
      let by = "window edge";
      let cut = false;
      // Once a scroll container is passed on an axis, the text can be scrolled into view there.
      let scrollsX = false;
      let scrollsY = false;
      for (let el: Element | null = parent; el && !cut; el = el.parentElement) {
        const s = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const hidesX =
          !scrollsX &&
          s.overflowX !== "visible" &&
          s.overflowX !== "auto" &&
          s.overflowX !== "scroll";
        const hidesY =
          !scrollsY &&
          s.overflowY !== "visible" &&
          s.overflowY !== "auto" &&
          s.overflowY !== "scroll";
        // Text that wraps keeps its last line's right edge inside; a cut shows past the box.
        if (hidesX && (last.right > box.right + 1 || last.left < box.left - 1)) {
          cut = true;
          by = `${el.tagName.toLowerCase()}.${el.className.slice(0, 40)} x text ${Math.round(last.left)}-${Math.round(last.right)} box ${Math.round(box.left)}-${Math.round(box.right)}`;
        }
        if (hidesY && (last.bottom > box.bottom + 1 || last.top < box.top - 1)) {
          cut = true;
          by = `${el.tagName.toLowerCase()}.${el.className.slice(0, 40)} y text ${Math.round(last.top)}-${Math.round(last.bottom)} box ${Math.round(box.top)}-${Math.round(box.bottom)}`;
        }
        if (s.overflowX === "auto" || s.overflowX === "scroll") scrollsX = true;
        if (s.overflowY === "auto" || s.overflowY === "scroll") scrollsY = true;
      }
      // Past the window edge counts only when no scroll container brings it into view.
      if (!cut && !scrollsX && (last.right > window.innerWidth + 1 || last.left < -1)) cut = true;
      if (cut) clipped.push(`${label} by ${by}`);
    }
    const main = document.querySelector("main");
    return {
      scrollX: document.documentElement.scrollWidth - window.innerWidth,
      mainScrollX: main ? main.scrollWidth - main.clientWidth : 0,
      clipped,
      messages,
    };
  });
}

async function check(page: Page, name: string, minMessages = 3) {
  await expect
    .poll(() => page.evaluate(() => document.body.innerText.includes("[")), {
      message: "pseudo text",
    })
    .toBe(true);
  await page.waitForTimeout(500);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/xa-${name}.png` });
  const result = await layout(page);
  expect(result.messages, "the pseudo-locale is active").toBeGreaterThanOrEqual(minMessages);
  const known = KNOWN[name];
  if (known) {
    expect(
      result.scrollX > 1 || result.mainScrollX > 1 || result.clipped.length > 0,
      `${name}: exception no longer needed`,
    ).toBe(true);
    return;
  }
  expect(result.scrollX, "page scrolls sideways").toBeLessThanOrEqual(1);
  expect(result.mainScrollX, "screen scrolls sideways").toBeLessThanOrEqual(1);
  expect(result.clipped, "label clipped (closing bracket not visible)").toEqual([]);
}

async function openPseudo(page: Page, size: readonly [number, number], query = "") {
  await page.addInitScript(() => {
    localStorage.setItem("athena.locale.v1", "en-XA");
  });
  await page.setViewportSize({ width: size[0], height: size[1] });
  await openApp(page, { query });
}

/** ⌘K, the screen's name (palette entries are still English: platform/actions.json), Enter. */
async function goToScreen(page: Page, screen: ScreenKey) {
  if (screen === "today") return;
  const title = SCREEN_TITLES[screen];
  await page.keyboard.press(`${await modKey(page)}+K`);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(title);
  // Screen entries come from the catalogue (pseudo); action entries (Note Types, Settings) are
  // still English: platform/actions.json is not in the catalogue yet (see the P15.05b report).
  const names = [title, pseudoMessage(title)];
  await expect
    .poll(async () => {
      const text = (await page.getByRole("option").first().textContent()) ?? "";
      return names.some((n) => text.includes(n));
    })
    .toBe(true);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForTimeout(400);
}

test("the clipped-label check sees a label cut by its box", async ({ page }) => {
  await openPseudo(page, SIZES.main.default);
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.style.cssText = "width:20px;overflow:hidden;white-space:nowrap;position:fixed;top:0;left:0";
    box.innerHTML = "<button>[Lóóñgéér lááběl]</button>";
    document.body.append(box);
  });
  expect((await layout(page)).clipped.join()).toContain("Lóóñgéér");
});

test.describe("pseudo-locale layout", () => {
  for (const [label, key] of [
    ["default", "default"],
    ["minimum", "min"],
  ] as const) {
    for (const screen of SCREENS) {
      test(`${screen} at ${label} size`, async ({ page }) => {
        test.setTimeout(90_000);
        await openPseudo(page, SIZES.main[key]);
        await goToScreen(page, screen);
        await check(page, `${screen}-${label}`);
      });
    }
    for (const win of WINDOWS) {
      test(`window ${win} at ${label} size`, async ({ page }) => {
        test.setTimeout(90_000);
        await openPseudo(page, SIZES[win][key], `window=${win}`);
        // Secondary windows are placeholders in the browser build: one message each.
        await check(page, `window-${win}-${label}`, 1);
      });
    }
  }
});
