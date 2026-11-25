/**
 * A tiny evaluator for `tokens.css`, used by the contrast tests (and usable by tooling). It
 * understands exactly the subset tokens.css is allowed to use: top-level rules whose selectors
 * are compounds of `:root`, `.class` and `[data-x="y"]`, custom-property declarations, `var()`
 * with fallbacks and `color-mix(in srgb, …)`. Rules inside at-rules (`@media`) are ignored.
 */
import { mixSrgb, parseColor, type Rgba } from "./color";

interface Rule {
  selectors: string[][];
  decls: [string, string][];
  order: number;
}

/** The element state to evaluate: classes on <html> and its data attributes. */
export interface ElementState {
  classes: readonly string[];
  attrs?: Readonly<Record<string, string>>;
}

const SIMPLE = /:root|\.[\w-]+|\[[\w-]+="[^"]*"\]/g;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function parseSelector(selector: string): string[] {
  const parts = selector.match(SIMPLE) ?? [];
  if (parts.join("") !== selector) {
    throw new Error(`tokens.css selector outside the supported subset: "${selector}"`);
  }
  return parts;
}

/** Parses the top-level rules; at-rule blocks are skipped (with their nested braces). */
export function parseRules(source: string): Rule[] {
  const css = stripComments(source);
  const rules: Rule[] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open === -1) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    const body = css.slice(open + 1, j - 1);
    i = j;
    if (prelude.startsWith("@")) continue;
    const decls: [string, string][] = [];
    for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      const [, name, value] = match;
      if (name !== undefined && value !== undefined) decls.push([name, value.trim()]);
    }
    rules.push({
      selectors: prelude.split(",").map((s) => parseSelector(s.trim())),
      decls,
      order: rules.length,
    });
  }
  return rules;
}

function matches(parts: string[], state: ElementState): boolean {
  return parts.every((part) => {
    if (part === ":root") return true;
    if (part.startsWith(".")) return state.classes.includes(part.slice(1));
    const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(part);
    return m !== null && state.attrs?.[m[1] ?? ""] === m[2];
  });
}

/** Computes the custom properties declared on <html> for a given state (cascade-ordered). */
export function computeCustomProperties(rules: Rule[], state: ElementState): Map<string, string> {
  const applicable: { specificity: number; order: number; decls: [string, string][] }[] = [];
  for (const rule of rules) {
    let best = -1;
    for (const parts of rule.selectors) {
      if (matches(parts, state)) best = Math.max(best, parts.length);
    }
    if (best >= 0) applicable.push({ specificity: best, order: rule.order, decls: rule.decls });
  }
  applicable.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const out = new Map<string, string>();
  for (const { decls } of applicable) for (const [k, v] of decls) out.set(k, v);
  return out;
}

/** Splits on top-level commas. */
function splitArgs(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

/** Substitutes `var()` references recursively (with cycle detection). */
export function substitute(
  value: string,
  props: Map<string, string>,
  seen = new Set<string>(),
): string {
  const idx = value.indexOf("var(");
  if (idx === -1) return value;
  let depth = 0;
  let end = idx + 3;
  for (; end < value.length; end++) {
    if (value[end] === "(") depth++;
    else if (value[end] === ")" && --depth === 0) break;
  }
  const [name = "", ...fallback] = splitArgs(value.slice(idx + 4, end));
  if (seen.has(name)) throw new Error(`Cyclic custom property ${name}`);
  const raw = props.get(name) ?? (fallback.length > 0 ? fallback.join(",") : undefined);
  if (raw === undefined) throw new Error(`Undefined custom property ${name}`);
  const inner = substitute(raw, props, new Set([...seen, name]));
  return substitute(value.slice(0, idx) + inner + value.slice(end + 1), props, seen);
}

/** Evaluates a colour expression: plain colours and `color-mix(in srgb, a p%, b [q%])`. */
export function evaluateColor(expression: string): Rgba {
  const text = expression.trim();
  const mix = /^color-mix\(\s*in srgb\s*,([\s\S]*)\)$/i.exec(text);
  if (mix?.[1] === undefined) return parseColor(text);
  const [first = "", second = ""] = splitArgs(mix[1]);
  const pct = (part: string) => {
    const m = /^(.*?)\s+([\d.]+)%$/.exec(part);
    return m ? { color: m[1] ?? "", p: Number(m[2]) / 100 } : { color: part, p: undefined };
  };
  const a = pct(first);
  const b = pct(second);
  const p = a.p ?? (b.p === undefined ? 0.5 : 1 - b.p);
  return mixSrgb(evaluateColor(a.color), p, evaluateColor(b.color));
}

/** Convenience: resolves a token to a colour for the given element state. */
export function resolveTokenColor(rules: Rule[], state: ElementState, token: string): Rgba {
  const props = computeCustomProperties(rules, state);
  return evaluateColor(substitute(`var(${token})`, props));
}
