// @vitest-environment node
/// <reference types="node" />
/**
 * AW-MOTION-b b2 (DESIGN_SYSTEM §2.5 "Scroll"): the below-the-fold reveal. Tiles marked
 * `data-reveal` fade in and rise `--motion-rise` as they first enter view, on a view timeline
 * behind `@supports (animation-timeline: view())` (the static look is the fallback), on transform
 * and opacity only, and not at all under Reduce Motion (the app's `.reduce-motion` class).
 */
import { readFileSync } from "node:fs";

const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

interface Block {
  /** The at-rules around it, outermost first (`@supports (…)`, `@media (…)`). */
  context: string[];
  prelude: string;
  body: string;
}

/** Every innermost `prelude { body }` block, with the at-rules it sits in. */
function blocks(css: string, context: string[] = []): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const prelude = css
      .slice(i, open)
      .replace(/^[\s\S]*[;}]/, "")
      .trim()
      .replace(/\s+/g, " ");
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth += 1;
      else if (css[j] === "}") depth -= 1;
      j += 1;
    }
    const inner = css.slice(open + 1, j - 1);
    if (inner.includes("{")) out.push(...blocks(inner, [...context, prelude]));
    else out.push({ context, prelude, body: inner });
    i = j;
  }
  return out;
}

const all = blocks(themeCss);
const SUPPORTS = "@supports (animation-timeline: view())";
const declarations = (body: string) =>
  body
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const at = d.indexOf(":");
      return {
        prop: d.slice(0, at).trim(),
        value: d
          .slice(at + 1)
          .trim()
          .replace(/\s+/g, " "),
      };
    });
const revealRules = all.filter((b) => b.prelude.includes("[data-reveal]"));
/** The rules that start the reveal (any `animation` other than none). */
const moving = revealRules.filter((b) =>
  declarations(b.body).some((d) => d.prop.startsWith("animation") && d.value !== "none"),
);

describe("the below-the-fold reveal's CSS (§2.5 Scroll)", () => {
  it("exists, and only inside @supports (animation-timeline: view())", () => {
    expect(moving.length).toBeGreaterThan(0);
    for (const rule of moving) expect(rule.context).toContain(SUPPORTS);
  });

  it("runs on a view timeline over the start of the entry, set after the shorthand that resets it", () => {
    for (const rule of moving) {
      const props = declarations(rule.body).map((d) => d.prop);
      const values = Object.fromEntries(declarations(rule.body).map((d) => [d.prop, d.value]));
      expect(values["animation-timeline"]).toBe("view()");
      expect(values["animation-range"]).toMatch(/^entry \d+% entry \d+%$/);
      // `animation` resets animation-timeline and animation-range: they must come after it.
      expect(props.indexOf("animation")).toBeLessThan(props.indexOf("animation-timeline"));
      expect(props.indexOf("animation")).toBeLessThan(props.indexOf("animation-range"));
    }
  });

  it("only in a screen, as the entrance is: the gallery's pictures keep the static look", () => {
    for (const rule of moving) expect(rule.prelude).toMatch(/\[data-screen-main\] \[data-reveal\]/);
  });

  it("animates opacity and transform only, with a motion-token easing and distance", () => {
    for (const rule of moving) {
      const shorthand = declarations(rule.body).find((d) => d.prop === "animation")?.value ?? "";
      const name = shorthand.split(" ")[0] ?? "";
      expect(shorthand).toMatch(/var\(--motion-ease-(out|fade)\)/);
      const frames = all.filter(
        (b) => b.context.some((c) => c === `@keyframes ${name}`) && b.context.includes(SUPPORTS),
      );
      expect(frames.length, `@keyframes ${name}`).toBeGreaterThan(0);
      const decls = frames.flatMap((f) => declarations(f.body));
      expect(new Set(decls.map((d) => d.prop))).toEqual(new Set(["opacity", "transform"]));
      // `transform`, never `translate`: the deck tile's hover lift owns `translate` (.lift).
      for (const d of decls) {
        expect(d.value).not.toMatch(/\d+px/);
        if (d.prop === "transform") expect(d.value).toMatch(/var\(--motion-rise\)/);
      }
    }
  });

  it("runs only while the tile carries data-reveal: the unmarked (done) tile can't match it", () => {
    // AW-MOTION-c m5: design/reveal.ts drops the mark when the reveal is done, so the tile keeps
    // no animation and never replays. Any rule that runs the reveal must need the mark.
    const runs = all.filter((b) =>
      declarations(b.body).some(
        (d) => d.prop.startsWith("animation") && /\btile-reveal\b/.test(d.value),
      ),
    );
    expect(runs.length).toBeGreaterThan(0);
    for (const rule of runs) {
      for (const selector of rule.prelude.split(","))
        expect(selector, rule.prelude).toMatch(/\[data-reveal\](?![^\s]*\))/);
    }
  });

  it("is off under Reduce Motion, by the app's class alone (it follows the system unless set)", () => {
    const off = (b: Block) =>
      declarations(b.body).some((d) => d.prop === "animation" && d.value === "none");
    expect(revealRules.some((b) => /(?<!:not\()\.reduce-motion\b/.test(b.prelude) && off(b))).toBe(
      true,
    );
    // No media query of its own: one would override a user who set Reduce Motion to Off.
    expect(
      revealRules.filter((b) => b.context.some((c) => c.includes("prefers-reduced-motion"))),
    ).toEqual([]);
  });
});
