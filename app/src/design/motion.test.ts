// @vitest-environment node
/// <reference types="node" />
/**
 * Motion tokens (DESIGN_SYSTEM §2.5): spring maths, the CSS spring curves in tokens.css, and the
 * Reduce Motion overrides.
 */
import { readFileSync } from "node:fs";
import {
  crossfade,
  durationMs,
  ease,
  presence,
  presenceStyle,
  risePx,
  SPRING_MS,
  SPRINGS,
  spring,
  springEasing,
  springPosition,
  springSettleMs,
  staggerMs,
} from "./motion";
import { computeCustomProperties, parseRules } from "./token-cascade";

const tokensCss = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
const rules = parseRules(tokensCss);

describe("spring tokens (§2.5)", () => {
  it("match the spec", () => {
    expect(SPRINGS.snappy).toEqual({ stiffness: 520, damping: 42, mass: 1 });
    expect(SPRINGS.smooth).toEqual({ stiffness: 320, damping: 32, mass: 1 });
    expect(SPRINGS.gentle).toEqual({ stiffness: 180, damping: 26, mass: 1 });
    expect(spring.snappy).toEqual({ type: "spring", stiffness: 520, damping: 42, mass: 1 });
  });

  it("fallback durations match the spec and the CSS tokens", () => {
    const props = computeCustomProperties(rules, { classes: [] });
    expect(durationMs).toEqual({
      micro: 120,
      short: 200,
      medium: 300,
      long: 450,
      crossfade: 150,
      card: 100,
      land: 160,
      enter: 240,
      moment: 400,
    });
    for (const [name, ms] of Object.entries(durationMs)) {
      expect(props.get(`--motion-dur-${name}`), name).toBe(`${String(ms)}ms`);
    }
    expect(crossfade).toEqual({ duration: 0.15, ease: "linear" });
  });

  // Budget by frequency (§2.5, owner 2026-11-30: "fast and yet still feel fluid").
  it("nothing done all day takes longer than 120 ms, a screen change ends within 300 ms", () => {
    const props = computeCustomProperties(rules, { classes: [] });
    expect(durationMs.card).toBeLessThanOrEqual(120);
    // Entering a screen: at most three steps, the last one starting two staggers in.
    expect(durationMs.enter + 2 * staggerMs).toBeLessThanOrEqual(300);
    expect(durationMs.moment).toBeLessThanOrEqual(400);
    expect(props.get("--motion-stagger")).toBe(`${String(staggerMs)}ms`);
    expect(props.get("--motion-rise")).toBe(`${String(risePx)}px`);
    expect([staggerMs, risePx]).toEqual([30, 8]);
    // A deck tile's hover lift is a small transform (§3 Deck tile), not the entrance's rise.
    expect(props.get("--motion-lift")).toBe("2px");
  });

  it("ease.fade is the fade curve, the same in CSS and as data (A-APPLE-WEB)", () => {
    const props = computeCustomProperties(rules, { classes: [] });
    expect(ease.fade).toEqual([0.4, 0, 0.6, 1]);
    expect(props.get("--motion-ease-fade")).toBe(`cubic-bezier(${ease.fade.join(", ")})`);
    expect(themeCss).toContain("--ease-fade: var(--motion-ease-fade);");
  });
});

describe("spring maths", () => {
  it.each(Object.entries(SPRINGS))("%s starts at 0, settles at 1, barely overshoots", (_, spec) => {
    expect(springPosition(spec, 0)).toBeCloseTo(0, 10);
    expect(springPosition(spec, 2)).toBeCloseTo(1, 6);
    let max = 0;
    for (let t = 0; t <= 1; t += 0.001) max = Math.max(max, springPosition(spec, t));
    expect(max).toBeLessThan(1.01);
  });

  it("critically and over-damped springs also go 0 → 1 monotonically", () => {
    for (const damping of [2 * Math.sqrt(300), 80]) {
      const spec = { stiffness: 300, damping, mass: 1 };
      let previous = springPosition(spec, 0);
      expect(previous).toBeCloseTo(0, 10);
      for (let t = 0.01; t <= 2; t += 0.01) {
        const x = springPosition(spec, t);
        expect(x).toBeGreaterThanOrEqual(previous - 1e-12);
        previous = x;
      }
      expect(previous).toBeCloseTo(1, 3);
    }
  });

  it("stiffer springs settle sooner", () => {
    const snappy = springSettleMs(SPRINGS.snappy);
    const smooth = springSettleMs(SPRINGS.smooth);
    const gentle = springSettleMs(SPRINGS.gentle);
    expect(snappy).toBeLessThan(smooth);
    expect(smooth).toBeLessThan(gentle);
    expect(gentle).toBeLessThan(1000);
  });

  it("springEasing samples a linear() curve that ends exactly at 1", () => {
    const { easing, durationMs: ms } = springEasing(SPRINGS.snappy);
    expect(easing).toMatch(/^linear\(0, [\d., ]+, 1\)$/);
    expect(easing.split(",")).toHaveLength(21);
    expect(ms % 10).toBe(0);
  });
});

