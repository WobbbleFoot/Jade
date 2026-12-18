/// <reference lib="dom" />
/**
 * The screen change end to end (DESIGN_SYSTEM §2.5 "Screen change", §4 focus after navigation;
 * AW-MOTION step a5), in the mock app: one view transition per navigation and no loading
 * fallback (check 4), scroll kept per history entry, keys and clicks acted on mid-transition
 * (check 5), focus, Reduce Motion as the 150 ms crossfade only (check 7), a double navigation
 * (row 6), and the entrance of a title screen. It runs in Chromium and WebKit (D8); the tests
 * that slow animations through the DevTools protocol run in Chromium only (`needsCdp`).
 */
import { type Page, expect, test } from "@playwright/test";
import { RESTORE_CAP_MS } from "../../src/app-frame/scroll-memory";
import { nav, openSmooth, runningAnimations, waitForScreen } from "../smooth/helpers";
import {
  MODULES,
  type ScreenProbe,
  hoverAndDwell,
  installProbe,
  japaneseTile,
  readProbe,
  sidebarItem,
  slowAnimations,
  startsOnGoneParts,
  toolbarBack,
  transitionRunning,
  transitionsDone,
} from "./helpers";

/** A 300 ms change lasts 3 s at this rate: long enough to act inside it without a race. */
const SLOW = 0.1;

/**
 * D8 (AW-MOTION-c): the spec runs in the `webkit` project too, the engine family of the Linux
 * webview. Only the tests that slow animations through the DevTools protocol stay Chromium-only.
 */
function needsCdp(browserName: string): void {
  test.skip(browserName !== "chromium", "the CDP animation rate (slowAnimations): Chromium");
}

/** Opens Today with the probe installed and its tiles in; `latency` delays each mock IPC call. */
async function openToday(page: Page, size?: readonly [number, number], latency = 0) {
  await installProbe(page);
  await openSmooth(page, { ...(size ? { size } : {}), latency });
  await waitForScreen(page, "Today");
  await expect(japaneseTile(page).name).toBeVisible();
}

/** The scroll offset of the current screen's scroller. */
const scrollTop = (page: Page, screen: string) =>
  page
    .getByRole("main", { name: screen })
    .locator("[data-screen-scroller]")
    .evaluate((el) => el.scrollTop);

/** The animations the new snapshot ran in navigation `call`, by name. */
const newSnapshot = (probe: ScreenProbe, call: number) =>
  probe.pseudo
    .filter((a) => a.call === call && a.pseudo === "::view-transition-new(screen)")
    .map((a) => a.name);

test("check 4: one view transition per navigation, and the loading fallback never mounts", async ({
  page,
}) => {
  await openToday(page);
  const tile = japaneseTile(page);
  await hoverAndDwell(page, tile.name, MODULES.deck);
  await tile.name.click();
  await waitForScreen(page, "Deck");
  await transitionsDone(page, 1);

  // The deck page's Study pill leads to Study; its code comes from the idle preload.
  const studyNow = page
    .getByRole("main", { name: "Deck" })
    .getByRole("button", { name: /^Study Now/ });
  await hoverAndDwell(page, studyNow, MODULES.study);
  await studyNow.click();
  await expect(
    page.getByRole("main", { name: "Study" }).getByRole("button", { name: "Show Answer" }),
  ).toBeVisible();
  await transitionsDone(page, 2);

  // Study's toolbar is quiet (§5.3): the Study bar's End Session is its way back.
  const endSession = page
    .getByRole("main", { name: "Study" })
    .getByRole("button", { name: "End Session", exact: true });
  await endSession.hover();
  await endSession.click();
  await waitForScreen(page, "Deck");
  await transitionsDone(page, 3);

  await toolbarBack(page).click();
  await waitForScreen(page, "Today");
  await transitionsDone(page, 4);

  const probe = await readProbe(page);
  expect(probe.calls.map((c) => c.nav)).toEqual(["forward", "forward", "back", "back"]);
  expect(probe.calls.map((c) => c.kind)).toEqual(["title", "tool", "title", "title"]);
  // 0 = the first load, before any navigation (not a screen change).
  expect(
    probe.fallbacks.filter((call) => call > 0),
    "navigations during which the frame's Loading… mounted",
  ).toEqual([]);
});

