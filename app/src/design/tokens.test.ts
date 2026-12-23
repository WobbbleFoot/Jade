// @vitest-environment node
/**
 * Contrast script for the design tokens: WCAG 2.2 AA for every text/background token pair in
 * every theme × accent (DESIGN_SYSTEM §7, plan P10.01 "Tests"), plus structural checks.
 */
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { composite, contrastRatio, relativeLuminance, type Rgba } from "./color";
import { ease } from "./motion";
import { deltaOk, toOklch } from "./oklab";
import { ACCENT_COLORS, TEXT_SIZE_FACTORS } from "./theme/preferences";
import { BUILT_IN_THEME_IDS, THEMEABLE_TOKENS, TINT_STRENGTH_TOKEN } from "./theme/themes";
import {
  computeCustomProperties,
  type ElementState,
  evaluateColor,
  parseRules,
  substitute,
} from "./token-cascade";

// Read from disk: Vitest stubs CSS modules (even `?raw`) to empty strings unless `test.css` is on.
const tokensCss = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const rules = parseRules(tokensCss);

/** The old type scale AW-CLEAN retired (§2.2 "Old tokens"): no token, theme var or utility. */
const OLD = [
  "large-title",
  "title-1",
  "title-2",
  "title-3",
  "headline",
  "body",
  "callout",
  "subheadline",
  "footnote",
  "numeral-xl",
] as const;

/** The page tint's strength (`--tint-opacity`) for a scheme/state and a built-in theme. */
function tintOpacity(classes: readonly string[], theme = "default"): number {
  return Number(
    computeCustomProperties(rules, { classes, attrs: { "data-theme": theme } }).get(
      "--tint-opacity",
    ),
  );
}

const MODES = [
  { name: "light", classes: ["theme-light"], hc: false },
  { name: "dark", classes: ["theme-dark"], hc: false },
  { name: "light · increased contrast", classes: ["theme-light", "contrast-more"], hc: true },
  { name: "dark · increased contrast", classes: ["theme-dark", "contrast-more"], hc: true },
] as const;

/** Platform/material variants that change surfaces (Linux and reduced transparency are opaque). */
const VARIANTS = [[], ["platform-mac"], ["platform-linux"], ["reduce-transparency"]] as const;

const SURFACES = [
  "--bg-window",
  "--bg-content",
  "--bg-elevated",
  "--bg-grouped",
  "--bg-grouped-row",
  "--bg-sidebar",
] as const;
/** Control fills sit on these surfaces. */
const FILL_BASES = ["--bg-window", "--bg-content", "--bg-elevated", "--bg-grouped-row"] as const;
const FILLS = ["--fill-1", "--fill-2", "--fill-3"] as const;

const LABELS = ["--label", "--label-2", "--label-3"] as const;
const COLORED_TEXT = [
  "--accent-text",
  "--danger-text",
  "--warning-text",
  "--success-text",
  "--count-new",
  "--count-learn",
  "--count-review",
] as const;
const ON_FILL = [
  ["--accent-fg", "--accent"],
  ["--danger-fg", "--danger-fill"],
] as const;

/** Chart marks (bars, lines, slices, the darkest heatmap step): graphics, so ≥ 3:1 (WCAG 1.4.11). */
const CHART_MARKS = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `--chart-${String(n)}`),
  "--chart-new",
  "--chart-learn",
  "--chart-relearn",
  "--chart-young",
  "--chart-mature",
  "--chart-filtered",
  "--chart-suspended",
  "--chart-buried",
  "--chart-again",
  "--chart-hard",
  "--chart-good",
  "--chart-easy",
  "--chart-heat-4",
  "--chart-axis",
] as const;
/** Chart cards sit on these surfaces. */
const CHART_SURFACES = [
  "--bg-content",
  "--bg-elevated",
  "--bg-grouped",
  "--bg-grouped-row",
] as const;

const AA_TEXT = 4.5;
const AAA_TEXT = 7;
const NON_TEXT = 3;

function themeFor(classes: readonly string[], accent: string, theme = "default") {
  const state: ElementState = { classes, attrs: { "data-accent": accent, "data-theme": theme } };
  const props = computeCustomProperties(rules, state);
  const color = (token: string): Rgba => evaluateColor(substitute(`var(${token})`, props));
  // Translucent surfaces are evaluated over the window background they sit on in-app.
  const windowBg = color("--bg-window");
  const surface = (token: string): Rgba => composite(color(token), windowBg);
  return { color, surface };
}

interface Failure {
  pair: string;
  ratio: number;
  min: number;
}

function check(failures: Failure[], pair: string, fg: Rgba, bg: Rgba, min: number): void {
  const ratio = contrastRatio(composite(fg, bg), bg);
  if (ratio < min) failures.push({ pair, ratio: Math.round(ratio * 100) / 100, min });
}

/** Every built-in theme × every mode (P14.03). */
const THEMED_MODES = BUILT_IN_THEME_IDS.flatMap((theme) =>
  MODES.map((m) => ({ ...m, theme, name: `${theme} · ${m.name}` })),
);