describe("CSS springs in tokens.css", () => {
  it.each(Object.keys(SPRINGS))("--spring-%s-* match springEasing()", (name) => {
    const props = computeCustomProperties(rules, { classes: [] });
    const expected = springEasing(SPRINGS[name as keyof typeof SPRINGS]);
    // Whitespace-insensitive: Prettier wraps the long linear() lists.
    const easing = (props.get(`--spring-${name}-easing`) ?? "")
      .replace(/\s+/g, " ")
      .replace(/\( /, "(")
      .replace(/,? \)$/, ")");
    expect(easing).toBe(expected.easing);
    expect(props.get(`--spring-${name}-duration`)).toBe(`${String(expected.durationMs)}ms`);
  });

  it("Reduce Motion turns every spring into the 150 ms linear crossfade", () => {
    const props = computeCustomProperties(rules, { classes: ["theme-dark", "reduce-motion"] });
    for (const name of Object.keys(SPRINGS)) {
      expect(props.get(`--spring-${name}-duration`)).toBe("var(--motion-dur-crossfade)");
      expect(props.get(`--spring-${name}-easing`)).toBe("linear");
    }
  });

  it("browsers without linear() fall back to ease.out", () => {
    expect(tokensCss).toMatch(/@supports not \(transition-timing-function: linear\(0, 1\)\)/);
  });

  it("theme.css exposes the spring and press utilities", () => {
    for (const utility of ["spring-snappy", "spring-smooth", "spring-gentle", "press"]) {
      expect(themeCss).toContain(`@utility ${utility} {`);
    }
  });
});

describe("presence variants", () => {
  it("move with transform/opacity only", () => {
    for (const kind of ["fade", "pop", "rise"] as const) {
      const v = presence(kind, false);
      for (const state of [v.initial, v.animate, v.exit]) {
        for (const key of Object.keys(state)) expect(["opacity", "scale", "y"]).toContain(key);
      }
    }
  });

  it("collapse to a crossfade under Reduce Motion", () => {
    for (const kind of ["fade", "pop", "rise"] as const) {
      expect(presence(kind, true)).toEqual({
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
      });
    }
  });
});

describe("presence as CSS", () => {
  it("SPRING_MS is each spring's settle time (what the exit timer waits for)", () => {
    for (const name of ["snappy", "smooth", "gentle"] as const) {
      expect(SPRING_MS[name]).toBe(springEasing(SPRINGS[name]).durationMs);
    }
  });

  it("turns a state into opacity plus one transform", () => {
    expect(presenceStyle(presence("rise", false).initial)).toEqual({
      opacity: 0,
      transform: "translateY(8%)",
    });
    expect(presenceStyle(presence("pop", false).exit)).toEqual({
      opacity: 0,
      transform: "scale(0.96)",
    });
    expect(presenceStyle({ opacity: 0, y: 12, scale: 0.5 })).toEqual({
      opacity: 0,
      transform: "translateY(12px) scale(0.5)",
    });
  });

  it("the resting state has no transform, so it creates no stacking context", () => {
    for (const kind of ["fade", "pop", "rise"] as const) {
      expect(presenceStyle(presence(kind, false).animate)).toEqual({
        opacity: 1,
        transform: "none",
      });
    }
    expect(presenceStyle(presence("rise", true).initial)).toEqual({
      opacity: 0,
      transform: "none",
    });
  });
});
