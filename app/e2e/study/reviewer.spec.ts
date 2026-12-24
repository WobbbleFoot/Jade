/// <reference lib="dom" />
/**
 * The Study screen's motion and stability rules, in the mock app (DESIGN_SYSTEM §2.5 "Budget by
 * frequency", §5.3): the card tile is anchored at its top edge, so the reveal does not move the
 * question and the next card comes in the same place; the next card only fades in (100 ms, no
 * movement); fast answers are all counted; the undo chip comes and goes without moving anything in
 * the bar; answer → next card stays under 50 ms; and a message never lies on the answer bar.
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
/**
 * Rules 2 and 3 count frames and in-page key gaps, not wall-clock ms (FLAKE-REVIEWER-TIMING): a
 * busy runner stretches the time between frames and between Playwright's key presses, but not
 * the number of frames the app needs or the page's own key timestamps.
 *
 * Rule 2 (b): the next card shows within 2 animation frames of the answer's commit (the first
 * frame whose active slot is a different one). Counted from the commit, not the key's mark: under
 * contention the commit itself can span frames, and rule 5 already guards answer → next in ms.
 */
const COMMIT_TO_VISIBLE_FRAMES = 2;
/** Rule 2 (a): first visible → first opaque within the 120 ms fade in frames, plus the sampler's one. */
const FADE_FRAMES = Math.ceil(FADE_BUDGET_MS / FRAME_MS) + 1;
/**
 * Proof hooks, OFF unless set (FLAKE-REVIEWER-TIMING red runs; the app is never changed):
 * - `slow-start`: rule 2 holds the next card at opacity 0 for 6 frames after the answer's commit.
 * - `slow-keys`: rule 3 waits 200 ms before each key press.
 */
const MUTATE = process.env.REVIEWER_MUTATE ?? "";
// The proof hooks weaken nothing in CI: a stray REVIEWER_MUTATE there stops the run.
if (MUTATE !== "" && process.env.CI)
  throw new Error("REVIEWER_MUTATE is a local proof hook; it must not be set in CI");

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
  await startStudy(page);
}

/** From Today: opens Japanese's Study and waits for the first card drawn. */
async function startStudy(page: Page) {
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
  /** Which of the three slot elements is the active one (its index among `[data-slot-role]`). */
  slot: number;
}
type SamplerWindow = Window & {
  __slotSamples?: SlotSample[];
  __slotSampling?: boolean;
  /** The active slot's index when the answer key went down (before the app handled it). */
  __slotAtKey?: number;
};

