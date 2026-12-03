/**
 * Structure components (P10.05): the pure rules behind Sidebar, Table, Toolbar and SplitView.
 */
import { fitCount } from "./Toolbar";
import { FOLD_PANE, clampSize, foldState } from "./SplitView";
import { moveItem, rangeKeys, selectAt, stepIndex } from "./selection";
import {
  dropPosition,
  findPath,
  flattenVisible,
  isSelfOrDescendant,
  isValidMove,
  type TreeNode,
} from "./tree";
import { scrollTopFor, visibleRange } from "./virtual";

const TREE: TreeNode[] = [
  {
    id: "decks",
    label: "Decks",
    section: true,
    children: [
      {
        id: "lang",
        label: "Languages",
        droppable: true,
        children: [
          { id: "es", label: "Spanish", droppable: true },
          { id: "ja", label: "Japanese", droppable: true },
        ],
      },
      { id: "bio", label: "Biology", droppable: true },
    ],
  },
  { id: "tags", label: "Tags", section: true, children: [{ id: "t1", label: "verbs" }] },
];

describe("tree", () => {
  it("flattens only expanded branches with aria levels and positions", () => {
    const rows = flattenVisible(TREE, new Set(["decks"]));
    expect(rows.map((r) => [r.node.id, r.level, r.posinset, r.setsize])).toEqual([
      ["decks", 1, 1, 2],
      ["lang", 2, 1, 2],
      ["bio", 2, 2, 2],
      ["tags", 1, 2, 2],
    ]);
    expect(rows[1]).toMatchObject({ hasChildren: true, expanded: false, parentId: "decks" });
    const open = flattenVisible(TREE, new Set(["decks", "lang"]));
    expect(open.map((r) => r.node.id)).toEqual(["decks", "lang", "es", "ja", "bio", "tags"]);
  });

  it("finds paths and descendants", () => {
    expect(findPath(TREE, "ja")?.map((n) => n.id)).toEqual(["decks", "lang", "ja"]);
    expect(findPath(TREE, "nope")).toBeNull();
    expect(isSelfOrDescendant(TREE, "lang", "ja")).toBe(true);
    expect(isSelfOrDescendant(TREE, "lang", "lang")).toBe(true);
    expect(isSelfOrDescendant(TREE, "ja", "lang")).toBe(false);
  });

  it("maps pointer offsets to drop positions", () => {
    expect(dropPosition(2, 28, true)).toBe("before");
    expect(dropPosition(14, 28, true)).toBe("inside");
    expect(dropPosition(26, 28, true)).toBe("after");
    expect(dropPosition(10, 28, false)).toBe("before");
    expect(dropPosition(20, 28, false)).toBe("after");
  });

  it("rejects moves into the dragged node's own subtree, onto non-droppables and next to sections", () => {
    expect(isValidMove(TREE, { id: "lang", targetId: "es", position: "inside" })).toBe(false);
    expect(isValidMove(TREE, { id: "lang", targetId: "lang", position: "after" })).toBe(false);
    expect(isValidMove(TREE, { id: "bio", targetId: "es", position: "inside" })).toBe(true);
    expect(isValidMove(TREE, { id: "bio", targetId: "t1", position: "inside" })).toBe(false);
    expect(isValidMove(TREE, { id: "bio", targetId: "tags", position: "before" })).toBe(false);
    expect(isValidMove(TREE, { id: "es", targetId: "bio", position: "after" })).toBe(true);
  });
});

