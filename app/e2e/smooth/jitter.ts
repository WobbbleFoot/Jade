/// <reference lib="dom" />
/**
 * Jitter probe (JITTER-E2E-HELPER, for NAV-JITTER A3): records, frame by frame during a window,
 * what a person sees as the screen "redrawing":
 * - `restart`: an animation (CSS animation, or a script one) that starts on an element that was
 *   already visible (in the viewport, not fully transparent) in an earlier frame of the window.
 *   An element that appears with its entrance is fine; one that was on screen and starts over
 *   (e.g. `screen-rise` when data arrives after the hold) is the offender.
 * - `opacity-drop`: a visible element whose own opacity falls (by more than 0.05) between frames.
 * - layout shift in <main>, from the smooth recorder (`openSmooth`), when it is installed.
 * The view transition's own pseudo-elements (the designed crossfade) and CSS transitions (hover,
 * press) are not offenders unless asked for. Every wait is for a state (E2E-NO-TIMEOUTS).
 */
import type { Page } from "@playwright/test";
import { waitUntilSettled } from "../gallery-helpers";
import { type Shift, readShifts } from "./helpers";

export interface JitterOffender {
  kind: "restart" | "opacity-drop";
  /** `tag#id.class.class[data-enter=…][aria-label=…]`, read when it happened. */
  selector: string;
  /** Its first text, up to 30 characters (helps tell rows apart). */
  text: string;
  /** The animation's name (`script` for a Web Animation without an id), or `opacity 1 → 0`. */
  name: string;
  /** The animations running on the element at that frame (for an opacity drop). */
  running: string[];
  /** Milliseconds since `startJitter`. */
  at: number;
  /** How long it had been visible before this, in ms. */
  visibleFor: number;
  inMain: boolean;
}

export interface JitterOptions {
  /** Root of the elements watched (default `body`). */
  scope?: string;
  /** Count CSS transitions as restarts too (default false: hover and press feedback). */
  includeTransitions?: boolean;
}

export interface JitterReport {
  offenders: JitterOffender[];
  /** Frames the probe looked at; a report of 0 frames measured nothing. */
  frames: number;
  ms: number;
  /** Layout shifts with a moved node in <main>, input-flagged included; null without openSmooth. */
  shifts: { sum: number; entries: Shift[] } | null;
}

interface Probe {
  armed: boolean;
  t0: number;
  frames: number;
  offenders: JitterOffender[];
  scope: string;
  transitions: boolean;
  raf: number;
}
type ProbeWindow = Window & { __jitter?: Probe };

