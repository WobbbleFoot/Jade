/// <reference lib="dom" />
/**
 * MEASURES ONLY, ASSERTS NOTHING (NAV-JITTER). The owner's report: moving between Today, Decks
 * and a deck "redraws in the background" and jitters. For each navigation (Today→Decks,
 * Decks→a deck, Back, Decks→Today) at mock latency 0 and 200 ms, cold (first visit after launch)
 * and warm (every screen visited once), it prints one JSON line (`NAV-JITTER {…}`, also an
 * annotation) with six numbers, plus the view transition's phases and the long tasks:
 *
 * 1. `lateRises`: CSS animations that start after the view transition's `finished`, on nodes that
 *    were already in <main> when the new snapshot was taken (`updateCallbackDone`) and still have
 *    a box; `risesAfterSnapshot` counts the same from `updateCallbackDone` on (visible through the
 *    live `::view-transition-new`), `enterSetLate` the `data-enter` marks added to existing nodes.
 * 2. `opacityDip`: mean luminance of <main>'s rect, whole and per cell of a 4×3 grid, in every
 *    screencast frame across the change, against the frame before the press and the last one (a
 *    dip shows the page tint through). Headless screencast delivers ~15–30 frames a second, so
 *    a dip shorter than ~60 ms can fall between frames.
 * 3. `layoutShift`: the sum of `layout-shift` entries from the click to 1 s after (input-flagged
 *    ones included: a click flags 500 ms).
 * 4. `skeletons`: busy or skeleton nodes mounted from the click to 1 s after.
 * 5. `frozenMs`: from the press to the first frame drawn after the sidebar's selection moved, and
 *    the longest gap between two animation frames in that second (`maxFrameGapMs`).
 * 6. `toolbarFades`: transitions and animations started inside the main toolbar.
 *
 * Opt-in: tagged `@jitter`, left out of every run unless PW_JITTER=1 (playwright.config.ts), so the
 * gate never runs it and no `.skip` is added. Chromium only (the config's other project matches
 * one security spec). Run from app/:
 *   PW_JITTER=1 pnpm exec playwright test e2e/smooth/nav-jitter.spec.ts --workers=1 --output <dir>
 * Each test keeps a video and a trace of its whole run. The thresholds come after the fixes.
 *
 * A measuring probe kept for the NAV-COMMIT-RENDER and AW-MOTION re-measurements: delete it once
 * those close.
 */
import process from "node:process";
import { type Browser, type CDPSession, type Page, expect, test } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";
import { sidebarItem, toolbarBack } from "../nav/helpers";
import { nav, note, openSmooth, readShifts, waitForScreen } from "./helpers";

interface VtEntry {
  start: number;
  updateDone: number | null;
  ready: number | null;
  finished: number | null;
}

interface AnimStart {
  at: number;
  kind: "animation" | "transition";
  name: string;
  target: string;
  enter: string | null;
  /** In <main> when the newest view transition's new snapshot was taken. */
  preexisting: boolean;
  /** Has a box when it starts. */
  boxed: boolean;
  inMain: boolean;
  inToolbar: boolean;
  pseudo: string;
}

interface JitterLog {
  armed: boolean;
  /** `performance.now()` of the measured press (pointerdown, capture phase). */
  press: number | null;
  /** `Date.now()` of the same press, to line screencast frames up with it. */
  pressWall: number | null;
  vts: VtEntry[];
  anims: AnimStart[];
  busy: { at: number; what: string }[];
  enterSet: { at: number; enter: string; target: string }[];
  selected: { at: number; name: string }[];
  frames: number[];
  mainMutations: number[];
  /** Long tasks (start, duration): main-thread work of 50 ms or more. */
  longTasks: { at: number; ms: number }[];
}
type NavJitterWindow = Window & { __navJitter?: JitterLog; __navJitterPre?: WeakSet<Element> };

