/// <reference types="node" />
/**
 * Where a revealed #answer lands (DESIGN_SYSTEM §5.3): without a stylesheet (jsdom) the reviewer
 * falls back to a number, which must stay the `--study-answer-margin` token's value at text
 * scale 1, read from tokens.css.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeCustomProperties, parseRules, substitute } from "../../design/token-cascade";
import { ANSWER_MARGIN } from "./Reviewer";

const HERE = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(HERE, "../../design/tokens.css"), "utf8");

/** A `calc(<n>px * <m>)` length in px; anything else fails, so a new shape is noticed. */
function calcPx(expression: string): number {
  const m = /^calc\(\s*(\d+(?:\.\d+)?)px\s*\*\s*(\d+(?:\.\d+)?)\s*\)$/.exec(expression.trim());
  if (!m) throw new Error(`not a calc(px * n) length: ${expression}`);
  return Number(m[1]) * Number(m[2]);
}

describe("ANSWER_MARGIN", () => {
  it("equals --study-answer-margin at text scale 1", () => {
    const props = computeCustomProperties(parseRules(tokensCss), {
      classes: ["theme-light"],
      attrs: { "data-text-size": "default" },
    });
    expect(props.get("--text-scale")).toBe("1");
    const token = substitute("var(--study-answer-margin)", props);
    expect(token).toBe("calc(4px * 2)");
    expect(ANSWER_MARGIN).toBe(calcPx(token));
  });
});
