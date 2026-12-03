// @vitest-environment node
/// <reference types="node" />
/**
 * SIDEBAR-FOLD: the sidebar's fold is decided twice, by the stylesheet (`fold:` / `max-fold:`, from
 * `--breakpoint-fold` in tokens.css) and by script (`useNarrowWindow`, for the peek and ARIA). The
 * two must name the same width and the same range, or a window between them is narrow to one and
 * wide to the other.
 */
import { readFileSync } from "node:fs";
import { NARROW_QUERY, NARROW_WINDOW_PX } from "./breakpoints";

const tokensCss = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

describe("the fold breakpoint", () => {
  it("is the same width in tokens.css and in script", () => {
    const match = /--breakpoint-fold:\s*(\d+)px\s*;/.exec(tokensCss);
    expect(match?.[1]).toBe("700");
    expect(NARROW_WINDOW_PX).toBe(700);
  });

  it("uses the range Tailwind's max-fold: writes (width < 700px), so no width falls between", () => {
    expect(NARROW_QUERY).toBe("(width < 700px)");
  });
});
