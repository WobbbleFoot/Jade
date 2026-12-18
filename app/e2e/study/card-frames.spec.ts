/// <reference lib="dom" />
/**
 * Study's card changes and the frame probe (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade
 * ladder", §5.3 "Next card"; AW-MOTION-c-m2), in the mock app: twenty card changes (reveal, then
 * Again, so the long mock queue never runs out), each timed by the probe from the slot switch to
 * one frame after the next card's fade. Every faded change prints the dev build's
 * `[motion] card …` line; the lines' numbers are recorded as annotations. It passes either way the
 * device copes: the card level stays at the fade, or the probe's misses drop it to 0 (3 of the
 * last 5), after which the next card swaps in at once and nothing is timed. A stray miss that
 * never makes 3 of 5 is the ladder working, so the check replays the ladder's rule over the lines
 * rather than asking every change to be within the budget.
 *
 * The 1× test runs in the `chromium` and `webkit` projects; the 4× test needs the DevTools
 * protocol's CPU throttle (Chromium). Imports Playwright's own `test` (not `../impact`): the impact
 * recorder's coverage slows the page's JS, and this spec times frames. Every wait is for a state
 * (E2E-NO-TIMEOUTS).
 */
import { type Page, expect, test } from "@playwright/test";
import {
  FRAME_MEDIAN_MS,
  FRAME_WORST_MS,
  LADDER_KEY,
  LADDER_MISSES,
  LADDER_WINDOW,
} from "../../src/design/frame-budget";
import { waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { japaneseTile } from "../nav/helpers";
import { note, openSmooth } from "../smooth/helpers";

/** Card changes timed per test. */
const CHANGES = 20;
const CPU_RATE = 4;
/** The card level that fades (frame-probe's `CARD_FADE`); 0 swaps the next card in at once. */
const CARD_FADE = 1;
/** The performance measure `src/features/study/perf.ts` adds for each answer. */
const ANSWER_TO_NEXT = "jade:study:answer-to-next";
const LINE = /^\[motion\] card worst (\d+) ms median (\d+) ms level (\d)$/;

interface CardLine {
  worst: number;
  median: number;
  /** The card level once the change was recorded. */
  level: number;
}

const showAnswer = (page: Page) => page.getByRole("button", { name: "Show Answer" });
const againButton = (page: Page) => page.getByRole("button", { name: /^Again\b/ });

/** How many answer → next card measures the page has. */
const measureCount = (page: Page) =>
  page.evaluate((name) => performance.getEntriesByName(name).length, ANSWER_TO_NEXT);

/** The device's stored card level; nothing stored is the fade. */
const cardLevel = (page: Page) =>
  page.evaluate(
    ({ key, fade }) => {
      try {
        const raw = JSON.parse(localStorage.getItem(key) ?? "null") as { card?: unknown } | null;
        return typeof raw?.card === "number" ? raw.card : fade;
      } catch {
        return fade;
      }
    },
    { key: LADDER_KEY, fade: CARD_FADE },
  );

/** Collects the probe's card lines from the console, from the page's first load. */
function collectLines(page: Page): CardLine[] {
  const lines: CardLine[] = [];
  page.on("console", (msg) => {
    const m = LINE.exec(msg.text());
    if (!m) return;
    const [, worst, median, level] = m;
    lines.push({ worst: Number(worst), median: Number(median), level: Number(level) });
  });
  return lines;
}

/** Opens Japanese's Study (the 12-card mock queue) on a fresh device, and waits for the first card. */
async function openStudy(page: Page) {
  await page.addInitScript((key) => {
    localStorage.removeItem(key);
  }, LADDER_KEY);
  await openSmooth(page, { query: { studyQueue: "long" } });
  await expect(japaneseTile(page).study).toBeVisible();
  await japaneseTile(page).study.click();
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  // The probe is lazy (Reviewer imports it on mount): a change that starts before it is in isn't
  // timed, by design. A person spends seconds on the first card, so it is in by then; a loaded
  // runner can answer sooner (WebKit, AW-MOTION-c slot). Load it here, as `hoverAndDwell` does.
  await page.evaluate(async (path) => {
    await import(/* @vite-ignore */ path);
  }, "/src/design/frame-probe.ts");
  await waitUntilSettled(page);
}

/** A printed number past the budget is exactly a miss: the line rounds up (frame-probe `upMs`). */
const isMiss = (l: CardLine) => l.worst > FRAME_WORST_MS || l.median > FRAME_MEDIAN_MS;

/**
 * Makes `CHANGES` card changes and checks the probe's lines against the ladder. `lines` holds every
 * card line since the page loaded (a fade at the session's start may already be among them).
 */
async function changeCards(page: Page, lines: CardLine[], label: string) {
  const linesBase = lines.length;
  let faded = 0;
  for (let i = 1; i <= CHANGES; i++) {
    const change = `${label} change ${String(i)}`;
    const ranAt = lines.at(-1)?.level ?? CARD_FADE;
    const before = lines.length;
    const measures = await measureCount(page);
    await page.keyboard.press("Space");
    await expect(againButton(page)).toBeVisible();
    // The user's case (§5.3 prefetch): the next card is drawn before the answer, as it is at a
    // person's pace. Without this wait a loaded runner can answer before the prefetched frame has
    // drawn; that card then shows after its fade, untimed by design (Reviewer's `useCardProbe`),
    // and the change prints no line (seen once in WebKit at 2 workers, AW-MOTION-c slot).
    await expect(page.locator('[data-slot-role="next"] iframe[data-ready="true"]')).toHaveCount(1);
    await page.keyboard.press("1");
    await expect
      .poll(() => measureCount(page), `${change}: the next card shows`)
      .toBe(measures + 1);
    await expect(showAnswer(page)).toBeEnabled();
    await waitForCardFrames(page);
    // One line per faded change, printed a frame after its fade ends; none at card level 0.
    if (ranAt >= CARD_FADE) {
      faded += 1;
      await expect.poll(() => lines.length, `${change}: the probe's card line`).toBe(before + 1);
    } else {
      await waitUntilSettled(page);
      expect(lines.length, `${change}: no line at card level 0`).toBe(before);
    }
    const line = ranAt >= CARD_FADE ? lines.at(-1) : undefined;
    note("card", {
      change,
      ranAt,
      worst: line?.worst ?? null,
      median: line?.median ?? null,
      level: line?.level ?? ranAt,
    });
  }

  // Every faded change printed a line: all 20 while the level held, fewer only after a drop to 0.
  expect(lines.length - linesBase, `${label}: lines for the faded changes`).toBe(faded);
  if (faded < CHANGES) expect(lines.at(-1)?.level, `${label}: fewer lines only at 0`).toBe(0);

  // Each change was within the budget, or the ladder dropped: replaying its rule (3 misses of the
  // last 5 drop the card level to 0) over the lines gives the level each line printed.
  let level = CARD_FADE;
  let window: boolean[] = [];
  const expected = lines.map((l) => {
    window = [...window, isMiss(l)].slice(-LADDER_WINDOW);
    if (level > 0 && window.filter(Boolean).length >= LADDER_MISSES) {
      level = 0;
      window = [];
    }
    return level;
  });
  expect(
    lines.map((l) => l.level),
    `${label}: the card level after each change`,
  ).toEqual(expected);
  const stored = await cardLevel(page);
  expect(stored, `${label}: the stored card level is the last line's`).toBe(
    lines.at(-1)?.level ?? CARD_FADE,
  );
  note("cards", {
    label,
    changes: CHANGES,
    lines: lines.length - linesBase,
    misses: lines.slice(linesBase).filter(isMiss).length,
    level: stored,
  });
}

test("every card change is timed, within the budget or the card level drops to 0", async ({
  page,
}) => {
  // 20 changes, each waiting for its state: past 30 s on a loaded runner (AW-MOTION-c slot).
  test.slow();
  const lines = collectLines(page);
  await openStudy(page);
  await changeCards(page, lines, "1×");
});

test("on a 4× slower CPU every card change is timed, within the budget or the card level drops to 0", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "the CDP CPU throttle: Chromium");
  // Throttled, each step takes longer; every wait is still for a state.
  test.slow();
  const lines = collectLines(page);
  await openStudy(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
  await changeCards(page, lines, `${String(CPU_RATE)}×`);
});
