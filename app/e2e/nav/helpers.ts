/// <reference lib="dom" />
/**
 * Probes for the screen change (DESIGN_SYSTEM §2.5 "Screen change", §4; AW-MOTION). One init
 * script wraps `document.startViewTransition` and records, per navigation: the `data-nav` and
 * `data-screen-kind` marks, the view-transition animations once the pseudo-elements exist
 * (`ready`), the animations that start on the screen's `data-enter` parts, the frame's loading
 * fallback mounting, and whether keys and clicks landed while a transition ran. Every wait is for
 * a state (E2E-NO-TIMEOUTS).
 */
import { type Locator, type Page, expect } from "@playwright/test";

/** One animation as the probe saw it. `moves`: its keyframes change a translate, transform, scale or rotate. */
export interface SeenAnimation {
  /** The navigation it belongs to (1 = the first `startViewTransition` call; 0 = before any). */
  call: number;
  name: string;
  pseudo: string;
  /** The `data-enter` step of its target, or null. */
  enter: string | null;
  duration: number;
  delay: number;
  moves: boolean;
}

export interface ScreenProbe {
  /**
   * One entry per `startViewTransition` call: the marks on <html> the change sets, read once its
   * update callback has set them (they change after the old snapshot, not before the call).
   */
  calls: { nav: string | null; kind: string | null }[];
  /** Transitions whose `finished` settled (skipped ones included). */
  finished: number;
  /** The `::view-transition-old/new(screen)` animations, read when the transition is `ready`. */
  pseudo: SeenAnimation[];
  /** Animations on `::view-transition-group(screen)`, read at `ready` (there should be none). */
  groups: SeenAnimation[];
  /** The computed `translate` of every `[data-enter]` part in <main>, read at `ready`. */
  enterTranslates: { call: number; enter: string; translate: string }[];
  /** CSS animations as they start (`animationstart`), screen parts and pseudo-elements alike. */
  starts: SeenAnimation[];
  /**
   * The animations not yet finished on <main>'s `data-enter` parts at each `startViewTransition`
   * call: the OLD screen's parts (the swap commits later, in the update callback), as the browser
   * captures them for the old snapshot.
   */
  atSnapshot: { call: number; enter: string; name: string }[];
  /** The navigation during which the frame's loading fallback mounted, once per mount. */
  fallbacks: number[];
  /** Keys and pointer presses, with whether a view transition was running at that moment. */
  inputs: { kind: "key" | "press"; what: string; call: number; during: boolean; at: number }[];
}
type ProbeWindow = Window & {
  __screenProbe?: ScreenProbe;
  /** The target of each entry in `starts`, same index (elements don't serialise). */
  __screenProbeTargets?: (Element | null)[];
};

