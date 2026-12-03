/**
 * AW-REF-b review: the deck page's Back. With history it always goes back (whichever screen or
 * overlay opened the deck: Today, Decks, the filtered-deck sheet over Browse, a sample deck from
 * onboarding over Today) and its label names that screen; with none it goes to Decks.
 */
import { deckBack } from "./screens";

describe("deckBack", () => {
  it("goes back to Today or Decks and says so", () => {
    expect(deckBack("today")).toEqual({ back: true, backTo: "today" });
    expect(deckBack("decks")).toEqual({ back: true, backTo: "decks" });
  });

  it("goes back to any other screen and just says Back", () => {
    expect(deckBack("browse")).toEqual({ back: true, backTo: "back" });
    expect(deckBack("stats")).toEqual({ back: true, backTo: "back" });
    expect(deckBack("deck")).toEqual({ back: true, backTo: "back" });
  });

  it("goes to Decks when there is nothing to go back to", () => {
    expect(deckBack(undefined)).toEqual({ back: false, backTo: "decks" });
  });
});