describe.each(THEMED_MODES)(
  "tokens.css contrast — $name",
  ({ classes: modeClasses, hc, theme }) => {
    it.each(ACCENT_COLORS)(
      "meets WCAG 2.2 AA for every text/background pair (accent %s)",
      (accent) => {
        const failures: Failure[] = [];
        for (const variant of VARIANTS) {
          const classes = [...modeClasses, ...variant];
          const { color, surface } = themeFor(classes, accent, theme);
          const tag = variant.length > 0 ? ` [${variant.join(" ")}]` : "";

          for (const bgToken of SURFACES) {
            const bg = surface(bgToken);
            for (const fg of LABELS) {
              const min = hc && fg !== "--label-3" ? AAA_TEXT : AA_TEXT;
              check(failures, `${fg} on ${bgToken}${tag}`, color(fg), bg, min);
            }
            for (const fg of COLORED_TEXT) {
              check(failures, `${fg} on ${bgToken}${tag}`, color(fg), bg, hc ? AAA_TEXT : AA_TEXT);
            }
            check(
              failures,
              `--focus-ring vs ${bgToken}${tag}`,
              color("--focus-ring"),
              bg,
              NON_TEXT,
            );
            // Unfilled controls (checkbox, radio, switch track) are identified by this boundary.
            check(
              failures,
              `--control-border vs ${bgToken}${tag}`,
              color("--control-border"),
              bg,
              NON_TEXT,
            );
          }

          for (const base of FILL_BASES) {
            for (const fill of FILLS) {
              const bg = composite(color(fill), surface(base));
              for (const fg of LABELS) {
                const min = hc && fg !== "--label-3" ? AAA_TEXT : AA_TEXT;
                check(failures, `${fg} on ${fill} over ${base}${tag}`, color(fg), bg, min);
              }
            }
          }

          // A table row that is selected but not focused (§3 Table; TABLE_ROW's `/18`).
          const selected = composite(
            { ...color("--accent-text"), a: 0.18 },
            surface("--bg-content"),
          );
          for (const fg of LABELS) {
            const min = hc && fg !== "--label-3" ? AAA_TEXT : AA_TEXT;
            check(failures, `${fg} on a selected row${tag}`, color(fg), selected, min);
          }
          check(failures, `selected row's bar${tag}`, color("--accent-text"), selected, NON_TEXT);

          for (const [fg, bg] of ON_FILL) {
            check(
              failures,
              `${fg} on ${bg}${tag}`,
              color(fg),
              surface(bg),
              hc ? AAA_TEXT : AA_TEXT,
            );
          }
        }
        expect(failures).toEqual([]);
      },
    );
  },
);

describe.each(THEMED_MODES)("tokens.css chart marks — $name", ({ classes, theme }) => {
  it("every chart mark is ≥ 3:1 against the surfaces charts sit on", () => {
    const failures: Failure[] = [];
    const { color, surface } = themeFor(classes, "blue", theme);
    for (const bgToken of CHART_SURFACES) {
      for (const fg of CHART_MARKS) {
        check(failures, `${fg} on ${bgToken}`, color(fg), surface(bgToken), NON_TEXT);
      }
      // Tick labels and legends are text.
      check(
        failures,
        `--chart-label on ${bgToken}`,
        color("--chart-label"),
        surface(bgToken),
        AA_TEXT,
      );
    }
    expect(failures).toEqual([]);
  });

  // Plain --success is about 2:1 on white in every light theme, so the arc takes the darker green.
  it("the progress ring's value arc (--success-text) is ≥ 3:1 on the tile and the page (§3)", () => {
    const failures: Failure[] = [];
    const { color, surface } = themeFor(classes, "glaukos", theme);
    for (const bgToken of ["--bg-content", "--bg-window"] as const) {
      const arc = color("--success-text");
      check(failures, `--success-text on ${bgToken}`, arc, surface(bgToken), NON_TEXT);
    }
    expect(failures).toEqual([]);
  });

  it("the heatmap ramp gets strictly stronger", () => {
    const { color, surface } = themeFor(classes, "blue", theme);
    const bg = surface("--bg-grouped-row");
    const ratios = [0, 1, 2, 3, 4].map((n) =>
      contrastRatio(composite(color(`--chart-heat-${String(n)}`), bg), bg),
    );
    for (let i = 1; i < ratios.length; i++) {
      expect(ratios[i], `step ${String(i)}`).toBeGreaterThan(ratios[i - 1] ?? 0);
    }
  });
});

