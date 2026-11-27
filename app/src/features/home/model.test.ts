import type { DeckTreeNodeWithCounts } from "../../ipc/bindings";
import {
  dailyProgress,
  estimateOf,
  expandedIds,
  heatmapDays,
  indexDecks,
  isEmptyCollection,
  parentForMove,
  renamedFullName,
  summarize,
  timeOfDay,
} from "./model";
import { STRINGS } from "./strings";

const node = (
  deckId: number,
  name: string,
  children: DeckTreeNodeWithCounts[] = [],
  counts: [number, number, number] = [0, 0, 0],
  collapsed = false,
): DeckTreeNodeWithCounts => ({
  deckId,
  name,
  level: 0,
  collapsed,
  filtered: false,
  newCount: counts[0],
  learnCount: counts[1],
  reviewCount: counts[2],
  estimatedSecs: null,
  totalCards: 0,
  children,
});

const root = node(0, "", [
  node(1001, "Japanese", [node(1002, "Vocab", [], [5, 1, 3]), node(1003, "Kanji")], [5, 1, 3]),
  node(1004, "Spanish", [], [0, 0, 2]),
]);

describe("home model", () => {
  it("greets by time of day", () => {
    expect(timeOfDay(4)).toBe("evening");
    expect(timeOfDay(5)).toBe("morning");
    expect(timeOfDay(12)).toBe("afternoon");
    expect(timeOfDay(18)).toBe("evening");
  });

  it("indexes full names and parents", () => {
    const index = indexDecks(root);
    expect(index.get(1002)).toMatchObject({ fullName: "Japanese::Vocab", parentId: 1001 });
    expect(index.get(1004)?.parentId).toBeNull();
  });

  it("summarises the backend's root counts without recomputing them", () => {
    const s = summarize({
      ...root,
      newCount: 20,
      learnCount: 2,
      reviewCount: 48,
      estimatedSecs: 840,
      totalCards: 0,
    });
    expect(s).toEqual({
      newCount: 20,
      learnCount: 2,
      reviewCount: 48,
      estimatedMinutes: 14,
      done: false,
    });
    expect(summarize(node(0, "")).done).toBe(true);
  });

  it("computes the ring from today's answers and what is left", () => {
    const s = summarize({ ...root, newCount: 5, learnCount: 0, reviewCount: 5 });
    expect(dailyProgress(null, s)).toEqual({ done: 0, total: 10 });
    expect(dailyProgress({ answerCount: 30 } as never, s)).toEqual({ done: 30, total: 40 });
    expect(dailyProgress(null, summarize(node(0, ""))).total).toBe(1);
  });

  it("sums review kinds for the heatmap", () => {
    expect(
      heatmapDays([{ day: -1, learn: 1, relearn: 2, young: 3, mature: 4, filtered: 5 } as never]),
    ).toEqual([{ day: -1, count: 15 }]);
  });

  it("detects an empty collection (only an untouched Default deck)", () => {
    expect(isEmptyCollection(node(0, ""))).toBe(true);
    expect(isEmptyCollection(node(0, "", [node(1, "Default")]))).toBe(true);
    expect(isEmptyCollection(node(0, "", [node(1, "Default", [], [1, 0, 0])]))).toBe(false);
    expect(isEmptyCollection(root)).toBe(false);
  });

  it("maps drops to a new parent, or nothing when it doesn't change", () => {
    const index = indexDecks(root);
    expect(parentForMove({ id: "1004", targetId: "1001", position: "inside" }, index)).toBe(1001);
    expect(parentForMove({ id: "1002", targetId: "1004", position: "after" }, index)).toBeNull();
    expect(
      parentForMove({ id: "1002", targetId: "1003", position: "before" }, index),
    ).toBeUndefined();
  });

  it("has no estimate rather than 0 min (A-P05.05)", () => {
    expect(estimateOf(0)).toBeNull();
    expect(estimateOf(null)).toBeNull();
    expect(estimateOf(0.4)).toBe(0.4);
    expect(estimateOf(14)).toBe(14);
    expect(STRINGS.summary.aboutMinutes(null)).toBeNull();
    expect(STRINGS.summary.aboutMinutes(0.4)).toBe("< 1 min");
    expect(STRINGS.summary.aboutMinutes(14)).toBe("about 14 min");
  });

  it("renames only the leaf", () => {
    expect(renamedFullName("Japanese::Vocab", "N5")).toBe("Japanese::N5");
    expect(renamedFullName("Spanish", "Español")).toBe("Español");
  });

  it("expands every parent that isn't collapsed", () => {
    const tree = node(0, "", [
      node(1, "A", [node(2, "B")]),
      node(3, "C", [node(4, "D")], [0, 0, 0], true),
    ]);
    expect(expandedIds(indexDecks(tree))).toEqual(["1"]);
  });
});
