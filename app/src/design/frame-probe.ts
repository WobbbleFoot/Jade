/**
 * The frame-time probe and the degrade ladder (DESIGN_SYSTEM §2.5 "Frame-time probe and the
 * degrade ladder"; AW-MOTION-b b3). Loaded lazily on the first screen change
 * (`app-frame/AppFrame.tsx`), so startup carries none of it.
 *
 * - `measureFrames` records the time between animation frames from its start until `stop`.
 * - `Ladder` is the device's motion level: 3 full, 2 without the shared title, 1 fade only,
 *   0 instant swap. When 3 of the last 5 recorded changes miss the budget it steps down one level.
 *   It is a UI preference kept in `localStorage`, never core data.
 * - The Linux blur trial (§2.4): on Linux with blur on, the first step down due in a session runs
 *   a trial instead: materials go opaque (`OPAQUE_CLASS` on <html>, the same tokens as Reduce
 *   Transparency) for the next `LADDER_WINDOW` changes. Fewer than `LADDER_MISSES` misses: blur
 *   was the cost, so opaque is kept and stored at the same level. That many misses: blur comes
 *   back and the ladder steps down. One trial a session; nothing is stored while it runs. Reset
 *   ends it and clears both.
 * - The card ladder (AW-MOTION-c), beside it and separate: Study's next card fades (card level 1)
 *   or swaps at once (0), stepping to 0 on 3 misses of the last 5 card changes (§5.3).
 * - The app's side: `probeScreen` and `probeCard` time one screen or card change for the ladder,
 *   the motion lab (`motionState`) and, in dev builds, one console line.
 */
import {
  FRAME_MEDIAN_MS,
  FRAME_WORST_MS,
  LADDER_KEY,
  LADDER_MAX_AGE_MS,
  LADDER_MISSES,
  LADDER_WINDOW,
} from "./frame-budget";

export {
  FRAME_MEDIAN_MS,
  FRAME_WORST_MS,
  LADDER_KEY,
  LADDER_MAX_AGE_MS,
  LADDER_MISSES,
  LADDER_WINDOW,
};
export const FULL_MOTION = 3;
/** The card ladder's top level: the next card fades in (§5.3); 0 swaps it in at once. */
export const CARD_FADE = 1;
/** On <html>: materials opaque because blur proved slow here (tokens.css, beside Reduce Transparency). */
export const OPAQUE_CLASS = "materials-opaque";
/** Blur on, off (opaque materials, stored), or a trial running this session with blur off. */
export type BlurState = "on" | "off" | "trial";

export interface FrameSample {
  /** The longest time between two frames (ms). */
  worst: number;
  /** The median time between frames (ms). */
  median: number;
  /** How many frame gaps were timed. */
  frames: number;
}

/** Whether a change's frames missed the budget. */
export function missed(sample: Pick<FrameSample, "worst" | "median">): boolean {
  return sample.worst > FRAME_WORST_MS || sample.median > FRAME_MEDIAN_MS;
}

