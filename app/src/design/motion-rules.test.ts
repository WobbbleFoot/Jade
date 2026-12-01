// @vitest-environment node
/// <reference types="node" />
/**
 * Guard for smooth motion (DESIGN_SYSTEM §2.5; owner, 2026-11-30: "no jitters"). Motion may only
 * move or fade: a transition or animation on a property that re-lays out or repaints a large area
 * (height, width, margin, shadow, blur…) costs frames and makes neighbours jump. Durations come
 * from the motion tokens, so the budget by frequency (a card ≤ 120 ms, a screen ≤ 300 ms) cannot
 * be bypassed with a number in a component.
 *
 * What a source scan cannot see is measured elsewhere: frame times, layout shift and input delay
 * (e2e/smooth, the frame probe).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));
/** Tests, generated bindings and the dev gallery (its motion lab plots raw spring numbers). */
const EXEMPT = [/\.test\.tsx?$/, /^ipc\//, /^test\//, /^features\/dev-gallery\//];

/**
 * Moving and fading only: CLAUDE.md's hard rule (transform and opacity) and DESIGN_SYSTEM §2.5.
 * A colour changes at once; where a soft change is wanted, an overlay's opacity fades (the
 * `press` utility). Review AW-PRIM round 1 restored this from a list that let colours animate.
 */
const MAY_ANIMATE = new Set(["opacity", "transform", "translate", "scale", "rotate"]);
/** Inside @keyframes only movement and opacity: a looping colour change is not in the language. */
const MAY_KEYFRAME = new Set(["opacity", "transform", "translate", "scale", "rotate"]);

/**
 * Offences that exist today and the step that removes each. The test fails when an entry stops
 * matching, so this list cannot outlive its reasons.
 */
const KNOWN: readonly { file: string; rule: string; until: string }[] = [
  {
    file: "design/insights/InsightsTile.tsx",
    rule: "hover scale-110",
    until:
      "AW-READ (Insights): the card-map cell's hover is redone there, without scaling its glyph",
  },
  {
    file: "features/study/Reviewer.tsx",
    rule: "inline transitionDuration",
    until: "AW-REF-c: the card's exit motion is replaced by a 100 ms content fade",
  },
  {
    file: "features/study/Reviewer.tsx",
    rule: "inline transitionTimingFunction",
    until: "AW-REF-c: the card's exit motion is replaced by a 100 ms content fade",
  },
];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : [];
  });
}

