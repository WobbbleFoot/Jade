/**
 * Motion system (DESIGN_SYSTEM §2.5, ARCHITECTURE ADR-0011).
 *
 * One set of springs, animated with CSS transitions only (SIZE-2: no animation library ships):
 *   - `springEasing()` samples a spring into a CSS `linear()` easing. tokens.css carries the
 *     sampled curves as `--spring-*-easing` / `--spring-*-duration` (kept in sync by a test), and
 *     theme.css exposes them as the `spring-snappy|smooth|gentle` and `press` utilities. Under
 *     Reduce Motion those tokens become the 150 ms crossfade, so a class needs no extra branch.
 *   - `presence("rise", reduced)` gives the enter/exit states; `presenceStyle()` turns one into
 *     an inline style, and `usePresenceList` (presence.ts) keeps a leaving item mounted for
 *     `SPRING_MS[name]` (or the crossfade time).
 *   - `spring.*`, `crossfade` and `useSpring()` describe the same motion as data, for code that
 *     needs the numbers.
 *
 * Rules: animate transform and opacity only; every animation is interruptible; nothing blocks
 * input; with Reduce Motion every movement becomes a 150 ms crossfade.
 */
import { type CSSProperties, useSyncExternalStore } from "react";
import { useOptionalAppearance } from "./theme/ThemeProvider";

/** A spring, or a timed tween (`ease` is "linear" or a cubic-bezier tuple). */
export type Transition =
  ({ type: "spring" } & SpringSpec) | { duration: number; ease: "linear" | readonly number[] };

export interface SpringSpec {
  stiffness: number;
  damping: number;
  mass: number;
}

export type SpringName = "snappy" | "smooth" | "gentle";

/** §2.5 spring tokens. */
export const SPRINGS: Readonly<Record<SpringName, SpringSpec>> = {
  /** Buttons, toggles, small elements. */
  snappy: { stiffness: 520, damping: 42, mass: 1 },
  /** Panels, list reorder, answer reveal. */
  smooth: { stiffness: 320, damping: 32, mass: 1 },
  /** Sheets, page transitions. */
  gentle: { stiffness: 180, damping: 26, mass: 1 },
};

/**
 * Settle time of each spring in milliseconds: the value of `--spring-*-duration` in tokens.css
 * (a test keeps them equal to `springEasing(SPRINGS[name]).durationMs`).
 */
export const SPRING_MS: Readonly<Record<SpringName, number>> = {
  snappy: 290,
  smooth: 480,
  gentle: 620,
};

/** The springs as data. */
export const spring: Readonly<Record<SpringName, Transition>> = {
  snappy: { type: "spring", ...SPRINGS.snappy },
  smooth: { type: "spring", ...SPRINGS.smooth },
  gentle: { type: "spring", ...SPRINGS.gentle },
};

/**
 * The easings as cubic-bezier tuples (CSS: `--motion-ease-out`, `--motion-ease-fade`,
 * `--motion-ease-linear`).
 */
export const ease = {
  out: [0.2, 0.8, 0.2, 1],
  /** Fades and colour changes. */
  fade: [0.4, 0, 0.6, 1],
  /** Constant speed: a leg that hands over to another mid-motion (the ring sweep's first half). */
  linear: [0, 0, 1, 1],
} as const;

/** Fallback durations in milliseconds (CSS: `--motion-dur-*`). */
export const durationMs = {
  micro: 120,
  short: 200,
  medium: 300,
  long: 450,
  /** Reduce Motion: every movement becomes this crossfade. */
  crossfade: 150,
  // Budget by frequency (§2.5).
  /** Done hundreds of times a day (the next card's content): a fade, never movement. */
  card: 100,
  /** A small confirmation landing (the session bar's leading end). */
  land: 160,
  /** One step of entering a screen. */
  enter: 240,
  /** A rare, authored moment (the end of a session). */
  moment: 400,
} as const;

/** Delay between the steps of entering a screen, at most three (CSS: `--motion-stagger`). */
export const staggerMs = 30;
/** How far an entering block rises, in px (CSS: `--motion-rise`). */
export const risePx = 8;

/** The Reduce Motion replacement for any movement. */
export const crossfade: Transition = { duration: durationMs.crossfade / 1000, ease: "linear" };

// ───────────────────────────── Spring maths (for CSS) ─────────────────────────────

