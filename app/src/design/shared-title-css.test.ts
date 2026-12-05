// @vitest-environment node
/// <reference types="node" />
/**
 * AW-MOTION-b b1 (DESIGN_SYSTEM §2.5 "Shared element"): the stylesheet half of the shared deck
 * title. The mark `changeScreen` sets is the only thing named `deck-title`; the glide is timed by
 * the motion tokens (spring.smooth within the 300 ms of a screen change); it moves and scales
 * snapshots only (the browser's group animation, no keyframes of ours on live elements); a name
 * left without its pair fades out with the old screen.
 */
import { readFileSync } from "node:fs";

const themeCss = readFileSync(new URL("./theme.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

const rules = [...themeCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: (m[1] ?? "").trim().replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")"),
  body: (m[2] ?? "").replace(/\s+/g, " ").trim(),
}));
const bodyOf = (selector: string) =>
  rules
    .filter((r) => r.selector.split(",").some((s) => s.trim() === selector))
    .map((r) => r.body)
    .join(" ");

describe("the shared deck title's CSS (§2.5)", () => {
  it("names only the marked element deck-title", () => {
    expect(bodyOf("[data-shared-title]")).toMatch(/view-transition-name:\s*deck-title;/);
    const named = rules.filter((r) => /view-transition-name:\s*deck-title/.test(r.body));
    expect(named.map((r) => r.selector)).toEqual(["[data-shared-title]"]);
  });

  it("glides on spring.smooth within a screen change's 300 ms", () => {
    const group = bodyOf("::view-transition-group(deck-title)");
    expect(group).toMatch(/animation-duration:\s*var\(--motion-dur-medium\);/);
    expect(group).toMatch(/animation-timing-function:\s*var\(--spring-smooth-easing\);/);
  });

  it("scales each snapshot by its height, from the inline start (a wide row or RTL keeps the text in place)", () => {
    for (const pseudo of ["old", "new"]) {
      const body = bodyOf(`::view-transition-${pseudo}(deck-title)`);
      expect(body, pseudo).toMatch(/inline-size:\s*auto;/);
      expect(body, pseudo).toMatch(/block-size:\s*100%;/);
    }
  });

  it("fades a name left without its pair out with the old screen", () => {
    expect(bodyOf("::view-transition-old(deck-title):only-child")).toMatch(
      /animation:\s*screen-fade-out var\(--motion-dur-micro\) var\(--motion-ease-fade\) both;/,
    );
  });

  it("adds no keyframes of its own (live elements never animate a layout property)", () => {
    const own = rules.filter(
      (r) =>
        r.selector.includes("deck-title") && /@keyframes|width|height|inset|margin/.test(r.body),
    );
    expect(own).toEqual([]);
  });
});
