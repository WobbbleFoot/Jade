import { describe, expect, it } from "vitest";
import { parseDeepLink } from "./deeplinks";

describe("parseDeepLink", () => {
  it("parses import links into a local path", () => {
    expect(parseDeepLink("athena://import?file=/home/me/My%20Deck%20%281%29.APKG")).toEqual({
      kind: "import",
      file: "/home/me/My Deck (1).APKG",
    });
    expect(parseDeepLink("athena://import?file=C%3A%5CUsers%5Cme%5Cd.apkg")).toEqual({
      kind: "import",
      file: "C:\\Users\\me\\d.apkg",
    });
  });

  it("parses study links into a deck name", () => {
    expect(parseDeepLink("athena://study/Japanese%3A%3AVocab")).toEqual({
      kind: "study",
      deck: "Japanese::Vocab",
    });
  });

  it("rejects everything else", () => {
    for (const bad of [
      "athena://import?url=https://x/y.apkg",
      "athena://import?file=",
      "athena://study/",
      "athena://study/%E0%A4%A",
      "athena://settings",
      "https://example.com",
    ]) {
      expect(parseDeepLink(bad), bad).toBeNull();
    }
  });
});