/**
 * Back restores the Decks list where it was left; a new visit starts at the top. At `latency` the
 * deck list arrives after the hold: the screen shows first, then its rows (rising in), and on Back
 * its placeholder comes before the rows.
 */
async function backRestoresScroll(page: Page, latency: number) {
  await openToday(page, [1280, 420], latency);
  await nav(page, "Decks");
  await waitForScreen(page, "Decks");
  await transitionsDone(page, 1);

  const scroller = page.getByRole("main", { name: "Decks" }).locator("[data-screen-scroller]");
  // The rows in and still: they rise in after the transition (later still when the list arrives
  // after the hold). A click on a moving row is retried by Playwright, which first scrolls the row
  // into view with a forced alignment, moving the offset this test leaves the list at.
  await expect(scroller.getByRole("treeitem").first()).toBeVisible();
  await expect.poll(async () => (await runningAnimations(page)).finite).toEqual([]);
  const room = await scroller.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(room, "the deck list must scroll at this height").toBeGreaterThanOrEqual(60);
  await scroller.evaluate(
    (el, top) => {
      el.scrollTop = top;
    },
    Math.floor(room / 2),
  );
  const saved = await scroller.evaluate((el) => el.scrollTop);
  expect(saved).toBeGreaterThan(0);

  // A leaf row wholly in view, so the click needs no scrolling (which would move the offset).
  const rowId = await scroller.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const row = [...el.querySelectorAll<HTMLElement>('[role="treeitem"][data-tree-id]')].find(
      (r) => {
        const b = r.getBoundingClientRect();
        return !r.hasAttribute("aria-expanded") && b.top >= box.top && b.bottom <= box.bottom;
      },
    );
    return row?.dataset.treeId ?? null;
  });
  expect(rowId, "a deck row in view").not.toBeNull();
  // Where the list is when the press lands: the position the screen change saves.
  await scroller.evaluate((el) => {
    el.addEventListener(
      "pointerdown",
      () => {
        (window as Window & { __pressedAt?: number }).__pressedAt = el.scrollTop;
      },
      { capture: true, once: true },
    );
  });
  await scroller.locator(`[data-tree-id="${String(rowId)}"]`).click();
  await waitForScreen(page, "Deck");
  await transitionsDone(page, 2);
  expect(await scrollTop(page, "Deck"), "the deck page, a forward visit").toBe(0);
  const pressedAt = await page.evaluate(
    () => (window as Window & { __pressedAt?: number }).__pressedAt,
  );
  expect(pressedAt, "the test's premise: the click left the list where it was put").toBe(saved);

  await toolbarBack(page).click();
  await waitForScreen(page, "Decks");
  await transitionsDone(page, 3);
  // The restore keeps trying until the content reaches the offset, for up to RESTORE_CAP_MS
  // (scroll-memory.ts): the list may still show its placeholder when the transition ends.
  await expect
    .poll(async () => Math.abs((await scrollTop(page, "Decks")) - saved), {
      message: `restored to within 2 px of ${String(saved)}, where the list was left`,
      timeout: RESTORE_CAP_MS,
    })
    .toBeLessThanOrEqual(2);

  // A new visit to the same screen is a new history entry: it starts at the top.
  await nav(page, "Today");
  await waitForScreen(page, "Today");
  await transitionsDone(page, 4);
  await nav(page, "Decks");
  await waitForScreen(page, "Decks");
  await transitionsDone(page, 5);
  expect(await scrollTop(page, "Decks")).toBe(0);
}

test("Back restores the scroll position; a forward visit starts at the top", async ({ page }) => {
  await backRestoresScroll(page, 0);
});

