import type { CongratsInfo, DeckTreeNodeWithCounts } from "../../ipc/bindings";
import { comingUp, completionView, deckSearch, findDeck, remaining, waitOf } from "./model";

const node = (
  deckId: number,
  name: string,
  children: DeckTreeNodeWithCounts[] = [],
): DeckTreeNodeWithCounts => ({
  deckId,
  name,
  level: 1,
  collapsed: false,
  filtered: false,
  newCount: 0,
  learnCount: 0,
  reviewCount: 0,
  estimatedSecs: null,
  totalCards: 0,
  children,
});
const root = node(0, "", [node(2, "Bio", [node(3, "Cells")])]);

describe("deck overview model", () => {
  it("finds a nested deck with its full name", () => {
    expect(findDeck(root, 3)?.fullName).toBe("Bio::Cells");
    expect(findDeck(root, 99)).toBeNull();
  });

  it("escapes quotes in the stats search", () => {
    expect(deckSearch('A "b"::C')).toBe('deck:"A \\"b\\"::C"');
  });

  it("densifies the 7-day forecast", () => {
    const due = [
      { day: 1, count: 4 },
      { day: 6, count: 2 },
      { day: 9, count: 9 },
    ];
    expect(comingUp(due)).toEqual([0, 4, 0, 0, 0, 0, 2]);
  });

  it("counts overdue cards under today", () => {
    const due = [
      { day: -3, count: 5 },
      { day: -1, count: 2 },
      { day: 0, count: 1 },
      { day: 1, count: 4 },
    ];
    expect(comingUp(due)).toEqual([8, 4, 0, 0, 0, 0, 0]);
  });

  it("picks the coarsest unit for a wait", () => {
    expect(waitOf(20)).toEqual({ unit: "seconds", value: 20 });
    expect(waitOf(61)).toEqual({ unit: "minutes", value: 2 });
    expect(waitOf(5400)).toEqual({ unit: "hours", value: 1.5 });
  });

  it("counts down without going negative", () => {
    expect(remaining(10, 3500)).toBe(7);
    expect(remaining(2, 9000)).toBe(0);
  });

  it("maps core's congrats info without adding rules", () => {
    const info: CongratsInfo = {
      learnRemaining: 3,
      secsUntilNextLearn: 120,
      reviewRemaining: true,
      newRemaining: false,
      haveSchedBuried: false,
      haveUserBuried: true,
      isFilteredDeck: false,
      nextDayAt: 1000,
      nextDayWhen: "tomorrow",
    };
    expect(completionView(info)).toEqual({
      learningWait: { cards: 3, secs: 120 },
      reviewsLimited: true,
      newLimited: false,
      buried: true,
      filtered: false,
      nextDayAt: 1000,
      nextDayWhen: "tomorrow",
    });
    expect(completionView({ ...info, learnRemaining: 0 }).learningWait).toBeNull();
  });
});
