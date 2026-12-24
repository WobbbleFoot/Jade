/// <reference lib="dom" />
/**
 * Smoothness probes (AW-REF-a plan change 2, rows 3, 7, 16, 17, 21, 22): the browser's own
 * layout-shift and long-task counters, the running animations, and a deck tile's hover lift.
 * Every wait is for a state (E2E-NO-TIMEOUTS). Layout-shift and long-task entries are
 * Chromium-only; the specs skip those tests elsewhere.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";

export interface Shift {
  value: number;
  startTime: number;
  /** `hadRecentInput`: Chromium sets it for 500 ms after a key, a click or a viewport resize. */
  input: boolean;
  /** The moved nodes, described when the shift happened (a node may be gone later). */
  sources: { node: string; inMain: boolean }[];
}

interface Recorder {
  shifts: Shift[];
  longTasks: number[];
  /** Moves entries still queued for the observers into the lists. */
  flush: () => void;
}
type RecorderWindow = Window & { __smooth?: Recorder };

/** Init script: records every layout shift and long task from the first byte, top frame only. */
function installRecorder() {
  if (window.top !== window) return;
  const rec: Recorder = { shifts: [], longTasks: [], flush: () => undefined };
  (window as RecorderWindow).__smooth = rec;
  const describe = (n: Node | null) => {
    if (!(n instanceof Element)) return n ? n.nodeName : "(gone)";
    const label = n.getAttribute("aria-label") ?? n.textContent.trim().slice(0, 24);
    return `${n.tagName.toLowerCase()}[${label}]`;
  };
  type ShiftEntry = PerformanceEntry & {
    value: number;
    hadRecentInput: boolean;
    sources: { node: Node | null }[];
  };
  const onShifts = (entries: PerformanceEntryList) => {
    for (const e of entries as ShiftEntry[]) {
      rec.shifts.push({
        value: e.value,
        startTime: e.startTime,
        input: e.hadRecentInput,
        sources: e.sources.map((s) => ({
          node: describe(s.node),
          inMain: s.node instanceof Element && s.node.closest("main") !== null,
        })),
      });
    }
  };
  const onTasks = (entries: PerformanceEntryList) => {
    for (const e of entries) rec.longTasks.push(e.duration);
  };
  const shifts = new PerformanceObserver((list) => {
    onShifts(list.getEntries());
  });
  const tasks = new PerformanceObserver((list) => {
    onTasks(list.getEntries());
  });
  shifts.observe({ type: "layout-shift", buffered: true });
  tasks.observe({ type: "longtask", buffered: true });
  rec.flush = () => {
    onShifts(shifts.takeRecords());
    onTasks(tasks.takeRecords());
  };
  // The first h1 on screen: a native mark (unaffected by any fake clock), one frame after it is
  // in the DOM, i.e. when it is first painted.
  const seen = new MutationObserver(() => {
    if (!document.querySelector("h1")) return;
    seen.disconnect();
    requestAnimationFrame(() => performance.mark("smooth:h1"));
  });
  seen.observe(document, { childList: true, subtree: true });
}

export interface SmoothOptions {
  /** Mock IPC delay per command (`?latency=`), in ms. */
  latency?: number;
  /** A locale remembered on the device (`athena.locale.v1`), as `openLocale` sets it. */
  locale?: string;
  reduceMotion?: boolean;
  /** The Insights switch saved as on (`?insights=on`): a saved setting that arrives late. */
  insights?: boolean;
  size?: readonly [number, number];
  /** More URL parameters for the mock app (`{ studyQueue: "long" }`). */
  query?: Record<string, string>;
}

/**
 * Opens the mock app on Today with the recorder installed. Unlike `openApp`, motion stays on
 * (the lift and the animations are what is measured) and the clock is real (`performance.now`
 * times the windows).
 */
