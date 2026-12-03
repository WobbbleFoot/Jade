/**
 * Test-impact recorder (TEST-OPT B; owner A-TEST-OPT 3). SHADOW-ONLY: CI still runs every test;
 * nothing here skips one. Off unless PW_IMPACT=1, and off means off: `test` is then Playwright's
 * own `test`, unchanged (no fixture, context, CDP session or listener).
 *
 * With PW_IMPACT=1 every test records, per app source file, which functions ran while it ran
 * (Chromium precise coverage, mapped to source lines through Vite's inline source maps), plus every
 * file its pages loaded. tools/impact/ turns the records into a map and picks the tests a change
 * can affect. Rules that keep the pick sound:
 *  - Pages are watched from creation: fixture pages, pages specs open themselves, and shared pages
 *    (the gallery walker) alike. Code that ran on a page between tests (setup, timers) counts for
 *    every test that ran while that page was open; so does every file the page loaded.
 *  - A page that opens on its own (a popup, window.open) is watched late, so its loaded files count
 *    as fully run.
 *  - A test that ran without the recorder (another browser, a spec that imports `test` elsewhere)
 *    has no record, and tools/impact always runs it. So does a test the recorder could not follow
 *    (a page it failed to attach to was open, or its worker's records failed to write): the
 *    recorder never fails a test, it only leaves it unrecorded. The timing probes in e2e/smooth/ do that on
 *    purpose (apple-designer): coverage slows page JS, so they import Playwright's `test` directly.
 */
