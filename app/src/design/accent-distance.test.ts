// @vitest-environment node
/**
 * Accent distance from the data colours (AW-EXPLORE check, colors.cjs §3): an accent must not sit
 * much closer to an answer or count colour than those colours already sit to one another.
 *
 * Normal vision only. The colour-blind check is left out: the Machado 2009 matrices in the
 * prototype (and in insights-tokens.test.ts) are unverified copies, and the report's protan
 * figure for gold (0.18x) is unverified context.
 */
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseColor } from "./color";
import { accentApart, APART_MIN, apartRatio, dataColors } from "./accent-distance";
import { BUILT_IN_THEME_IDS } from "./theme/themes";
import { computeCustomProperties, evaluateColor, parseRules, substitute } from "./token-cascade";

// Read from disk: Vitest stubs CSS modules (even `?raw`) to empty strings unless `test.css` is on.
const tokensCss = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

const SCHEMES = ["theme-light", "theme-dark"] as const;
const hex = (...colors: string[]) => colors.map(parseColor);

describe("apartRatio", () => {
  it("scores the rejected gold fill at 0.52 against the light answer colours", () => {
    const answers = hex("#ff3b30", "#ff9500", "#34c759", "#007aff");
    expect(apartRatio(parseColor("#ddb84c"), answers).toFixed(2)).toBe("0.52");
  });

  it("scores a colour equal to a reference at 0", () => {
    const refs = hex("#ff3b30", "#007aff");
    expect(apartRatio(parseColor("#007aff"), refs)).toBe(0);
  });

  it("throws with fewer than two references or two identical ones", () => {
    const c = parseColor("#ddb84c");
    expect(() => apartRatio(c, hex("#ff3b30"))).toThrow();
    expect(() => apartRatio(c, hex("#ff3b30", "#ff3b30"))).toThrow();
  });
});

describe("dataColors", () => {
  it.each(SCHEMES)("reads 4 answers and 4 texts in %s", (scheme) => {
    const { answers, texts } = dataColors(tokensCss, scheme);
    expect(answers).toHaveLength(4);
    expect(texts).toHaveLength(4);
  });

  it("resolves the light --again and --count-new literals", () => {
    const { answers, texts } = dataColors(tokensCss, "theme-light");
    expect(answers[0]).toEqual(parseColor("#ff3b30"));
    expect(texts[0]).toEqual(parseColor("#006add"));
  });
});

/** The real tokens: the action colour a built-in theme ships with must stay apart (§2.1). */
describe("the default action colour of every built-in theme", () => {
  const rules = parseRules(tokensCss);
  it.each(BUILT_IN_THEME_IDS.flatMap((theme) => SCHEMES.map((s) => [theme, s] as const)))(
    "%s %s: fill and link stay apart from the data colours",
    (theme, scheme) => {
      const props = computeCustomProperties(rules, {
        classes: [scheme],
        attrs: { "data-theme": theme },
      });
      const color = (token: string) => evaluateColor(substitute(`var(${token})`, props));
      const r = accentApart(
        { fill: color("--accent"), text: color("--accent-text") },
        dataColors(tokensCss, scheme, theme),
      );
      expect(r.fill, "fill").toBeGreaterThanOrEqual(APART_MIN);
      expect(r.text, "link").toBeGreaterThanOrEqual(APART_MIN);
    },
  );
});

const GOLD = {
  "theme-light": { fill: "#ddb84c", text: "#7a5b00" },
  "theme-dark": { fill: "#d8b45c", text: "#e2c272" },
} as const;

const GLAUKOS = {
  "theme-light": { fill: "#2a797d", text: "#1d676a" },
  "theme-dark": { fill: "#6bb6ba", text: "#89cfd3" },
} as const;

const ratiosFor = (scheme: (typeof SCHEMES)[number], fill: string, text: string) =>
  accentApart({ fill: parseColor(fill), text: parseColor(text) }, dataColors(tokensCss, scheme));

describe("accentApart", () => {
  it.each(SCHEMES)("rejects the gold accent in %s", (scheme) => {
    const r = ratiosFor(scheme, GOLD[scheme].fill, GOLD[scheme].text);
    expect(r.fill).toBeLessThan(APART_MIN);
    expect(r.text).toBeLessThan(APART_MIN);
  });

  it.each(SCHEMES)("accepts the Glaukos accent in %s", (scheme) => {
    const r = ratiosFor(scheme, GLAUKOS[scheme].fill, GLAUKOS[scheme].text);
    expect(r.fill).toBeGreaterThanOrEqual(APART_MIN);
    expect(r.text).toBeGreaterThanOrEqual(APART_MIN);
  });
});
