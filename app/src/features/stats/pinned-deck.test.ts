import { pinnedDeck, pinnedDeckName } from "./pinned-deck";

describe("pinned deck route parameter", () => {
  it("accepts a quoted deck search and nothing else", () => {
    expect(pinnedDeck('deck:"Spanish::Verbs"')).toBe('deck:"Spanish::Verbs"');
    expect(pinnedDeck('deck:"Say \\"hi\\""')).toBe('deck:"Say \\"hi\\""');
    expect(pinnedDeck("deck")).toBeNull();
    expect(pinnedDeck(undefined)).toBeNull();
    expect(pinnedDeck('deck:"A" prop:due<=0')).toBeNull();
    expect(pinnedDeck('deck:""')).toBeNull();
  });

  it("reads the name back with escapes undone", () => {
    expect(pinnedDeckName('deck:"Say \\"hi\\" \\\\ ok"')).toBe('Say "hi" \\ ok');
  });
});