/** Position of a unit spring released from 0 towards 1 with no initial velocity, at `t` seconds. */
export function springPosition({ stiffness, damping, mass }: SpringSpec, t: number): number {
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const envelope = Math.exp(-zeta * w0 * t);
    return 1 - envelope * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const root = w0 * Math.sqrt(zeta * zeta - 1);
  const r1 = -zeta * w0 + root;
  const r2 = -zeta * w0 - root;
  // x(t) = 1 + c1·e^(r1 t) + c2·e^(r2 t), x(0) = 0, x'(0) = 0.
  const c2 = r1 / (r2 - r1);
  const c1 = -1 - c2;
  return 1 + c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);
}

/** Time (ms, rounded up to 10 ms) after which the spring stays within `restDelta` of rest. */
export function springSettleMs(spec: SpringSpec, restDelta = 0.001): number {
  const limitMs = 5000;
  let lastOutside = 0;
  for (let ms = 0; ms <= limitMs; ms += 1) {
    if (Math.abs(1 - springPosition(spec, ms / 1000)) > restDelta) lastOutside = ms;
  }
  return Math.ceil((lastOutside + 1) / 10) * 10;
}

export interface CssSpring {
  /** A CSS `linear()` easing that traces the spring. */
  easing: string;
  durationMs: number;
}

/** Samples a spring into a CSS `linear()` easing + duration (interruptible CSS transitions). */
export function springEasing(spec: SpringSpec, samples = 20): CssSpring {
  const duration = springSettleMs(spec);
  const points: string[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const value = i === samples ? 1 : springPosition(spec, ((i / samples) * duration) / 1000);
    points.push(String(Math.round(value * 1000) / 1000));
  }
  return { easing: `linear(${points.join(", ")})`, durationMs: duration };
}

// ───────────────────────────────── React hooks ─────────────────────────────────

/**
 * Whether motion should be reduced: the app's resolved preference (OS or in-app toggle) inside
 * <ThemeProvider>, the OS setting otherwise.
 */
export function useReducedMotion(): boolean {
  const appearance = useOptionalAppearance();
  const os = useSyncExternalStore(subscribeOsReducedMotion, osReducedMotion, () => false);
  return appearance ? appearance.resolved.reduceMotion : os;
}

const OS_REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function osReducedMotionQuery(): MediaQueryList | null {
  // jsdom and old engines have no matchMedia.
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(OS_REDUCED_MOTION)
    : null;
}

function osReducedMotion(): boolean {
  return osReducedMotionQuery()?.matches ?? false;
}

function subscribeOsReducedMotion(onChange: () => void): () => void {
  const query = osReducedMotionQuery();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

/** The named spring, or the crossfade when Reduce Motion is on. */
export function useSpring(name: SpringName): Transition {
  return useReducedMotion() ? crossfade : spring[name];
}

// ─────────────────────────────── Presence variants ───────────────────────────────

export interface PresenceVariants {
  initial: Record<string, number | string>;
  animate: Record<string, number | string>;
  exit: Record<string, number | string>;
}

/**
 * Enter/exit states for an element that appears and leaves (apply with `presenceStyle`).
 *   fade   opacity only
 *   pop    popovers, menus, tooltips: opacity + scale 0.96 → 1
 *   rise   toasts, sheets: opacity + 8 % of own height upwards
 * With `reduced`, every kind collapses to `fade`, so nothing moves.
 */
export function presence(kind: "fade" | "pop" | "rise", reduced: boolean): PresenceVariants {
  if (reduced || kind === "fade") {
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };
  }
  if (kind === "pop") {
    return {
      initial: { opacity: 0, scale: 0.96 },
      animate: { opacity: 1, scale: 1 },
      exit: { opacity: 0, scale: 0.96 },
    };
  }
  return {
    initial: { opacity: 0, y: "8%" },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: "8%" },
  };
}

/**
 * A presence state as an inline style: `opacity`, plus `y` and `scale` as one `transform`.
 * Pair it with `transition-[opacity,transform]` and a `spring-*` utility on the element.
 */
export function presenceStyle(state: Record<string, number | string>): CSSProperties {
  const transforms: string[] = [];
  const y = state["y"];
  if (y !== undefined && y !== 0) {
    transforms.push(`translateY(${typeof y === "number" ? `${String(y)}px` : y})`);
  }
  const scale = state["scale"];
  if (scale !== undefined && scale !== 1) transforms.push(`scale(${String(scale)})`);
  const style: CSSProperties = { transform: transforms.length > 0 ? transforms.join(" ") : "none" };
  const opacity = state["opacity"];
  if (typeof opacity === "number") style.opacity = opacity;
  return style;
}

/** Class of the press-feedback utility (scale 0.97 + `--fill-2` within one frame; theme.css). */
export const PRESS = "press";
