/// <reference lib="dom" />
import AxeBuilder from "@axe-core/playwright";
import { type Page, expect } from "@playwright/test";
import {
  AXE_DISABLED_RULES,
  AXE_EXCLUDE,
  AXE_TAGS,
  type GalleryOpenParams,
  waitUntilSettled,
} from "../gallery-helpers";
import { modKey } from "../keys";

/** The three looks every screen is checked in (DESIGN_SYSTEM §7). */
export const APP_THEMES = ["light", "dark", "light-hc"] as const;
/** The axe scans add dark with increased contrast (P15.04d); no visual baselines use it. */
export const AXE_APP_THEMES = [...APP_THEMES, "dark-hc"] as const;
export type AppTheme = (typeof AXE_APP_THEMES)[number];

/** The main-window screens reachable from the command palette ("Go To"). */
export const SCREEN_TITLES = {
  today: "Today",
  decks: "Decks",
  browse: "Browse",
  stats: "Statistics",
  notetypes: "Note Types",
  settings: "Settings",
} as const;
export type ScreenKey = keyof typeof SCREEN_TITLES;

export interface AppOptions {
  theme?: AppTheme;
  /** URL query, e.g. `window=about`. */
  query?: string;
  /**
   * The text-size preference (§2.2), seeded in the real settings store: the same value the gallery
   * walker's "Extra Large" look passes (gallery-walker.spec.ts LOOKS). Left out: the default size.
   */
  textSize?: GalleryOpenParams["textSize"];
  /**
   * Leave colour scheme, Increase Contrast and Reduce Motion on "system" (the shipped default), so
   * the OS media queries decide (`page.emulateMedia`); `theme` is then ignored.
   */
  followSystem?: boolean;
}

/** Opens the mock app with the appearance preferences seeded (the real settings store). */
export async function openApp(
  page: Page,
  { theme = "light", query = "", textSize, followSystem = false }: AppOptions = {},
) {
  const prefs = {
    ...(followSystem
      ? { colorScheme: "system", increaseContrast: "system", reduceMotion: "system" }
      : {
          colorScheme: theme.startsWith("dark") ? "dark" : "light",
          increaseContrast: theme.endsWith("-hc") ? "on" : "off",
          reduceMotion: "on",
        }),
    ...(textSize ? { textSize } : {}),
  };
  await page.addInitScript((p) => {
    localStorage.setItem("jade.appearance.v2", JSON.stringify(p));
  }, prefs);
  await page.clock.setFixedTime(new Date("2026-11-25T09:30:00"));
  await page.goto(query ? `/?${query}` : "/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.evaluate("document.fonts.ready.then(() => true)");
}

/** Goes to a screen with the keyboard only: ⌘K, type the name, Enter. */
export async function goTo(page: Page, screen: ScreenKey) {
  const title = SCREEN_TITLES[screen];
  const main = page.getByRole("main", { name: title });
  if (await main.isVisible()) return;
  await page.keyboard.press(`${await modKey(page)}+K`);
  const dialog = page.getByRole("dialog", { name: "Command Palette" });
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(title);
  await expect(dialog.getByRole("combobox")).toHaveValue(title); // every key has been handled
  // Enter runs the first result: wait until the list has caught up with the query.
  await expect(page.getByRole("option").first()).toContainText(title);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(main).toBeVisible();
  // Contract: every routed screen has a visible h1 inside its main landmark (a toolbar or visually
  // hidden h1 is fine). The screen is lazy, so `main` can show before its heading.
  await expect(main.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await waitUntilSettled(page);
}

/** axe (WCAG 2.2 AA + best practices) with the same documented exceptions as the gallery. */
export async function axeViolations(page: Page): Promise<string[]> {
  let builder = new AxeBuilder({ page })
    .withTags([...AXE_TAGS])
    .disableRules([...AXE_DISABLED_RULES]);
  for (const selector of AXE_EXCLUDE) builder = builder.exclude(selector);
  const results = await builder.analyze();
  return results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
  );
}

/**
 * True when the focused element (or its focus-within wrapper) draws an outline or a ring. A
 * box-shadow counts only if focus draws it (P15.04f): a card's or a popup's resting shadow is no
 * focus indicator. The resting shadow is read from an empty copy put beside the element for a
 * moment: same classes, no focus in it, and never painted.
 */
export async function focusIsVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const restingShadow = (el: Element) => {
      const copy = el.cloneNode(false) as Element;
      el.after(copy);
      const shadow = getComputedStyle(copy).boxShadow;
      copy.remove();
      return shadow;
    };
    const drawn = (el: Element) => {
      const s = getComputedStyle(el);
      return (
        (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) ||
        (s.boxShadow !== "none" && s.boxShadow !== restingShadow(el))
      );
    };
    const el = document.activeElement;
    if (!el || el === document.body) return false;
    if (drawn(el) || (el.parentElement !== null && drawn(el.parentElement))) return true;
    // By design: a grid draws its ring on the active row; a splitter thickens its line (1 px to 2 px).
    // An Insights deck button draws its ring on its stretched ::after (the whole row).
    const after = getComputedStyle(el, "::after");
    if (
      after.content !== "none" &&
      after.outlineStyle !== "none" &&
      parseFloat(after.outlineWidth) > 0
    )
      return true;
    const active = el.querySelector("[data-active]");
    if (active && drawn(active)) return true;
    if (el.getAttribute("role") === "separator") {
      const line = getComputedStyle(el, "::before");
      return Math.max(parseFloat(line.width), parseFloat(line.height)) >= 2;
    }
    return false;
  });
}