const STRING = /(["'`])(?:\\.|(?!\1)[^\\])*\1/g;
const strip = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** A class token without its variants: `motion-safe:hover:transition-[scale]` → `transition-[scale]`. */
function utility(token: string): string {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    const ch = token.charAt(i);
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    else if (ch === ":" && depth === 0) start = i + 1;
  }
  return token.slice(start).replace(/^!/, "");
}

/** Every rule a class token breaks. */
function classOffences(token: string): string[] {
  const u = utility(token);
  const out: string[] = [];
  // Tailwind's bare `transition` and `transition-all` include box-shadow, filter and backdrop-filter;
  // `transition-colors` animates colours, which change at once.
  if (["transition", "transition-all", "transition-shadow", "transition-colors"].includes(u)) {
    out.push(u);
  }
  const list = /^transition-\[([^\]]+)\]$/.exec(u);
  if (list) {
    for (const property of (list[1] ?? "").split(",")) {
      if (!MAY_ANIMATE.has(property.trim())) out.push(`transition on ${property.trim()}`);
    }
  }
  // A number here is a duration outside the tokens: use spring-*, crossfade or duration-(--motion-…).
  if (/^(duration|delay)-(\d|\[)/.test(u)) out.push(`raw ${u}`);
  if (u.startsWith("will-change-")) out.push(u);
  // Hover lifts by translate; scaling on hover resizes text under the pointer.
  if (u.startsWith("scale-") && /(^|:)(group-)?hover(\/[\w-]+)?:/.test(token)) {
    out.push(`hover ${u}`);
  }
  return out;
}

const INLINE =
  /\b(transitionDuration|transitionTimingFunction|transitionProperty|transitionDelay|animationDuration|animationDelay|willChange)\s*:/g;

function tsOffences(rel: string, source: string): string[] {
  const out: string[] = [];
  for (const literal of source.matchAll(STRING)) {
    for (const token of literal[0].slice(1, -1).split(/\s+/)) {
      for (const offence of classOffences(token)) out.push(`${rel}: ${offence}`);
    }
  }
  for (const hit of source.matchAll(INLINE)) out.push(`${rel}: inline ${hit[1] ?? ""}`);
  // The Web Animations API is used in one place: the card frame's answer fade.
  if (source.includes(".animate(") && rel !== "card-frame/runtime.ts") {
    out.push(`${rel}: .animate()`);
  }
  return out;
}

/** A literal time other than 0s. Looping indicators (`infinite`) are checked by the caller. */
const TIME = /(?<![\w-])(\d*\.?\d+)(ms|s)\b/g;

function cssOffences(rel: string, source: string): string[] {
  const out: string[] = [];
  for (const decl of source.matchAll(
    /(?<![\w-])(transition|transition-property)\s*:\s*([^;]+);/g,
  )) {
    const value = decl[2] ?? "";
    const properties =
      decl[1] === "transition-property"
        ? value.split(",")
        : value.split(",").map((part) => part.trim().split(/\s+/)[0] ?? "");
    for (const property of properties) {
      const name = property.trim();
      if (name !== "none" && !MAY_ANIMATE.has(name)) out.push(`${rel}: transition on ${name}`);
    }
  }
  for (const block of source.matchAll(
    /@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g,
  )) {
    for (const decl of (block[2] ?? "").matchAll(/([a-z-]+)\s*:/g)) {
      const name = decl[1] ?? "";
      if (!MAY_KEYFRAME.has(name))
        out.push(`${rel}: @keyframes ${block[1] ?? ""} animates ${name}`);
    }
  }
  const timed =
    /(?<![\w-])(transition|transition-duration|transition-delay|animation|animation-duration|animation-delay|--animate-[\w-]+)\s*:\s*([^;]+);/g;
  for (const decl of source.matchAll(timed)) {
    const value = decl[2] ?? "";
    // An endless indicator (spinner, indeterminate bar) has a period, not a budget.
    if (/\binfinite\b/.test(value)) continue;
    for (const time of value.matchAll(TIME)) {
      if (Number(time[1]) !== 0) out.push(`${rel}: raw duration ${time[0]} in ${decl[1] ?? ""}`);
    }
  }
  if (/will-change\s*:/.test(source)) out.push(`${rel}: will-change`);
  return out;
}

function scan(): string[] {
  const offences: string[] = [];
  for (const path of files(SRC)) {
    const rel = relative(SRC, path).split("\\").join("/");
    if (EXEMPT.some((re) => re.test(rel))) continue;
    // tokens.css defines the durations; its numbers are the tokens themselves.
    if (rel === "design/tokens.css") continue;
    const source = strip(readFileSync(path, "utf8"));
    offences.push(...(rel.endsWith(".css") ? cssOffences(rel, source) : tsOffences(rel, source)));
  }
  return offences;
}

describe("motion only moves and fades (§2.5)", () => {
  const known = new Set(KNOWN.map((k) => `${k.file}: ${k.rule}`));
  const offences = scan();

  it("no transition or animation on a layout or paint-heavy property, no duration outside the tokens", () => {
    expect(offences.filter((offence) => !known.has(offence))).toEqual([]);
  });

  it.each(KNOWN)("known until $until: $file ($rule) still exists", ({ file, rule }) => {
    expect(offences).toContain(`${file}: ${rule}`);
  });

  it("the rules catch what they are for", () => {
    expect(classOffences("transition-[height]")).toEqual(["transition on height"]);
    expect(classOffences("motion-safe:transition-[opacity,box-shadow]")).toEqual([
      "transition on box-shadow",
    ]);
    expect(classOffences("transition-all")).toEqual(["transition-all"]);
    expect(classOffences("transition")).toEqual(["transition"]);
    // Colours change at once (CLAUDE.md: transform and opacity only).
    expect(classOffences("transition-colors")).toEqual(["transition-colors"]);
    expect(classOffences("transition-[opacity,color]")).toEqual(["transition on color"]);
    expect(classOffences("duration-300")).toEqual(["raw duration-300"]);
    expect(classOffences("delay-[80ms]")).toEqual(["raw delay-[80ms]"]);
    expect(classOffences("group-hover/row:scale-105")).toEqual(["hover scale-105"]);
    expect(classOffences("will-change-transform")).toEqual(["will-change-transform"]);
    expect(cssOffences("x.css", ".a { transition: height 200ms ease; }")).toEqual([
      "x.css: transition on height",
      "x.css: raw duration 200ms in transition",
    ]);
    expect(cssOffences("x.css", "@keyframes grow { from { width: 0; } }")).toEqual([
      "x.css: @keyframes grow animates width",
    ]);
    // Allowed: moving and fading with token durations, an endless spinner, a hover fade.
    expect(classOffences("transition-[opacity,scale,translate]")).toEqual([]);
    expect(classOffences("group-hover/row:opacity-100")).toEqual([]);
    expect(classOffences("duration-(--motion-dur-card)")).toEqual([]);
    expect(
      cssOffences(
        "x.css",
        ".a { transition: opacity var(--motion-dur-micro) var(--motion-ease-out); animation: spin 1s linear infinite; transition-duration: 0s; }",
      ),
    ).toEqual([]);
  });
});
