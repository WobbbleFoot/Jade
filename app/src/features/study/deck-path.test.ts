// The reviewer bar's deck path (DESIGN_SYSTEM §5.3 "Bar"): the last two parts, never the raw "::".
import { deckPath, fullDeckPath } from "./deck-path";
import { STUDY_STRINGS } from "./strings";

describe("deckPath", () => {
  it.each([
    ["Spanish", "Spanish"],
    ["Spanish::Vocabulary", "Spanish › Vocabulary"],
    ["Languages::Spanish::Vocabulary", "Spanish › Vocabulary"],
    ["A::B::C::D", "C › D"],
    ["", ""],
    [STUDY_STRINGS.allDecks, "All decks"],
  ])("%j → %j", (name, shown) => {
    expect(deckPath(name)).toBe(shown);
  });

  it.each([
    ["Spanish", "Spanish"],
    ["Languages::Spanish::Vocabulary", "Languages › Spanish › Vocabulary"],
    ["", ""],
    [STUDY_STRINGS.allDecks, "All decks"],
  ])("the whole path of %j is %j", (name, full) => {
    expect(fullDeckPath(name)).toBe(full);
  });
});
