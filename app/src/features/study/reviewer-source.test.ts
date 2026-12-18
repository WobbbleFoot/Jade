// @vitest-environment node
/// <reference types="node" />
/**
 * The reviewer reaches the card host through a ref, not a DOM query (DESIGN_SYSTEM §5.3: the
 * reveal scrolls #answer into view measured from the host). jsdom has no layout, so the scroll
 * target can't be told apart from a query's; the source says which one is used.
 */
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./Reviewer.tsx", import.meta.url), "utf8");

describe("Reviewer.tsx source", () => {
  it("finds the card host by its ref, not by querySelector", () => {
    expect(source).not.toMatch(/querySelector[A-Za-z]*(<[^>]*>)?\(\s*["'`]\[data-card-host\]/);
    // The ref the stage attaches to the host is the parent's.
    expect(source).toMatch(/ref=\{hostRef\}\s+data-card-host=""/);
    expect(source).toMatch(/hostRef=\{hostRef\}/);
  });
});