describe("tokens.css structure", () => {
  const COLOR_TOKENS = [
    ...SURFACES,
    "--bg-sidebar-opaque",
    ...FILLS,
    ...LABELS,
    "--label-disabled",
    "--separator",
    "--separator-opaque",
    "--control-border",
    "--control-knob",
    "--accent",
    "--accent-fg",
    "--accent-text",
    "--focus-ring",
    "--selection-bg",
    "--danger",
    "--danger-text",
    "--danger-fill",
    "--danger-fg",
    "--warning",
    "--warning-text",
    "--success",
    "--success-text",
    "--again",
    "--hard",
    "--good",
    "--easy",
    "--count-new",
    "--count-learn",
    "--count-review",
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => `--flag-${String(n)}`),
    "--material-bar-bg",
    "--material-popover-bg",
    ...CHART_MARKS,
    "--chart-label",
    "--chart-grid",
    "--chart-crosshair",
    ...[0, 1, 2, 3].map((n) => `--chart-heat-${String(n)}`),
  ];

  it.each(MODES)("every colour token resolves to a valid colour ($name)", ({ classes }) => {
    for (const accent of ACCENT_COLORS) {
      const { color } = themeFor(classes, accent);
      for (const token of COLOR_TOKENS) {
        expect(() => color(token), `${token} (${accent})`).not.toThrow();
      }
    }
  });

  it("light and dark define the same set of scheme tokens", () => {
    const keys = (selector: string) =>
      new Set(
        rules
          .filter((r) => r.selectors.some((s) => s.join("") === selector))
          .flatMap((r) => r.decls.map(([k]) => k)),
      );
    const light = keys(".theme-light");
    const dark = keys(".theme-dark");
    expect([...dark].sort()).toEqual([...light].sort());
    const hcLight = keys(".theme-light.contrast-more");
    const hcDark = keys(".theme-dark.contrast-more");
    for (const k of [...hcLight, ...hcDark]) expect(light.has(k), k).toBe(true);
  });

  it("each accent re-points --accent, --accent-fg and --accent-text", () => {
    for (const accent of ACCENT_COLORS) {
      const props = computeCustomProperties(rules, {
        classes: ["theme-light"],
        attrs: { "data-accent": accent },
      });
      expect(props.get("--accent")).toBe(`var(--system-${accent}-fill)`);
      expect(props.get("--accent-fg")).toBe(`var(--system-${accent}-on-fill)`);
      expect(props.get("--accent-text")).toBe(`var(--system-${accent}-text)`);
    }
  });

  it("with no accent chosen the action colour is Glaukos (§2.1, A-APPLE-WEB-3)", () => {
    const props = computeCustomProperties(rules, { classes: ["theme-light"] });
    expect(props.get("--accent")).toBe("var(--system-glaukos-fill)");
    expect(props.get("--accent-fg")).toBe("var(--system-glaukos-on-fill)");
    expect(props.get("--accent-text")).toBe("var(--system-glaukos-text)");
    const of = (classes: string[]) => computeCustomProperties(rules, { classes });
    expect(of(["theme-light"]).get("--system-glaukos-fill")).toBe("#2a797d");
    expect(of(["theme-light"]).get("--system-glaukos-text")).toBe("#1d676a");
    expect(of(["theme-dark"]).get("--system-glaukos-fill")).toBe("#6bb6ba");
    expect(of(["theme-dark"]).get("--system-glaukos-text")).toBe("#89cfd3");
  });

  it("text-size factors match TEXT_SIZE_FACTORS (§2.2)", () => {
    for (const [size, factor] of Object.entries(TEXT_SIZE_FACTORS)) {
      const props = computeCustomProperties(rules, {
        classes: ["theme-light"],
        attrs: { "data-text-size": size },
      });
      expect(Number(props.get("--text-scale")), size).toBe(factor);
    }
  });

  // D4 (A-APPLE-WEB): was "body text is 13/18 on macOS and 14/20 elsewhere".
  // AW-CLEAN: was --type-body-base / --type-body-leading-base. The root size is not a type token.
  it("the root text size is 14/20 on every platform (§2.2, §6)", () => {
    for (const platform of ["platform-mac", "platform-win", "platform-linux"]) {
      const props = computeCustomProperties(rules, { classes: [platform] });
      expect(props.get("--root-text-base"), platform).toBe("14px");
      expect(props.get("--root-leading-base"), platform).toBe("20px");
      expect(props.get("--root-text-size"), platform).toBe(
        "calc(var(--root-text-base) * var(--text-scale))",
      );
      expect(props.get("--root-leading"), platform).toBe(
        "calc(var(--root-leading-base) * var(--text-scale))",
      );
    }
    const globalCss = readFileSync(new URL("./global.css", import.meta.url), "utf8");
    const html = /\bhtml \{([^}]*)\}/.exec(globalCss)?.[1] ?? "";
    expect(html).toMatch(/font-size: var\(--root-text-size\);/);
    expect(html).toMatch(/line-height: var\(--root-leading\);/);
  });

  it("Linux and reduced transparency make the sidebar and materials opaque (§2.4)", () => {
    for (const cls of ["platform-linux", "reduce-transparency"]) {
      const props = computeCustomProperties(rules, { classes: ["theme-dark", cls] });
      // D4 (A-APPLE-WEB D3): was #1e1e20. The opaque sidebar is the page colour.
      expect(substitute("var(--bg-sidebar)", props)).toBe("#000000");
      expect(substitute("var(--bg-sidebar)", props)).toBe(substitute("var(--bg-window)", props));
    }
    const rt = computeCustomProperties(rules, { classes: ["theme-light", "reduce-transparency"] });
    expect(substitute("var(--material-bar-bg)", rt)).toBe("#ffffff");
    expect(rt.get("--material-blur")).toBe("none");
    const mac = computeCustomProperties(rules, { classes: ["theme-light", "platform-mac"] });
    expect(evaluateColor(substitute("var(--bg-sidebar)", mac)).a).toBeLessThan(1);
  });

  it("the spacing, radius and type scales match the spec (§2.2–2.3)", () => {
    const props = computeCustomProperties(rules, { classes: [] });
    expect(props.get("--space-unit")).toBe("4px");
    // STUDY-CARD-RESTYLE (§5.3): the study card sits a fixed 32 px under the Study bar; the
    // middle anchor (AW-REF-c1's --study-card-anchor) is gone.
    expect(props.has("--study-card-anchor")).toBe(false);
    // A revealed #answer lands 8 (2 units) below the card area's top (Reviewer's answerMargin).
    expect(props.get("--study-answer-margin")).toBe("calc(var(--space-unit) * 2)");
    // D4 (A-APPLE-WEB): sm was 6px, xl was 20px; tall is new (controls too tall to be a pill).
    expect(["xs", "sm", "md", "lg", "tall", "xl"].map((r) => props.get(`--r-${r}`))).toEqual([
      "4px",
      "8px",
      "10px",
      "14px",
      "22px",
      "28px",
    ]);
    const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
    expect(themeCss).toContain("--radius-tall: var(--r-tall);");
    // Content rows are 44 px; the Browse table's compact choice is 32 px (§2.3, §5.5).
    expect(props.get("--table-row-regular")).toBe("calc(44px * var(--text-scale))");
    expect(props.get("--table-row-compact")).toBe("calc(32px * var(--text-scale))");
    // AW-CLEAN: was large-title 26px and numeral-xl -0.5px. The old scale is gone (§2.2).
    for (const classes of [[], ["platform-mac"], ["platform-win"], ["platform-linux"]]) {
      const keys = [...computeCustomProperties(rules, { classes }).keys()];
      for (const name of OLD) {
        expect(
          keys.filter((k) => k.startsWith(`--type-${name}-`)),
          `${name} ${classes.join(" ")}`,
        ).toEqual([]);
      }
    }
  });
});