function median(sorted: readonly number[]): number {
  const mid = sorted.length >> 1;
  if (sorted.length === 0) return 0;
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** A measured change; `hidden` is set (true) when the document was hidden at any time during it. */
export type MeasuredSample = FrameSample & { hidden?: true };

/**
 * Times every gap between animation frames from now until `stop`. A hidden window (Alt-Tab,
 * minimised) pauses animation frames, so one gap would hold the whole hidden time: the sample
 * then carries `hidden: true` and the probes below don't record it.
 */
export function measureFrames(): { stop: () => MeasuredSample } {
  const gaps: number[] = [];
  let previous: number | null = null;
  let hidden = document.visibilityState === "hidden";
  const onVisibility = () => {
    if (document.visibilityState === "hidden") hidden = true;
  };
  document.addEventListener("visibilitychange", onVisibility);
  const tick = (t: number) => {
    if (previous !== null) gaps.push(t - previous);
    previous = t;
    handle = requestAnimationFrame(tick);
  };
  let handle = requestAnimationFrame(tick);
  return {
    stop() {
      cancelAnimationFrame(handle);
      document.removeEventListener("visibilitychange", onVisibility);
      const sorted = [...gaps].sort((a, b) => a - b);
      const sample = { worst: sorted.at(-1) ?? 0, median: median(sorted), frames: sorted.length };
      return hidden ? { ...sample, hidden: true } : sample;
    },
  };
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** `localStorage`, or nothing where it can't be reached (a locked-down webview). */
function deviceStore(): Store | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** A whole level in `0..top`, or `top` for anything else. */
function levelOr(value: unknown, top: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= top
    ? value
    : top;
}

/**
 * The stored ladder; a saved `{ level, opaque }` (before the card ladder) reads as card level 1.
 * A stale save (MOTION-LADDER-RESET) reads as a new device and its key is removed, so the device is
 * measured again: one from another build or with no build (every save before this change), or one
 * whose `savedAt` is missing, not a number, in the future or older than `LADDER_MAX_AGE_MS`.
 */
function read(
  store: Store | null,
  build: string,
  now: number,
): { level: number; opaque: boolean; card: number } {
  const fresh = { level: FULL_MOTION, opaque: false, card: CARD_FADE };
  try {
    const raw = JSON.parse(store?.getItem(LADDER_KEY) ?? "null") as {
      level?: unknown;
      opaque?: unknown;
      card?: unknown;
      build?: unknown;
      savedAt?: unknown;
    } | null;
    if (raw === null || typeof raw !== "object") return fresh;
    const age = typeof raw.savedAt === "number" ? now - raw.savedAt : NaN;
    if (raw.build !== build || !(age >= 0 && age <= LADDER_MAX_AGE_MS)) {
      store?.removeItem(LADDER_KEY);
      return fresh;
    }
    return {
      level: levelOr(raw.level, FULL_MOTION),
      opaque: raw.opaque === true,
      card: levelOr(raw.card, CARD_FADE),
    };
  } catch {
    return fresh;
  }
}

export class Ladder {
  level: number;
  /** Materials opaque this session: blur proved slow on this Linux device, or a trial runs (§2.4). */
  opaque: boolean;
  /** The stored opaque flag: only a trial's outcome, never the trial's own opaque. */
  private savedOpaque: boolean;
  /** The blur trial: running (its changes so far are in `window`), or already run this session. */
  private trial: "none" | "running" | "done" = "none";
  /** The card level: 1 the next card fades in, 0 it swaps in at once. Never moved by screens. */
  card: number;
  /** Whether each of the last changes (at most `LADDER_WINDOW`) missed. */
  private window: boolean[] = [];
  /** The same for card changes. */
  private cardWindow: boolean[] = [];

  constructor(
    private readonly store: Store | null = deviceStore(),
    /** Whether this device runs Linux (asked at each step down). */
    private readonly linux: () => boolean = () => false,
    /** This build's stamp: a save from another build is measured again. */
    private readonly build: string = __JADE_BUILD__,
    /**
     * Wall-clock ms for the save's age. A UI preference's age, not a frame measurement, so
     * Date.now() is right here (the rAF-stamps rule is for timing frames).
     */
    private readonly now: () => number = () => Date.now(),
  ) {
    ({ level: this.level, opaque: this.opaque, card: this.card } = read(store, build, now()));
    this.savedOpaque = this.opaque;
  }

  get blur(): BlurState {
    if (this.trial === "running") return "trial";
    return this.opaque ? "off" : "on";
  }

  /** Records one card change's frames; on the `LADDER_MISSES`th miss of the window, drops to 0. */
  recordCard(sample: Pick<FrameSample, "worst" | "median">): void {
    this.cardWindow = [...this.cardWindow, missed(sample)].slice(-LADDER_WINDOW);
    if (this.card === 0 || this.cardWindow.filter(Boolean).length < LADDER_MISSES) return;
    this.card = 0;
    this.cardWindow = [];
    this.save();
  }

  /**
   * Records one change's frames; on the `LADDER_MISSES`th miss of the window, steps down, or on
   * Linux with blur on, the first time this session, starts the blur trial instead (§2.4).
   */
  record(sample: Pick<FrameSample, "worst" | "median">): void {
    this.window = [...this.window, missed(sample)].slice(-LADDER_WINDOW);
    const misses = this.window.filter(Boolean).length;
    if (this.trial === "running") {
      if (misses >= LADDER_MISSES) {
        // Slow with blur off too: blur wasn't the cost. Blur back, and step down as before.
        this.trial = "done";
        this.opaque = false;
        this.stepDown();
      } else if (this.window.length === LADDER_WINDOW) {
        // Fine with blur off: blur was the cost. Keep it off, at the same level.
        this.trial = "done";
        this.savedOpaque = true;
        this.window = [];
        this.save();
      }
      return;
    }
    if (this.level === 0 || misses < LADDER_MISSES) return;
    if (this.trial === "none" && !this.opaque && this.linux()) {
      this.trial = "running";
      this.opaque = true;
      this.window = [];
      return;
    }
    this.stepDown();
  }

  private stepDown(): void {
    this.level = Math.max(0, this.level - 1);
    this.window = [];
    this.save();
  }

  /** Back to full motion and the card fade, misses forgotten, on the device too. */
  reset(): void {
    this.level = FULL_MOTION;
    this.opaque = false;
    this.savedOpaque = false;
    this.trial = "none";
    this.card = CARD_FADE;
    this.window = [];
    this.cardWindow = [];
    try {
      this.store?.removeItem(LADDER_KEY);
    } catch {
      // A store that refuses: the level still resets for this session.
    }
  }

  private save(): void {
    try {
      this.store?.setItem(
        LADDER_KEY,
        JSON.stringify({
          level: this.level,
          opaque: this.savedOpaque,
          card: this.card,
          build: this.build,
          savedAt: this.now(),
        }),
      );
    } catch {
      // Full or refused: the level holds for this session only.
    }
  }
}

/** One timed screen change, as the motion lab and the dev line show it. */
export interface ScreenSample extends FrameSample {
  from: string;
  to: string;
  /** The ladder's level once the change was recorded. */
  level: number;
  /** The blur state once the change was recorded. */
  blur: BlurState;
}

/** One timed card change; `level` is the card level once it was recorded. */
export interface CardSample extends FrameSample {
  level: number;
}

const root = () => document.documentElement;

/** The app's ladder: this device's level, read once the probe loads. */
export const ladder = new Ladder(deviceStore(), () => root().classList.contains("platform-linux"));

/** What the motion lab shows: the last screen and card changes, both levels and the blur state. */
export interface MotionState {
  /** The last timed screen change. */
  last: ScreenSample | null;
  /** The screen level (3 full … 0 instant). */
  level: number;
  /** Blur on, off, or a trial running (§2.4). */
  blur: BlurState;
  /** The last timed card change. */
  lastCard: CardSample | null;
  /** The card level (1 fade, 0 instant). */
  cardLevel: number;
}

let state: MotionState = {
  last: null,
  level: ladder.level,
  blur: ladder.blur,
  lastCard: null,
  cardLevel: ladder.card,
};
const listeners = new Set<() => void>();

function changed(next: Pick<MotionState, "last" | "lastCard">): void {
  root().classList.toggle(OPAQUE_CLASS, ladder.opaque);
  state = { ...next, level: ladder.level, blur: ladder.blur, cardLevel: ladder.card };
  for (const listener of listeners) listener();
}
root().classList.toggle(OPAQUE_CLASS, ladder.opaque);

/** The last timed changes and the current levels (a stable snapshot between changes). */
export function motionState(): MotionState {
  return state;
}

export function onMotionState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whole ms, rounded up: a printed budget (34) is never a hidden miss (34.4). */
const upMs = (n: number) => String(Math.ceil(n));

/** The dev console line for one screen change. */
export function screenLine(s: ScreenSample): string {
  return `[motion] screen ${s.from}→${s.to} worst ${upMs(s.worst)} ms median ${upMs(s.median)} ms level ${String(s.level)} blur ${s.blur}`;
}

/** The dev console line for one card change (`level` is the card level). */
export function cardLine(s: CardSample): string {
  return `[motion] card worst ${upMs(s.worst)} ms median ${upMs(s.median)} ms level ${String(s.level)}`;
}

/**
 * Times one screen change from `from` to `to` (route names). The stop records it when the change
 * ran to its end and timed at least one frame gap; a change a newer one cut short, or one during
 * which the window was hidden, doesn't count.
 */
export function probeScreen(from: string, to: string): (ran: boolean) => void {
  const probe = measureFrames();
  return (ran) => {
    const { hidden, ...sample } = probe.stop();
    if (!ran || hidden || sample.frames === 0) return;
    ladder.record(sample);
    const last = { from, to, ...sample, level: ladder.level, blur: ladder.blur };
    // eslint-disable-next-line no-console -- the dev-only motion line (§2.5); none in production.
    if (import.meta.env.DEV) console.info(screenLine(last));
    changed({ last, lastCard: state.lastCard });
  };
}

/**
 * Times one card change in Study: start it at the card slot switch and call the stop once the
 * fade has ended (plus one frame), with `ran` false when the change was cut short or no fade ran.
 * It records only a change that ran, timed at least one frame gap and never saw the window hidden.
 * `fadeMs` is the fade's length: with no gap timed (a slow device: at most one frame came, so nobody
 * saw the fade), the change was one gap of the time it took, and at least that long.
 */
export function probeCard(): (ran: boolean, fadeMs?: number) => void {
  const probe = measureFrames();
  const began = performance.now();
  return (ran, fadeMs = 0) => {
    const { hidden, ...timed } = probe.stop();
    const unseen = timed.frames === 0 && fadeMs > 0;
    const took = Math.max(performance.now() - began, fadeMs);
    const sample = unseen ? { worst: took, median: took, frames: 1 } : timed;
    if (!ran || hidden || sample.frames === 0) return;
    ladder.recordCard(sample);
    const lastCard = { ...sample, level: ladder.card };
    // eslint-disable-next-line no-console -- the dev-only motion line (§2.5); none in production.
    if (import.meta.env.DEV) console.info(cardLine(lastCard));
    changed({ last: state.last, lastCard });
  };
}

/** Back to full motion, the card fade and blurred materials (the motion lab's Reset). */
export function resetLadder(): void {
  ladder.reset();
  changed(state);
}