/** Init script (top frame only). `loading` is the frame's "Loading…" text in the page's locale. */
function installScreenProbe(loading: string) {
  if (window.top !== window) return;
  const probe: ScreenProbe = {
    calls: [],
    finished: 0,
    pseudo: [],
    groups: [],
    enterTranslates: [],
    starts: [],
    atSnapshot: [],
    fallbacks: [],
    inputs: [],
  };
  const targets: (Element | null)[] = [];
  (window as ProbeWindow).__screenProbe = probe;
  (window as ProbeWindow).__screenProbeTargets = targets;
  // The dev server serves the app as hundreds of modules: past the default 250 resource entries
  // the browser drops new ones, and `hoverAndDwell` would never see a screen's module requested.
  performance.setResourceTimingBufferSize(100_000);
  const IDENTITY = new Set(["none", "0px", "0px 0px", "0px 0px 0px", "1", "0deg"]);
  const moves = (effect: KeyframeEffect) => {
    const frames = effect.getKeyframes();
    for (const prop of ["translate", "transform", "scale", "rotate"]) {
      const values = frames.map((f) => (f[prop] === undefined ? null : String(f[prop])));
      if (values.every((v) => v === null)) continue;
      // A constant transform (the group's own position) does not move anything.
      if (new Set(values).size > 1 && values.some((v) => v !== null && !IDENTITY.has(v)))
        return true;
    }
    return false;
  };
  const seen = (a: Animation, call: number): SeenAnimation | null => {
    if (!(a instanceof CSSAnimation)) return null;
    const effect = a.effect;
    if (!(effect instanceof KeyframeEffect)) return null;
    const timing = effect.getTiming();
    const target = effect.target;
    return {
      call,
      name: a.animationName,
      pseudo: effect.pseudoElement ?? "",
      enter: effect.pseudoElement ? null : (target?.getAttribute("data-enter") ?? null),
      duration: Number(timing.duration),
      delay: timing.delay ?? 0,
      moves: moves(effect),
    };
  };
  const transitionRunning = () =>
    document
      .getAnimations()
      .some(
        (a) =>
          a.playState === "running" &&
          a.effect instanceof KeyframeEffect &&
          (a.effect.pseudoElement ?? "").startsWith("::view-transition"),
      );

  // Feature-detected, like the app: without the API nothing is wrapped and no call is counted.
  if (typeof document.startViewTransition === "function") {
    const native = document.startViewTransition.bind(document);
    Document.prototype.startViewTransition = function (
      ...args: Parameters<Document["startViewTransition"]>
    ) {
      const root = document.documentElement;
      // 1-based: the number of calls so far, this one included.
      const entry = { nav: null as string | null, kind: null as string | null };
      const call = probe.calls.push(entry);
      // `getAnimations` brings style up to date: what the old snapshot will be taken with.
      for (const el of document.querySelectorAll("main [data-enter]")) {
        for (const a of el.getAnimations()) {
          if (a instanceof CSSAnimation && a.playState !== "finished") {
            probe.atSnapshot.push({
              call,
              enter: el.getAttribute("data-enter") ?? "",
              name: a.animationName,
            });
          }
        }
      }
      const [update] = args;
      const markRead = () => {
        entry.nav = root.getAttribute("data-nav");
        entry.kind = root.getAttribute("data-screen-kind");
      };
      // The app passes the update callback itself; its synchronous part sets the marks.
      const transition =
        typeof update === "function"
          ? native(() => {
              const result: unknown = update();
              markRead();
              return result;
            })
          : native(...args);
      if (typeof update !== "function") markRead();
      void transition.ready.then(
        () => {
          for (const a of document.getAnimations()) {
            const s = seen(a, call);
            if (s && /^::view-transition-(old|new)\(screen\)$/.test(s.pseudo)) probe.pseudo.push(s);
            if (s?.pseudo === "::view-transition-group(screen)") probe.groups.push(s);
          }
          for (const el of document.querySelectorAll("main [data-enter]")) {
            probe.enterTranslates.push({
              call,
              enter: el.getAttribute("data-enter") ?? "",
              translate: getComputedStyle(el).translate,
            });
          }
        },
        () => undefined,
      );
      const done = () => {
        probe.finished += 1;
      };
      void transition.finished.then(done, done);
      return transition;
    };
  }

  document.addEventListener(
    "animationstart",
    (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const a = document
        .getAnimations()
        .find(
          (x) =>
            x instanceof CSSAnimation &&
            x.animationName === e.animationName &&
            x.effect instanceof KeyframeEffect &&
            x.effect.target === target &&
            (x.effect.pseudoElement ?? "") === e.pseudoElement,
        );
      const s = a ? seen(a, probe.calls.length) : null;
      if (s) {
        probe.starts.push(s);
        targets.push(e.pseudoElement ? null : target);
      }
    },
    true,
  );

  const record = (kind: "key" | "press", what: string) => {
    probe.inputs.push({
      kind,
      what,
      call: probe.calls.length,
      during: transitionRunning(),
      at: performance.now(),
    });
  };
  window.addEventListener(
    "keydown",
    (e) => {
      record("key", e.key);
    },
    true,
  );
  window.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      const label = el?.closest("[role]")?.textContent.trim().slice(0, 32) ?? "";
      record("press", label);
    },
    true,
  );

  // The frame's fallback (`Loading` in app-frame/screens.tsx): a busy <p> straight inside <main>.
  const isFallback = (el: Element) =>
    el.matches('main > p[aria-busy="true"]') && el.textContent.includes(loading);
  new MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (!(node instanceof Element)) continue;
        const found = [node, ...node.querySelectorAll('p[aria-busy="true"]')].some(isFallback);
        if (found) probe.fallbacks.push(probe.calls.length);
      }
    }
  }).observe(document, { childList: true, subtree: true });
}

