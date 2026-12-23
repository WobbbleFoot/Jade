import { describe, expect, it } from "vitest";
import type { OpChanges } from "./bindings";
import { broadcastFrom, invalidateFor, matchesPrefix, SCREEN_AGGREGATES } from "./invalidation";

const none: OpChanges = {
  cards: false,
  notes: false,
  decks: false,
  tags: false,
  notetypes: false,
  config: false,
  deckConfig: false,
  studyQueues: false,
  browserTable: false,
  noteText: false,
  mtime: false,
};

const has = (changes: Partial<OpChanges>, ...prefix: string[]) =>
  invalidateFor({ ...none, ...changes }).some((p) => p.join("/") === prefix.join("/"));

describe("invalidateFor", () => {
  it("returns nothing for a no-op", () => {
    expect(invalidateFor(none)).toEqual([]);
  });

  it("answering a card refreshes study counts, browser and stats", () => {
    const c = { cards: true, studyQueues: true, mtime: true };
    expect(has(c, "study")).toBe(true);
    expect(has(c, "browser")).toBe(true);
    expect(has(c, "stats")).toBe(true);
    expect(has(c, "collection", "undoStatus")).toBe(true);
    expect(has(c, "notetypes")).toBe(false);
  });

  it("renaming a deck refreshes deck lists and study tree but not tags", () => {
    expect(has({ decks: true }, "decks")).toBe(true);
    expect(has({ decks: true }, "study")).toBe(true);
    expect(has({ decks: true }, "tags")).toBe(false);
  });

  it("editing a note type re-renders cards", () => {
    expect(has({ notetypes: true }, "render")).toBe(true);
  });

  it("deduplicates prefixes shared by several flags", () => {
    const all = Object.fromEntries(Object.keys(none).map((k) => [k, true])) as OpChanges;
    const keys = invalidateFor(all).map((p) => p.join("/"));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every flag invalidates at least one prefix", () => {
    for (const flag of Object.keys(none) as (keyof OpChanges)[]) {
      expect(invalidateFor({ ...none, [flag]: true }).length, flag).toBeGreaterThan(0);
    }
  });
});

describe("invalidateFor: screen aggregates (SCREEN-DATA-WARM r2)", () => {
  const today = [...SCREEN_AGGREGATES.today.key, 0];
  const decks = [...SCREEN_AGGREGATES.decks.key, 0];
  const overview = [...SCREEN_AGGREGATES.deckOverview.key, 7, 0];
  const reaches = (changes: Partial<OpChanges>, queryKey: readonly unknown[]) =>
    invalidateFor({ ...none, ...changes }).some((p) => matchesPrefix(queryKey, p));

  it("a settings change reaches Today and a deck's overview, not the Decks list", () => {
    expect(reaches({ config: true }, today)).toBe(true);
    expect(reaches({ config: true }, overview)).toBe(true);
    expect(reaches({ config: true }, decks)).toBe(false);
  });

  it("deck and card changes reach all three screens", () => {
    for (const flag of ["decks", "cards", "studyQueues", "deckConfig"] as const) {
      expect(reaches({ [flag]: true }, today), flag).toBe(true);
      expect(reaches({ [flag]: true }, decks), flag).toBe(true);
      expect(reaches({ [flag]: true }, overview), flag).toBe(true);
    }
  });

  it("a change none of them read reaches none of them", () => {
    for (const flag of ["tags", "notes", "noteText", "browserTable", "mtime"] as const) {
      expect(reaches({ [flag]: true }, today), flag).toBe(false);
      expect(reaches({ [flag]: true }, decks), flag).toBe(false);
      expect(reaches({ [flag]: true }, overview), flag).toBe(false);
    }
  });

  it("adds an aggregate key only when no study prefix already covers it", () => {
    const prefixes = invalidateFor({ ...none, cards: true }).map((p) => p.join("/"));
    expect(prefixes).not.toContain(SCREEN_AGGREGATES.today.key.join("/"));
    expect(invalidateFor({ ...none, config: true }).map((p) => p.join("/"))).toContain(
      SCREEN_AGGREGATES.today.key.join("/"),
    );
  });

  it("every change that makes a deck read stale also makes the study tree stale", () => {
    // Why a screen that reads ["decks", ...] need not list it: ["study"] already covers the screen.
    for (const flag of Object.keys(none) as (keyof OpChanges)[]) {
      const stale = invalidateFor({ ...none, [flag]: true });
      if (stale.some((p) => p[0] === "decks"))
        expect(
          stale.some((p) => p.join("/") === "study"),
          flag,
        ).toBe(true);
    }
  });
});

describe("matchesPrefix", () => {
  it("matches partial keys like TanStack Query", () => {
    expect(matchesPrefix(["decks", "tree"], ["decks"])).toBe(true);
    expect(matchesPrefix(["browser", "rows", 1], ["browser", "rows"])).toBe(true);
    expect(matchesPrefix(["browser", "columns"], ["browser", "rows"])).toBe(false);
  });
});

describe("broadcastFrom", () => {
  it("applies the window's own broadcasts and another window's, each its own way", () => {
    expect(broadcastFrom("main", "main")).toBe("own");
    expect(broadcastFrom("browse", "main")).toBe("other");
  });
});
