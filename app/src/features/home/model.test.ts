import type { DeckTreeNodeWithCounts } from "../../ipc/bindings";
import {
  dailyProgress,
  estimateOf,
  expandedIds,
  heatmapDays,
  indexDecks,
  isEmptyCollection,
  leadOf,
  parentForMove,
  subdeckNames,
  todayTiles,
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

describe("Today's deck tiles (DESIGN_SYSTEM §5.1: due top-level decks, at most eight)", () => {
  const due = (id: number, name: string, children: DeckTreeNodeWithCounts[] = []) =>
    node(id, name, children, [1, 0, 0]);

  it("shows only top-level decks with cards due, in core's order", () => {
    const tree = node(0, "", [
      node(1, "Default"),
      due(2, "Biology", [node(3, "Cells", [], [1, 0, 0])]),
      node(4, "Chemistry", [node(5, "Acids")]),
      node(6, "Spanish", [], [0, 0, 7]),
    ]);
    const today = todayTiles(tree);
    expect(today.tiles.map((d) => d.name)).toEqual(["Biology", "Spanish"]);
    expect(today).toMatchObject({ moreDue: 0, nothingDue: 2, total: 4 });
  });

  it("caps the tiles at eight and counts the decks it leaves out", () => {
    const tree = node(0, "", [
      ...Array.from({ length: 11 }, (_, i) => due(10 + i, `Deck ${String(i)}`)),
      node(99, "Quiet"),
    ]);
    const today = todayTiles(tree);
    expect(today.tiles).toHaveLength(8);
    expect(today.tiles[7]?.name).toBe("Deck 7");
    expect(today).toMatchObject({ moreDue: 3, nothingDue: 1, total: 12 });
  });

  it("counts learning-only and filtered decks as due", () => {
    const filtered = { ...node(7, "Leeches", [], [0, 0, 4]), filtered: true };
    const tree = node(0, "", [node(6, "Verbs", [], [0, 2, 0]), filtered]);
    expect(todayTiles(tree).tiles.map((d) => d.deckId)).toEqual([6, 7]);
  });

  it("names a deck's subdecks in order, one level down", () => {
    const deck = node(1, "Japanese", [node(2, "Kanji", [node(3, "N5")]), node(4, "Vocab")]);
    expect(subdeckNames(deck)).toEqual(["Kanji", "Vocab"]);
    expect(subdeckNames(node(5, "Solo"))).toEqual([]);
  });
});

describe("Today's lead sentence (DESIGN_SYSTEM §5.1)", () => {
  it("says what is waiting, what is left after a session, or that all is done", () => {
    expect(leadOf({ due: 14, doneToday: 0 })).toEqual({ kind: "waiting", cards: 14 });
    expect(leadOf({ due: 8, doneToday: 6 })).toEqual({ kind: "toGo", cards: 8 });
    expect(leadOf({ due: 0, doneToday: 6 })).toEqual({ kind: "done" });
  });

  it("words the time in minutes, then hours and minutes", () => {
    expect(STRINGS.lead.cards(1, "waiting")).toBe("card is waiting.");
    expect(STRINGS.lead.cards(14, "waiting")).toBe("cards are waiting.");
    expect(STRINGS.lead.cards(1, "toGo")).toBe("card to go.");
    expect(STRINGS.lead.cards(8, "toGo")).toBe("cards to go.");
    expect(STRINGS.lead.about(null)).toBeNull();
    expect(STRINGS.lead.about(0.4)).toBe("Under a minute.");
    expect(STRINGS.lead.about(1)).toBe("About 1 minute.");
    expect(STRINGS.lead.about(3.2)).toBe("About 3 minutes.");
    // A number never wraps away from its unit (non-breaking spaces).
    expect(STRINGS.lead.about(59.6)).toBe("About 1 h.");
    expect(STRINGS.lead.about(107)).toBe("About 1 h 47 min.");
    expect(STRINGS.lead.about(912)).toBe("About 15 h 12 min.");
    expect(STRINGS.lead.done).toBe("Everything due is studied.");
  });

  it("writes counts in the locale's grouping", () => {
    expect(STRINGS.count(28_515)).toBe("28,515");
    expect(STRINGS.count(7)).toBe("7");
  });
});