/** The ring may animate in, so give it a moment before calling it missing. */
export async function expectFocusVisible(page: Page, what = "the focused element") {
  await expect.poll(() => focusIsVisible(page), { message: `no focus ring on ${what}` }).toBe(true);
}

const focusKey = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "";
    const r = el.getBoundingClientRect();
    const name = el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 30);
    return `${el.tagName}|${el.getAttribute("role") ?? ""}|${name}|${String(Math.round(r.x))},${String(Math.round(r.y))}`;
  });

export const containsFocus = (inside: ReturnType<Page["locator"]>) =>
  inside.evaluate((el) => el.contains(document.activeElement));

/**
 * Waits until focus has settled on a real element. Base UI parks focus on an invisible
 * `[data-base-ui-focus-guard]` span for a moment when Tab leaves a popup, then moves it back inside;
 * on a slow machine a read in that window saw the guard (CI: "focus left the modal at SPAN|||0,0").
 */
export async function settleFocus(page: Page, inside?: ReturnType<Page["locator"]>) {
  await expect
    .poll(
      async () =>
        (await page.evaluate(
          () => document.activeElement?.hasAttribute("data-base-ui-focus-guard") === false,
        )) && (inside ? await containsFocus(inside) : true),
      { message: "focus never settled on a real element inside the modal" },
    )
    .toBe(true);
}

/**
 * Presses Tab `count` times. Every stop must show a focus indicator and focus must move each
 * time (a Tab that leaves focus where it was is a trap). `inside` limits where focus may be
 * (a modal). Returns the distinct stops.
 */
export async function tabThrough(
  page: Page,
  count: number,
  inside?: ReturnType<Page["locator"]>,
): Promise<string[]> {
  const stops = new Set<string>();
  let previous = await focusKey(page);
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Tab");
    await settleFocus(page, inside);
    const key = await focusKey(page);
    expect(key, `Tab ${String(i + 1)} left focus unchanged (trap)`).not.toBe(previous);
    if (key !== "") {
      await expectFocusVisible(page, key);
      if (inside) {
        expect(await containsFocus(inside), `focus left the modal at ${key}`).toBe(true);
      }
      stops.add(key);
    }
    previous = key;
  }
  return [...stops];
}