test("rule 2: nothing moves during the next card; it shows within 2 frames of the answer's commit and fades within 120 ms", async ({
  page,
}) => {
  await openStudy(page);
  await reveal(page);

  if (MUTATE === "slow-start") {
    // PROOF HOOK (REVIEWER_MUTATE=slow-start, off by default): from the answer key on, holds the
    // active slot at opacity 0 until 6 frames after the active slot changed (the commit), then
    // lets the app's own fade run. (b) must go red.
    await page.evaluate(() => {
      const active = () => document.querySelector('[data-slot-role="active"]');
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== "3") return;
        window.removeEventListener("keydown", onKey, true);
        const answered = active();
        const hold = document.createElement("style");
        hold.textContent =
          '[data-slot-role="active"] { opacity: 0 !important; transition: none !important; }';
        document.head.append(hold);
        let frames = 6;
        // A cap, so a commit that never comes cannot leave the card hidden.
        let cap = 120;
        const tick = () => {
          cap -= 1;
          if (active() !== answered) frames -= 1;
          if (frames > 0 && cap > 0) requestAnimationFrame(tick);
          else hold.remove();
        };
        requestAnimationFrame(tick);
      };
      window.addEventListener("keydown", onKey, true);
    });
  }

  // Samples the active slot (whichever slot holds the role that frame) on every animation frame.
  await page.evaluate(() => {
    const w = window as SamplerWindow;
    const samples: SlotSample[] = [];
    w.__slotSamples = samples;
    w.__slotSampling = true;
    const activeIndex = () => {
      const slots = [...document.querySelectorAll("[data-slot-role]")];
      return slots.findIndex((s) => s.getAttribute("data-slot-role") === "active");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "3") return;
      window.removeEventListener("keydown", onKey, true);
      w.__slotAtKey = activeIndex();
    };
    window.addEventListener("keydown", onKey, true);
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
          slot: activeIndex(),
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
  const { samples, slotAtKey } = await page.evaluate(() => {
    const w = window as SamplerWindow;
    w.__slotSampling = false;
    return { samples: w.__slotSamples ?? [], slotAtKey: w.__slotAtKey ?? null };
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
  // (a) The fade itself: first frame above 0 → first frame at 1, in frames (and ms, for the note).
  const fadeFrames = visible && opaque ? rest.indexOf(opaque) - rest.indexOf(visible) : null;
  const fadeMs = visible && opaque ? opaque.t - visible.t : null;
  // (b) The start, from the answer's commit: the first frame at or after the answer mark whose
  // active slot is not the one active at the key press → the first frame above 0, in frames.
  const change =
    answeredAt === null || slotAtKey === null
      ? undefined
      : samples.find((s) => s.t >= answeredAt && s.slot !== slotAtKey);
  const commitToVisible =
    change && visible ? samples.indexOf(visible) - samples.indexOf(change) : null;
  // For the note: from the answer mark (its perf mark, at the key press) → first frame above 0.
  // How many frames from the mark on came before it (a frame's rAF time can precede a mark set
  // within that frame, so a frame stamped before the mark counts as none), and the ms.
  const startFrames =
    visible && answeredAt !== null
      ? samples.filter((s) => s.t >= answeredAt && s.t < visible.t).length
      : null;
  const startMs = visible && answeredAt !== null ? visible.t - answeredAt : null;
  const hosts = [...new Set(samples.map((s) => s.host))];
  const round = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
  note("next card", {
    frames: after.length,
    transforms: [...new Set(samples.map((s) => s.transform))],
    opacities: after.map((s) => Math.round(s.opacity * 100) / 100),
    // Each frame's time from the answer mark, to see where (a) and (b) spend theirs.
    frameMs: after.map((s) => round(answeredAt === null ? null : s.t - answeredAt)),
    fadeFrames,
    fadeMs: round(fadeMs),
    slots: after.map((s) => s.slot),
    slotAtKey,
    changeMs: round(change && answeredAt !== null ? change.t - answeredAt : null),
    commitToVisible,
    startFrames,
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
  expect(slotAtKey, "the active slot when the answer key went down").not.toBeNull();
  expect(change, "a frame from the answer mark on where another slot is active").toBeDefined();
  expect
    .soft(fadeFrames ?? Infinity, "(a) fade: first frame above 0 → first frame at 1 (frames)")
    .toBeLessThanOrEqual(FADE_FRAMES);
  expect
    .soft(
      commitToVisible ?? Infinity,
      "(b) start: frames from the answer's commit (active slot changed) to the first frame above 0",
    )
    .toBeLessThanOrEqual(COMMIT_TO_VISIBLE_FRAMES);
});

interface KeyPress {
  key: string;
  /** The event's own time stamp (when the input was made, in the page's clock). */
  t: number;
}
type KeyWindow = Window & { __keyPresses?: KeyPress[] };

/** Init script: records Space and "3" key downs on the top window, before any app handler. */
function installKeyRecorder() {
  if (window.top !== window) return;
  const presses: KeyPress[] = [];
  (window as KeyWindow).__keyPresses = presses;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === " " || e.key === "3") presses.push({ key: e.key, t: e.timeStamp });
    },
    { capture: true },
  );
}

