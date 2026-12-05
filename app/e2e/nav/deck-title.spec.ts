/// <reference lib="dom" />
/**
 * The shared deck title end to end (DESIGN_SYSTEM §2.5 "Shared element"; AW-MOTION-b b1), in the
 * mock app: going from a Today tile's name to the deck page, exactly one element is named
 * `deck-title` in the old state (the name) and one in the new (the deck page's h1), the
 * `::view-transition-group(deck-title)` pseudo runs, its images only fade, and no name is left once
 * the change has ended. Back has no pair (one-way). Reduce Motion: no pair at all. Right to left:
 * the same pair, and the title lands inside the page. Chromium: the view-transition API and the
 * pseudo-elements' animations are read from it. Every wait is for a state (E2E-NO-TIMEOUTS).
 */
import { type Page, expect, test } from "@playwright/test";
import { openSmooth, waitForScreen } from "../smooth/helpers";
import { MODULES, hoverAndDwell, japaneseTile } from "./helpers";

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "view transitions and their pseudo-elements: Chromium");
});

/** One screen change as the title probe saw it. */
interface TitleCall {
  /** Elements whose computed `view-transition-name` is `deck-title` at the call (old snapshot). */
  old: string[];
  /** The same, once the update callback has settled (new snapshot); null until then. */
  new: string[] | null;
  /** `::view-transition-group(deck-title)` was animating at `ready`. */
  group: boolean;
  /** Properties the `::view-transition-old/new(deck-title)` keyframes change, at `ready`. */
  imageProps: string[];
}
type TitleWindow = Window & { __title?: TitleCall[] };

/** Init script (top frame only): wraps `startViewTransition` to read the named elements. */
function installTitleProbe() {
  if (window.top !== window) return;
  const calls: TitleCall[] = [];
  (window as TitleWindow).__title = calls;
  if (typeof document.startViewTransition !== "function") return;
  const named = () =>
    [...document.querySelectorAll("*")]
      .filter((el) => getComputedStyle(el).viewTransitionName === "deck-title")
      .map((el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : ""));
  const native = document.startViewTransition.bind(document);
  Document.prototype.startViewTransition = function (
    ...args: Parameters<Document["startViewTransition"]>
  ) {
    const entry: TitleCall = { old: named(), new: null, group: false, imageProps: [] };
    calls.push(entry);
    const [update] = args;
    if (typeof update !== "function") return native(...args);
    const transition = native(async () => {
      await update();
      entry.new = named();
    });
    void transition.ready.then(
      () => {
        for (const a of document.getAnimations()) {
          const effect = a.effect;
          if (!(effect instanceof KeyframeEffect)) continue;
          const pseudo = effect.pseudoElement ?? "";
          if (pseudo === "::view-transition-group(deck-title)") entry.group = true;
          if (/^::view-transition-(old|new)\(deck-title\)$/.test(pseudo)) {
            for (const frame of effect.getKeyframes()) {
              for (const prop of Object.keys(frame)) {
                if (!["offset", "computedOffset", "easing", "composite"].includes(prop))
                  entry.imageProps.push(prop);
              }
            }
          }
        }
      },
      () => undefined,
    );
    return transition;
  };
}

const readCalls = (page: Page) =>
  page.evaluate(
    () => JSON.parse(JSON.stringify((window as TitleWindow).__title ?? [])) as TitleCall[],
  );

/** The toolbar's Back button in any locale (`ar-XB` wraps it in an embedding and brackets). */
const toolbarBack = (page: Page) =>
  page.getByRole("button", { name: /^\W*Back\W*$/ }).and(page.locator(":not(main *)"));

/** Waits until `count` screen changes have started and the last one's new state was read. */
async function changesRead(page: Page, count: number) {
  await expect
    .poll(async () => {
      const calls = await readCalls(page);
      return `${String(calls.length)}/${String(calls.filter((c) => c.new !== null).length)}`;
    })
    .toBe(`${String(count)}/${String(count)}`);
}

/** Elements named `deck-title` now. */
const namedNow = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll("*")].filter(
        (el) => getComputedStyle(el).viewTransitionName === "deck-title",
      ).length,
  );

