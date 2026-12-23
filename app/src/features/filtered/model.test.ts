import { describe, expect, it } from "vitest";
import type { FilteredDeck } from "../../ipc/bindings";
import { expectLinear } from "../../test/linear";
import {
  amountRange,
  buildsDeck,
  emptyTerm,
  minutesToSecs,
  requestOf,
  secsToMinutes,
  suggest,
  validate,
  withSecondFilter,
} from "./model";

const cfg = (): FilteredDeck => ({
  reschedule: true,
  searchTerms: [{ search: "is:due", limit: 100, order: "random" }],
  previewAgainSecs: 60,
  previewHardSecs: 600,
  previewGoodSecs: 0,
});

describe("filtered model", () => {
  it("adds and drops the second filter", () => {
    const two = withSecondFilter(cfg(), true);
    expect(two.searchTerms).toHaveLength(2);
    expect(two.searchTerms[1]).toEqual(emptyTerm());
    expect(withSecondFilter(two, false).searchTerms).toHaveLength(1);
  });

  it("validates name, search and limit for both terms", () => {
    expect(validate("Cram", cfg())).toEqual([]);
    expect(validate(" ", cfg())).toEqual(["name"]);
    const bad = withSecondFilter(cfg(), true);
    bad.searchTerms[0] = { search: "", limit: 0, order: "due" };
    expect(validate("x", bad)).toEqual(["search", "limit", "search2"]);
  });

  it("converts preview delays", () => {
    expect(secsToMinutes(90)).toBe(1.5);
    expect(minutesToSecs(1.5)).toBe(90);
  });

  it("suggests tags after tag: and keywords otherwise", () => {
    const tags = ["verbs", "nouns", "my tag"];
    expect(suggest("is:due tag:ve", tags)).toEqual(["is:due tag:verbs"]);
    expect(suggest("tag:my", tags)).toEqual(['tag:"my tag"']);
    expect(suggest("is:d", tags)).toEqual(["is:due"]);
    expect(suggest("", tags)).toEqual([]);
    expect(suggest("tag:verbs", tags)).toEqual([]);
  });

  it("suggests nothing after a space, however long the search is, in linear time (DESC-CAP)", () => {
    expect(suggest("is:d ", [])).toEqual([]);
    expectLinear(
      (n) => `${"a".repeat(n)} `,
      (text) => suggest(text, []),
      12_000,
    );
  });

  it("builds the request for every kind", () => {
    const base = { amount: 5, cramKind: "due", include: ["a"], exclude: [] } as const;
    expect(requestOf({ ...base, kind: "newLimit" })).toEqual({ newLimitDelta: 5 });
    expect(requestOf({ ...base, kind: "reviewLimit" })).toEqual({ reviewLimitDelta: 5 });
    expect(requestOf({ ...base, kind: "forgot" })).toEqual({ forgotDays: 5 });
    expect(requestOf({ ...base, kind: "ahead" })).toEqual({ reviewAheadDays: 5 });
    expect(requestOf({ ...base, kind: "preview" })).toEqual({ previewDays: 5 });
    expect(requestOf({ ...base, kind: "cram" })).toEqual({
      cram: { kind: "due", cardLimit: 5, tagsToInclude: ["a"], tagsToExclude: [] },
    });
  });

  it("knows which kinds build a deck and their ranges", () => {
    expect(buildsDeck("newLimit")).toBe(false);
    expect(buildsDeck("cram")).toBe(true);
    expect(amountRange("newLimit").min).toBeLessThan(0);
    expect(amountRange("forgot").min).toBe(1);
  });
});
