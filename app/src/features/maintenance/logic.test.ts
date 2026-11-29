import type { EmptyCardsNote, TagTreeNode } from "../../ipc/bindings";
import {
  canReparent,
  emptyCardsSelection,
  flattenTags,
  isValidTagName,
  reparentedName,
} from "./logic";
import { phaseMessage, problemMessage } from "./strings";

const node = (fullName: string, children: TagTreeNode[] = []): TagTreeNode => ({
  name: fullName.split("::").pop() ?? fullName,
  fullName,
  collapsed: false,
  children,
});

describe("tag helpers", () => {
  it("validates names like core (no spaces, no empty components)", () => {
    expect(isValidTagName("lang::es")).toBe(true);
    expect(isValidTagName("")).toBe(false);
    expect(isValidTagName("  ")).toBe(false);
    expect(isValidTagName("two words")).toBe(false);
    expect(isValidTagName("a::::b")).toBe(false);
    expect(isValidTagName("a::")).toBe(false);
  });

  it("computes the name after a reparent", () => {
    expect(reparentedName("lang::es", "spanish")).toBe("spanish::es");
    expect(reparentedName("lang::es", null)).toBe("es");
    expect(reparentedName("es", "lang")).toBe("lang::es");
  });

  it("refuses to move a tag into itself, a descendant or its current parent", () => {
    expect(canReparent("lang", "lang")).toBe(false);
    expect(canReparent("lang", "lang::es")).toBe(false);
    expect(canReparent("lang::es", "lang")).toBe(false);
    expect(canReparent("lang::es", null)).toBe(true);
    expect(canReparent("es", null)).toBe(false);
    expect(canReparent("lang::es", "language")).toBe(true);
    expect(canReparent("Lang", "lang::x")).toBe(false);
  });

  it("flattens the tree with depth, skipping children of collapsed nodes", () => {
    const tree = [
      node("lang", [node("lang::es"), node("lang::ja", [node("lang::ja::n5")])]),
      { ...node("bio", [node("bio::cell")]), collapsed: true },
    ];
    expect(flattenTags(tree, new Set()).map((r) => [r.fullName, r.depth, r.hasChildren])).toEqual([
      ["lang", 0, true],
      ["lang::es", 1, false],
      ["lang::ja", 1, true],
      ["lang::ja::n5", 2, false],
      ["bio", 0, true],
    ]);
    expect(flattenTags(tree, new Set(["lang::ja", "bio"])).map((r) => r.fullName)).toEqual([
      "lang",
      "lang::es",
      "lang::ja",
      "bio",
      "bio::cell",
    ]);
  });
});

describe("empty cards selection", () => {
  const report: EmptyCardsNote[] = [
    { noteId: 1, cardIds: [10, 11], willDeleteNote: false },
    { noteId: 2, cardIds: [20], willDeleteNote: true },
  ];

  it("deletes everything by default", () => {
    expect(emptyCardsSelection(report, false)).toEqual([10, 11, 20]);
  });

  it("keeps one card of notes that would vanish ('keep notes' option)", () => {
    expect(emptyCardsSelection(report, true)).toEqual([10, 11]);
  });
});

describe("i18n keys from core", () => {
  it("renders known problem keys and never the raw key", () => {
    expect(problemMessage("dbcheck.invalidDue", 3)).toBe("Fixed 3 cards with an invalid due date.");
    expect(problemMessage("dbcheck.invalidDue", 1)).toBe("Fixed 1 card with an invalid due date.");
    expect(problemMessage("dbcheck.someFutureKey", 2)).not.toContain("dbcheck");
    // The key Check Database reports when it repairs a last-review date (DBCHECK-PARITY-2).
    expect(problemMessage("dbcheck.lastReviewTimeFixed", 2)).toBe(
      "Corrected the last-reviewed date of 2 cards from their review history.",
    );
    expect(problemMessage("dbcheck.lastReviewTimeFixed", 1)).toBe(
      "Corrected the last-reviewed date of 1 card from its review history.",
    );
    expect(problemMessage("dbcheck.lastReviewTimeFixed", 2)).not.toBe(
      problemMessage("dbcheck.someFutureKey", 2),
    );
    // Never emitted any more: it must not have a sentence of its own.
    expect(problemMessage("dbcheck.nextPositionFixed", 2)).toBe(
      problemMessage("dbcheck.someFutureKey", 2),
    );
    expect(phaseMessage("dbcheck.progress.cards")).toBe("Checking cards…");
    expect(phaseMessage("nope")).not.toContain("nope");
  });
});