/** The view transition has ended: no view-transition pseudo-element animates. */
async function transitionEnded(page: Page) {
  await page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some(
          (a) =>
            a.playState !== "finished" &&
            a.effect instanceof KeyframeEffect &&
            (a.effect.pseudoElement ?? "").startsWith("::view-transition"),
        ),
  );
}

/**
 * Today → the deck page from Japanese's tile name, twice (Back between): the second visit has its
 * code and its last data at once (§2.5 "Hold, then swap"), so its h1 is in the new snapshot on
 * every machine. The first visit may glide too; only the second is asserted.
 */
async function openJapaneseTwice(page: Page) {
  const tile = japaneseTile(page);
  // The deck page's code, loaded first and awaited as a state: on a busy dev server (parallel
  // workers) its first transform can outlast the 5 s poll in `hoverAndDwell`. The hover's own
  // request then comes from the server's cache and its poll ends at once.
  await page.evaluate(async (path) => {
    await import(/* @vite-ignore */ path);
  }, MODULES.deck);
  await hoverAndDwell(page, tile.name, MODULES.deck);
  await tile.name.click();
  await expect(page.locator("h1#deck-title")).toBeVisible();
  await changesRead(page, 1);
  await transitionEnded(page);
  await toolbarBack(page).click();
  await expect(tile.name).toBeVisible();
  await changesRead(page, 2);
  await transitionEnded(page);
  await tile.name.click();
  await expect(page.locator("h1#deck-title")).toBeVisible();
  await changesRead(page, 3);
}

test("Today → deck: one pair named deck-title, the group runs, the images only fade, then no name is left", async ({
  page,
}) => {
  await page.addInitScript(installTitleProbe);
  await openSmooth(page);
  await waitForScreen(page, "Today");
  await openJapaneseTwice(page);

  const calls = await readCalls(page);
  const glide = calls[2];
  expect(glide?.old, "the old state: the tile's name only").toEqual(["span"]);
  expect(glide?.new, "the new state: the deck page's h1 only").toEqual(["h1#deck-title"]);
  expect(glide?.group, "::view-transition-group(deck-title) ran").toBe(true);
  // Opacity, and the browser's own plus-lighter blend that keeps the crossfade from dimming.
  expect(glide?.imageProps, "the snapshots fade").toContain("opacity");
  expect(
    glide?.imageProps.filter((p) => p !== "opacity" && p !== "mixBlendMode"),
    "the snapshots only fade",
  ).toEqual([]);
  expect(calls[1]?.old, "Back: no pair (one-way)").toEqual([]);
  expect(calls[1]?.new, "Back: no pair (one-way)").toEqual([]);

  await transitionEnded(page);
  await expect.poll(() => namedNow(page), "no name left after the change").toBe(0);
});

test("under Reduce Motion no element is named deck-title", async ({ page }) => {
  await page.addInitScript(installTitleProbe);
  await openSmooth(page, { reduceMotion: true });
  await expect(page.locator("html")).toHaveClass(/(^|\s)reduce-motion(\s|$)/);
  await waitForScreen(page, "Today");
  await openJapaneseTwice(page);

  const calls = await readCalls(page);
  expect(calls).toHaveLength(3);
  for (const call of calls) {
    expect(call.old).toEqual([]);
    expect(call.new).toEqual([]);
    expect(call.group).toBe(false);
  }
});

test("right to left: the same pair, and the title lands inside the page", async ({ page }) => {
  await page.addInitScript(installTitleProbe);
  await openSmooth(page, { locale: "ar-XB" });
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await waitForScreen(page);
  await openJapaneseTwice(page);

  const glide = (await readCalls(page))[2];
  expect(glide?.old).toEqual(["span"]);
  expect(glide?.new).toEqual(["h1#deck-title"]);
  expect(glide?.group).toBe(true);

  await transitionEnded(page);
  await expect.poll(() => namedNow(page)).toBe(0);
  // The live title, after the change: inside <main>, and the page has no sideways scroll.
  const fit = await page.evaluate(() => {
    const h1 = document.querySelector("h1#deck-title")?.getBoundingClientRect();
    const main = document.querySelector("main")?.getBoundingClientRect();
    if (!h1 || !main) return "missing";
    const inside = h1.left >= main.left - 0.5 && h1.right <= main.right + 0.5;
    const sideways = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    return `${String(inside)}/${String(sideways)}`;
  });
  expect(fit).toBe("true/false");
});
