import { describe, expect, it } from "vitest";
import { parseDeepLink } from "./deeplinks";

describe("parseDeepLink", () => {
  it("parses import links into a local path", () => {
    expect(parseDeepLink("jade://import?file=/home/me/My%20Deck%20%281%29.APKG")).toEqual({
      kind: "import",
      file: "/home/me/My Deck (1).APKG",
    });
    expect(parseDeepLink("jade://import?file=C%3A%5CUsers%5Cme%5Cd.apkg")).toEqual({
      kind: "import",
      file: "C:\\Users\\me\\d.apkg",
    });
  });

  it("decodes the name the shell encoded (HARD_NAME in shell/open.rs)", () => {
    const encoded = "%E6%97%A5%E6%9C%AC%E8%AA%9E%20100%25%20%231%20%26%20%C3%BCber%2B.csv";
    expect(parseDeepLink(`jade://import?file=C%3A%5CMy%20Files%5C${encoded}`)).toEqual({
      kind: "import",
      file: "C:\\My Files\\日本語 100% #1 & über+.csv",
    });
  });

  it("parses study links into a deck name", () => {
    expect(parseDeepLink("jade://study/Japanese%3A%3AVocab")).toEqual({
      kind: "study",
      deck: "Japanese::Vocab",
    });
  });

  it("rejects everything else", () => {
    for (const bad of [
      "jade://import?url=https://x/y.apkg",
      "jade://import?file=",
      "jade://study/",
      "jade://study/%E0%A4%A",
      "jade://settings",
      "https://example.com",
    ]) {
      expect(parseDeepLink(bad), bad).toBeNull();
    }
  });
});