/**
 * The apple.com language (A-APPLE-WEB, DESIGN_SYSTEM §2.2–2.3): new tokens that live beside the
 * old ones until AW-CLEAN. Sizes are px at text scale 1; tracking is per font (Inter by default,
 * 0 on macOS where the system font tracks itself).
 */
describe("tokens.css apple-web tokens (§2.2–2.3)", () => {
  const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
  const scaled = (px: string) => `calc(${px} * var(--text-scale))`;
  const TYPE: Record<
    string,
    { size: string; leading: string; weight: string; inter: string; minPx: number }
  > = {
    display: {
      size: scaled("clamp(34px, 3.04cqi + 15.74px, 48px)"),
      leading: "1.083",
      weight: "600",
      inter: "-0.01em",
      minPx: 34,
    },
    "screen-title": {
      size: scaled("clamp(28px, 2.61cqi + 12.35px, 40px)"),
      leading: "1.1",
      weight: "600",
      inter: "-0.01em",
      minPx: 28,
    },
    "section-title": {
      size: scaled("28px"),
      leading: scaled("32px"),
      weight: "600",
      inter: "-0.005em",
      minPx: 28,
    },
    "tile-title": {
      size: scaled("21px"),
      leading: scaled("25px"),
      weight: "600",
      inter: "-0.014em",
      minPx: 21,
    },
    lead: {
      size: scaled("21px"),
      leading: scaled("29px"),
      weight: "400",
      inter: "-0.014em",
      minPx: 21,
    },
    reading: {
      size: scaled("17px"),
      leading: scaled("25px"),
      weight: "400",
      inter: "-0.011em",
      minPx: 17,
    },
    ui: {
      size: scaled("14px"),
      leading: scaled("20px"),
      weight: "400",
      inter: "-0.006em",
      minPx: 14,
    },
    fine: {
      size: scaled("12px"),
      leading: scaled("16px"),
      weight: "400",
      inter: "0em",
      minPx: 12,
    },
  };
  const props = computeCustomProperties(rules, { classes: [] });
  const mac = computeCustomProperties(rules, { classes: ["platform-mac"] });

  it.each(Object.entries(TYPE))("type token %s matches the spec", (name, spec) => {
    expect(props.get(`--type-${name}-size`)).toBe(spec.size);
    expect(props.get(`--type-${name}-leading`)).toBe(spec.leading);
    expect(props.get(`--type-${name}-weight`)).toBe(spec.weight);
    expect(props.get(`--type-${name}-tracking`)).toBe(spec.inter);
    expect(mac.get(`--type-${name}-tracking`), "macOS: the system font tracks itself").toBe("0em");
  });

  it.each(Object.entries(TYPE))("type token %s is never under 12 px at text scale 1", (name, s) => {
    // The first length of the size is its smallest value (a clamp()'s minimum comes first).
    const first = /(\d+(?:\.\d+)?)px/.exec(props.get(`--type-${name}-size`) ?? "");
    expect(Number(first?.[1])).toBe(s.minPx);
    expect(s.minPx).toBeGreaterThanOrEqual(12);
  });

  it("the floor covers every type token, and code text is the fine size (§2.2, §5.7)", () => {
    const defined = new Set(
      [...tokensCss.matchAll(/(--type-[a-z0-9-]+)-size\s*:/g)].map((m) =>
        (m[1] ?? "").slice("--type-".length),
      ),
    );
    expect(defined.size).toBeGreaterThan(0);
    for (const name of defined) expect(Object.keys(TYPE), name).toContain(name);
    // Code editors use the mono stack, which has no optical size: their own token, not --type-*.
    expect(props.get("--code-text-size")).toBe("var(--type-fine-size)");
    expect(substitute("var(--code-text-size)", props)).toBe(
      substitute("var(--type-fine-size)", props),
    );
  });

  it.each(Object.keys(TYPE))("type token %s has a text-* utility in theme.css", (name) => {
    expect(themeCss).toContain(`--text-${name}: var(--type-${name}-size);`);
    expect(themeCss).toContain(`--text-${name}--line-height: var(--type-${name}-leading);`);
    expect(themeCss).toContain(`--text-${name}--font-weight: var(--type-${name}-weight);`);
    expect(themeCss).toContain(`--text-${name}--letter-spacing: var(--type-${name}-tracking);`);
  });

  it("control, row and layout sizes match the spec", () => {
    expect(props.get("--control-sm")).toBe(scaled("28px"));
    expect(props.get("--control-md")).toBe(scaled("32px"));
    expect(props.get("--control-lg")).toBe(scaled("44px"));
    // A text field: at least 36 px, so 17 px text has room (§3 Inputs).
    expect(props.get("--control-field")).toBe(scaled("36px"));
    expect(props.get("--row-chrome")).toBe(scaled("32px"));
    expect(props.get("--row-list")).toBe(scaled("44px"));
    expect(props.get("--width-page")).toBe("980px");
    expect(props.get("--width-measure")).toBe("680px");
    expect(themeCss).toContain("--container-page: var(--width-page);");
    expect(themeCss).toContain("--container-measure: var(--width-measure);");
  });
});

