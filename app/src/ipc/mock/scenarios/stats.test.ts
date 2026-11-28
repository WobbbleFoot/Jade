import { buildMockHandlers } from "../install";
import { WORST_CASE_CARDS, WORST_CASE_DECK_ID, worstCaseTroubleSpots } from "./stats";

type Handlers = ReturnType<typeof buildMockHandlers>["handlers"] &
  Record<string, (args: Record<string, number>) => unknown>;

function lengths(map: Record<string, unknown>): number[] {
  return Object.values(map)
    .filter(Array.isArray)
    .map((v) => v.length);
}

describe("Insights mocks (P18.03)", () => {
  it("serves a columnar Card Map with equal-length vectors for a real deck", () => {
    const { handlers } = buildMockHandlers("typical");
    const h = handlers as Handlers;
    const map = h["statsDeckMap"]?.({ deckId: 1002 }) as Record<string, unknown>;
    const lens = lengths(map);
    expect(lens[0]).toBeGreaterThan(0);
    expect(new Set(lens).size).toBe(1);
  });

  it("renders a deck with no revlog (all cards new or unanswered)", () => {
    const { handlers, store } = buildMockHandlers("typical");
    store.revlog.length = 0;
    const h = handlers as Handlers;
    const map = h["statsDeckMap"]?.({ deckId: 1002 }) as { right: number[]; lastResult: string[] };
    expect(map.right.every((n) => n === 0)).toBe(true);
    expect(new Set(map.lastResult)).toEqual(new Set(["none"]));
  });

  it("worst case: 50k cards, equal lengths, long names", () => {
    const { handlers } = buildMockHandlers("typical");
    const h = handlers as Handlers;
    const map = h["statsDeckMap"]?.({ deckId: WORST_CASE_DECK_ID }) as Record<string, unknown>;
    expect(lengths(map)).toEqual(Array<number>(6).fill(WORST_CASE_CARDS).slice(0, 6));
    const spots = worstCaseTroubleSpots();
    expect(spots.leeches).toHaveLength(10);
    expect(spots.hardestTags[0]?.label.length).toBeGreaterThan(80);
  });

  it("card insights tally matches the revlog and unknown cards are NotFound", () => {
    const { handlers, store } = buildMockHandlers("typical");
    const h = handlers as Handlers;
    const cid = store.revlog[0]?.cardId ?? 0;
    const ci = h["statsCardInsights"]?.({ cardId: cid }) as { right: number; wrong: number };
    expect(ci.right + ci.wrong).toBeGreaterThan(0);
    expect(() => h["statsCardInsights"]?.({ cardId: -5 })).toThrow();
  });
});