test("Back restores the scroll position when the deck list arrives after the hold", async ({
  page,
}) => {
  await backRestoresScroll(page, 300);
});

test.describe("check 5: input lands on the new screen", () => {
  test("the reveal key pressed while Study is still entering shows the answer", async ({
    page,
    browserName,
  }) => {
    needsCdp(browserName);
    await openToday(page);
    const tile = japaneseTile(page);
    await hoverAndDwell(page, tile.study, MODULES.study);
    await slowAnimations(page, SLOW);
    await tile.study.click();
    // Held mid-change until the key is in, so it lands there however long the key takes to reach
    // the page on a loaded runner (FLAKE-UNDER-LOAD).
    await transitionRunning(page);
    await slowAnimations(page, 0);
    const study = page.getByRole("main", { name: "Study" });
    await expect(study.getByRole("button", { name: "Show Answer" })).toBeVisible();
    // No wait for the transition: the key goes in at once.
    await page.keyboard.press("Space");
    await slowAnimations(page, 1);
    await expect(study.getByRole("button", { name: /^Good\b/ })).toBeVisible();

    const key = (await readProbe(page)).inputs.find((i) => i.kind === "key" && i.what === " ");
    expect(key?.call, "Space came after the navigation started").toBe(1);
    expect(key?.during, "the test's premise: Space landed mid-transition").toBe(true);
  });

  test("a sidebar click during a running transition is acted on", async ({ page, browserName }) => {
    needsCdp(browserName);
    await openToday(page);
    await sidebarItem(page, "Decks").hover();
    await slowAnimations(page, SLOW);
    await sidebarItem(page, "Decks").click();
    await transitionRunning(page);
    // Held mid-change until the click is in (FLAKE-UNDER-LOAD).
    await slowAnimations(page, 0);
    await sidebarItem(page, "Statistics").click();
    await slowAnimations(page, 1);
    await expect(page.getByRole("main", { name: "Statistics" })).toBeVisible();

    const press = (await readProbe(page)).inputs.filter((i) => i.kind === "press").at(-1);
    expect(press?.what).toContain("Statistics");
    expect(press?.during, "the test's premise: the click landed mid-transition").toBe(true);
  });
});

test("row 6b: a real second click while the first change runs ends on the second, with nothing left running", async ({
  page,
  browserName,
}) => {
  needsCdp(browserName);
  await openToday(page);
  await sidebarItem(page, "Statistics").hover();
  await sidebarItem(page, "Decks").hover();
  // Slowed, so the first change is still running when the wait sees it; then held there until
  // the second real click is in, however long that click takes on a loaded runner
  // (FLAKE-UNDER-LOAD: at load ~31 it outlasted the slowed change).
  await slowAnimations(page, SLOW);
  await sidebarItem(page, "Statistics").click();
  await transitionRunning(page);
  await slowAnimations(page, 0);
  await sidebarItem(page, "Decks").click();
  await slowAnimations(page, 1);
  await waitForScreen(page, "Decks");
  await expect
    .poll(async () => (await runningAnimations(page)).finite, { timeout: 1000 })
    .toEqual([]);
  await expect(page.getByRole("main", { name: "Decks" })).toBeVisible();

  const probe = await readProbe(page);
  const presses = probe.inputs.filter((i) => i.kind === "press");
  expect(presses.map((p) => p.what)).toEqual([
    expect.stringContaining("Statistics"),
    expect.stringContaining("Decks"),
  ]);
  expect(presses[1]?.during, "the premise: the second click landed mid-change").toBe(true);
  expect(probe.calls.length).toBeLessThanOrEqual(2);
});