import {
  test as base,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";

export * from "@playwright/test";

const OUT_DIR = process.env.PW_IMPACT === "1" ? (process.env.PW_IMPACT_DIR ?? "") : "";

/** [startOffset, endOffset] of a function that ran, in the served (transformed) script. */
type Span = [number, number];
type Spans = Map<string, Set<string>>; // script URL -> "start:end"

interface WatchedPage {
  id: number;
  session: CDPSession;
  /** Watched only after it opened (popup): its loaded files count as fully run. */
  late: boolean;
  loaded: Set<string>;
  /** Ran on this page outside any test's own window (setup, timers between tests). */
  between: Spans;
}

interface TestRecord {
  file: string;
  titlePath: string[];
  project: string;
  pages: number[];
  ran: Spans;
}

function addSpans(into: Spans, from: Spans): void {
  for (const [url, spans] of from) {
    const set = into.get(url) ?? new Set<string>();
    for (const span of spans) set.add(span);
    into.set(url, set);
  }
}

/** One per worker: watches every page of every context the worker's browser opens. */
class Recorder {
  private readonly pages = new Map<Page, WatchedPage>();
  private readonly closed: WatchedPage[] = [];
  private readonly tests: TestRecord[] = [];
  /** Requests from a page that is not watched yet (a popup's first requests). */
  private readonly early = new Map<Page, Set<string>>();
  private nextId = 0;
  /** Attachments in progress, so the "page" event and newPage() never attach a page twice. */
  private readonly attaching = new Map<Page, Promise<void>>();
  /** newPage() calls in flight: a page they create is not a popup, even if its event comes first. */
  private creating = 0;
  /** While a test runs: what ran in it so far, and the pages open during it. */
  private running: Spans | undefined;
  private current: number[] = [];
  /** Open pages the recorder failed to attach to: a test that runs while one is open, or during
   * which an attach fails, gets no record (tools/impact then always runs it). */
  private readonly broken = new Set<Page>();
  /** A coverage take failed (TEST-OPT-1c-SETUP round 2): a setup record is then incomplete. */
  private lossy = false;
  private testBroken = false;

  private readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  watchContext(context: BrowserContext): void {
    const newPage = context.newPage.bind(context);
    context.newPage = async () => {
      this.creating++;
      let page: Page;
      try {
        page = await newPage();
      } finally {
        this.creating--;
      }
      await this.attach(page, false);
      // A popup the app opened while newPage() ran was skipped by the "page" event: watch it late.
      for (const other of context.pages())
        if (!this.pages.has(other)) await this.attach(other, true);
      return page;
    };
    const close = context.close.bind(context);
    context.close = async (...args) => {
      for (const page of context.pages()) await this.beforeClose(page);
      return close(...args);
    };
    context.on("page", (page) => {
      // Opened by the app (window.open), not by newPage(): watched late, so counted as fully run.
      if (this.creating === 0) void this.attach(page, true).catch(() => undefined);
    });
    context.on("request", (request) => {
      const url = request.url();
      if (!url.startsWith(this.origin)) return;
      let page: Page;
      try {
        page = request.frame().page();
      } catch {
        return; // a service worker's request has no page
      }
      const watched = this.pages.get(page);
      if (watched) watched.loaded.add(url);
      else this.early.set(page, (this.early.get(page) ?? new Set<string>()).add(url));
    });
  }

  private attach(page: Page, late: boolean): Promise<void> {
    if (this.pages.has(page)) return Promise.resolve();
    let pending = this.attaching.get(page);
    if (!pending) {
      pending = this.doAttach(page, late)
        .catch(() => {
          this.markBroken(page);
        })
        .finally(() => this.attaching.delete(page));
      this.attaching.set(page, pending);
    }
    return pending;
  }

  private markBroken(page: Page): void {
    if (page.isClosed()) return;
    this.broken.add(page);
    if (this.running) this.testBroken = true;
    page.once("close", () => this.broken.delete(page));
  }

  private async doAttach(page: Page, late: boolean): Promise<void> {
    const session = await page.context().newCDPSession(page);
    await session.send("Profiler.enable");
    await session.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    if (this.pages.has(page)) return;
    const watched: WatchedPage = {
      id: this.nextId++,
      session,
      late,
      loaded: this.early.get(page) ?? new Set<string>(),
      between: new Map(),
    };
    this.early.delete(page);
    this.pages.set(page, watched);
    if (this.running) this.current.push(watched.id); // opened during a test: part of it
    const closePage = page.close.bind(page);
    page.close = async (...args) => {
      await this.beforeClose(page);
      return closePage(...args);
    };
    page.on("close", () => {
      if (this.pages.delete(page)) this.closed.push(watched);
    });
  }

  /** Takes a closing page's coverage first: after close its session is gone. */
  private async beforeClose(page: Page): Promise<void> {
    const watched = this.pages.get(page);
    if (!watched) return;
    addSpans(this.running ?? watched.between, await this.take(watched));
  }

  /**
   * Keeps what a page ran so far (its between-test spans). A full navigation drops the old
   * document's scripts and their counts, so the setup recorder calls this before each goto
   * (TEST-OPT-1c-SETUP round 1: the first of setup's three pages was lost).
   */
  async checkpoint(page: Page): Promise<void> {
    const watched = this.pages.get(page);
    if (watched) addSpans(watched.between, await this.take(watched));
  }

  /** Marks this recording as missing coverage, so a setup record says complete: false. */
  markLossy(): void {
    this.lossy = true;
  }

  /** Functions that ran on a page since its last take (takePreciseCoverage resets the counts). */
  private async take(watched: WatchedPage): Promise<Spans> {
    const spans: Spans = new Map();
    const result = await watched.session.send("Profiler.takePreciseCoverage").catch(() => {
      // The page closed meanwhile, or CDP broke: this page's spans are missing from the record.
      this.lossy = true;
      return undefined;
    });
    if (!result) return spans;
    for (const script of result.result) {
      if (!script.url.startsWith(`${this.origin}/src/`)) continue;
      const set = new Set<string>();
      for (const [index, fn] of script.functions.entries()) {
        const range = fn.ranges[0];
        // Index 0 is the module's top level: it runs once on import, which `loaded` covers.
        if (index === 0 || !range || range.count === 0) continue;
        set.add(`${String(range.startOffset)}:${String(range.endOffset)}`);
      }
      if (set.size > 0) spans.set(script.url, set);
    }
    return spans;
  }

  async beginTest(): Promise<void> {
    this.testBroken = this.broken.size > 0;
    try {
      for (const watched of this.pages.values())
        addSpans(watched.between, await this.take(watched));
    } catch {
      this.testBroken = true;
    }
    this.running = new Map();
    this.current = [...this.pages.values()].map(({ id }) => id);
  }

  async endTest(testInfo: TestInfo): Promise<void> {
    const ran: Spans = this.running ?? new Map<string, Set<string>>();
    try {
      for (const watched of this.pages.values()) addSpans(ran, await this.take(watched));
    } catch {
      this.testBroken = true;
    }
    if (!this.testBroken && this.broken.size === 0) {
      this.tests.push({
        file: relative(testInfo.project.testDir, testInfo.file).split("\\").join("/"),
        titlePath: testInfo.titlePath.slice(1),
        project: testInfo.project.name,
        pages: [...new Set(this.current)],
        ran,
      });
    }
    this.running = undefined;
    this.current = [];
    this.testBroken = false;
  }

  /** Writes this worker's records; if that fails, its tests stay unrecorded (never a failure). */
  async flush(dir: string, workerIndex: number, setup = false, complete = true): Promise<void> {
    try {
      await this.write(dir, workerIndex, setup, complete && this.broken.size === 0 && !this.lossy);
    } catch (error) {
      process.stderr.write(
        `impact: worker ${String(workerIndex)} left unrecorded: ${String(error)}\n`,
      );
    }
  }

  /** Writes this worker's records, with spans mapped to source lines while the server is up. */
  private async write(
    dir: string,
    workerIndex: number,
    setup: boolean,
    complete: boolean,
  ): Promise<void> {
    for (const watched of this.pages.values()) addSpans(watched.between, await this.take(watched));
    const pages = [...this.closed, ...this.pages.values()];
    const urls = new Set<string>();
    for (const page of pages) {
      for (const url of page.loaded) urls.add(url);
      for (const url of page.between.keys()) urls.add(url);
    }
    for (const test of this.tests) for (const url of test.ran.keys()) urls.add(url);
    const lines = new Map<string, LineMapper | undefined>();
    await Promise.all(
      [...urls].map(async (url) => {
        lines.set(url, await LineMapper.load(url));
      }),
    );
    const toFile = (url: string): string => `app${new URL(url).pathname}`;
    const mapSpans = (spans: Spans): Record<string, [number, number][] | "all"> => {
      const out: Record<string, [number, number][] | "all"> = {};
      for (const [url, set] of spans) {
        const mapper = lines.get(url);
        const ranges: [number, number][] = [];
        let all = mapper === undefined;
        for (const key of set) {
          if (all) break;
          const [start, end] = key.split(":").map(Number) as Span;
          const range = mapper?.range(start, end);
          if (range) ranges.push(range);
          else all = true;
        }
        out[toFile(url)] = all ? "all" : ranges;
      }
      return out;
    };
    mkdirSync(dir, { recursive: true });
    const record = {
      version: 1,
      // The e2e global setup's record (TEST-OPT-1c-SETUP): build-map keeps it as map.setup.
      ...(setup ? { setup: true, complete } : {}),
      pages: pages.map((page) => ({
        id: page.id,
        late: page.late,
        loaded: [...page.loaded].map((url) => new URL(url).pathname),
        between: mapSpans(page.between),
      })),
      tests: this.tests.map((test) => ({ ...test, ran: mapSpans(test.ran) })),
    };
    const name = `${setup ? "setup" : `w${String(workerIndex)}`}-${String(process.pid)}-${String(Date.now())}.json`;
    writeFileSync(join(dir, name), JSON.stringify(record));
  }
}

/** Maps offsets in a served module to its source lines (1-based), via the inline source map. */
class LineMapper {
  private readonly lineStarts: number[];
  /** Per generated line: [col, srcLine]. */
  private readonly segments: (readonly [number, number][])[];

  private constructor(lineStarts: number[], segments: (readonly [number, number][])[]) {
    this.lineStarts = lineStarts;
    this.segments = segments;
  }

  static async load(url: string): Promise<LineMapper | undefined> {
    if (!/\.(m?[jt]sx?)(\?|$)/.test(new URL(url).pathname)) return undefined;
    try {
      const code = await (await fetch(url)).text();
      const match =
        /\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/.exec(
          code,
        );
      if (!match?.[1]) return undefined;
      const map = JSON.parse(Buffer.from(match[1], "base64").toString("utf8")) as {
        sources: string[];
        mappings: string;
      };
      // Only lines of the module's own source count; another source makes the file "all".
      const own = map.sources.findIndex((source) =>
        source.endsWith(new URL(url).pathname.split("/").pop() ?? "\u0000"),
      );
      if (own < 0) return undefined;
      const lineStarts = [0];
      for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
      return new LineMapper(lineStarts, decodeMappings(map.mappings, own));
    } catch {
      return undefined;
    }
  }

  /** Source lines [first, last] for a span, or undefined when either end has no mapping. */
  range(start: number, end: number): [number, number] | undefined {
    const a = this.line(start);
    const b = this.line(Math.max(start, end - 1));
    if (a === undefined || b === undefined) return undefined;
    return a <= b ? [a, b] : [b, a];
  }

  private line(offset: number): number | undefined {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.lineStarts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    const col = offset - (this.lineStarts[lo] ?? 0);
    for (let line = lo; line >= 0; line--) {
      const segs = this.segments[line] ?? [];
      for (let i = segs.length - 1; i >= 0; i--) {
        const seg = segs[i];
        if (seg && (line < lo || seg[0] <= col)) return seg[1] + 1;
      }
    }
    return undefined;
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Source-map v3 "mappings" -> per generated line, [generated column, source line] of `own`. */
export function decodeMappings(mappings: string, own: number): (readonly [number, number][])[] {
  const out: [number, number][][] = [];
  let source = 0;
  let srcLine = 0;
  for (const lineText of mappings.split(";")) {
    const segs: [number, number][] = [];
    let genCol = 0;
    for (const segText of lineText.split(",")) {
      if (!segText) continue;
      const fields: number[] = [];
      let value = 0;
      let shift = 0;
      for (const ch of segText) {
        const digit = B64.indexOf(ch);
        if (digit < 0) throw new Error(`bad source map character ${ch}`);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      genCol += fields[0] ?? 0;
      if (fields.length >= 4) {
        source += fields[1] ?? 0;
        srcLine += fields[2] ?? 0;
        if (source === own) segs.push([genCol, srcLine]);
      }
    }
    out.push(segs);
  }
  return out;
}

const recording = base.extend<{ impactTest: undefined }, { impactWorker: Recorder | undefined }>({
  impactWorker: [
    async ({ browser }, use, workerInfo) => {
      if (!OUT_DIR || browser.browserType().name() !== "chromium") {
        await use(undefined);
        return;
      }
      // The dev server playwright.config.ts starts (gates pick a free PW_PORT).
      const recorder = new Recorder(`http://localhost:${process.env.PW_PORT ?? "1430"}`);
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (...args) => {
        const context = await newContext(...args);
        recorder.watchContext(context);
        return context;
      };
      await use(recorder);
      await recorder.flush(OUT_DIR, workerInfo.workerIndex);
    },
    { scope: "worker", auto: true },
  ],
  impactTest: [
    async ({ impactWorker }, use, testInfo) => {
      if (!impactWorker) {
        await use(undefined);
        return;
      }
      await impactWorker.beginTest();
      await use(undefined);
      await impactWorker.endTest(testInfo);
    },
    { auto: true },
  ],
});

/**
 * The recorder for the e2e global setup (TEST-OPT-1c-SETUP): global-setup.ts imports this module
 * only when PW_IMPACT=1. Its page comes from a watched context (coverage kept before each goto),
 * and flushSetup(complete) writes one setup record (what setup loaded and ran; `complete: false`
 * when setup stopped early or a page broke); a failure there only prints, never fails the setup.
 */
export async function setupRecorder(
  browser: Browser,
  baseURL: string,
): Promise<
  { newPage: () => Promise<Page>; flushSetup: (complete: boolean) => Promise<void> } | undefined
> {
  if (!OUT_DIR) return undefined;
  const recorder = new Recorder(new URL(baseURL).origin);
  let context: BrowserContext;
  try {
    context = await browser.newContext();
    recorder.watchContext(context);
  } catch (error) {
    // Recording must never fail the setup (round 2): today's page, and an incomplete record.
    process.stderr.write(`impact: setup recorded without coverage: ${String(error)}\n`);
    return {
      newPage: () => browser.newPage(),
      flushSetup: () => recorder.flush(OUT_DIR, 0, true, false),
    };
  }
  return {
    newPage: async () => {
      const page = await context.newPage();
      const goto = page.goto.bind(page);
      page.goto = async (...args) => {
        await recorder.checkpoint(page).catch(() => {
          recorder.markLossy(); // a lost checkpoint is missing coverage (round 2)
        });
        return goto(...args);
      };
      return page;
    },
    flushSetup: (complete: boolean) => recorder.flush(OUT_DIR, 0, true, complete),
  };
}

/** Playwright's own `test` unless PW_IMPACT=1 (with PW_IMPACT_DIR) turns the recorder on. */
export const test: typeof base = OUT_DIR ? recording : base;