/**
 * Optical size (DESIGN_SYSTEM §2.2, RISKS R31). WebKitGTK does not pick Inter's optical size from
 * the type size, so every type token names it: its own px size at the current text scale (the
 * font clamps the value to its 14–32 axis). Only on the platforms that draw Inter.
 */
describe("tokens.css optical size (§2.2, R31)", () => {
  const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
  const globalCss = readFileSync(new URL("./global.css", import.meta.url), "utf8");
  /** Px size of each fixed-size type token at text scale 1. AW-CLEAN: the old scale is gone. */
  const FIXED: Record<string, number> = {
    "section-title": 28,
    "tile-title": 21,
    lead: 21,
    reading: 17,
    ui: 14,
    fine: 12,
  };
  /** These shrink with their container, so their optical size is read from the size itself. */
  const FLUID = ["display", "screen-title"];
  const ALL = [...Object.keys(FIXED), ...FLUID];
  const on = (platform: string) => computeCustomProperties(rules, { classes: [platform] });

  it.each(["platform-linux", "platform-win"])("%s: a fixed token's optical size is its px", (p) => {
    const props = on(p);
    for (const [name, px] of Object.entries(FIXED)) {
      expect(props.get(`--type-${name}-opsz`), name).toBe(
        `"opsz" calc(${String(px)} * var(--text-scale))`,
      );
      // The number is the token's own size: they cannot drift apart unnoticed.
      const size = substitute(`var(--type-${name}-size)`, props);
      expect(size, name).toContain(`${String(px)}px`);
    }
  });

  it.each(["platform-linux", "platform-win"])("%s: a fluid token follows its own size", (p) => {
    const props = on(p);
    for (const name of FLUID) {
      expect(props.get(`--type-${name}-opsz`), name).toBe(
        `"opsz" tan(atan2(var(--type-${name}-size), 1px))`,
      );
    }
  });

  it("macOS and an unknown platform set none: the system font sizes itself", () => {
    for (const props of [on("platform-mac"), computeCustomProperties(rules, { classes: [] })]) {
      for (const name of ALL) expect(props.get(`--type-${name}-opsz`), name).toBeUndefined();
    }
  });

  it.each(ALL)("text-%s applies its token's optical size, and normal without one", (name) => {
    expect(themeCss).toMatch(
      new RegExp(
        `@utility text-${name} \\{\\s*font-variation-settings: var\\(--type-${name}-opsz, normal\\);\\s*\\}`,
      ),
    );
  });

  // AW-CLEAN: the 10 old names left FIXED; these prove they are gone, not merely untested.
  it.each(OLD)("text-%s is retired", (name) => {
    expect(themeCss).not.toMatch(new RegExp(`@utility text-${name}(?![\\w-])`));
    // `--text-body--line-height` counts; a longer name such as `--text-body-x` would not.
    expect(themeCss).not.toMatch(new RegExp(`--text-${name}(?!\\w|-\\w)`));
    expect(tokensCss).not.toContain(`--type-${name}-`);
  });

  it("nothing else sets variation settings: no universal rule, nothing on <html>", () => {
    expect(themeCss.match(/font-variation-settings/g)).toHaveLength(ALL.length);
    expect(globalCss).not.toContain("font-variation-settings");
  });
});