/** Init script, top frame only: records the change from the measured press on. */
function installNavProbe() {
  if (window.top !== window) return;
  const log: JitterLog = {
    armed: false,
    press: null,
    pressWall: null,
    vts: [],
    anims: [],
    busy: [],
    enterSet: [],
    selected: [],
    frames: [],
    mainMutations: [],
    longTasks: [],
  };
  const w = window as NavJitterWindow;
  w.__navJitter = log;
  w.__navJitterPre = new WeakSet();
  const now = () => performance.now();
  const describe = (el: Element) => {
    const label = el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 20);
    const cls = typeof el.className === "string" ? el.className.split(" ")[0] : "";
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}[${label}]`;
  };
  const main = () => document.querySelector("main");
  const inToolbar = (el: Element) =>
    el.matches("[data-toolbar-backdrop]") || el.closest(":has(> [data-toolbar-backdrop])") !== null;

  new PerformanceObserver((list) => {
    if (!log.armed) return;
    for (const e of list.getEntries()) log.longTasks.push({ at: e.startTime, ms: e.duration });
  }).observe({ type: "longtask" });

  // Every animation frame while armed: the gaps are the frames the window did not draw.
  const tick = () => {
    if (log.armed) log.frames.push(now());
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  window.addEventListener(
    "pointerdown",
    () => {
      if (log.armed && log.press === null) {
        log.press = now();
        log.pressWall = Date.now();
      }
    },
    true,
  );

  if (typeof document.startViewTransition === "function") {
    const native = document.startViewTransition.bind(document);
    Document.prototype.startViewTransition = function (
      ...args: Parameters<Document["startViewTransition"]>
    ) {
      const entry: VtEntry = { start: now(), updateDone: null, ready: null, finished: null };
      if (log.armed) log.vts.push(entry);
      const transition = native(...args);
      void transition.updateCallbackDone.then(
        () => {
          entry.updateDone = now();
          // What the new snapshot shows: every node in <main> now counts as already on screen.
          const pre = new WeakSet<Element>();
          for (const el of main()?.querySelectorAll("*") ?? []) pre.add(el);
          w.__navJitterPre = pre;
        },
        () => undefined,
      );
      void transition.ready.then(
        () => {
          entry.ready = now();
        },
        () => undefined,
      );
      const done = () => {
        entry.finished = now();
      };
      void transition.finished.then(done, done);
      return transition;
    };
  }

  const onStart = (kind: AnimStart["kind"]) => (e: Event) => {
    if (!log.armed) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    const ae = e as AnimationEvent & TransitionEvent;
    const m = main();
    const rect = target.getBoundingClientRect();
    log.anims.push({
      at: now(),
      kind,
      name: kind === "animation" ? ae.animationName : ae.propertyName,
      target: describe(target),
      enter: target.getAttribute("data-enter"),
      preexisting: w.__navJitterPre?.has(target) ?? false,
      boxed: rect.width > 0 && rect.height > 0,
      inMain: m?.contains(target) ?? false,
      inToolbar: inToolbar(target),
      pseudo: ae.pseudoElement,
    });
  };
  document.addEventListener("animationstart", onStart("animation"), true);
  document.addEventListener("transitionrun", onStart("transition"), true);

  const busy = (el: Element) =>
    el.matches('[aria-busy="true"], .animate-pulse') ||
    el.querySelector('[aria-busy="true"], .animate-pulse') !== null;
  new MutationObserver((records) => {
    if (!log.armed) return;
    const at = now();
    const m = main();
    let inMain = false;
    for (const r of records) {
      if (m?.contains(r.target)) inMain = true;
      if (r.type === "childList") {
        for (const node of r.addedNodes) {
          if (node instanceof Element && busy(node)) log.busy.push({ at, what: describe(node) });
        }
      } else if (r.target instanceof Element) {
        const el = r.target;
        if (r.attributeName === "aria-busy" && el.getAttribute("aria-busy") === "true")
          log.busy.push({ at, what: describe(el) });
        if (
          r.attributeName === "data-enter" &&
          r.oldValue === null &&
          el.hasAttribute("data-enter")
        )
          log.enterSet.push({
            at,
            enter: el.getAttribute("data-enter") ?? "",
            target: describe(el),
          });
        if (
          r.attributeName === "aria-selected" &&
          el.getAttribute("aria-selected") === "true" &&
          el.getAttribute("role") === "treeitem" &&
          !m?.contains(el)
        )
          log.selected.push({ at, name: el.textContent.trim().slice(0, 24) });
      }
    }
    if (inMain) log.mainMutations.push(at);
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["aria-busy", "data-enter", "aria-selected"],
  });
}

/** Starts a measuring window: clears the log, arms it. The press inside the action is t = 0. */
function arm(page: Page) {
  return page.evaluate(() => {
    const log = (window as NavJitterWindow).__navJitter;
    if (!log) throw new Error("nav-jitter probe not installed");
    Object.assign(log, {
      armed: true,
      press: null,
      pressWall: null,
      vts: [],
      anims: [],
      busy: [],
      enterSet: [],
      selected: [],
      frames: [],
      mainMutations: [],
      longTasks: [],
    });
  });
}

function readLog(page: Page): Promise<JitterLog> {
  return page.evaluate(() => {
    const log = (window as NavJitterWindow).__navJitter;
    if (!log) throw new Error("nav-jitter probe not installed");
    log.armed = false;
    return JSON.parse(JSON.stringify(log)) as JitterLog;
  });
}

interface Frame {
  wall: number;
  data: string;
}

/** Every composited frame (CDP screencast, JPEG) until `stop`. */
async function screencast(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  cdp.on("Page.screencastFrame", (f) => {
    frames.push({ wall: (f.metadata.timestamp ?? 0) * 1000, data: f.data });
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
  return {
    frames,
    stop: async () => {
      await cdp.send("Page.stopScreencast");
      await cdp.detach();
    },
  };
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The grid `rect` is cut into for the per-cell dip (a whole-rect mean dilutes a local dip). */
const GRID = { cols: 4, rows: 3 } as const;

/**
 * Mean luminance (0–255, Rec. 709) in each frame of `rect` (CSS px of a `vw`-wide page): index 0
 * is the whole rect, then its `GRID` cells row by row.
 */
async function luminances(browser: Browser, frames: Frame[], rect: Rect, vw: number) {
  const ctx = await browser.newContext();
  const decoder = await ctx.newPage();
  const values = await decoder.evaluate(
    async ({ images, r, width, grid }) => {
      const out: number[][] = [];
      for (const b64 of images) {
        const blob = await (await fetch(`data:image/jpeg;base64,${b64}`)).blob();
        const bmp = await createImageBitmap(blob);
        const scale = bmp.width / width;
        const sx = Math.round(r.x * scale);
        const sy = Math.round(r.y * scale);
        const sw = Math.max(1, Math.round(r.width * scale));
        const sh = Math.max(1, Math.round(r.height * scale));
        const canvas = new OffscreenCanvas(sw, sh);
        const g = canvas.getContext("2d");
        if (!g) throw new Error("no 2d context");
        g.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
        const px = g.getImageData(0, 0, sw, sh).data;
        const sums = new Array<number>(grid.cols * grid.rows + 1).fill(0);
        const counts = new Array<number>(grid.cols * grid.rows + 1).fill(0);
        for (let y = 0; y < sh; y++) {
          const row = Math.min(grid.rows - 1, Math.floor((y / sh) * grid.rows));
          for (let x = 0; x < sw; x++) {
            const i = (y * sw + x) * 4;
            const l = 0.2126 * (px[i] ?? 0) + 0.7152 * (px[i + 1] ?? 0) + 0.0722 * (px[i + 2] ?? 0);
            const cell =
              1 + row * grid.cols + Math.min(grid.cols - 1, Math.floor((x / sw) * grid.cols));
            sums[0] = (sums[0] ?? 0) + l;
            counts[0] = (counts[0] ?? 0) + 1;
            sums[cell] = (sums[cell] ?? 0) + l;
            counts[cell] = (counts[cell] ?? 0) + 1;
          }
        }
        out.push(sums.map((v, k) => v / Math.max(1, counts[k] ?? 1)));
      }
      return out;
    },
    { images: frames.map((f) => f.data), r: rect, width: vw, grid: GRID },
  );
  await ctx.close();
  return values;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** A luminance series against its last frame before the press and its last frame. */
function dipOf(series: { t: number; l: number }[]) {
  const before = series.filter((s) => s.t < 0).at(-1)?.l ?? series[0]?.l ?? 0;
  const after = series.at(-1)?.l ?? 0;
  const during = series.filter((s) => s.t >= 0);
  const ls = during.map((s) => s.l);
  const min = ls.length ? Math.min(...ls) : before;
  const max = ls.length ? Math.max(...ls) : before;
  return {
    before: round(before),
    after: round(after),
    min: round(min),
    max: round(max),
    dip: round(Math.min(before, after) - min),
    overshoot: round(max - Math.max(before, after)),
    minAtMs: round(during.find((s) => s.l === min)?.t ?? 0),
    frames: during.length,
  };
}

interface Step {
  name: string;
  /** Unmeasured: brings the app to the step's start. */
  setup: (page: Page) => Promise<void>;
  /** The measured action (one press) and the screen it lands on. */
  act: (page: Page) => Promise<void>;
  lands: string;
}

/** Japanese's row in the Decks list (its name: clear of the actions revealed on hover). */
const deckRow = (page: Page) =>
  page
    .getByRole("main", { name: "Decks" })
    .getByRole("treeitem")
    .filter({ hasText: "Japanese" })
    .first()
    .getByText("Japanese", { exact: true })
    .first();

async function toDecks(page: Page) {
  await nav(page, "Decks");
  await waitForScreen(page, "Decks");
}

async function toDeck(page: Page) {
  await toDecks(page);
  await waitUntilSettled(page);
  await deckRow(page).click();
  await waitForScreen(page, "Deck");
}

const STEPS: Step[] = [
  {
    name: "Today→Decks",
    setup: () => Promise.resolve(),
    act: (page) => sidebarItem(page, "Decks").click(),
    lands: "Decks",
  },
  {
    name: "Decks→deck",
    setup: toDecks,
    act: (page) => deckRow(page).click(),
    lands: "Deck",
  },
  {
    name: "Back",
    setup: toDeck,
    act: (page) => toolbarBack(page).click(),
    lands: "Decks",
  },
  {
    name: "Decks→Today",
    setup: toDecks,
    act: (page) => sidebarItem(page, "Today").click(),
    lands: "Today",
  },
];

// Top level: `video` forces its own worker, which a describe group cannot ask for.
test.use({ video: "on", trace: "on" });

test.describe("navigation jitter (measures only) @jitter", () => {
  for (const warm of [false, true])
    for (const latency of [0, 200]) {
      for (const step of STEPS) {
        const title = `${warm ? "warm" : "cold"} ${step.name} at ${String(latency)} ms`;
        test(title, async ({ page, browser }) => {
          await page.addInitScript(installNavProbe);
          await openSmooth(page, { latency });
          await waitForScreen(page, "Today");
          // Warm: every screen of the loop visited once (its code loaded), as when the owner
          // clicks back and forth; cold: the first visit after launch.
          if (warm) {
            await toDeck(page);
            await waitUntilSettled(page);
            await nav(page, "Today");
            await waitForScreen(page, "Today");
            await waitUntilSettled(page);
          }
          await step.setup(page);
          await waitUntilSettled(page);

          const mainBox = await page.getByRole("main").boundingBox();
          if (!mainBox) throw new Error("no <main> box");
          const vw = page.viewportSize()?.width ?? 1280;
          const cast = await screencast(page);
          // The first frame arrives as soon as the screencast starts: the "before" picture.
          await expect.poll(() => cast.frames.length).toBeGreaterThan(0);
          await arm(page);
          await step.act(page);
          await waitForScreen(page, step.lands);
          // The window: until every view transition has finished, the page is still, and 1 s has
          // passed since the press (the layout-shift window).
          await page.waitForFunction(() => {
            const log = (window as NavJitterWindow).__navJitter;
            return (
              log?.press != null &&
              performance.now() - log.press > 1000 &&
              log.vts.every((v) => v.finished !== null)
            );
          });
          await waitUntilSettled(page);
          await cast.stop();
          const log = await readLog(page);
          const press = log.press ?? 0;
          const pressWall = log.pressWall ?? 0;
          const inWindow = (t: number) => t >= press && t <= press + 1000;

          // 1. Rises (or any animation) replayed on parts already on screen.
          const lastVt = log.vts.at(-1);
          const finished = lastVt?.finished ?? press;
          const updateDone = lastVt?.updateDone ?? press;
          const mainAnims = log.anims.filter((a) => a.inMain && a.pseudo === "");
          const onShown = mainAnims.filter((a) => a.preexisting && a.boxed);
          const lateRises = onShown.filter((a) => a.at >= finished);
          const risesAfterSnapshot = onShown.filter((a) => a.at >= updateDone);
          const lateMounts = mainAnims.filter((a) => !a.preexisting && a.at >= updateDone);

          // 2. Luminance of <main>'s rect, frame by frame.
          const lum = await luminances(browser, cast.frames, mainBox, vw);
          const seriesOf = (k: number) =>
            cast.frames.map((f, i) => ({ t: f.wall - pressWall, l: lum[i]?.[k] ?? 0 }));
          const series = seriesOf(0);
          const cells = Array.from({ length: GRID.cols * GRID.rows }, (_, k) => ({
            cell: k,
            ...dipOf(seriesOf(k + 1)),
          }));
          const worstCell = cells.reduce((a, b) => (b.dip > a.dip ? b : a));

          // 3. Layout shift in the second after the press.
          const shifts = await readShifts(page, {
            includeInput: true,
            from: press,
            to: press + 1000,
          });

          // 5. Frozen paint: press → first frame after the sidebar's selection moved.
          const sel = log.selected.find((s) => s.at >= press);
          const firstPaint = sel ? log.frames.find((f) => f >= sel.at) : undefined;
          const frames = log.frames.filter(inWindow);
          let maxGap = 0;
          let gapAt = 0;
          for (let i = 1; i < frames.length; i++) {
            const gap = (frames[i] ?? 0) - (frames[i - 1] ?? 0);
            if (gap > maxGap) {
              maxGap = gap;
              gapAt = (frames[i - 1] ?? 0) - press;
            }
          }

          // 6. Toolbar.
          const toolbar = log.anims.filter((a) => a.inToolbar);

          const rel = (t: number | null) => (t === null ? null : round(t - press));
          const result = {
            step: step.name,
            warm,
            latency,
            lateRises: lateRises.length,
            risesAfterSnapshot: risesAfterSnapshot.length,
            lateMountRises: lateMounts.length,
            enterSetLate: log.enterSet.filter((e) => e.at >= updateDone).length,
            opacityDip: { main: dipOf(series), worstCell },
            layoutShift: round(shifts.sum, 4),
            skeletons: log.busy.filter((b) => inWindow(b.at)).length,
            frozenMs: firstPaint === undefined ? null : round(firstPaint - press),
            selectedAtMs: sel ? round(sel.at - press) : null,
            maxFrameGapMs: round(maxGap),
            maxFrameGapAtMs: round(gapAt),
            toolbarFades: toolbar.length,
            vts: log.vts.map((v) => ({
              start: rel(v.start),
              updateDone: rel(v.updateDone),
              ready: rel(v.ready),
              finished: rel(v.finished),
            })),
            longTasks: log.longTasks
              .filter((t) => inWindow(t.at))
              .map((t) => `${String(round(t.ms))}ms@${String(round(t.at - press))}`),
            mainMutations: log.mainMutations.filter(inWindow).length,
            lastMainMutationMs: rel(log.mainMutations.filter(inWindow).at(-1) ?? null),
            detail: {
              lateRises: lateRises.map(
                (a) => `${a.name}@${String(round(a.at - press))}:${a.target}`,
              ),
              risesAfterSnapshot: risesAfterSnapshot.map(
                (a) => `${a.name}@${String(round(a.at - press))}:${a.target}`,
              ),
              enterSet: log.enterSet.map(
                (e) => `${e.enter}@${String(round(e.at - press))}:${e.target}`,
              ),
              busy: log.busy.map((b) => `${String(round(b.at - press))}:${b.what}`),
              toolbar: toolbar.map(
                (a) => `${a.kind}:${a.name}@${String(round(a.at - press))}:${a.target}`,
              ),
              shifts: shifts.entries.map(
                (s) =>
                  `${String(round(s.value, 4))}@${String(round(s.startTime - press))}:${s.sources.map((x) => x.node).join(",")}`,
              ),
              luminance: series.map((s) => `${String(round(s.t))}:${String(round(s.l))}`),
            },
          };
          note("nav-jitter", result);
          process.stdout.write(`NAV-JITTER ${JSON.stringify(result)}\n`);
        });
      }
    }
});
