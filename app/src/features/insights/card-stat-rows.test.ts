import { DEFAULT_CARD_STAT_ROWS, normalizeCardStatRows } from "./card-stat-rows";

describe("normalizeCardStatRows (plan §9)", () => {
  it("gives the defaults for anything that is not a list", () => {
    for (const bad of [undefined, null, "x", 3, {}]) {
      expect(normalizeCardStatRows(bad)).toEqual(DEFAULT_CARD_STAT_ROWS);
    }
  });

  it("keeps a saved order and visibility", () => {
    const saved = [
      { id: "avgTime", visible: true },
      { id: "lapses", visible: false },
      { id: "lastReviewed", visible: true },
      { id: "fsrsState", visible: false },
      { id: "rightStreak", visible: true },
    ];
    expect(normalizeCardStatRows(saved)).toEqual(saved);
  });

  it("drops unknown ids, repeats and malformed entries", () => {
    const rows = normalizeCardStatRows([
      { id: "ease", visible: true },
      null,
      7,
      { visible: true },
      { id: "lapses", visible: false },
      { id: "lapses", visible: true },
    ]);
    expect(rows.map((r) => r.id)).toEqual([
      "lapses",
      "lastReviewed",
      "fsrsState",
      "rightStreak",
      "avgTime",
    ]);
    expect(rows[0]).toEqual({ id: "lapses", visible: false });
  });

  it("appends missing ids with their default visibility", () => {
    const rows = normalizeCardStatRows([{ id: "rightStreak", visible: false }]);
    expect(rows).toEqual([
      { id: "rightStreak", visible: false },
      { id: "lastReviewed", visible: true },
      { id: "fsrsState", visible: true },
      { id: "lapses", visible: true },
      { id: "avgTime", visible: false },
    ]);
  });

  it("uses the default visibility when `visible` is not a boolean", () => {
    const rows = normalizeCardStatRows([{ id: "avgTime", visible: "yes" }, { id: "lapses" }]);
    expect(rows.find((r) => r.id === "avgTime")?.visible).toBe(false);
    expect(rows.find((r) => r.id === "lapses")?.visible).toBe(true);
  });

  it("does not hand out the shared defaults to be mutated", () => {
    const rows = normalizeCardStatRows(undefined);
    const first = rows[0];
    if (first) first.visible = false;
    expect(DEFAULT_CARD_STAT_ROWS[0]?.visible).toBe(true);
  });
});
