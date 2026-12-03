// @vitest-environment node
/// <reference types="node" />
/**
 * AW-MOTION (DESIGN_SYSTEM §2.5 "Screen change"): the stylesheet half of the screen change. Only
 * `<main>` takes part (the root is excluded, so the sidebar and toolbar stay live), the transition
 * never takes clicks, Reduce Motion is a plain crossfade, and every time and distance is a token.
 */
import { readFileSync } from "node:fs";

const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Every rule (selector + body) whose selector or body mentions the screen change. */
const rules = [...themeCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((m) => ({
    selector: (m[1] ?? "")
      .trim()
      .replace(/\s+/g, " ")
      // Prettier may wrap a pseudo-element's argument: `::view-transition-new( screen )`.
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")"),
    body: m[2] ?? "",
  }))
  .filter(
    (r) =>
      /view-transition|data-screen-main|data-enter|data-nav|screen-/.test(r.selector) ||
      r.body.includes("view-transition-name"),
  );
const ruleFor = (selector: RegExp) => rules.filter((r) => selector.test(r.selector));
const flat = (s: string) => s.replace(/\s+/g, " ");

describe("the screen change's CSS (§2.5)", () => {
  it("excludes the root and names only the main screen", () => {
    expect(ruleFor(/^:root$/).some((r) => /view-transition-name:\s*none\s*;/.test(r.body))).toBe(
      true,
    );
    expect(
      ruleFor(/main\[data-screen-main\]|\[data-screen-main\]/).some((r) =>
        /view-transition-name:\s*screen\s*;/.test(r.body),
      ),
    ).toBe(true);
  });

  it("never takes input: the overlay lets clicks through, the group clips", () => {
    expect(
      ruleFor(/^::view-transition$/).some((r) => /pointer-events:\s*none\s*;/.test(r.body)),
    ).toBe(true);
    expect(
      ruleFor(/::view-transition-group\(screen\)/).some((r) => /overflow:\s*clip\s*;/.test(r.body)),
    ).toBe(true);
  });

  it("runs no group animation: <main> keeps its place and size, so only the crossfade times the change", () => {
    expect(
      ruleFor(/^::view-transition-group\(screen\)$/).some((r) =>
        /animation:\s*none\s*;/.test(r.body),
      ),
    ).toBe(true);
  });

  it("is a plain crossfade under Reduce Motion: no movement, no rise", () => {
    // Under `.reduce-motion` itself, not the `:not(.reduce-motion)` rules that carry the motion.
    const reduced = rules.filter((r) => /(?<!:not\()\.reduce-motion/.test(r.selector));
    const old = reduced.find((r) => r.selector.includes("::view-transition-old(screen)"));
    const neu = reduced.find((r) => r.selector.includes("::view-transition-new(screen)"));
    for (const r of [old, neu]) {
      expect(flat(r?.body ?? "")).toMatch(/var\(--motion-dur-crossfade\) linear/);
    }
    expect(reduced.map((r) => r.body).join(" ")).not.toMatch(/settle|rise|translate|transform/);
    const enter = reduced.find((r) => r.selector.includes("data-enter"));
    expect(enter?.body).toMatch(/animation:\s*none\s*;/);
  });

  it("reads the kind from <html>, never with :has() (a root :has() re-checks styles on every DOM change)", () => {
    expect(rules.filter((r) => r.selector.includes(":has("))).toEqual([]);
    expect(
      ruleFor(
        /^:root\[data-nav="forward"\]\[data-screen-kind="tool"\].*::view-transition-new\(screen\)$/,
      ).length,
    ).toBe(1);
  });

  it("rises the marked parts only on a forward change to a title screen, staggered by the token", () => {
    const rise = ruleFor(/^:root\[data-nav="forward"\]\[data-screen-kind="title"\].* \[data-enter/);
    expect(rise.length).toBeGreaterThan(0);
    const all = rise.map((r) => flat(r.body)).join(" ");
    expect(all).toContain("var(--motion-dur-enter)");
    expect(all).toContain("var(--motion-stagger)");
  });

  it("uses tokens only: no raw times or lengths in these rules or their keyframes", () => {
    const keyframes = [
      ...themeCss.matchAll(/@keyframes\s+(screen-[\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g),
    ];
    expect(keyframes.length).toBeGreaterThan(0);
    const text = [...rules.map((r) => r.body), ...keyframes.map((k) => k[2] ?? "")].join("\n");
    expect(text).not.toMatch(/(?<![\w-])\d*\.?\d+(ms|s|px|rem|em)\b/);
  });
});
