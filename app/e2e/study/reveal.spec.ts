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
/** How late the delayed answer image arrives (review round 1: an image that loads in ~800 ms). */
const IMAGE_DELAY_MS = 800;
/** The delayed image's file name (served from the media base, whatever host it is on), and its height. */
const SLOW_IMAGE = "jade-reveal-slow.svg";
const SLOW_IMAGE_PX = 200;
/** The reveal fade's length (runtime.ts REVEAL_MS, DESIGN_SYSTEM §5.3), the same under Reduce Motion. */
const REVEAL_MS = 120;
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

/** Starts the per-frame sampler inside the card frame; it stops itself `sampleMs` after the answer is in. */
async function startSampler(frame: Frame, sampleMs: number) {
  await frame.evaluate((ms) => {
    const w = window as unknown as {
      __samples: unknown[];
      __sampled: boolean;
      __fades?: { duration: unknown; finished: boolean }[];
    };
    w.__samples = [];
    w.__sampled = false;
    // Records the opacity animations the frame starts (the reveal fade) and whether each ran to
    // its end: a check that does not depend on catching a 120 ms fade between rAF gaps.
    if (!w.__fades) {
      const animate = Object.getOwnPropertyDescriptor(Element.prototype, "animate")
        ?.value as Element["animate"];
      Element.prototype.animate = function (this: Element, keyframes, options) {
        const a = animate.call(this, keyframes, options);
        if (JSON.stringify(keyframes).includes("opacity")) {
          const fade = {
            duration: typeof options === "object" ? options.duration : options,
            finished: false,
          };
          w.__fades?.push(fade);
          a.finished.then(
            () => (fade.finished = true),
            () => undefined,
          );
        }
        return a;
      };
    }
    w.__fades = [];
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
  }, sampleMs);
  // The question's baseline is in before the key press.
  await frame.waitForFunction(
    () => (window as unknown as { __samples: unknown[] }).__samples.length > 0,
  );
}

async function readSamples(
  frame: Frame,
): Promise<{ samples: Sample[]; fades: { duration: unknown; finished: boolean }[] }> {
  await frame.waitForFunction(() => (window as unknown as { __sampled: boolean }).__sampled);
  return frame.evaluate(() => {
    const w = window as unknown as {
      __samples: Sample[];
      __fades: { duration: unknown; finished: boolean }[];
    };
    return { samples: w.__samples, fades: w.__fades };
  });
}

/** The largest gap between two answer samples, in ms (WebKit may throttle a frame's rAF). */
const gaps = (samples: Sample[]) =>
  String(Math.round(Math.max(0, ...samples.slice(1).map((s, i) => s.t - (samples[i]?.t ?? s.t)))));

/**
 * Puts a slow image at the end of every answer: an init script in the card frame appends it to
 * each answer `render` before the runtime reads it, and the media request answers after
 * `IMAGE_DELAY_MS`. The card's HTML and CSS in the collection are untouched.
 */
