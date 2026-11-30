import { cardSearch } from "./search";

describe("cardSearch", () => {
  it("is the core's cid: search for one card", () => {
    expect(cardSearch(1_790_000_001_001)).toBe("cid:1790000001001");
    expect(cardSearch(7)).toBe("cid:7");
  });
});
