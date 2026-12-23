/// <reference lib="dom" />
import type { Page } from "@playwright/test";
import { expect, test } from "../impact";
import { waitUntilSettled } from "../gallery-helpers";
import { openInsightsApp, openInsightsLevel } from "./helpers";

/**
 * P18.09 acceptance: at rest, Insights does no background work. After the screen settles and with
 * no input for 5 s: no requestAnimationFrame calls, no live setInterval, and only a handful of
 * setTimeout calls. Measured on the Dashboard, the Deck screen (card map), Card Detail, and inside
 * the sandboxed card frame (question and answer), which has its own timers.
 *
 * setTimeout bound: IDLE_TIMEOUT_BOUND = 2. Observed at rest on every level: 0 timers in 5 s. The
 * bound leaves room for one one-shot timer (a tooltip or focus delay) without flaking; a polling
 * loop fires at least once a second, so 5 s of polling is 5 or more and fails.
 *
 * What is counted: Playwright's `page.clock` (installed by openApp) re-arms its own 100 ms real-time
 * timer from `ClockController._updateRealTimeTimer`; only a call whose immediate caller is that
 * function is skipped. Every other timer counts, including a chain that re-arms from inside its
 * own callback (that callback runs under the clock, but its immediate caller is the app function).
 *
 * Scope: the page's counters are installed after the app has booted, because `page.clock` swaps the
 * timer globals when the page loads, so an init-script wrapper registered earlier would sit behind
 * the clock and miss calls. Intervals the app shell starts while booting are therefore not seen;
 * Insights is a client-side route entered after the install. The card frame is different: it is a
 * new document, so an init script registered after the clock (and applied to child frames only)
 * installs the counters before the frame's own scripts run, and an interval started on load or at
 * render is counted. One document gets one install (`window.__idle` is the marker): the question
 * and the answer share one frame document.
 */
const IDLE_TIMEOUT_BOUND = 2;
const IDLE_MS = 5_000;
/** SETTLE_MS + REVEAL_HOLD_MS from src/card-frame/runtime.ts, plus 200 ms. */
const CARD_REVEAL_MS = 2_000;

interface Counters {
  raf: number;
  timeouts: number;
  liveIntervals: number;
}
declare global {
  interface Window {
    __idle: Counters;
  }
}

/** Runs inside a page or frame (no closure): wraps its timer globals into `window.__idle`. */
function installCounters(childOnly: boolean) {
  if (childOnly && window.parent === window) return;
  if (typeof window.__idle !== "undefined") return; // once per document
  const c: Counters = { raf: 0, timeouts: 0, liveIntervals: 0 };
  window.__idle = c;
  const live = new Set<number>();
  const si = window.setInterval.bind(window);
  const ci = window.clearInterval.bind(window);
  const ct = window.clearTimeout.bind(window);
  const st = window.setTimeout.bind(window);
  const raf = window.requestAnimationFrame.bind(window);
  window.setInterval = ((...a: Parameters<typeof setInterval>) => {
    const id = si(...a);
    // The dev server's HMR client (/@vite/client) pings with its own interval in every document it
    // is loaded into, the card frame included. That is tooling, absent from a built app: skip it.
    if (new Error().stack?.includes("/@vite/client")) return id;
    live.add(id);
    c.liveIntervals = live.size;
    return id;
  }) as typeof setInterval;
  // clearTimeout(intervalId) also stops an interval, so both clears release the id.
  window.clearInterval = ((id?: number) => {
    if (id !== undefined) live.delete(id);
    c.liveIntervals = live.size;
    ci(id);
  }) as typeof clearInterval;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) live.delete(id);
    c.liveIntervals = live.size;
    ct(id);
  }) as typeof clearTimeout;
  window.setTimeout = ((...a: Parameters<typeof setTimeout>) => {
    // Line 0 is "Error", line 1 this wrapper, line 2 the caller: skip only the clock's own re-arm.
    const caller = new Error().stack?.split("\n")[2] ?? "";
    if (!caller.includes("_updateRealTimeTimer")) c.timeouts += 1;
    return st(...a);
  }) as typeof setTimeout;
  window.requestAnimationFrame = (cb) => {
    c.raf += 1;
    return raf(cb);
  };
}

const zero = () => {
  window.__idle.raf = 0;
  window.__idle.timeouts = 0;
};
const read = () => ({ ...window.__idle });

/** Registers the child-frame install: it runs in each new frame document before its own scripts. */
const instrumentFrames = (page: Page) => page.addInitScript(installCounters, true);

