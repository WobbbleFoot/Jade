/**
 * Motion system (DESIGN_SYSTEM §2.5, ARCHITECTURE ADR-0011).
 *
 * One set of springs, used two ways:
 *   - Motion (`motion/react`): `spring.snappy` etc. are ready-made `Transition`s. Use
 *     `useSpring("smooth")` in components: it returns the 150 ms crossfade when Reduce Motion is
 *     on. `presence("pop", reduced)` gives enter/exit variants that drop movement when reduced.
 *   - CSS: `springEasing()` samples the same spring into a `linear()` easing. tokens.css carries
 *     the sampled curves as `--spring-*-easing` / `--spring-*-duration` (kept in sync by a test),
 *     and theme.css exposes them as the `spring-snappy|smooth|gentle` and `press` utilities.
 *
 * Rules: animate transform and opacity only; every animation is interruptible; nothing blocks
 * input; with Reduce Motion every movement becomes a 150 ms crossfade.
 */
import type { Transition } from "motion/react";
import { useReducedMotion as useOsReducedMotion } from "motion/react";
import { useOptionalAppearance } from "./theme/ThemeProvider";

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

/** Motion transitions for the springs. */
export const spring: Readonly<Record<SpringName, Transition>> = {
  snappy: { type: "spring", ...SPRINGS.snappy },
  smooth: { type: "spring", ...SPRINGS.smooth },
  gentle: { type: "spring", ...SPRINGS.gentle },
};

/** `ease.out` as a cubic-bezier tuple (CSS: `--motion-ease-out`). */
export const ease = { out: [0.2, 0.8, 0.2, 1] } as const;

/** Fallback durations in milliseconds (CSS: `--motion-dur-*`). */
export const durationMs = {
  micro: 120,
  short: 200,
  medium: 300,
  long: 450,
  /** Reduce Motion: every movement becomes this crossfade. */
  crossfade: 150,
} as const;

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
  const os = useOsReducedMotion() ?? false;
  return appearance ? appearance.resolved.reduceMotion : os;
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
 * Enter/exit variants for `motion` elements (`<motion.div {...presence("pop", reduced)} />`).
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

/** Class of the press-feedback utility (scale 0.97 + `--fill-2` within one frame; theme.css). */
export const PRESS = "press";