export async function openSmooth(
  page: Page,
  {
    latency = 0,
    locale,
    reduceMotion = false,
    insights = false,
    size = [1280, 800],
    query: extra = {},
  }: SmoothOptions = {},
) {
  await page.addInitScript(installRecorder);
  await page.addInitScript(
    ({ motion, code }) => {
      const prefs = { colorScheme: "light", increaseContrast: "off", reduceMotion: motion };
      localStorage.setItem("jade.appearance.v2", JSON.stringify(prefs));
      if (code) localStorage.setItem("athena.locale.v1", code);
      // The dev server serves the app as hundreds of modules: past the default 250 resource
      // entries the browser drops new ones, and `hoverAndDwell` would miss a screen's module.
      performance.setResourceTimingBufferSize(100_000);
    },
    { motion: reduceMotion ? "on" : "off", code: locale ?? "" },
  );
  await page.setViewportSize({ width: size[0], height: size[1] });
  const query = new URLSearchParams();
  if (latency > 0) query.set("latency", String(latency));
  if (insights) query.set("insights", "on");
  for (const [key, value] of Object.entries(extra)) query.set(key, value);
  await page.goto(query.size > 0 ? `/?${query.toString()}` : "/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

/** The screen has its data: its main and h1 are shown and nothing inside is busy. No motion wait. */
export async function waitForScreen(page: Page, name?: string) {
  const main = name === undefined ? page.getByRole("main") : page.getByRole("main", { name });
  await expect(main).toBeVisible();
  await expect(main.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(main.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate("document.fonts.ready.then(() => true)");
}

/** Forgets the shifts and long tasks recorded so far (start of a measuring window). */
export async function resetShifts(page: Page) {
  await page.evaluate(() => {
    const rec = (window as RecorderWindow).__smooth;
    if (!rec) throw new Error("smooth recorder not installed");
    rec.flush();
    rec.shifts.length = 0;
    rec.longTasks.length = 0;
  });
}

async function allShifts(page: Page): Promise<Shift[]> {
  return page.evaluate(() => {
    const rec = (window as RecorderWindow).__smooth;
    if (!rec) throw new Error("smooth recorder not installed");
    // Entries of the last frames may still be queued for the observer: take them now.
    rec.flush();
    return rec.shifts;
  });
}

export interface ShiftQuery {
  /** Also count shifts flagged as caused by input (needed after palette navigation). */
  includeInput?: boolean;
  /** Only shifts that moved something inside `<main>` (the screen, not the frame). */
  mainOnly?: boolean;
  from?: number;
  to?: number;
}

/** The recorded shifts that match, and their plain sum (never lower than CLS). */
export async function readShifts(page: Page, q: ShiftQuery = {}) {
  const entries = (await allShifts(page)).filter(
    (s) =>
      (q.includeInput === true || !s.input) &&
      (q.mainOnly !== true || s.sources.some((src) => src.inMain)) &&
      s.startTime >= (q.from ?? 0) &&
      s.startTime <= (q.to ?? Infinity),
  );
  return { sum: entries.reduce((a, s) => a + s.value, 0), entries };
}

/** Long tasks since the last reset (reported, never asserted: dev builds have plenty). */
export async function longTasks(page: Page) {
  const durations = await page.evaluate(() => {
    const rec = (window as RecorderWindow).__smooth;
    rec?.flush();
    return rec?.longTasks ?? [];
  });
  return { count: durations.length, totalMs: Math.round(durations.reduce((a, b) => a + b, 0)) };
}

/** The native time of a User Timing mark, or null when it is not set yet. */
export function markTime(page: Page, name: string): Promise<number | null> {
  return page.evaluate((n) => performance.getEntriesByName(n)[0]?.startTime ?? null, name);
}

/**
 * Unfinished document animations: `finite` (running or paused: a paused fade is still half
 * done) and `infinite` (spinners, skeleton pulses). Each is `target|what|state|endTime`.
 * Scroll-driven animations (the below-the-fold reveal, §2.5 Scroll) are not on the document's
 * clock and move only when the page scrolls: they are left out.
 */
export function runningAnimations(page: Page) {
  return page.evaluate(() => {
    const finite: string[] = [];
    const infinite: string[] = [];
    for (const a of document.getAnimations()) {
      if (a.playState !== "running" && a.playState !== "paused") continue;
      if (!(a.timeline instanceof DocumentTimeline)) continue;
      const effect = a.effect as KeyframeEffect | null;
      const target = effect?.target;
      const what =
        a instanceof CSSTransition
          ? a.transitionProperty
          : a instanceof CSSAnimation
            ? a.animationName
            : "script";
      const where = target
        ? `${target.tagName.toLowerCase()}.${target.className}`.slice(0, 60)
        : "?";
      const end = effect?.getComputedTiming().endTime;
      const line = `${where}${effect?.pseudoElement ?? ""}|${what}|${a.playState}|${String(end)}`;
      (Number.isFinite(end) ? finite : infinite).push(line);
    }
    return { finite, infinite };
  });
}

export interface LiftState {
  translate: string;
  before: string;
  li: { x: number; y: number; w: number; h: number };
  tile: { x: number; y: number; w: number; h: number };
}

/** A deck tile's lift: its computed translate, its shadow layer's opacity, its and its li's boxes. */
export function liftState(tile: Locator): Promise<LiftState> {
  return tile.evaluate((el) => {
    const box = (r: DOMRect) => ({ x: r.x, y: r.y, w: r.width, h: r.height });
    const li = el.closest("li");
    if (!li) throw new Error("deck tile outside its li");
    return {
      translate: getComputedStyle(el).translate,
      before: getComputedStyle(el, "::before").opacity,
      li: box(li.getBoundingClientRect()),
      tile: box(el.getBoundingClientRect()),
    };
  });
}

export interface TransitionRun {
  property: string;
  pseudo: string;
  endTime: number;
}
type RunsElement = Element & { __runs?: TransitionRun[] };

/** Takes (and clears) the transitions the tile itself started, read the moment each starts. */
function takeRuns(tile: Locator): Promise<TransitionRun[]> {
  return tile.evaluate((el) => (el as RunsElement).__runs?.splice(0) ?? []);
}

/**
 * Hovers a tile in its start padding (clear of the name's tooltip and the Study pill), then
 * leaves it. The transitions are recorded in the page as they start, so a loaded machine cannot
 * miss a 120 ms one.
 */
export async function hoverLift(page: Page, tile: Locator) {
  await page.mouse.move(0, 0);
  await tile.scrollIntoViewIfNeeded();
  await tile.evaluate((el) => {
    const runs: TransitionRun[] = [];
    (el as RunsElement).__runs = runs;
    el.addEventListener("transitionrun", (event) => {
      const e = event as TransitionEvent;
      if (e.target !== el) return;
      const pseudo = e.pseudoElement;
      const anim = el
        .getAnimations({ subtree: true })
        .find(
          (a) =>
            a instanceof CSSTransition &&
            a.transitionProperty === e.propertyName &&
            ((a.effect as KeyframeEffect | null)?.pseudoElement ?? "") === pseudo,
        );
      runs.push({
        property: e.propertyName,
        pseudo,
        endTime: Number(anim?.effect?.getComputedTiming().endTime ?? Number.NaN),
      });
    });
  });
  const rest = await liftState(tile);
  // Inside the start padding, half way down: clear of the rounded corner, the name and the pill.
  await tile.hover({ position: { x: 12, y: rest.tile.h / 2 } });
  // The shadow layer is the witness that the hover applied (it shows with or without motion).
  await expect.poll(async () => (await liftState(tile)).before).toBe("1");
  const hovered = await liftState(tile);
  const inRuns = await takeRuns(tile);
  await page.mouse.move(0, 0);
  await expect
    .poll(async () => {
      const s = await liftState(tile);
      return `${s.translate}|${s.before}`;
    })
    .toBe("none|0");
  const back = await liftState(tile);
  const outRuns = await takeRuns(tile);
  return { rest, hovered, inRuns, outRuns, back };
}

/**
 * Resizes through `widths`, waiting for a still page at each, and returns the layout-shift
 * entries of each step (input-flagged ones included: Chromium flags every shift for 500 ms after
 * a resize). Entries are bucketed by their own timestamps, not by when the observer delivered them.
 */
export async function sweep(page: Page, widths: readonly number[], height = 800) {
  const starts: number[] = [];
  for (const width of widths) {
    starts.push(await page.evaluate(() => performance.now()));
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    await waitUntilSettled(page);
  }
  const shifts = await allShifts(page);
  return widths.map((width, i) => ({
    width,
    entries: shifts.filter(
      (s) => s.startTime >= (starts[i] ?? 0) && s.startTime < (starts[i + 1] ?? Infinity),
    ),
  }));
}

export const CHROMIUM_ONLY =
  "layout-shift and longtask entries are Chromium-only; WebKit comes with row 23 (AW-MOTION)";

/** 600 → 1600 px and back, with both sides of the sidebar's fold (700 px). */
export const WIDTHS = [
  600, 699, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1500, 1400, 1300, 1200, 1100,
  1000, 900, 800, 700, 699, 600,
] as const;

export const note = (type: string, value: unknown) =>
  test.info().annotations.push({ type, description: JSON.stringify(value) });

/** Goes to a screen from the sidebar (a click: its shifts are flagged as input for 500 ms). */
export async function nav(page: Page, name: string) {
  await page.getByRole("treeitem", { name, exact: true }).click();
  await expect(page.getByRole("main", { name })).toBeVisible();
}
