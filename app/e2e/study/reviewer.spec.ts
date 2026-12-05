/// <reference lib="dom" />
/**
 * The Study screen's motion and stability rules, in the mock app (DESIGN_SYSTEM §2.5 "Budget by
 * frequency", §5.3): the card tile is anchored at its top edge, so the reveal does not move the
 * question and the next card comes in the same place; the next card only fades in (100 ms, no
 * movement); fast answers are all counted; the undo chip comes and goes without moving anything in
 * the bar; and answer → next card stays under 50 ms.
 *
 * Chromium: layout-shift entries are Chromium-only. Like the timing probes in e2e/smooth/, this
 * spec imports Playwright's own `test`, not `../impact`: the impact recorder's coverage slows the
 * page's JS, and two of these tests time it (see the note in e2e/impact.ts). Every wait is for a
 * state (E2E-NO-TIMEOUTS).
 */
import { type Page, expect, test } from "@playwright/test";
import { waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { japaneseTile } from "../nav/helpers";
import {
  CHROMIUM_ONLY,
  note,
  openSmooth,
  readShifts,
  resetShifts,
  type SmoothOptions,
} from "../smooth/helpers";

/** The performance measure `src/features/study/perf.ts` adds for each answer. */
const ANSWER_TO_NEXT = "jade:study:answer-to-next";
/** The mark `src/features/study/perf.ts` sets when an answer is accepted (the key press). */
const ANSWER_MARK = "jade:study:answer";
/** §2.5 "Budget by frequency": the next card is a fade of at most 120 ms. */
const FADE_BUDGET_MS = 120;
/** One frame at 60 Hz: the sampler sees the page only on frames, so a time it reads is late by up to one. */
const FRAME_MS = 1000 / 60;
/** §5.3: answer → next card. */
const NEXT_CARD_BUDGET_MS = 50;

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", CHROMIUM_ONLY);
});

const study = (page: Page) => page.getByRole("region", { name: "Study" });
const showAnswer = (page: Page) => page.getByRole("button", { name: "Show Answer" });
const goodButton = (page: Page) => page.getByRole("button", { name: /^Good\b/ });
const sessionBar = (page: Page) => page.getByRole("progressbar", { name: "Session progress" });
const countsGroup = (page: Page) => page.getByRole("group", { name: "Cards left" });

/** Opens Japanese's Study from Today, with the layout-shift recorder installed, and waits for the first card drawn. */
async function openStudy(page: Page, options?: SmoothOptions) {
  await openSmooth(page, options);
  await expect(japaneseTile(page).study).toBeVisible();
  await japaneseTile(page).study.click();
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  await waitUntilSettled(page);
}

/** The card host's top and the active card frame's top, in the viewport. */
function cardTops(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector("[data-card-host]");
    const frame = document.querySelector('[data-slot-role="active"] iframe');
    const scroller = host?.closest("[data-screen-scroller]");
    if (!host || !frame || !scroller) throw new Error("no card host, active frame or card area");
    return {
      host: host.getBoundingClientRect().top,
      frame: frame.getBoundingClientRect().top,
      /** Reported, not asserted: a scroll to #answer would move the question (§5.3 allows it "if needed"). */
      scrollTop: scroller.scrollTop,
      hostHeight: host.getBoundingClientRect().height,
    };
  });
}

/** The sum of the remaining counts in the bar. */
async function remaining(page: Page): Promise<number> {
  const counts = await countsGroup(page)
    .locator("[data-kind]")
    .evaluateAll((els) => els.map((e) => Number(e.textContent)));
  return counts.reduce((a, b) => a + b, 0);
}

/** How many answer → next card measures the page has. */
const measureCount = (page: Page) =>
  page.evaluate((name) => performance.getEntriesByName(name).length, ANSWER_TO_NEXT);

/** Shows the answer and waits until it is drawn and its fade has finished. */
async function reveal(page: Page) {
  await page.keyboard.press("Space");
  await expect(goodButton(page)).toBeVisible();
  await waitForCardFrames(page);
  await waitUntilSettled(page);
}

/** Answers Good and waits until the next card is drawn and still. */
async function answerGood(page: Page) {
  const before = await measureCount(page);
  await page.keyboard.press("3");
  await expect.poll(() => measureCount(page)).toBe(before + 1);
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  await waitUntilSettled(page);
}

test("rule 1: the question stays put on reveal, and the next card takes the same place", async ({
  page,
}) => {
  await openStudy(page);
  const question = await cardTops(page);
  await reveal(page);
  const answer = await cardTops(page);
  await answerGood(page);
  const next = await cardTops(page);
  note("tops", { question, answer, next });

  expect
    .soft(Math.abs(answer.host - question.host), "card host top: question → answer")
    .toBeLessThan(0.5);
  expect
    .soft(Math.abs(answer.frame - question.frame), "card frame top: question → answer")
    .toBeLessThan(0.5);
  expect
    .soft(Math.abs(next.host - question.host), "card host top: first → next card")
    .toBeLessThan(0.5);
  expect
    .soft(Math.abs(next.frame - question.frame), "card frame top: first → next card")
    .toBeLessThan(0.5);
});