async function installSlowImage(page: Page) {
  // Any query: each answer asks for its own URL, so no round finds the image in the cache.
  await page.route(new RegExp(`/${SLOW_IMAGE.replace(".", "\\.")}(\\?|$)`), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, IMAGE_DELAY_MS));
    await route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="${String(SLOW_IMAGE_PX)}"/>`,
    });
  });
  await page.addInitScript((name) => {
    if (!location.pathname.endsWith("/card-frame/frame.html")) return;
    addEventListener(
      "message",
      (e) => {
        const d = e.data as { type?: unknown; payload?: { side?: unknown; html?: unknown } } | null;
        if (d?.type !== "render" || d.payload?.side !== "answer") return;
        if (typeof d.payload.html === "string")
          d.payload.html += `<div><img src="${name}?r=${Math.random().toString(36).slice(2)}" alt=""></div>`;
      },
      true,
    );
  }, SLOW_IMAGE);
}

interface RevealOptions {
  /** A 60 ms busy task after each `drawn` (a late React commit). */
  slow: boolean;
  reduceMotion?: boolean;
  /** Every answer ends with an image that loads in `IMAGE_DELAY_MS`. */
  slowImage?: boolean;
}

async function revealRounds(
  page: Page,
  { slow, reduceMotion = false, slowImage = false }: RevealOptions,
) {
  if (slowImage) await installSlowImage(page);
  await openSmooth(page, { reduceMotion });
  await japaneseTile(page).study.click();
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  await waitUntilSettled(page);
  await installSlowCommit(page, slow);
  const sampleMs = slowImage ? SAMPLE_MS + IMAGE_DELAY_MS * 2 : SAMPLE_MS;
  const label = `slow=${String(slow)}${reduceMotion ? " reduceMotion" : ""}${slowImage ? " slowImage" : ""}`;
  const results: {
    visibleMs: number | null;
    clipped: number;
    dips: number;
    grew: number;
    fading: number;
    fades: { duration: unknown; finished: boolean }[];
    moved: number;
    summary: string;
  }[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const frame = await activeFrame(page);
    await page.evaluate(() => {
      delete (window as unknown as { __press?: number }).__press;
    });
    await startSampler(frame, sampleMs);
    await page.keyboard.press("Space");
    const { samples, fades } = await readSamples(frame);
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
    // The answer ends up shown, fully, at its full height (with the image, when there is one).
    const last = after.at(-1);
    expect(last && last.innerHeight >= last.scrollHeight, "the frame grew to the answer").toBe(
      true,
    );
    if (slowImage)
      expect(last?.scrollHeight ?? 0, "the delayed image is in").toBeGreaterThan(SLOW_IMAGE_PX);
    expect(
      after.some((s) => s.maxOpacity > HIDDEN),
      "the answer became visible",
    ).toBe(true);

    const clipped = after.filter((s) => s.maxOpacity > HIDDEN && s.scrollHeight > s.innerHeight);
    // A fade in: the answer's opacity only goes up (a one-keyframe `[{ opacity: 0 }]` is a fade
    // OUT from the underlying 1, then a snap back to 1).
    const dips = after.filter((s, i) => i > 0 && s.maxOpacity < (after[i - 1]?.maxOpacity ?? 0));
    // Frames caught mid-fade: the fade ran (not a cut).
    const fading = after.filter((s) => s.maxOpacity > HIDDEN && s.maxOpacity < 1 - HIDDEN);
    const firstVisible = after.find((s) => s.maxOpacity > HIDDEN);
    // Once the answer shows, the card does not grow under it (an image arriving late would make
    // the tile jump after the fade).
    const grew = firstVisible
      ? after.filter((s) => s.t > firstVisible.t && s.scrollHeight > firstVisible.scrollHeight + 1)
      : [];
    const moved = Math.max(
      ...after.map((s) =>
        s.first && baseline
          ? Math.max(Math.abs(s.first.top - baseline.top), Math.abs(s.first.left - baseline.left))
          : Infinity,
      ),
    );
    const visibleMs = firstVisible ? Math.round(firstVisible.t - press) : null;
    const summary =
      `round ${String(round)} ${label}: clipped frames ${String(clipped.length)}` +
      ` (${clipped.map((s) => `${String(s.scrollHeight)}>${String(s.innerHeight)}`).join(" ")}),` +
      ` opacity dips ${String(dips.length)}, mid-fade frames ${String(fading.length)},` +
      ` fades ${String(fades.length)} (ran to the end ${String(fades.filter((f) => f.finished).length)}, ms ${fades.map((f) => String(f.duration)).join("/")}),` +
      ` grew after visible ${String(grew.length)} (${String(firstVisible?.scrollHeight)}→${String(last?.scrollHeight)}),` +
      ` Space→answer visible ${String(visibleMs)} ms, question moved ${moved.toFixed(2)} px,` +
      ` ${String(after.length)} answer frames, largest gap ${gaps(after)} ms`;
    note("reveal", summary);
    results.push({
      visibleMs,
      clipped: clipped.length,
      dips: dips.length,
      grew: grew.length,
      fading: fading.length,
      fades,
      moved,
      summary,
    });

    await page.keyboard.press("3");
    await expect(showAnswer(page)).toBeEnabled();
    await waitForCardFrames(page);
    await waitUntilSettled(page);
  }
  return results;
}

function expectSteadyReveal(results: Awaited<ReturnType<typeof revealRounds>>) {
  for (const r of results) {
    expect(r.clipped, `frames showing the answer clipped; ${r.summary}`).toBe(0);
    expect(r.dips, `frames where the answer got fainter; ${r.summary}`).toBe(0);
    expect(r.grew, `frames where the card grew after the answer showed; ${r.summary}`).toBe(0);
    expect(r.moved, `question text box movement (px); ${r.summary}`).toBeLessThanOrEqual(STILL_PX);
  }
}

test("the answer is never shown clipped at the question's height, and the question stays put (slow commit)", async ({
  page,
}) => {
  expectSteadyReveal(await revealRounds(page, { slow: true }));
});

test("the reveal without a slow commit: never clipped, question still", async ({ page }) => {
  expectSteadyReveal(await revealRounds(page, { slow: false }));
});

test("an answer image that loads late: the fade waits for it, never clipped", async ({ page }) => {
  const results = await revealRounds(page, { slow: false, slowImage: true });
  expectSteadyReveal(results);
  // Every round waited for its own cold image: the answer shows only after it arrived.
  for (const r of results)
    expect(r.visibleMs ?? 0, `Space→answer visible; ${r.summary}`).toBeGreaterThanOrEqual(
      IMAGE_DELAY_MS,
    );
});

test("Reduce Motion: the same fade, never clipped (§5.3)", async ({ page }) => {
  const results = await revealRounds(page, { slow: true, reduceMotion: true });
  expectSteadyReveal(results);
  // The fade still runs under Reduce Motion: every reveal starts its 120 ms opacity fade and it
  // runs to the end (mid-fade frames are reported, but WebKit's iframe rAF can skip them all).
  for (const r of results) {
    expect(r.fades.length, `reveal fades; ${r.summary}`).toBeGreaterThan(0);
    expect(
      r.fades.every((f) => f.duration === REVEAL_MS && f.finished),
      `every fade is ${String(REVEAL_MS)} ms and ran to the end; ${r.summary}`,
    ).toBe(true);
  }
});