test.describe("focus after navigation (§4)", () => {
  test("opening a deck tile with the keyboard moves focus to the deck page's h1", async ({
    page,
  }) => {
    await openToday(page);
    await japaneseTile(page).name.focus();
    await page.keyboard.press("Enter");
    const heading = page.getByRole("main", { name: "Deck" }).getByRole("heading", { level: 1 });
    await expect(heading).toBeFocused();
    await transitionsDone(page, 1);
    await expect(heading).toBeFocused();
  });

  test("choosing a sidebar item with the keyboard keeps focus in the sidebar", async ({ page }) => {
    await openToday(page);
    await sidebarItem(page, "Today").focus();
    // Selection follows focus in the frame's sidebar: the arrow alone navigates.
    await page.keyboard.press("ArrowDown");
    await waitForScreen(page, "Decks");
    await transitionsDone(page, 1);
    await expect(sidebarItem(page, "Decks")).toBeFocused();
  });
});

test("check 7: under Reduce Motion a screen change is the 150 ms crossfade only", async ({
  page,
}) => {
  await installProbe(page);
  await openSmooth(page, { reduceMotion: true });
  await expect(page.locator("html")).toHaveClass(/(^|\s)reduce-motion(\s|$)/);
  await waitForScreen(page, "Today");

  // Forward to a title screen (normally a rise), then Back (normally a settle from above).
  await sidebarItem(page, "Decks").hover();
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await transitionsDone(page, 1);
  await toolbarBack(page).click();
  await waitForScreen(page, "Today");
  await transitionsDone(page, 2);

  // Read while each transition ran: the pseudo-elements' animations at `ready`.
  const probe = await readProbe(page);
  for (const call of [1, 2]) {
    const pseudo = probe.pseudo
      .filter((a) => a.call === call)
      .map((a) => `${a.pseudo} ${a.name} ${String(a.duration)}`)
      .sort();
    expect(pseudo, `navigation ${String(call)}`).toEqual([
      "::view-transition-new(screen) screen-fade-in 150",
      "::view-transition-old(screen) screen-fade-out 150",
    ]);
  }
  expect(probe.starts.filter((a) => /^screen-(rise|settle)/.test(a.name))).toEqual([]);
  const screenParts = probe.starts.filter(
    (a) => a.enter !== null || /^::view-transition-(old|new)\(screen\)$/.test(a.pseudo),
  );
  expect(screenParts.filter((a) => a.moves)).toEqual([]);
  expect(probe.pseudo.filter((a) => a.moves)).toEqual([]);
  expect(
    probe.groups.filter((g) => g.call === 1 || g.call === 2),
    "the group runs no animation",
  ).toEqual([]);
  expect(probe.enterTranslates.filter((t) => t.translate !== "none")).toEqual([]);
});