describe("selection", () => {
  const key = (i: number) => `r${i}`;

  it("click selects one row, Mod toggles, Shift selects a range from the anchor", () => {
    let state = selectAt(new Set(), null, 3, {}, key);
    expect([...state.selected]).toEqual(["r3"]);
    state = selectAt(state.selected, state.anchor, 6, { range: true }, key);
    expect([...state.selected]).toEqual(["r3", "r4", "r5", "r6"]);
    expect(state.anchor).toBe(3);
    state = selectAt(state.selected, state.anchor, 1, { range: true }, key);
    expect([...state.selected].sort()).toEqual(["r1", "r2", "r3"]);
    state = selectAt(state.selected, state.anchor, 2, { toggle: true }, key);
    expect([...state.selected].sort()).toEqual(["r1", "r3"]);
    expect(state.anchor).toBe(2);
    state = selectAt(state.selected, state.anchor, 9, { toggle: true }, key);
    state = selectAt(state.selected, 8, 10, { toggle: true, range: true }, key);
    expect([...state.selected].sort()).toEqual(["r1", "r10", "r3", "r8", "r9"]);
  });

  it("builds a 200k range quickly", () => {
    const started = performance.now();
    expect(rangeKeys(0, 199_999, (i) => i).size).toBe(200_000);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("steps and clamps indices", () => {
    expect(stepIndex(0, -1, 10)).toBe(0);
    expect(stepIndex(9, 1, 10)).toBe(9);
    expect(stepIndex(4, 10, 10)).toBe(9);
    expect(stepIndex(4, Number.NEGATIVE_INFINITY, 10)).toBe(0);
    expect(stepIndex(4, Number.POSITIVE_INFINITY, 10)).toBe(9);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });

  it("moves items for column reordering", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
});

describe("virtual rows", () => {
  it("renders only the viewport plus overscan, even for 200k rows", () => {
    expect(visibleRange(0, 280, 28, 200_000, 8)).toEqual({ start: 0, end: 18 });
    expect(visibleRange(28 * 100_000, 280, 28, 200_000, 8)).toEqual({
      start: 99_992,
      end: 100_018,
    });
    expect(visibleRange(28 * 199_990, 280, 28, 200_000, 8).end).toBe(200_000);
    expect(visibleRange(0, 0, 28, 5)).toEqual({ start: 0, end: 5 });
    expect(visibleRange(0, 280, 28, 0)).toEqual({ start: 0, end: 0 });
  });

  it("scrolls the minimum distance to reveal a row below a sticky header", () => {
    expect(scrollTopFor(5, 20, 0, 200, 20)).toBeNull();
    expect(scrollTopFor(9, 20, 0, 200, 20)).toBe(20);
    expect(scrollTopFor(2, 20, 100, 200, 20)).toBe(40);
  });
});

describe("toolbar overflow", () => {
  it("keeps every item when they fit and reserves room for the overflow button otherwise", () => {
    expect(fitCount([30, 30, 30], 100, 30, 4)).toBe(3);
    expect(fitCount([30, 30, 30], 90, 30, 4)).toBe(1);
    expect(fitCount([30, 30, 30, 30], 120, 30, 4)).toBe(2);
    expect(fitCount([30, 30], 10, 30, 4)).toBe(0);
    expect(fitCount([], 10, 30, 4)).toBe(0);
  });
});

describe("split view", () => {
  it("clamps sizes and collapses when dragged well below the minimum", () => {
    expect(clampSize(100, { min: 180, max: 320, collapsible: false })).toEqual({
      size: 180,
      collapsed: false,
    });
    expect(clampSize(400, { min: 180, max: 320, collapsible: true })).toEqual({
      size: 320,
      collapsed: false,
    });
    expect(clampSize(60, { min: 180, max: 320, collapsible: true })).toEqual({
      size: 180,
      collapsed: true,
    });
    expect(clampSize(120, { min: 180, max: 320, collapsible: true })).toEqual({
      size: 180,
      collapsed: false,
    });
  });

  // SIDEBAR-FOLD: where the fixed pane shows, from the wide window's choice and the narrow peek.
  // The stylesheet applies it at the `fold` breakpoint, so the fold and the resize are one layout.
  it("folds by breakpoint: where the pane shows, and the class that says so", () => {
    expect(foldState({ showWide: false, showNarrow: false })).toBe("none");
    expect(foldState({ showWide: true, showNarrow: false })).toBe("wide");
    expect(foldState({ showWide: false, showNarrow: true })).toBe("narrow");
    expect(foldState({ showWide: true, showNarrow: true })).toBe("both");
    expect(FOLD_PANE).toEqual({
      none: "",
      wide: "max-fold:hidden",
      narrow: "fold:hidden",
      both: "",
    });
  });
});
