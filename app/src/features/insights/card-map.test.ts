import { describe, expect, it } from "vitest";
import type { DeckMap } from "../../ipc/bindings";
import { worstCaseDeckMap } from "../../ipc/mock/scenarios/stats";
import {
  arrangeCards,
  mapLength,
  NO_FILTERS,
  orderedCardIds,
  tileAt,
  type MapFilters,
} from "./card-map";

/** Position: id, right, wrong, last, state, dueDay. */
type Row = [
  number,
  number,
  number,
  "right" | "wrong" | "none",
  "active" | "suspended" | "buried",
  number,
];

function mapOf(rows: Row[]): DeckMap {
  return {
    deckId: 1,
    cardIds: rows.map((r) => r[0]),
    right: rows.map((r) => r[1]),
    wrong: rows.map((r) => r[2]),
    lastResult: rows.map((r) => r[3]),
    state: rows.map((r) => r[4]),
    dueDay: rows.map((r) => r[5]),
  };
}

const NEW = 2_147_483_647;
const ROWS: Row[] = [
  [10, 5, 5, "wrong", "active", 3], // 0: half wrong
  [11, 0, 0, "none", "active", NEW], // 1: never answered (new)
  [12, 9, 1, "right", "suspended", -2], // 2: 10% wrong
  [13, 1, 3, "wrong", "buried", 3], // 3: 75% wrong
  [14, 0, 0, "none", "active", NEW], // 4: never answered (new)
  [15, 2, 2, "right", "active", 0], // 5: half wrong, last right
  [16, 0, 4, "wrong", "active", 1], // 6: all wrong
];
const map = mapOf(ROWS);
const ids = (order: number[]) => order.map((i) => map.cardIds[i]);
const arrange = (filters: Partial<MapFilters>, sort: "added" | "due" | "mostWrong" = "added") =>
  ids(arrangeCards(map, { ...NO_FILTERS, ...filters }, sort));

describe("Card Map filters (plan §8.3)", () => {
  it("shows every card, in the order delivered, with no filter", () => {
    expect(arrange({})).toEqual([10, 11, 12, 13, 14, 15, 16]);
  });
  it("Wrong only keeps cards whose last answer was wrong", () => {
    expect(arrange({ wrongOnly: true })).toEqual([10, 13, 16]);
  });
  it("Never answered keeps cards without a counted answer", () => {
    expect(arrange({ neverAnswered: true })).toEqual([11, 14]);
  });
  it("Hide inactive drops suspended and buried cards", () => {
    expect(arrange({ hideInactive: true })).toEqual([10, 11, 14, 15, 16]);
  });
  it("filters combine with AND", () => {
    expect(arrange({ wrongOnly: true, hideInactive: true })).toEqual([10, 16]);
    expect(arrange({ wrongOnly: true, neverAnswered: true })).toEqual([]);
  });
});

describe("Card Map sorts (plan §8.3)", () => {
  it("Due is dueDay ascending; new cards last; ties keep the server order", () => {
    expect(arrange({}, "due")).toEqual([12, 15, 16, 10, 13, 11, 14]);
  });
  it("Most wrong is wrong / (right + wrong) descending, never-answered last", () => {
    // 16: 100%, 13: 75%, 10 and 15: 50% (server order), 12: 10%, then 11 and 14 (never answered).
    expect(arrange({}, "mostWrong")).toEqual([16, 13, 10, 15, 12, 11, 14]);
  });
  it("Most wrong ranks by share, not by count (1 of 2 beats 5 of 20)", () => {
    const m = mapOf([
      [1, 15, 5, "right", "active", 0],
      [2, 1, 1, "wrong", "active", 0],
    ]);
    expect(arrangeCards(m, NO_FILTERS, "mostWrong")).toEqual([1, 0]);
  });
  it("a sort applies to the filtered cards only", () => {
    expect(arrange({ hideInactive: true }, "mostWrong")).toEqual([16, 10, 15, 11, 14]);
  });
  it("Added is the server order even after another sort", () => {
    arrange({}, "due");
    expect(arrange({}, "added")).toEqual([10, 11, 12, 13, 14, 15, 16]);
  });
});

describe("Card Map data helpers", () => {
  it("maps a column position to a tile", () => {
    expect(tileAt(map, 3)).toEqual({ state: "wrong", right: 1, wrong: 3, inactive: "buried" });
    expect(tileAt(map, 1)).toEqual({ state: "unseen", right: 0, wrong: 0, inactive: null });
    expect(tileAt(map, 5)).toMatchObject({ state: "right", inactive: null });
  });
  it("lists the card ids in display order", () => {
    expect(orderedCardIds(map, [6, 0])).toEqual([16, 10]);
  });
  it("tolerates columns of unequal length (shortest wins) and an empty map", () => {
    expect(mapLength({ ...map, wrong: [1, 2] })).toBe(2);
    expect(arrangeCards(mapOf([]), NO_FILTERS, "mostWrong")).toEqual([]);
  });
  it("the 60-card sample shows every tile kind: right, wrong, unseen, suspended, buried", () => {
    const sample = worstCaseDeckMap(1, 60);
    const kinds = new Set<string>();
    for (let i = 0; i < mapLength(sample); i++) {
      const tile = tileAt(sample, i);
      kinds.add(tile.inactive ?? tile.state);
    }
    expect([...kinds].sort()).toEqual(["buried", "right", "suspended", "unseen", "wrong"]);
    // The red tile also appears among the plain (active) cards, not only as a buried one.
    const plainWrong = Array.from({ length: 60 }, (_, i) => tileAt(sample, i)).filter(
      (t) => t.state === "wrong" && t.inactive === null,
    );
    expect(plainWrong.length).toBeGreaterThan(0);
  });
  it("arranges the 50,000-card worst case quickly and completely", () => {
    const big = worstCaseDeckMap();
    const start = performance.now();
    const order = arrangeCards(big, NO_FILTERS, "mostWrong");
    const elapsed = performance.now() - start;
    expect(order).toHaveLength(50_000);
    expect(new Set(order).size).toBe(50_000);
    expect(elapsed).toBeLessThan(1500);
    // never-answered cards form the tail
    const firstUnseen = order.findIndex((i) => big.right[i] === 0 && big.wrong[i] === 0);
    expect(order.slice(firstUnseen).every((i) => big.right[i] === 0 && big.wrong[i] === 0)).toBe(
      true,
    );
  });
});
