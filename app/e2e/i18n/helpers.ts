/// <reference lib="dom" />
import { expect, type Page } from "@playwright/test";
import { type ScreenKey, SCREEN_TITLES, openApp } from "../a11y/helpers";
import { bidiMessage, pseudoMessage } from "../../src/i18n/pseudo";
import { modKey } from "../keys";

/** Shared by the pseudo-locale (`en-XA`) and right-to-left (`ar-XB`) layout specs (P15.05b/c). */

/** Window sizes mirror `app/src-tauri/src/shell/windows.rs` (default, minimum). */
export const SIZES = {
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
export type WindowName = Exclude<keyof typeof SIZES, "main">;

export const SCREENS = Object.keys(SCREEN_TITLES) as ScreenKey[];
export const WINDOWS = Object.keys(SIZES).filter((w) => w !== "main") as WindowName[];
export const SIZE_KEYS = [
  ["default", "default"],
  ["minimum", "min"],
] as const;

/** Opens the app with a locale remembered on the device, as a restart would find it. */
export async function openLocale(
  page: Page,
  locale: string,
  size: readonly [number, number],
  query = "",
) {
  await page.addInitScript((code) => {
    localStorage.setItem("athena.locale.v1", code);
  }, locale);
  await page.setViewportSize({ width: size[0], height: size[1] });
  await openApp(page, { query });
}

/** Every catalogue message (bracketed by a pseudo-locale) that is cut, and the page's sideways scroll. */
export async function layout(page: Page) {
  return page.evaluate(() => {
    const clipped: string[] = [];
    let messages = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // ar-XB wraps each message in an embedding (U+202B ... U+202C): look through the marks.
      const text = (node.textContent ?? "").replace(/[‫‬]/g, "").trim();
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

/**
 * Waits for a real condition instead of a fixed pause: fonts loaded, no finite animation still
 * running (entrance fades, springs) and the page's text and width unchanged between two reads taken
 * a couple of frames apart. Infinite animations (spinners) do not count as unsettled.
 */
export async function settled(page: Page) {
  let previous = "";
  await expect
    .poll(
      async () => {
        const state = await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise<void>((done) => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                done();
              });
            });
          });
          const running = document
            .getAnimations()
            .filter(
              (a) =>
                a.playState === "running" &&
                Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity),
            ).length;
          return `${String(running)}|${String(document.body.innerText.length)}|${String(document.documentElement.scrollWidth)}`;
        });
        const same = state === previous && state.startsWith("0|");
        previous = state;
        return same;
      },
      { message: "the screen never settled" },
    )
    .toBe(true);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * ⌘K, the screen's name, Enter, then wait for the real condition: the palette is gone and the
 * screen's own main region (named by its title, in whichever form the locale gives it) is visible.
 * Palette entries from `platform/actions.json` are still English (see the P15.05b report).
 */
export async function goToScreen(page: Page, screen: ScreenKey) {
  if (screen === "today") return;
  const title = SCREEN_TITLES[screen];
  await page.keyboard.press(`${await modKey(page)}+K`);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(title);
  const names = [title, pseudoMessage(title), bidiMessage(title)];
  await expect
    .poll(async () => {
      const text = (await page.getByRole("option").first().textContent()) ?? "";
      return names.some((n) => text.includes(n));
    })
    .toBe(true);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  const name = new RegExp(`^(${names.map(escapeRegExp).join("|")})$`);
  await expect(page.getByRole("main", { name })).toBeVisible();
}
