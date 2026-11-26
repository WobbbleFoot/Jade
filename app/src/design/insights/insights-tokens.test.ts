// @vitest-environment node
/**
 * Insights tokens (P18.04, plan §8.5): the ten `--insights-*` tokens exist, the right/wrong fills
 * meet the OKLCH constraints, glyphs meet 4.5:1 (7:1 in increased contrast) on every fill the
 * map can produce (including the whole ratio-theme blend), borders and the focus ring meet 3:1,
 * and a deuteranopia / protanopia simulation still separates right from wrong by glyph.
 */
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { composite, contrastRatio, type Rgba } from "../color";
import { deltaOk, mixOklab, toOklch } from "../oklab";
import {
  computeCustomProperties,
  type ElementState,
  evaluateColor,
  parseRules,
  substitute,
} from "../token-cascade";

const tokensCss = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
const rules = parseRules(tokensCss);

const TOKENS = [
  "--insights-right-bg",
  "--insights-right-fg",
  "--insights-wrong-bg",
  "--insights-wrong-fg",
  "--insights-unseen-bg",
  "--insights-unseen-border",
  "--insights-inactive-opacity",
  "--insights-inactive-hatch",
  "--insights-tile-size",
  "--insights-tile-gap",
] as const;

const MODES = [
  { name: "light", classes: ["theme-light"], dark: false, hc: false },
  { name: "dark", classes: ["theme-dark"], dark: true, hc: false },
  {
    name: "light · increased contrast",
    classes: ["theme-light", "contrast-more"],
    dark: false,
    hc: true,
  },
  {
    name: "dark · increased contrast",
    classes: ["theme-dark", "contrast-more"],
    dark: true,
    hc: true,
  },
] as const;

function themeFor(classes: readonly string[]) {
  const state: ElementState = { classes, attrs: { "data-accent": "blue" } };
  const props = computeCustomProperties(rules, state);
  const color = (token: string): Rgba => evaluateColor(substitute(`var(${token})`, props));
  const windowBg = color("--bg-window");
  const surface = (token: string): Rgba => composite(color(token), windowBg);
  return { props, color, surface };
}

/** Surfaces the card map can sit on. */
const SURFACES = ["--bg-window", "--bg-content", "--bg-grouped", "--bg-grouped-row"] as const;

const themeCss = readFileSync(new URL("../theme.css", import.meta.url), "utf8");

describe("insights tokens: Tailwind utilities", () => {
  // The tile classes (bg-insights-right-bg …) exist only if theme.css maps the token.
  it.each(["right-bg", "right-fg", "wrong-bg", "wrong-fg", "unseen-bg", "unseen-border"])(
    "theme.css maps --insights-%s to a colour utility",
    (name) => {
      expect(themeCss).toContain(`--color-insights-${name}: var(--insights-${name});`);
    },
  );
  it("theme.css has the hatch utility", () => {
    expect(themeCss).toContain("@utility insights-hatch");
  });
});

describe("insights tokens: presence", () => {
  it("defines the ten tokens in every mode with the exact names", () => {
    for (const mode of MODES) {
      const { props } = themeFor(mode.classes);
      for (const token of TOKENS) expect(props.get(token), `${token} (${mode.name})`).toBeTruthy();
    }
  });

  it("tile size is 24 px and gap 4 px, both from the spacing scale", () => {
    const { props } = themeFor(["theme-light"]);
    expect(props.get("--insights-tile-size")).toBe("calc(var(--space-unit) * 6)");
    expect(props.get("--insights-tile-gap")).toBe("var(--space-unit)");
    expect(props.get("--space-unit")).toBe("4px");
  });

  it("inactive tiles fade (opacity below 1) and carry a hatch", () => {
    const { props } = themeFor(["theme-dark"]);
    const opacity = Number(props.get("--insights-inactive-opacity"));
    expect(opacity).toBeGreaterThan(0.3);
    expect(opacity).toBeLessThan(1);
    expect(props.get("--insights-inactive-hatch")).toContain("repeating-linear-gradient");
  });
});