/** Init script (or an evaluate after `setContent`): the per-frame watcher, idle until armed. */
export function installJitterProbe() {
  const w = window as ProbeWindow;
  if (window.top !== window || w.__jitter) return;
  const probe: Probe = {
    armed: false,
    t0: 0,
    frames: 0,
    offenders: [],
    scope: "body",
    transitions: false,
    raf: 0,
  };
  w.__jitter = probe;
  const seen = new WeakSet<Animation>();
  // Per window: what an earlier window saw says nothing about the frames in between.
  let visibleSince = new WeakMap<Element, number>();
  let ownOpacity = new WeakMap<Element, number>();

  const describe = (el: Element) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += `#${el.id}`;
    const classes = typeof el.className === "string" ? el.className.split(/\s+/) : [];
    for (const c of classes.filter(Boolean).slice(0, 3)) s += `.${c}`;
    for (const a of ["data-enter", "role", "aria-label"]) {
      const v = el.getAttribute(a);
      if (v !== null) s += `[${a}=${v.slice(0, 30)}]`;
    }
    return s;
  };
  const textOf = (el: Element) => el.textContent.trim().replace(/\s+/g, " ").slice(0, 30);
  const nameOf = (a: Animation) => {
    if (a instanceof CSSAnimation) return a.animationName;
    if (a instanceof CSSTransition) return `transition:${a.transitionProperty}`;
    return a.id || "script";
  };
  const offend = (
    kind: JitterOffender["kind"],
    el: Element,
    name: string,
    now: number,
    since: number,
  ) => {
    probe.offenders.push({
      kind,
      selector: describe(el),
      text: textOf(el),
      name,
      running: el
        .getAnimations()
        .map(nameOf)
        .filter((n) => !n.startsWith("transition:")),
      at: Math.round(now - probe.t0),
      visibleFor: Math.round(now - since),
      inMain: el.closest("main") !== null,
    });
  };

  /** Records each element's visibility and own opacity this frame; reports opacity drops. */
  const walk = (el: Element, parentOpacity: number, now: number) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none") {
      visibleSince.delete(el);
      return;
    }
    const own = Number.parseFloat(cs.opacity);
    const effective = parentOpacity * (Number.isFinite(own) ? own : 1);
    const r = el.getBoundingClientRect();
    const inView =
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < window.innerHeight &&
      r.left < window.innerWidth;
    const visible = inView && effective > 0.01 && cs.visibility !== "hidden";
    const before = ownOpacity.get(el);
    const since = visibleSince.get(el);
    if (before !== undefined && since !== undefined && own < before - 0.05)
      offend("opacity-drop", el, `opacity ${String(before)} → ${String(own)}`, now, since);
    ownOpacity.set(el, own);
    if (visible) {
      if (since === undefined) visibleSince.set(el, now);
    } else visibleSince.delete(el);
    for (const child of el.children) walk(child, effective, now);
  };

  const frame = () => {
    if (!probe.armed) return;
    const now = performance.now();
    probe.frames += 1;
    // New animations first, against what was visible in the earlier frames.
    for (const a of document.getAnimations()) {
      if (seen.has(a)) continue;
      seen.add(a);
      const effect = a.effect as KeyframeEffect | null;
      const target = effect?.target;
      if (!(target instanceof Element)) continue;
      const pseudo = effect?.pseudoElement ?? "";
      if (pseudo.startsWith("::view-transition")) continue;
      if (a instanceof CSSTransition && !probe.transitions) continue;
      const since = visibleSince.get(target);
      if (since === undefined) continue;
      offend("restart", target, `${nameOf(a)}${pseudo}`, now, since);
    }
    const root = document.querySelector(probe.scope);
    if (root) {
      let parentOpacity = 1;
      for (let p = root.parentElement; p; p = p.parentElement) {
        const o = Number.parseFloat(getComputedStyle(p).opacity);
        if (Number.isFinite(o)) parentOpacity *= o;
      }
      walk(root, parentOpacity, now);
    }
    probe.raf = requestAnimationFrame(frame);
  };

  // Arming: the current frame is the baseline. Its first pass marks every running animation seen
  // before anything is known to be visible, so those are never new; what is visible now then
  // counts as "already visible" from the next frame on.
  (
    w as ProbeWindow & { __jitterArm?: (scope: string, transitions: boolean) => number }
  ).__jitterArm = (scope, transitions) => {
    cancelAnimationFrame(probe.raf);
    probe.scope = scope;
    probe.transitions = transitions;
    probe.offenders = [];
    probe.frames = 0;
    visibleSince = new WeakMap();
    ownOpacity = new WeakMap();
    probe.t0 = performance.now();
    probe.armed = true;
    frame();
    return probe.t0;
  };
}

type ArmWindow = ProbeWindow & { __jitterArm?: (scope: string, transitions: boolean) => number };

/** Adds the probe to every page the tab opens (call before `goto`, e.g. after `openSmooth`'s own scripts). */
export async function installJitter(page: Page) {
  await page.addInitScript(installJitterProbe);
}

/** Starts a window: what is visible now counts as already visible. Returns its native start time. */
export async function startJitter(page: Page, opts: JitterOptions = {}): Promise<number> {
  return page.evaluate(
    ({ scope, transitions }) => {
      const arm = (window as ArmWindow).__jitterArm;
      if (!arm) throw new Error("jitter probe not installed (installJitter before goto)");
      return arm(scope, transitions);
    },
    { scope: opts.scope ?? "body", transitions: opts.includeTransitions ?? false },
  );
}

/** Ends the window and returns what it saw (shifts from `from` on, when the smooth recorder runs). */
export async function stopJitter(page: Page, from = 0): Promise<JitterReport> {
  const { offenders, frames, t0, end, smooth } = await page.evaluate(() => {
    const w = window as ArmWindow & { __smooth?: unknown };
    const probe = w.__jitter;
    if (!probe) throw new Error("jitter probe not installed");
    probe.armed = false;
    cancelAnimationFrame(probe.raf);
    return {
      offenders: probe.offenders,
      frames: probe.frames,
      t0: probe.t0,
      end: performance.now(),
      smooth: w.__smooth !== undefined,
    };
  });
  const shifts = smooth
    ? await readShifts(page, { includeInput: true, mainOnly: true, from: from || t0 })
    : null;
  return { offenders, frames, ms: Math.round(end - t0), shifts };
}

/**
 * Runs `act` inside a window and returns the report once the page is still (no mutation and no
 * finite animation for a few frames). `act` must itself wait for the state it causes (e.g. the
 * new screen's data): stillness alone can come before late data.
 */
export async function measureJitter(
  page: Page,
  act: () => Promise<void>,
  opts: JitterOptions = {},
): Promise<JitterReport> {
  const from = await startJitter(page, opts);
  await act();
  await waitUntilSettled(page);
  return stopJitter(page, from);
}

/** One line per offender, for messages and annotations. */
export const formatOffenders = (r: JitterReport) =>
  r.offenders.map(
    (o) =>
      `${o.kind} ${o.name} on ${o.selector} "${o.text}" at ${String(o.at)} ms (visible ${String(o.visibleFor)} ms)`,
  );