interface SlotSample {
  t: number;
  transform: string;
  opacity: number;
  host: number;
}
type SamplerWindow = Window & { __slotSamples?: SlotSample[]; __slotSampling?: boolean };

test("rule 2: nothing moves during the next card; it starts within 50 ms and fades within 120 ms", async ({
  page,
}) => {
  await openStudy(page);
  await reveal(page);

  // Samples the active slot (whichever slot holds the role that frame) on every animation frame.
  await page.evaluate(() => {
    const w = window as SamplerWindow;
    const samples: SlotSample[] = [];
    w.__slotSamples = samples;
    w.__slotSampling = true;
    const tick = (t: number) => {
      const slot = document.querySelector('[data-slot-role="active"]');
      const host = document.querySelector("[data-card-host]");
      if (slot && host) {
        const style = getComputedStyle(slot);
        samples.push({
          t,
          transform: style.transform,
          opacity: Number(style.opacity),
          host: host.getBoundingClientRect().top,
        });
      }
      if (w.__slotSampling) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const pressedAt = await page.evaluate(() => performance.now());
  await page.keyboard.press("3");
  await expect(showAnswer(page)).toBeEnabled();
  // Sample until 300 ms after the press have been covered (a state: the samples' own clock).
  await expect
    .poll(() =>
      page.evaluate((from) => {
        const s = (window as SamplerWindow).__slotSamples ?? [];
        return (s.at(-1)?.t ?? 0) - from;
      }, pressedAt),
    )
    .toBeGreaterThanOrEqual(300);
  const samples = await page.evaluate(() => {
    const w = window as SamplerWindow;
    w.__slotSampling = false;
    return w.__slotSamples ?? [];
  });
  const answeredAt = await page.evaluate(
    (name) => performance.getEntriesByName(name).at(-1)?.startTime ?? null,
    ANSWER_MARK,
  );
  const after = samples.filter((s) => s.t >= pressedAt);
  // The answered card goes at once (the new active slot shows at opacity 0), then the next fades in.
  const firstFaded = after.findIndex((s) => s.opacity < 1);
  const faded = after[firstFaded];
  const rest = firstFaded < 0 ? [] : after.slice(firstFaded);
  const visible = rest.find((s) => s.opacity > 0);
  const opaque = visible && rest.find((s) => s.t >= visible.t && s.opacity === 1);
  // (a) The fade itself: first frame above 0 → first frame at 1.
  const fadeMs = visible && opaque ? opaque.t - visible.t : null;
  // (b) The start: the answer (its perf mark, at the key press) → first frame above 0.
  const startMs = visible && answeredAt !== null ? visible.t - answeredAt : null;
  const hosts = [...new Set(samples.map((s) => s.host))];
  const round = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
  note("next card", {
    frames: after.length,
    transforms: [...new Set(samples.map((s) => s.transform))],
    opacities: after.map((s) => Math.round(s.opacity * 100) / 100),
    // Each frame's time from the answer mark, to see where (a) and (b) spend theirs.
    frameMs: after.map((s) => round(answeredAt === null ? null : s.t - answeredAt)),
    fadeMs: round(fadeMs),
    startMs: round(startMs),
    hostTops: hosts,
  });

  expect(
    samples.filter((s) => s.transform !== "none").map((s) => s.transform),
    "the active slot's transform during the change",
  ).toEqual([]);
  expect(hosts, "the card host's top during the change").toHaveLength(1);
  expect(answeredAt, "the answer mark of this press").not.toBeNull();
  expect(answeredAt ?? 0, "the answer mark is this press's").toBeGreaterThanOrEqual(pressedAt);
  expect(faded, "a frame where the next card is not yet fully shown").toBeDefined();
  expect(visible, "a frame where the next card shows").toBeDefined();
  expect(opaque, "the next card reaches full opacity").toBeDefined();
  expect
    .soft(fadeMs ?? Infinity, "(a) fade: first frame above 0 → first frame at 1 (ms)")
    .toBeLessThanOrEqual(FADE_BUDGET_MS + FRAME_MS);
  expect
    .soft(startMs ?? Infinity, "(b) start: answer mark → first frame above 0 (ms)")
    .toBeLessThanOrEqual(NEXT_CARD_BUDGET_MS + FRAME_MS);
});

test("rule 3: ten fast answers (the long mock queue) lose none", async ({ page }) => {
  // `?studyQueue=long` (STUDY-MOCK-QUEUE-11): a 12-card queue, so ten answers fit (plan 12 part E).
  await openStudy(page, { query: { studyQueue: "long" } });
  const total = await remaining(page);
  const answers = 10;
  // One card is left unanswered so the reviewer (bar, counts, slots) is still there to read.
  expect(total, "cards in the long mock queue").toBeGreaterThan(answers);

  const start = await page.evaluate(() => performance.now());
  for (let i = 0; i < answers; i++) {
    await page.keyboard.press("Space");
    await page.keyboard.press("3");
  }
  const end = await page.evaluate(() => performance.now());
  await waitUntilSettled(page);
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  await waitUntilSettled(page);

  const left = await remaining(page);
  const valueNow = await sessionBar(page).getAttribute("aria-valuenow");
  const measures = await measureCount(page);
  const opacities = await page
    .locator("[data-slot-role]")
    .evaluateAll((els) => els.map((e) => Number(getComputedStyle(e).opacity)));
  note("fast answers", {
    total,
    answers,
    keysMs: Math.round(end - start),
    left,
    valueNow,
    measures,
    opacities,
  });

  expect(end - start, "time to press the keys").toBeLessThan(1000);
  expect(left, "remaining count after the answers").toBe(total - answers);
  expect(Number(valueNow), "session bar aria-valuenow").toBe(Math.round((answers / total) * 100));
  expect(measures, "answer → next card measures (one per answer)").toBe(answers);
  expect(
    opacities.filter((o) => o > 0 && o < 1),
    "slots left half-faded after settling",
  ).toEqual([]);
});

/** The x of the bar's parts that must not move, and the session bar's box. */
function barPositions(page: Page) {
  return study(page)
    .locator("header")
    .evaluate((header) => {
      const x = (el: Element | null) => el?.getBoundingClientRect().left ?? null;
      const bar = header.querySelector('[role="progressbar"]')?.getBoundingClientRect();
      return {
        path: x(header.querySelector("h2")),
        counts: x(header.querySelector('[role="group"][aria-label="Cards left"]')),
        menu: x(header.querySelector('button[aria-haspopup="menu"]')),
        chip: x(header.querySelector("[data-undo-chip]")),
        barX: bar?.left ?? null,
        barWidth: bar?.width ?? null,
      };
    });
}

test("rule 4: no layout shift while the undo chip comes and goes", async ({ page }) => {
  // The chip lives 5 s on the app's own timer (real clock).
  test.setTimeout(30_000);
  await openStudy(page);
  const chip = study(page).locator("[data-undo-chip]");
  await expect(chip).toHaveAttribute("inert");
  const before = await barPositions(page);
  await resetShifts(page);
  const from = await page.evaluate(() => performance.now());

  await reveal(page);
  await answerGood(page);
  await expect(chip).not.toHaveAttribute("inert");
  await expect(chip).toHaveCSS("opacity", "1");
  const live = await barPositions(page);
  const chipIn = await page.evaluate(() => performance.now());

  await expect(chip).toHaveAttribute("inert", "", { timeout: 10_000 });
  await expect(chip).toHaveCSS("opacity", "0");
  await waitUntilSettled(page);
  const gone = await barPositions(page);
  // Input-flagged shifts count too: the rule is no shift at all.
  const all = await readShifts(page, { includeInput: true, from });
  const expiry = await readShifts(page, { includeInput: true, from: chipIn });
  note("bar", {
    before,
    live,
    gone,
    shiftSum: all.sum,
    expirySum: expiry.sum,
    shifts: all.entries,
  });

  expect(before.path, "a deck path in the bar").not.toBeNull();
  expect(before.menu, "a menu button in the bar").not.toBeNull();
  expect.soft(live, "bar positions while the chip is live").toEqual(before);
  expect.soft(gone, "bar positions after the chip left").toEqual(before);
  expect.soft(expiry.sum, "layout shift sum while the chip expires").toBe(0);
  expect.soft(all.sum, "layout shift sum (reveal + answer + chip in + chip out)").toBe(0);
});

test("rule 5: answer → next card under 50 ms", async ({ page }) => {
  await openStudy(page);
  const total = await remaining(page);
  const answers = Math.min(5, total - 1);
  for (let i = 0; i < answers; i++) {
    await reveal(page);
    await answerGood(page);
  }
  const durations = await page.evaluate(
    (name) => performance.getEntriesByName(name).map((e) => e.duration),
    ANSWER_TO_NEXT,
  );
  const sorted = [...durations].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? Infinity;
  // The middle answers: the first can pay one-off work (a frame's first render), the last none.
  const middle = durations.slice(1, -1);
  const maxMiddle = Math.max(...middle);
  note("answer → next (ms)", {
    durations: durations.map((d) => Math.round(d * 10) / 10),
    median: Math.round(median * 10) / 10,
    maxMiddle: Math.round(maxMiddle * 10) / 10,
  });

  expect(durations, "one measure per answer").toHaveLength(answers);
  expect(median, "median answer → next card (ms)").toBeLessThan(NEXT_CARD_BUDGET_MS);
  expect(maxMiddle, "max of the middle answers (ms)").toBeLessThan(NEXT_CARD_BUDGET_MS);
});