/** The card frame is drawn for this side and has finished its reveal timers. */
async function cardFrameSettled(page: Page, side: "question" | "answer") {
  const iframe = page.locator(`iframe[title='Card, ${side}'][data-ready='true']`);
  await expect(iframe).toBeVisible();
  await expect(page.frameLocator(`iframe[title='Card, ${side}']`).locator("body")).toHaveText(/\S/);
  // runtime.ts: the reveal's ceilingTimer is SETTLE_MS + REVEAL_HOLD_MS (1500 + 300 ms) and its
  // holdTimer REVEAL_HOLD_MS; both are one-shots that end by then. Counts are zeroed after this.
  await page.waitForTimeout(CARD_REVEAL_MS);
}

/** Settles, rests, and asserts the page and every child frame (the card frame). */
async function expectIdle(page: Page, label: string) {
  const frames = page.frames().filter((f) => f !== page.mainFrame());
  await waitUntilSettled(page);
  for (const f of [page.mainFrame(), ...frames]) await f.evaluate(zero);
  await page.waitForTimeout(IDLE_MS);
  for (const f of [page.mainFrame(), ...frames]) {
    const where = `${label} (${f === page.mainFrame() ? "page" : "card frame"})`;
    const c = await f.evaluate(read);
    expect(c.raf, `${where}: rAF calls at rest`).toBe(0);
    expect(c.liveIntervals, `${where}: live intervals at rest`).toBe(0);
    expect(c.timeouts, `${where}: setTimeout calls at rest`).toBeLessThanOrEqual(
      IDLE_TIMEOUT_BOUND,
    );
    test
      .info()
      .annotations.push({ type: `idle timeouts, ${where}`, description: String(c.timeouts) });
  }
  return frames.length;
}

test("Insights: Dashboard, Deck, Card Detail and the card frame do no work at rest", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openInsightsApp(page);
  await page.evaluate(installCounters, false);
  await instrumentFrames(page);

  await openInsightsLevel(page, "dashboard");
  await expectIdle(page, "dashboard");
  await openInsightsLevel(page, "deck");
  await expectIdle(page, "deck");

  // Already on the deck screen: open a card from the map (openInsightsLevel starts from the sidebar).
  await page.getByRole("grid", { name: "Card map" }).getByRole("gridcell").first().click();
  await cardFrameSettled(page, "question");
  expect(await expectIdle(page, "card question"), "the card frame was measured").toBe(1);
  await page.getByRole("button", { name: "Show Answer" }).click();
  await cardFrameSettled(page, "answer");
  expect(await expectIdle(page, "card answer"), "the card frame was measured").toBe(1);

  // Controls: each kind of work IS seen by the counters, so the checks above can fail.
  const probe = await page.evaluate(
    () =>
      new Promise<Counters & { cleared: number }>((resolve) => {
        window.__idle.raf = 0;
        window.__idle.timeouts = 0;
        const loop = () => window.requestAnimationFrame(loop);
        loop();
        // A chain that re-arms from inside its own callback (runs under the clock).
        const poll = () => window.setTimeout(poll, 200);
        poll();
        const before = window.__idle.liveIntervals;
        window.setInterval(() => undefined, 1_000);
        const stopped = window.setInterval(() => undefined, 1_000);
        window.clearTimeout(stopped); // clearTimeout releases an interval id too
        window.setTimeout(() => {
          resolve({ ...window.__idle, cleared: window.__idle.liveIntervals - before });
        }, 1_500);
      }),
  );
  expect(probe.raf, "control: rAF loop is counted").toBeGreaterThan(0);
  expect(probe.timeouts, "control: chained setTimeout beats the bound").toBeGreaterThan(
    IDLE_TIMEOUT_BOUND,
  );
  expect(probe.cleared, "control: one live interval, the cleared one released").toBe(1);
  // The same wrapper inside the card frame sees that frame's own rAF.
  const frame = page.frames().find((f) => f !== page.mainFrame());
  if (!frame) throw new Error("no card frame");
  const inFrame = await frame.evaluate(
    () =>
      new Promise<number>((resolve) => {
        window.__idle.raf = 0;
        window.requestAnimationFrame(() => {
          resolve(window.__idle.raf);
        });
      }),
  );
  expect(inFrame, "control: the card frame's rAF is counted").toBeGreaterThan(0);
});

test("Insights: control, an interval a card starts at render is counted in the frame", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openInsightsApp(page);
  await instrumentFrames(page);
  // Registered after the counters, so it runs after them: stands in for a card script that starts
  // an interval as the frame loads.
  await page.addInitScript(() => {
    if (window.parent !== window) window.setInterval(() => undefined, 1_000);
  });
  await openInsightsLevel(page, "card");
  await cardFrameSettled(page, "question");
  const frame = page.frames().find((f) => f !== page.mainFrame());
  if (!frame) throw new Error("no card frame");
  expect((await frame.evaluate(read)).liveIntervals).toBe(1);
});
