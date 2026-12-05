/**
 * The frame-time probe and the degrade ladder (DESIGN_SYSTEM §2.5 "Frame-time probe and the
 * degrade ladder"; AW-MOTION-b b3). Loaded lazily on the first screen change
 * (`app-frame/AppFrame.tsx`), so startup carries none of it.
 *
 * - `measureFrames` records the time between animation frames from its start until `stop`.
 * - `Ladder` is the device's motion level: 3 full, 2 without the shared title, 1 fade only,
 *   0 instant swap. When 3 of the last 5 recorded changes miss the budget it steps down one level.
 *   It is a UI preference kept in `localStorage`, never core data.
 * - The Linux blur switch (§2.4): on Linux, a step down to level 1 or below turns every material
 *   opaque (`OPAQUE_CLASS` on <html>, the same tokens as Reduce Transparency), remembered with
 *   the level. Reset clears both.
 * - The app's side: `probeScreen` times one screen change for the ladder, the motion lab
 *   (`motionState`) and, in dev builds, one console line.
 */

/** The budget on the reference machine (§2.5): a change misses past either number. */
export const FRAME_WORST_MS = 34;
export const FRAME_MEDIAN_MS = 17;
/** The ladder looks at the last `LADDER_WINDOW` changes and steps down at `LADDER_MISSES` misses. */
export const LADDER_WINDOW = 5;
export const LADDER_MISSES = 3;
export const FULL_MOTION = 3;
/** The device's ladder state (`{ level, opaque }`), one key. */
export const LADDER_KEY = "jade.motion-ladder.v1";
/** On <html>: materials opaque because blur proved slow here (tokens.css, beside Reduce Transparency). */
export const OPAQUE_CLASS = "materials-opaque";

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

/** Times every gap between animation frames from now until `stop`. */
export function measureFrames(): { stop: () => FrameSample } {
  const gaps: number[] = [];
  let previous: number | null = null;
  const tick = (t: number) => {
    if (previous !== null) gaps.push(t - previous);
    previous = t;
    handle = requestAnimationFrame(tick);
  };
  let handle = requestAnimationFrame(tick);
  return {
    stop() {
      cancelAnimationFrame(handle);
      const sorted = [...gaps].sort((a, b) => a - b);
      return { worst: sorted.at(-1) ?? 0, median: median(sorted), frames: sorted.length };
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

function read(store: Store | null): { level: number; opaque: boolean } {
  try {
    const raw = JSON.parse(store?.getItem(LADDER_KEY) ?? "null") as {
      level?: unknown;
      opaque?: unknown;
    } | null;
    const level = raw?.level;
    return {
      level:
        typeof level === "number" && Number.isInteger(level) && level >= 0 && level <= FULL_MOTION
          ? level
          : FULL_MOTION,
      opaque: raw?.opaque === true,
    };
  } catch {
    return { level: FULL_MOTION, opaque: false };
  }
}

export class Ladder {
  level: number;
  /** Materials opaque: blur proved slow on this Linux device (§2.4). */
  opaque: boolean;
  /** Whether each of the last changes (at most `LADDER_WINDOW`) missed. */
  private window: boolean[] = [];

  constructor(
    private readonly store: Store | null = deviceStore(),
    /** Whether this device runs Linux (asked at each step down). */
    private readonly linux: () => boolean = () => false,
  ) {
    ({ level: this.level, opaque: this.opaque } = read(store));
  }

  /** Records one change's frames; on the `LADDER_MISSES`th miss of the window, steps down. */
  record(sample: Pick<FrameSample, "worst" | "median">): void {
    this.window = [...this.window, missed(sample)].slice(-LADDER_WINDOW);
    if (this.level === 0 || this.window.filter(Boolean).length < LADDER_MISSES) return;
    this.level -= 1;
    this.window = [];
    if (this.level <= 1 && this.linux()) this.opaque = true;
    this.save();
  }

  /** Back to full motion, misses forgotten, on the device too. */
  reset(): void {
    this.level = FULL_MOTION;
    this.opaque = false;
    this.window = [];
    try {
      this.store?.removeItem(LADDER_KEY);
    } catch {
      // A store that refuses: the level still resets for this session.
    }
  }

  private save(): void {
    try {
      this.store?.setItem(LADDER_KEY, JSON.stringify({ level: this.level, opaque: this.opaque }));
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
}

const root = () => document.documentElement;

/** The app's ladder: this device's level, read once the probe loads. */
export const ladder = new Ladder(deviceStore(), () => root().classList.contains("platform-linux"));

let state: { last: ScreenSample | null; level: number } = { last: null, level: ladder.level };
const listeners = new Set<() => void>();

function changed(last: ScreenSample | null): void {
  root().classList.toggle(OPAQUE_CLASS, ladder.opaque);
  state = { last, level: ladder.level };
  for (const listener of listeners) listener();
}
root().classList.toggle(OPAQUE_CLASS, ladder.opaque);

/** The last timed screen change and the current level (a stable snapshot between changes). */
export function motionState(): typeof state {
  return state;
}

export function onMotionState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The dev console line for one screen change. */
export function screenLine(s: ScreenSample): string {
  return `[motion] screen ${s.from}→${s.to} worst ${String(Math.round(s.worst))} ms median ${String(Math.round(s.median))} ms level ${String(s.level)}`;
}

/**
 * Times one screen change from `from` to `to` (route names). The stop records it when the change
 * ran to its end and timed at least one frame gap; a change a newer one cut short doesn't count.
 */
export function probeScreen(from: string, to: string): (ran: boolean) => void {
  const probe = measureFrames();
  return (ran) => {
    const sample = probe.stop();
    if (!ran || sample.frames === 0) return;
    ladder.record(sample);
    const last = { from, to, ...sample, level: ladder.level };
    // eslint-disable-next-line no-console -- the dev-only motion line (§2.5); none in production.
    if (import.meta.env.DEV) console.info(screenLine(last));
    changed(last);
  };
}

/** Back to full motion and blurred materials (the motion lab's Reset). */
export function resetLadder(): void {
  ladder.reset();
  changed(state.last);
}