/** Installs the probe; call before `openSmooth` (it navigates). */
export async function installProbe(page: Page, loading = "Loading…") {
  await page.addInitScript(installScreenProbe, loading);
}

export function readProbe(page: Page): Promise<ScreenProbe> {
  return page.evaluate(() => {
    const probe = (window as ProbeWindow).__screenProbe;
    if (!probe) throw new Error("screen probe not installed");
    return JSON.parse(JSON.stringify(probe)) as ScreenProbe;
  });
}

/**
 * The `animationstart`s in navigation `call` whose target is no longer in the document: parts of
 * the screen the change took away (read once the change has ended).
 */
export function startsOnGoneParts(page: Page, call: number): Promise<SeenAnimation[]> {
  return page.evaluate((n) => {
    const w = window as ProbeWindow;
    const probe = w.__screenProbe;
    const targets = w.__screenProbeTargets;
    if (!probe || !targets) throw new Error("screen probe not installed");
    return probe.starts.filter((s, i) => {
      const t = targets[i];
      return s.call === n && t != null && !t.isConnected;
    });
  }, call);
}

/** Waits until `count` screen changes have started and every one of them has finished. */
export async function transitionsDone(page: Page, count: number) {
  await expect
    .poll(async () => {
      const p = await readProbe(page);
      return `${String(p.calls.length)}/${String(p.finished)}`;
    })
    .toBe(`${String(count)}/${String(count)}`);
}

/** Waits until a view transition is running (its pseudo-element animations are in play). */
export async function transitionRunning(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .some(
        (a) =>
          a.playState === "running" &&
          a.effect instanceof KeyframeEffect &&
          (a.effect.pseudoElement ?? "").startsWith("::view-transition"),
      ),
  );
}

/**
 * Plays every document animation (view transitions included) at `rate` of its speed, through
 * the Chromium DevTools protocol, so a 300 ms transition lasts long enough to act inside it
 * without racing it. Rate 0 holds them where they are (the change stays mid-way) until the next
 * call. Timers are untouched: the 150 ms hold keeps its length.
 */
export async function slowAnimations(page: Page, rate: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: rate });
}

/**
 * Hovers `target` as a user does before clicking, then dwells until the screen's code the hover
 * asked for is in: its module was requested (by the hover, or by the idle preload for Study) and
 * has finished loading. A state, not a sleep; the click follows at once.
 */
export async function hoverAndDwell(page: Page, target: Locator, module: string) {
  await target.hover();
  await expect
    .poll(
      () =>
        page.evaluate(
          (path) =>
            performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === path),
          module,
        ),
      { message: `${module} was never requested` },
    )
    .toBe(true);
  await page.evaluate(async (path) => {
    await import(/* @vite-ignore */ path);
  }, module);
}

/** The toolbar's Back button (not a screen's own back link). */
export const toolbarBack = (page: Page) =>
  page.getByRole("button", { name: "Back", exact: true }).and(page.locator(":not(main *)"));

/** The sidebar's item for a screen. */
export const sidebarItem = (page: Page, name: string) =>
  page.getByRole("treeitem", { name, exact: true }).and(page.locator(":not(main *)"));

/** Japanese's tile on Today: its name (opens the deck page) and its Study pill. */
export const japaneseTile = (page: Page) => {
  const tile = page.getByRole("article", { name: "Japanese" });
  return {
    name: tile.getByRole("button", { name: "Japanese", exact: true }),
    study: tile.getByRole("button", { name: "Study Japanese", exact: true }),
  };
};

export const MODULES = {
  deck: "/src/features/deck/DeckOverview.tsx",
  decks: "/src/features/home/DecksScreen.tsx",
  study: "/src/features/study/StudyScreen.tsx",
  stats: "/src/features/stats/StatsScreen.tsx",
} as const;