/** Page and tile (DESIGN_SYSTEM §2.1): a tile always stands out from the page by being lighter. */
describe("tokens.css page and tile (§2.1)", () => {
  it.each(BUILT_IN_THEME_IDS.flatMap((theme) => ["light", "dark"].map((s) => [theme, s] as const)))(
    "%s %s: the tile is lighter than the page, and grouped surfaces follow them",
    (theme, scheme) => {
      const { color } = themeFor([`theme-${scheme}`], "blue", theme);
      const lum = (token: string) => relativeLuminance(color(token));
      expect(lum("--bg-content")).toBeGreaterThan(lum("--bg-window"));
      expect(color("--bg-grouped")).toEqual(color("--bg-window"));
      expect(color("--bg-grouped-row")).toEqual(color("--bg-content"));
      expect(color("--bg-sidebar-opaque")).toEqual(color("--bg-window"));
    },
  );

  // A-DEEP-JADE-DARKER (owner, 2026-12-03): "make the Background a lot more darker while keeping
  // the green undertones and being distinct from the other appearance themes"; A-DEEP-JADE-GLOW-
  // GREEN darkens the tiles too. Supersedes the 2026-12-01 "bold green tiles".
  it("Deep Jade dark: a darker green page under dark green tiles", () => {
    const { color } = themeFor(["theme-dark"], "glaukos", "deep-jade");
    const jade = themeFor(["theme-dark"], "glaukos");
    const page = color("--bg-window");
    expect(relativeLuminance(page), "page is darker still").toBeLessThan(0.003);
    expect(page.g, "page green over red").toBeGreaterThanOrEqual(3 * page.r);
    expect(page.g, "page green over blue").toBeGreaterThan(page.b);
    for (const token of ["--bg-content", "--bg-elevated"]) {
      const c = color(token);
      expect(relativeLuminance(c), `${token} darker than Jade Dark's`).toBeLessThan(
        relativeLuminance(jade.color(token)),
      );
      expect(c.g, `${token} green over red`).toBeGreaterThanOrEqual(3 * c.r);
      expect(c.g, `${token} green over blue`).toBeGreaterThan(c.b);
      const { C, h } = toOklch(c);
      expect(C, `${token} keeps a green undertone`).toBeGreaterThanOrEqual(0.025);
      expect(h, `${token} hue`).toBeGreaterThanOrEqual(150);
      expect(h, `${token} hue`).toBeLessThanOrEqual(185);
    }
    // The tile still reads as a tile on the page.
    expect(contrastRatio(color("--bg-content"), page)).toBeGreaterThanOrEqual(1.12);
  });

  it("Deep Jade dark stays distinct from every other dark theme", () => {
    const deep = themeFor(["theme-dark"], "glaukos", "deep-jade");
    for (const other of BUILT_IN_THEME_IDS.filter((id) => id !== "deep-jade")) {
      const { color } = themeFor(["theme-dark"], "glaukos", other);
      for (const token of ["--bg-window", "--bg-content"]) {
        expect(
          deltaOk(deep.color(token), color(token)),
          `${token} vs ${other}`,
        ).toBeGreaterThanOrEqual(0.03);
        // No other dark theme carries a green of its own.
        const { C, h } = toOklch(color(token));
        expect(C >= 0.015 && h >= 150 && h <= 185, `${other} ${token} is not green`).toBe(false);
      }
    }
  });

  it.each(["theme-light", "theme-dark"])("Deep Jade %s is moodier than Jade", (s) => {
    const jade = themeFor([s], "glaukos");
    const deep = themeFor([s], "glaukos", "deep-jade");
    const lum = (t: typeof jade, token: string) => relativeLuminance(t.color(token));
    if (s === "theme-light") {
      // Owner's choice "Sage": a clearly darker page, at least 15 % darker than Jade's.
      expect(lum(deep, "--bg-window")).toBeLessThan(0.85 * lum(jade, "--bg-window"));
    } else {
      expect(lum(deep, "--bg-window")).toBeLessThan(lum(jade, "--bg-content"));
    }
    // A bolder, more striking jade than Jade's grey-green. 1.3×: at the light action colour's
    // lightness sRGB holds little more chroma while white on it stays above 5 : 1; the move of
    // hue from Jade's grey-blue to a true jade does the rest.
    const chroma = (t: typeof jade) => toOklch(t.color("--accent")).C;
    expect(chroma(deep)).toBeGreaterThan(chroma(jade) * 1.3);
  });

  // A-DEEP-JADE-LIGHT-GLOW (owner, 2026-12-04): "a faint colour that compliments the background
  // colours in deep jade", and "The ambient colour has to be faint and barely visible". Plum and
  // violet are gone: a warm champagne (-gold, top end) and a fainter ivory (-glaukos, top start);
  // the -olive slot is the page itself.
  it("Deep Jade light: the glow is a faint warm light, no plum or violet", () => {
    const { color } = themeFor(["theme-light"], "glaukos", "deep-jade");
    const page = color("--bg-window");
    const strength = tintOpacity(["theme-light"], "deep-jade");
    expect(strength).toBeGreaterThan(0);
    const lit = (token: string) => composite({ ...color(token), a: strength }, page);
    for (const token of ["--tint-glaukos", "--tint-gold", "--tint-olive"]) {
      const c = color(token);
      // Plum and violet both lean blue over green; none of these may.
      expect(c.g, `${token} no plum or violet`).toBeGreaterThanOrEqual(c.b);
      // Barely visible: the brightest point is hardly apart from the bare page.
      expect(contrastRatio(lit(token), page), token).toBeLessThanOrEqual(1.05);
      expect(deltaOk(lit(token), page), token).toBeLessThanOrEqual(0.02);
      for (const fg of ["--label", "--label-3"]) {
        expect(
          contrastRatio(composite(color(fg), lit(token)), lit(token)),
          `${fg} under ${token}`,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
      const edge = composite(color("--control-border"), lit(token));
      expect(
        contrastRatio(edge, lit(token)),
        `control border under ${token}`,
      ).toBeGreaterThanOrEqual(NON_TEXT);
    }
    // The main stop is warm, not green.
    const { h } = toOklch(color("--tint-gold"));
    expect(h, "champagne hue").toBeGreaterThanOrEqual(60);
    expect(h, "champagne hue").toBeLessThanOrEqual(100);
    expect(deltaOk(lit("--tint-olive"), page), "the -olive slot adds nothing").toBeLessThan(0.005);
  });

  // A-DEEP-JADE-GLOW-GREEN (owner, 2026-12-04): "Remove the violet and plum, keep the green, be
  // minimalistic yet not reductive". A-DEEP-JADE-SUBTLE (owner, 2026-12-04): "a lot darker in
  // terms of ambient light diffusion. Its too much". One faint jade glow and a fainter forest;
  // the teal (-gold) slot is the page itself, so it adds nothing.
  it("Deep Jade dark: the glow is a barely visible jade", () => {
    const { color } = themeFor(["theme-dark"], "glaukos", "deep-jade");
    const page = color("--bg-window");
    const strength = tintOpacity(["theme-dark"], "deep-jade");
    expect(strength).toBeGreaterThan(0);
    expect(strength, "a third of the 0.12 the owner turned down, or less").toBeLessThanOrEqual(
      0.04,
    );
    for (const token of ["--tint-glaukos", "--tint-olive"]) {
      const c = color(token);
      expect(c.g, `${token} green over red`).toBeGreaterThan(c.r);
      expect(c.g, `${token} green over blue`).toBeGreaterThanOrEqual(c.b);
      const { C, h } = toOklch(c);
      expect(h, `${token} hue`).toBeGreaterThanOrEqual(150);
      expect(h, `${token} hue`).toBeLessThanOrEqual(190);
      expect(C, `${token} chroma`).toBeGreaterThanOrEqual(0.03);
    }
    const lit = (token: string) => composite({ ...color(token), a: strength }, page);
    expect(relativeLuminance(color("--tint-olive")), "forest fainter than jade").toBeLessThan(
      relativeLuminance(color("--tint-glaukos")),
    );
    expect(deltaOk(lit("--tint-gold"), page), "the -gold slot adds no colour").toBeLessThan(0.005);
    // The brightest point of the glow is barely apart from the bare page.
    for (const token of ["--tint-glaukos", "--tint-olive", "--tint-gold"]) {
      expect(contrastRatio(lit(token), page), token).toBeLessThanOrEqual(1.05);
    }
    expect(relativeLuminance(lit("--tint-glaukos")), "the glow stays under the tiles").toBeLessThan(
      relativeLuminance(color("--bg-content")),
    );
  });

  // THEME-DEEP-JADE-BOOST (owner, 2026-12-04): Deep Jade's bars once saturated at 110 % to hide a
  // green strip under the unscrolled toolbar. Since TOOLBAR-MATERIAL-UNSCROLLED the toolbar draws
  // no material at rest in any theme, so every theme now shares one bar material.
  const SHARED_BLUR = "saturate(180%) blur(20px)";
  const blurOf = (classes: string[], theme: string, token = "--material-bar-blur") =>
    substitute(
      `var(${token})`,
      computeCustomProperties(rules, { classes, attrs: { "data-theme": theme } }),
    );

  it("every theme shares the bar material; Reduce Transparency still turns every material off", () => {
    for (const s of ["theme-light", "theme-dark"]) {
      for (const theme of BUILT_IN_THEME_IDS) {
        expect(blurOf([s], theme), `${theme} ${s} bar`).toBe(SHARED_BLUR);
        expect(blurOf([s], theme, "--material-blur"), `${theme} ${s} popover`).toBe(SHARED_BLUR);
        for (const token of ["--material-bar-blur", "--material-blur"]) {
          expect(blurOf([s, "reduce-transparency"], theme, token), `${theme} ${s} ${token}`).toBe(
            "none",
          );
        }
      }
    }
  });

  it("the bar material is on the bars only (toolbar, answer bar)", () => {
    const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    expect(src("./theme.css")).toMatch(
      /@utility material-bar \{[^}]*backdrop-filter: var\(--material-bar-blur\);/,
    );
    // Class tokens inside string literals only, so comments that say "material" don't count.
    const uses = (file: string, cls: string) =>
      (src(file).match(/"[^"\n]*"/g) ?? []).some((lit) =>
        lit.slice(1, -1).split(/\s+/).includes(cls),
      );
    for (const bar of ["./primitives/Toolbar.tsx", "../features/study/Reviewer.tsx"]) {
      expect(uses(bar, "material-bar"), bar).toBe(true);
      expect(uses(bar, "material"), bar).toBe(false);
    }
    for (const floating of [
      "./primitives/Popover.tsx",
      "./primitives/Menu.tsx",
      "./primitives/Combobox.tsx",
      "./primitives/Toast.tsx",
      "../app-frame/CommandPalette.tsx",
    ]) {
      expect(uses(floating, "material"), floating).toBe(true);
      expect(uses(floating, "material-bar"), floating).toBe(false);
    }
  });

  it("Jade is #f5f5f7 with white tiles in light, black with #1d1d1f tiles in dark (D3)", () => {
    const light = computeCustomProperties(rules, { classes: ["theme-light"] });
    const dark = computeCustomProperties(rules, { classes: ["theme-dark"] });
    expect([light.get("--bg-window"), light.get("--bg-content")]).toEqual(["#f5f5f7", "#ffffff"]);
    expect([dark.get("--bg-window"), dark.get("--bg-content")]).toEqual(["#000000", "#1d1d1f"]);
    // First paint, before ThemeProvider runs, must already be the dark page.
    expect(tokensCss).toMatch(/prefers-color-scheme: dark[\s\S]*background-color: #000000;/);
  });
});

/**
 * The page tint (DESIGN_SYSTEM §2.1): one still layer of three colours behind every screen. Text
 * that stands on the page is tested where the tint is strongest: the page under each tint colour
 * at the layer's full strength.
 */
describe("tokens.css page tint (§2.1)", () => {
  const TINTS = ["--tint-glaukos", "--tint-olive", "--tint-gold"] as const;
  const opacity = tintOpacity;

  /** The built-in themes that show a tint: the default look and Deep Jade. */
  const TINTED = ["default", "deep-jade"].flatMap((theme) =>
    ["theme-light", "theme-dark"].map((s) => [theme, s] as const),
  );

  it.each(TINTED)("%s %s: text on the tinted page keeps its contrast", (theme, s) => {
    const failures: Failure[] = [];
    const strength = opacity([s], theme);
    expect(strength).toBeGreaterThan(0);
    for (const accent of ACCENT_COLORS) {
      const { color } = themeFor([s], accent, theme);
      for (const tint of TINTS) {
        const bg = composite({ ...color(tint), a: strength }, color("--bg-window"));
        for (const fg of [...LABELS, ...COLORED_TEXT]) {
          check(failures, `${fg} on the page under ${tint} (${accent})`, color(fg), bg, AA_TEXT);
        }
        for (const edge of ["--focus-ring", "--control-border"]) {
          check(
            failures,
            `${edge} on the page under ${tint} (${accent})`,
            color(edge),
            bg,
            NON_TEXT,
          );
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("is whisper strength in Jade: 0.5 in light, 0.1 in dark", () => {
    expect(opacity(["theme-light"])).toBe(0.5);
    expect(opacity(["theme-dark"])).toBe(0.1);
  });

  it.each(["default", "deep-jade"])(
    "%s light: no tint colour is darker than the page, so nothing on it loses contrast",
    (theme) => {
      const { color } = themeFor(["theme-light"], "glaukos", theme);
      const page = relativeLuminance(color("--bg-window"));
      for (const tint of TINTS) {
        // 0.003 of luminance is under 0.02 of contrast ratio; the contrast test above is the guard.
        expect(relativeLuminance(color(tint)), tint).toBeGreaterThan(page - 0.003);
      }
    },
  );

  it("is off under increased contrast and in the themes that set no tint", () => {
    expect(opacity(["theme-light", "contrast-more"])).toBe(0);
    expect(opacity(["theme-dark", "contrast-more"])).toBe(0);
    for (const theme of BUILT_IN_THEME_IDS.filter((id) => id !== "default" && id !== "deep-jade")) {
      expect(opacity(["theme-light"], theme), theme).toBe(0);
      expect(opacity(["theme-dark"], theme), theme).toBe(0);
    }
  });

  it("is plain gradients from tokens, exposed as bg-page-tint", () => {
    const props = computeCustomProperties(rules, { classes: ["theme-light"] });
    const image = props.get("--tint-image") ?? "";
    expect(image.match(/radial-gradient\(/g)).toHaveLength(3);
    for (const tint of TINTS) expect(image).toContain(`var(${tint})`);
    expect(image).not.toMatch(/blur|url\(/);
    const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
    expect(themeCss).toMatch(/@utility bg-page-tint \{[^}]*background-image: var\(--tint-image\);/);
    expect(themeCss).toMatch(/@utility bg-page-tint \{[^}]*opacity: var\(--tint-opacity\);/);
  });
});

describe("tokens.css built-in themes (P14.03)", () => {
  it.each(BUILT_IN_THEME_IDS.filter((id) => id !== "default"))(
    "%s overrides only themeable tokens, for both schemes",
    (id) => {
      for (const scheme of ["light", "dark"]) {
        const sel = `[data-theme="${id}"].theme-${scheme}`;
        const decls = rules
          .filter((r) => r.selectors.some((s) => s.join("") === sel))
          .flatMap((r) => r.decls.map(([k]) => k));
        expect(decls.length, sel).toBeGreaterThan(0);
        // A built-in theme may also set the tint's strength, which a theme file may not.
        const allowed: readonly string[] = [...THEMEABLE_TOKENS, TINT_STRENGTH_TOKEN];
        for (const k of decls) expect(allowed, k).toContain(k);
      }
    },
  );
});

describe("motion easing tokens (AW-REF-c2 r1 #7)", () => {
  it("ease.linear is the constant-speed curve, the same in CSS and as data", () => {
    const props = computeCustomProperties(rules, { classes: [] });
    expect(ease.linear).toEqual([0, 0, 1, 1]);
    expect(props.get("--motion-ease-linear")).toBe(`cubic-bezier(${ease.linear.join(", ")})`);
  });
});
