import { tileName } from "./messages";
import {
  columnsFor,
  isGridKey,
  moveIndex,
  ratioBackground,
  rightRatio,
  rowCells,
  rowCountFor,
  tileLook,
} from "./tile-logic";

describe("rightRatio (plan D6: plain R / (R + W), no smoothing)", () => {
  it("is null with no counted answer", () => {
    expect(rightRatio(0, 0)).toBeNull();
  });
  it("is the plain share", () => {
    expect(rightRatio(1, 0)).toBe(1);
    expect(rightRatio(0, 4)).toBe(0);
    expect(rightRatio(3, 1)).toBe(0.75);
    expect(rightRatio(1, 1)).toBe(0.5);
  });
});

describe("tileLook (plan D6: glyphs make colour never the only cue)", () => {
  it("last-answer theme follows the last result", () => {
    expect(tileLook("lastAnswer", "right", 1, 9)).toEqual({
      family: "right",
      glyph: "check",
      mix: null,
    });
    expect(tileLook("lastAnswer", "wrong", 9, 1)).toEqual({
      family: "wrong",
      glyph: "cross",
      mix: null,
    });
    expect(tileLook("lastAnswer", "unseen", 0, 0)).toEqual({
      family: "unseen",
      glyph: null,
      mix: null,
    });
  });
  it("ratio theme: check at R/(R+W) >= 0.5, cross below, none when unseen", () => {
    expect(tileLook("ratio", "wrong", 1, 1).glyph).toBe("check");
    expect(tileLook("ratio", "right", 1, 2).glyph).toBe("cross");
    expect(tileLook("ratio", "right", 5, 0)).toMatchObject({ family: "right", mix: 1 });
    expect(tileLook("ratio", "wrong", 0, 3)).toMatchObject({ family: "wrong", mix: 0 });
    expect(tileLook("ratio", "unseen", 0, 0)).toEqual({ family: "unseen", glyph: null, mix: null });
  });
});

describe("ratioBackground", () => {
  it("mixes the two -bg tokens in OKLab, wrong at 0 and right at 1", () => {
    expect(ratioBackground(1)).toBe(
      "color-mix(in oklab, var(--insights-right-bg) 100%, var(--insights-wrong-bg))",
    );
    expect(ratioBackground(0)).toContain("var(--insights-right-bg) 0%");
    expect(ratioBackground(0.25)).toContain("25%");
  });
  it("clamps out-of-range input", () => {
    expect(ratioBackground(2)).toContain("100%");
    expect(ratioBackground(-1)).toContain("0%");
  });
});

describe("tileName (plan §8.3)", () => {
  it("is '{state}, right {N}, wrong {M}'", () => {
    expect(tileName("right", 4, 1, null)).toBe("Right last time, right 4, wrong 1");
    expect(tileName("wrong", 1, 3, undefined)).toBe("Wrong last time, right 1, wrong 3");
    expect(tileName("unseen", 0, 0, null)).toBe("Not answered, right 0, wrong 0");
  });
  it("appends suspended or buried", () => {
    expect(tileName("right", 2, 0, "suspended")).toBe(
      "Right last time, right 2, wrong 0, suspended",
    );
    expect(tileName("wrong", 0, 2, "buried")).toBe("Wrong last time, right 0, wrong 2, buried");
  });
});

describe("grid geometry", () => {
  it("columnsFor fits tiles plus gaps and never drops below 1", () => {
    // 24 px tiles with 4 px gaps: n tiles need 28n - 4 px.
    expect(columnsFor(332, 24, 4)).toBe(12);
    expect(columnsFor(331, 24, 4)).toBe(11);
    expect(columnsFor(24, 24, 4)).toBe(1);
    expect(columnsFor(10, 24, 4)).toBe(1);
    expect(columnsFor(0, 24, 4)).toBe(1);
  });
  it("chunks tiles into rows", () => {
    expect(rowCountFor(0, 10)).toBe(0);
    expect(rowCountFor(10, 10)).toBe(1);
    expect(rowCountFor(11, 10)).toBe(2);
    expect(rowCountFor(50_000, 12)).toBe(4167);
    expect(rowCells(0, 10, 25)).toEqual({ start: 0, end: 10 });
    expect(rowCells(2, 10, 25)).toEqual({ start: 20, end: 25 });
    expect(rowCells(5, 10, 25)).toEqual({ start: 25, end: 25 });
  });
  it("recognises the grid keys", () => {
    expect(isGridKey("PageDown")).toBe(true);
    expect(isGridKey("Tab")).toBe(false);
  });
});

describe("moveIndex (roving tabindex keys, plan §8.3)", () => {
  const shape = { count: 25, columns: 10, pageRows: 2 };
  it("arrows move one tile, up/down one row, clamped", () => {
    expect(moveIndex("ArrowRight", 3, shape)).toBe(4);
    expect(moveIndex("ArrowLeft", 3, shape)).toBe(2);
    expect(moveIndex("ArrowLeft", 0, shape)).toBe(0);
    expect(moveIndex("ArrowRight", 24, shape)).toBe(24);
    expect(moveIndex("ArrowDown", 3, shape)).toBe(13);
    expect(moveIndex("ArrowUp", 13, shape)).toBe(3);
    expect(moveIndex("ArrowUp", 3, shape)).toBe(3);
  });
  it("down into a short last row lands on the last tile; down on the last row stays", () => {
    expect(moveIndex("ArrowDown", 17, shape)).toBe(24);
    expect(moveIndex("ArrowDown", 22, shape)).toBe(22);
  });
  it("Home and End jump to the first and last tile", () => {
    expect(moveIndex("Home", 13, shape)).toBe(0);
    expect(moveIndex("End", 13, shape)).toBe(24);
  });
  it("PageDown/PageUp move one visible page of rows", () => {
    expect(moveIndex("PageDown", 3, { ...shape, count: 100 })).toBe(23);
    expect(moveIndex("PageUp", 53, { ...shape, count: 100 })).toBe(33);
    expect(moveIndex("PageDown", 83, { ...shape, count: 100 })).toBe(99);
    // PageUp never leaves its column and stops on the first row.
    expect(moveIndex("PageUp", 13, { ...shape, count: 100 })).toBe(3);
  });
  it("an empty grid stays at 0", () => {
    expect(moveIndex("End", 0, { count: 0, columns: 4, pageRows: 3 })).toBe(0);
  });
});