test("row 6a: two presses in one task (within 100 ms) end on the second, with nothing left running", async ({
  page,
}) => {
  await openToday(page);
  // The same items a user would reach: the sidebar's (not a treeitem inside the screen), hovered
  // first as a pointer user does (which also asks for their screens' code).
  const statistics = sidebarItem(page, "Statistics");
  const decks = sidebarItem(page, "Decks");
  await statistics.hover();
  await decks.hover();
  const first = await statistics.elementHandle();
  const second = await decks.elementHandle();
  // Both presses are made inside the page, one straight after the other in one task: round trips
  // from the test runner, or a timer between them, can't promise the 100 ms of the premise on a
  // loaded CI runner (they came 106–146 ms apart). Each item takes focus as its press begins, as a
  // real mouse press gives it. Row 6b does the same with real clicks mid-change.
  //
  // Each press starts its own navigation at once (`move` in AppFrame works from refs, so React
  // batching the two renders does not merge them). The first is still in the hold (its screen's
  // code is awaited, at least a microtask) when the second starts, so it gives way there and never
  // reaches `startViewTransition`: exactly one transition, the second's. That it did start shows in
  // the history: the second navigation builds on the state the first would have committed, so Back
  // from Decks goes to Statistics, not Today.
  await page.evaluate(
    ([a, b]) => {
      const press = (el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        const at = {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: box.x + box.width / 2,
          clientY: box.y + box.height / 2,
          button: 0,
        };
        el.dispatchEvent(
          new PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true }),
        );
        el.dispatchEvent(new MouseEvent("mousedown", at));
        el.focus();
        el.dispatchEvent(
          new PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }),
        );
        el.dispatchEvent(new MouseEvent("mouseup", at));
        el.dispatchEvent(new MouseEvent("click", at));
      };
      press(a as HTMLElement);
      press(b as HTMLElement);
    },
    [first, second] as const,
  );
  await waitForScreen(page, "Decks");
  await expect
    .poll(async () => (await runningAnimations(page)).finite, { timeout: 1000 })
    .toEqual([]);
  await expect(page.getByRole("main", { name: "Decks" })).toBeVisible();

  const probe = await readProbe(page);
  const presses = probe.inputs.filter((i) => i.kind === "press");
  expect(presses.map((p) => p.what)).toEqual([
    expect.stringContaining("Statistics"),
    expect.stringContaining("Decks"),
  ]);
  const [a, b] = presses;
  expect((b?.at ?? Infinity) - (a?.at ?? 0), "the premise: both within 100 ms").toBeLessThan(100);
  expect(
    probe.calls.map((c) => c.nav),
    "one transition: the first navigation gave way in the hold",
  ).toEqual(["forward"]);

  // Two navigations started: the first one's entry is in the history, under the second's.
  await toolbarBack(page).click();
  await waitForScreen(page, "Statistics");
  await transitionsDone(page, 2);
  expect((await readProbe(page)).calls.map((c) => c.nav)).toEqual(["forward", "back"]);
});

test("forward to a title screen, the old screen is captured as it stands: none of its parts rise", async ({
  page,
}) => {
  // Today has `data-enter` parts too. The marks for the change must land after the old snapshot:
  // set before it, the rise would restart Today's parts from opacity 0 and the old screen would
  // be captured blank, so it never visibly fades out.
  await openToday(page);
  await sidebarItem(page, "Decks").hover();
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await transitionsDone(page, 1);

  const probe = await readProbe(page);
  expect(probe.calls[0], "the premise: forward to a title screen").toEqual({
    nav: "forward",
    kind: "title",
  });
  expect(
    probe.atSnapshot.filter((a) => a.call === 1),
    "animations on Today's parts while the old snapshot is taken",
  ).toEqual([]);
  expect(
    (await startsOnGoneParts(page, 1)).filter((a) => a.name === "screen-rise"),
    "rises started on parts of the screen that left",
  ).toEqual([]);
  // The new screen's parts still rise (they run under the marks set inside the update callback).
  await expect
    .poll(
      async () =>
        (await readProbe(page)).starts.filter((a) => a.call === 1 && a.name === "screen-rise")
          .length,
    )
    .toBe(3);
});

test("forward to a title screen its parts rise 30 ms apart; Back settles from above", async ({
  page,
}) => {
  await openToday(page);
  await sidebarItem(page, "Decks").hover();
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await transitionsDone(page, 1);

  const rises = async () =>
    (await readProbe(page)).starts
      .filter((a) => a.call === 1 && a.enter !== null)
      .map((a) => `${String(a.enter)} ${a.name} ${String(a.delay)}`)
      .sort();
  await expect.poll(rises).toEqual(["1 screen-rise 0", "2 screen-rise 30", "3 screen-rise 60"]);
  expect(newSnapshot(await readProbe(page), 1), "the snapshot only fades in").toEqual([
    "screen-fade-in",
  ]);

  await toolbarBack(page).click();
  await waitForScreen(page, "Today");
  await transitionsDone(page, 2);
  const probe = await readProbe(page);
  expect(probe.calls[1]?.nav).toBe("back");
  expect(newSnapshot(probe, 2)).toEqual(["screen-settle-down"]);
  expect(probe.starts.filter((a) => a.call === 2 && a.name === "screen-rise")).toEqual([]);
});
