/**
 * How far an accent sits from the data colours (answer buttons, due counts), measured the way the
 * AW-EXPLORE check does (colors.cjs §3): OKLab distance to the nearest reference, divided by the
 * smallest distance between any two references. Normal vision only. No DOM, no dependencies.
 */
import type { Rgba } from "./color";
import { deltaOk } from "./oklab";
import { computeCustomProperties, evaluateColor, parseRules, substitute } from "./token-cascade";

/**
 * The lowest acceptable `apartRatio` for an accent. Calibrated, not derived: it sits between the
 * rejected gold accent's best score and the Glaukos accent's worst, in both schemes.
 */
export const APART_MIN = 0.75;

const ANSWERS = ["--again", "--hard", "--good", "--easy"] as const;
// The link sits beside the coloured counts and beside red text, so all four are its references.
const TEXTS = ["--count-new", "--count-learn", "--count-review", "--danger-text"] as const;

export interface DataColors {
  answers: Rgba[];
  texts: Rgba[];
}

/** The answer and data-text colours `tokensCss` gives one scheme of one built-in theme. */
export function dataColors(
  tokensCss: string,
  scheme: "theme-light" | "theme-dark",
  theme = "default",
): DataColors {
  const props = computeCustomProperties(parseRules(tokensCss), {
    classes: [scheme],
    attrs: { "data-theme": theme },
  });
  const resolve = (token: string) => evaluateColor(substitute(`var(${token})`, props));
  return { answers: ANSWERS.map(resolve), texts: TEXTS.map(resolve) };
}

/** `color` as a multiple of the closest pair among `refs`; 0 when it equals a reference. */
export function apartRatio(color: Rgba, refs: readonly Rgba[]): number {
  let pair = Infinity;
  refs.forEach((a, i) => {
    for (const b of refs.slice(i + 1)) pair = Math.min(pair, deltaOk(a, b));
  });
  if (!(pair > 0) || !Number.isFinite(pair)) {
    throw new Error("apartRatio needs at least two distinct reference colours");
  }
  return Math.min(...refs.map((r) => deltaOk(color, r))) / pair;
}

/** The accent fill against the answer colours, the accent text (link) against the data texts. */
export function accentApart(
  accent: { fill: Rgba; text: Rgba },
  { answers, texts }: DataColors,
): { fill: number; text: number } {
  return { fill: apartRatio(accent.fill, answers), text: apartRatio(accent.text, texts) };
}