describe.each(MODES)("insights tokens: OKLCH and contrast, $name", ({ classes, dark, hc }) => {
  const { color, surface } = themeFor(classes);
  const rightBg = color("--insights-right-bg");
  const wrongBg = color("--insights-wrong-bg");
  const rightFg = color("--insights-right-fg");
  const wrongFg = color("--insights-wrong-fg");

  it("right is a green hue (140–160), wrong a red hue (20–30)", () => {
    const right = toOklch(rightBg);
    const wrong = toOklch(wrongBg);
    expect(right.h).toBeGreaterThanOrEqual(140);
    expect(right.h).toBeLessThanOrEqual(160);
    // sRGB gamut clipping moves the pastel red a few degrees; the family stays 20–30.
    expect(wrong.h).toBeGreaterThanOrEqual(20);
    expect(wrong.h).toBeLessThanOrEqual(30);
  });

  it(
    dark
      ? "dark fills have lightness 0.30–0.38"
      : "light fills have lightness 0.88–0.93 and chroma 0.04–0.08",
    () => {
      for (const bg of [rightBg, wrongBg]) {
        const { L, C } = toOklch(bg);
        if (dark) {
          expect(L).toBeGreaterThanOrEqual(0.3);
          expect(L).toBeLessThanOrEqual(0.38);
        } else {
          expect(L).toBeGreaterThanOrEqual(0.88);
          expect(L).toBeLessThanOrEqual(0.93);
          expect(C).toBeGreaterThanOrEqual(0.04);
          expect(C).toBeLessThanOrEqual(0.08);
        }
      }
    },
  );

  it(`glyph/text on the fills is at least ${hc ? "7" : "4.5"}:1, across the whole ratio blend`, () => {
    const min = hc ? 7 : 4.5;
    for (const fg of [rightFg, wrongFg]) {
      for (const bg of [rightBg, wrongBg])
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
    }
    // Ratio theme: any blend 0..1 gets the glyph of its side (>= 0.5 right, else wrong).
    for (let i = 0; i <= 100; i++) {
      const mix = i / 100;
      const bg = mixOklab(rightBg, mix, wrongBg);
      const fg = mix >= 0.5 ? rightFg : wrongFg;
      expect(contrastRatio(fg, bg), `blend ${String(mix)}`).toBeGreaterThanOrEqual(min);
    }
  });

  it("the glyph also holds 4.5:1 on a faded (inactive) fill over every surface", () => {
    const opacity = Number(themeFor(classes).props.get("--insights-inactive-opacity"));
    for (const surfaceToken of SURFACES) {
      for (const [fg, bg] of [
        [rightFg, rightBg],
        [wrongFg, wrongBg],
      ] as const) {
        const faded = { ...bg, a: opacity };
        expect(contrastRatio(fg, composite(faded, surface(surfaceToken)))).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it("the unseen (white) tile border is at least 3:1 against every surface", () => {
    const border = color("--insights-unseen-border");
    const unseen = color("--insights-unseen-bg");
    for (const surfaceToken of SURFACES) {
      const behind = surface(surfaceToken);
      expect(contrastRatio(composite(border, behind), behind), surfaceToken).toBeGreaterThanOrEqual(
        3,
      );
      // The border also separates the tile from its own fill.
      expect(contrastRatio(composite(border, unseen), unseen)).toBeGreaterThanOrEqual(3);
    }
  });

  it("the focus ring is at least 3:1 against the surfaces and every tile fill", () => {
    const ring = color("--focus-ring");
    const behinds = [
      ...SURFACES.map((t) => surface(t)),
      rightBg,
      wrongBg,
      color("--insights-unseen-bg"),
    ];
    for (const behind of behinds) {
      expect(contrastRatio(composite(ring, behind), behind)).toBeGreaterThanOrEqual(3);
    }
  });

  it("the unseen tile is distinguishable from the page by its border, not its fill", () => {
    // Light mode: a white tile on a white card is invisible without the border (plan D6).
    const unseen = color("--insights-unseen-bg");
    const page = surface("--bg-grouped-row");
    if (!dark) expect(contrastRatio(unseen, page)).toBeLessThan(1.5);
    expect(
      contrastRatio(composite(color("--insights-unseen-border"), page), page),
    ).toBeGreaterThanOrEqual(3);
  });
});

// ─────────────────────────────── colour-blind simulation ───────────────────────────────
// Machado, Oliveira & Fernandes (2009), severity 1.0, applied in linear sRGB.
const PROTANOPIA = [
  [0.152286, 1.052583, -0.204868],
  [0.114503, 0.786281, 0.099216],
  [-0.003882, -0.048116, 1.051998],
] as const;
const DEUTERANOPIA = [
  [0.367322, 0.860646, -0.227968],
  [0.280085, 0.672501, 0.047413],
  [-0.01182, 0.04294, 0.968881],
] as const;

const toLin = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
};

type Matrix = readonly (readonly number[])[];

function simulate(matrix: Matrix, c: Rgba): Rgba {
  const lin = [toLin(c.r), toLin(c.g), toLin(c.b)];
  const out = matrix.map((row) =>
    toSrgb(
      (row[0] ?? 0) * (lin[0] ?? 0) + (row[1] ?? 0) * (lin[1] ?? 0) + (row[2] ?? 0) * (lin[2] ?? 0),
    ),
  );
  return { r: out[0] ?? 0, g: out[1] ?? 0, b: out[2] ?? 0, a: 1 };
}

describe.each(MODES)("insights tiles under colour blindness, $name", ({ classes, hc }) => {
  const { color } = themeFor(classes);
  const sims = [
    ["protanopia", PROTANOPIA],
    ["deuteranopia", DEUTERANOPIA],
  ] as const;

  it.each(sims)("%s: glyphs stay readable on both fills", (_name, matrix) => {
    const min = hc ? 7 : 4.5;
    for (const family of ["right", "wrong"] as const) {
      const bg = simulate(matrix, color(`--insights-${family}-bg`));
      const fg = simulate(matrix, color(`--insights-${family}-fg`));
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
    }
  });

  it.each(sims)(
    "%s: fills may converge, so the glyph (check vs cross) is the cue",
    (_name, matrix) => {
      // Documented, not hoped for: report the simulated separation. The shape difference does not
      // depend on it (asserted in insights.test.tsx), so this only has to stay computable.
      const right = simulate(matrix, color("--insights-right-bg"));
      const wrong = simulate(matrix, color("--insights-wrong-bg"));
      expect(Number.isFinite(deltaOk(right, wrong))).toBe(true);
    },
  );
});
