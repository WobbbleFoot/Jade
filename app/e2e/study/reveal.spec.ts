/// <reference lib="dom" />
/**
 * STUDY-REVEAL-JITTER (DESIGN_SYSTEM §5.3 Reveal): when the answer is revealed, no frame may show
 * the answer clipped at the question's height, and the question does not move.
 *
 * The frame replaces `#qa` and posts `drawn`; the host then grows the iframe and the tile. If the
 * frame paints its new content before the host's height lands, the answer shows cut off at the old
 * height for a few frames, then the tile jumps (seen in WebKit, the Linux webview's engine). A slow
 * machine makes that gap long; here a 60 ms busy task right after each `drawn` (scheduled as a
 * later task, like a late React commit, so the host's own message handler is not blocked and a
 * rendering update can run in between) makes it deterministic.
 *
 * Runs in the `chromium` and `webkit` projects. Imports Playwright's own `test` (not `../impact`):
 * the impact recorder's coverage would slow the page and the sampler measures frames. The only
 * timed wait is the sampler's window after the key press; every other wait is for a state.
 */
import { type Frame, type Page, expect, test } from "@playwright/test";
import { waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { japaneseTile } from "../nav/helpers";
import { note, openSmooth } from "../smooth/helpers";

/** How long the slow "commit" after each `drawn` blocks the host's main thread. */
const SLOW_COMMIT_MS = 60;
/** How long the frame samples after the answer is in, every animation frame. */
const SAMPLE_MS = 400;
/** Opacity at or under this counts as hidden. */
const HIDDEN = 0.01;
/** Sub-pixel tolerance for the question's text box. */
const STILL_PX = 0.5;
/** Reveals checked per run (answer 3 to move to the next card). */
const ROUNDS = 5;

// One after the other in one worker: a second page sampling at the same time slows both.
test.describe.configure({ mode: "default" });

interface Sample {
  /** Time since the page's time origin shared by host and frame (performance.timeOrigin based). */
  t: number;
  innerHeight: number;
  scrollHeight: number;
  hasAnswer: boolean;
  /** Text runs below `#answer`. */
  targets: number;
  /** The most visible of them: product of the opacities of its ancestors up to `#qa`. */
  maxOpacity: number;
  /** The first text run's box (the question's), or null when there is none. */
  first: { top: number; left: number } | null;
}

const showAnswer = (page: Page) => page.getByRole("button", { name: "Show Answer" });

/** Installs the slow commit on the host: every `drawn` schedules a 60 ms busy task. */
async function installSlowCommit(page: Page, enabled: boolean) {
  await page.evaluate(
    ({ ms, on }) => {
      const w = window as unknown as { __press?: number };
      addEventListener(
        "keydown",
        (e) => {
          if (e.key === " ") w.__press ??= performance.timeOrigin + performance.now();
        },
        true,
      );
      if (!on) return;
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const start = performance.now();
        while (performance.now() - start < ms) {
          /* the late commit */
        }
      };
      addEventListener(
        "message",
        (e) => {
          const d = e.data as { type?: unknown } | null;
          if (d && typeof d === "object" && d.type === "drawn") channel.port2.postMessage(0);
        },
        true,
      );
    },
    { ms: SLOW_COMMIT_MS, on: enabled },
  );
}

async function activeFrame(page: Page): Promise<Frame> {
  const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const frame = await handle.contentFrame();
  if (!frame) throw new Error("no active card frame");
  return frame;
}

