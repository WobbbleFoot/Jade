/**
 * OKLab / OKLCH colour maths (Björn Ottosson's reference matrices) for the token checks and the
 * Insights card-map tests: `mixOklab` mirrors CSS `color-mix(in oklab, …)`. Opaque colours only
 * (alpha is ignored). No DOM, no dependencies.
 */
import type { Rgba } from "./color";

export interface Oklab {
  L: number;
  a: number;
  b: number;
}

function toLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function fromLinear(value: number): number {
  const c = Math.min(1, Math.max(0, value));
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
}

export function toOklab(c: Rgba): Oklab {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function fromOklab({ L, a, b }: Oklab): Rgba {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: 1,
  };
}

/** OKLCH: lightness 0 to 1, chroma, hue in degrees 0 to 360. */
export function toOklch(c: Rgba): { L: number; C: number; h: number } {
  const { L, a, b } = toOklab(c);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { L, C: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

/** `color-mix(in oklab, a p, b)`: `p` is the share of `a` (0 to 1). */
export function mixOklab(a: Rgba, p: number, b: Rgba): Rgba {
  const x = toOklab(a);
  const y = toOklab(b);
  const q = 1 - p;
  return fromOklab({ L: x.L * p + y.L * q, a: x.a * p + y.a * q, b: x.b * p + y.b * q });
}

/** Euclidean OKLab distance: about 0.02 is just noticeable. */
export function deltaOk(a: Rgba, b: Rgba): number {
  const x = toOklab(a);
  const y = toOklab(b);
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}