test("rule 3: ten fast answers (the long mock queue) lose none", async ({ page }) => {
  await page.addInitScript(installKeyRecorder);
  // `?studyQueue=long` (STUDY-MOCK-QUEUE-11): a 12-card queue, so ten answers fit (plan 12 part E).
  await openStudy(page, { query: { studyQueue: "long" } });
  const total = await remaining(page);
  const answers = 10;
  // One card is left unanswered so the reviewer (bar, counts, slots) is still there to read.
  expect(total, "cards in the long mock queue").toBeGreaterThan(answers);

  await page.evaluate(() => {
    (window as KeyWindow).__keyPresses?.splice(0);
  });
  const start = await page.evaluate(() => performance.now());
  for (let i = 0; i < answers; i++) {
    // PROOF HOOK (REVIEWER_MUTATE=slow-keys, off by default): a slow sender. The key-gap check must go red.
    if (MUTATE === "slow-keys") await page.waitForTimeout(200);
    await page.keyboard.press("Space");
    if (MUTATE === "slow-keys") await page.waitForTimeout(200);
    await page.keyboard.press("3");
  }
  const end = await page.evaluate(() => performance.now());
  const presses = await page.evaluate(() => (window as KeyWindow).__keyPresses ?? []);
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
  // The gaps between consecutive presses, by the page's own event times.
  const gaps = presses.slice(1).map((p, i) => p.t - (presses[i]?.t ?? p.t));
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const medianGap = sortedGaps[Math.floor((sortedGaps.length - 1) / 2)] ?? Infinity;
  const pageKeysMs = (presses.at(-1)?.t ?? 0) - (presses[0]?.t ?? 0);
  note("fast answers", {
    total,
    answers,
    // Wall clock, with Playwright's round trips: reported, not asserted.
    keysMs: Math.round(end - start),
    pageKeysMs: Math.round(pageKeysMs),
    gapsMs: gaps.map((g) => Math.round(g)),
    medianGapMs: Math.round(medianGap * 10) / 10,
    left,
    valueNow,
    measures,
    opacities,
  });

  // First: the recorder saw every press (a key the page never saw would make the gaps vacuous).
  expect(
    presses.map((p) => p.key),
    "key presses the page saw, in order",
  ).toEqual(Array.from({ length: answers }, () => [" ", "3"]).flat());
  // Fast: each press lands while the previous card is still arriving (within the fade budget).
  expect(
    medianGap,
    "median gap between consecutive key presses (ms, page clock)",
  ).toBeLessThanOrEqual(FADE_BUDGET_MS);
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

/** The box of the header and of each part of the bar, the undo chip's own included. */
function headerBoxes(page: Page) {
  return study(page)
    .locator("header")
    .evaluate((header) => {
      const box = (el: Element) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      };
      const chip = header.querySelector("[data-undo-chip]");
      return {
        header: box(header),
        parts: [...header.children].map(box),
        chip: chip && box(chip),
      };
    });
}

test("rule 4: no layout shift while the undo chip comes and goes", async ({ page }) => {
  // The chip lives 5 s on the app's own timer (real clock).
  test.setTimeout(30_000);
  await openStudy(page);
  const chip = study(page).locator("[data-undo-chip]");
  const lastName = study(page).locator("[data-last-rating]");
  await expect(chip).toHaveAttribute("inert");
  const before = await barPositions(page);
  const boxesBefore = await headerBoxes(page);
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
  // The answer's name takes the chip's place in its slot (PROGRESS-LAST-RATING-TEXT).
  await expect.soft(lastName, "the last answer's name after the chip left").toHaveText("Good");
  await expect.soft(lastName).toBeVisible();
  await expect.soft(lastName).toHaveCSS("opacity", "1");
  await waitUntilSettled(page);
  const gone = await barPositions(page);
  const boxesGone = await headerBoxes(page);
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
  expect
    .soft(boxesGone, "the header's boxes with the name in the chip's slot")
    .toEqual(boxesBefore);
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

/** The gap between a message and the answer bar (the toast viewport's own padding, 16 px). */
const MESSAGE_GAP_PX = 16;

/** The message's box and the answer bar's (the whole footer), in the viewport. */
function messageAndBar(page: Page) {
  return page.evaluate(() => {
    const message = document.querySelector("[data-toast-id]");
    const bar = document.querySelector("[data-answer-bar]")?.closest("footer");
    if (!message || !bar) throw new Error("no message or no answer bar");
    const { top, bottom } = message.getBoundingClientRect();
    const of = bar.getBoundingClientRect();
    return { message: { top, bottom }, bar: { top: of.top, bottom: of.bottom } };
  });
}

/** `openStudy` at the largest text size, saved on the device (`openSmooth` has no text size), with Reduce Motion. */
async function openLargest(page: Page) {
  await page.addInitScript(() => {
    const prefs = { colorScheme: "light", reduceMotion: "on", textSize: "xlarge" };
    localStorage.setItem("jade.appearance.v2", JSON.stringify(prefs));
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "xlarge");
  await startStudy(page);
}

// The bar is taller at the largest text size, and the message must follow it.
for (const { name, open } of [
  { name: "default text size", open: openStudy },
  { name: "largest text size", open: openLargest },
]) {
  test(`rule 6: after Undo the message leaves the answer bar free (${name})`, async ({ page }) => {
    await open(page);
    await reveal(page);
    await answerGood(page);
    await page.keyboard.press("z");
    const message = page.locator("[data-toast-id]").filter({ hasText: "Undid Answer" });
    // The pointer on the message holds its 4 s timer, so a slow runner can't lose it.
    await message.hover();
    await expect(showAnswer(page)).toBeEnabled();
    await waitForCardFrames(page);
    await waitUntilSettled(page);

    const question = await messageAndBar(page);
    const box = await showAnswer(page).boundingBox();
    if (!box) throw new Error("Show Answer has no box");
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const hit = await page.evaluate(({ x, y }) => {
      const at = document.elementFromPoint(x, y);
      return at?.closest("button")?.hasAttribute("data-show-answer") === true
        ? "Show Answer"
        : (at?.closest("[data-toast-id]")?.textContent ?? at?.tagName ?? "nothing");
    }, centre);
    expect(hit, "what a click at the centre of Show Answer lands on").toBe("Show Answer");

    // A plain click at that point, not on the locator: it goes to whatever is there.
    await page.mouse.click(centre.x, centre.y);
    await expect(goodButton(page)).toBeVisible();
    await message.hover();
    await waitForCardFrames(page);
    await waitUntilSettled(page);
    const answer = await messageAndBar(page);
    note("message and bar", { question, answer });

    for (const [side, { message: m, bar }] of Object.entries({ question, answer })) {
      expect.soft(m.bottom, `${side}: the message ends above the bar`).toBeLessThanOrEqual(bar.top);
      expect
        .soft(Math.abs(bar.top - m.bottom - MESSAGE_GAP_PX), `${side}: 16 px above the bar`)
        .toBeLessThan(1);
    }
    expect.soft(answer.bar, "the bar has one height in both phases").toEqual(question.bar);
  });
}