/** Starts the per-frame sampler inside the card frame; it stops itself after `SAMPLE_MS`. */
async function startSampler(frame: Frame) {
  await frame.evaluate((ms) => {
    const w = window as unknown as { __samples: unknown[]; __sampled: boolean };
    w.__samples = [];
    w.__sampled = false;
    const now = () => performance.timeOrigin + performance.now();
    let started: number | null = null;
    const tick = () => {
      const qa = document.getElementById("qa");
      const answer = document.getElementById("answer");
      let first: { top: number; left: number } | null = null;
      let targets = 0;
      let maxOpacity = 0;
      if (qa) {
        const walker = document.createTreeWalker(qa, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const parent = n.parentElement;
          if (!(n.textContent ?? "").trim() || parent?.closest("script,style")) continue;
          if (!first) {
            const range = document.createRange();
            range.selectNodeContents(n);
            const box = range.getBoundingClientRect();
            first = { top: box.top, left: box.left };
          }
          if (answer && answer.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) {
            let opacity = 1;
            for (let el = parent; el && el !== qa.parentElement; el = el.parentElement)
              opacity *= Number(getComputedStyle(el).opacity);
            targets += 1;
            maxOpacity = Math.max(maxOpacity, opacity);
          }
        }
      }
      const t = now();
      w.__samples.push({
        t,
        innerHeight,
        scrollHeight: document.body.scrollHeight,
        hasAnswer: answer !== null,
        targets,
        maxOpacity,
        first,
      });
      // The window starts when the answer is in (the key press reaches the host, not the frame);
      // samples before it are the question's baseline.
      if (started === null && answer) started = t;
      if (started !== null && t - started >= ms) w.__sampled = true;
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, SAMPLE_MS);
  // The question's baseline is in before the key press.
  await frame.waitForFunction(
    () => (window as unknown as { __samples: unknown[] }).__samples.length > 0,
  );
}

async function readSamples(frame: Frame): Promise<Sample[]> {
  await frame.waitForFunction(() => (window as unknown as { __sampled: boolean }).__sampled);
  return frame.evaluate(() => (window as unknown as { __samples: Sample[] }).__samples);
}

/** The largest gap between two answer samples, in ms (WebKit may throttle a frame's rAF). */
const gaps = (samples: Sample[]) =>
  String(Math.round(Math.max(0, ...samples.slice(1).map((s, i) => s.t - (samples[i]?.t ?? s.t)))));

async function revealRounds(page: Page, slow: boolean) {
  await openSmooth(page);
  await japaneseTile(page).study.click();
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  await waitUntilSettled(page);
  await installSlowCommit(page, slow);
  const results: { clipped: number; dips: number; moved: number; summary: string }[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const frame = await activeFrame(page);
    await page.evaluate(() => {
      delete (window as unknown as { __press?: number }).__press;
    });
    await startSampler(frame);
    await page.keyboard.press("Space");
    const samples = await readSamples(frame);
    const press = await page.evaluate(
      () => (window as unknown as { __press?: number }).__press ?? Number.NaN,
    );

    // Not vacuous: the sampler ran, the question had text, the answer arrived with text below #answer.
    expect(Number.isFinite(press), "the Space press was seen").toBe(true);
    const before = samples.filter((s) => !s.hasAnswer);
    const after = samples.filter((s) => s.hasAnswer);
    expect(before.length, "question samples").toBeGreaterThan(0);
    expect(after.length, "answer samples").toBeGreaterThan(1);
    expect(
      after.every((s) => s.targets > 0),
      "text below #answer in every answer sample",
    ).toBe(true);
    const baseline = before.at(-1)?.first;
    expect(baseline, "the question's text box").toBeTruthy();
    // The answer ends up shown, fully, at its full height.
    const last = after.at(-1);
    expect(last && last.innerHeight >= last.scrollHeight, "the frame grew to the answer").toBe(
      true,
    );
    expect(
      after.some((s) => s.maxOpacity > HIDDEN),
      "the answer became visible",
    ).toBe(true);

    const clipped = after.filter((s) => s.maxOpacity > HIDDEN && s.scrollHeight > s.innerHeight);
    // A fade in: the answer's opacity only goes up (a one-keyframe `[{ opacity: 0 }]` is a fade
    // OUT from the underlying 1, then a snap back to 1).
    const dips = after.filter((s, i) => i > 0 && s.maxOpacity < (after[i - 1]?.maxOpacity ?? 0));
    const firstVisible = after.find((s) => s.maxOpacity > HIDDEN);
    const moved = Math.max(
      ...after.map((s) =>
        s.first && baseline
          ? Math.max(Math.abs(s.first.top - baseline.top), Math.abs(s.first.left - baseline.left))
          : Infinity,
      ),
    );
    const visibleMs = firstVisible ? Math.round(firstVisible.t - press) : null;
    const summary =
      `round ${String(round)} slow=${String(slow)}: clipped frames ${String(clipped.length)}` +
      ` (${clipped.map((s) => `${String(s.scrollHeight)}>${String(s.innerHeight)}`).join(" ")}),` +
      ` opacity dips ${String(dips.length)},` +
      ` Space→answer visible ${String(visibleMs)} ms, question moved ${moved.toFixed(2)} px,` +
      ` ${String(after.length)} answer frames, largest gap ${gaps(after)} ms`;
    note("reveal", summary);
    results.push({ clipped: clipped.length, dips: dips.length, moved, summary });

    await page.keyboard.press("3");
    await expect(showAnswer(page)).toBeEnabled();
    await waitForCardFrames(page);
    await waitUntilSettled(page);
  }
  return results;
}

test("the answer is never shown clipped at the question's height, and the question stays put (slow commit)", async ({
  page,
}) => {
  const results = await revealRounds(page, true);
  for (const r of results) {
    expect(r.clipped, `frames showing the answer clipped; ${r.summary}`).toBe(0);
    expect(r.dips, `frames where the answer got fainter; ${r.summary}`).toBe(0);
    expect(r.moved, `question text box movement (px); ${r.summary}`).toBeLessThanOrEqual(STILL_PX);
  }
});

test("the reveal without a slow commit: never clipped, question still", async ({ page }) => {
  const results = await revealRounds(page, false);
  for (const r of results) {
    expect(r.clipped, `frames showing the answer clipped; ${r.summary}`).toBe(0);
    expect(r.dips, `frames where the answer got fainter; ${r.summary}`).toBe(0);
    expect(r.moved, `question text box movement (px); ${r.summary}`).toBeLessThanOrEqual(STILL_PX);
  }
});
