import { describe, expect, it } from "vitest";
import type { OpChanges } from "./bindings";
import { invalidateFor, matchesPrefix, shouldApplyBroadcast } from "./invalidation";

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

describe("matchesPrefix", () => {
  it("matches partial keys like TanStack Query", () => {
    expect(matchesPrefix(["decks", "tree"], ["decks"])).toBe(true);
    expect(matchesPrefix(["browser", "rows", 1], ["browser", "rows"])).toBe(true);
    expect(matchesPrefix(["browser", "columns"], ["browser", "rows"])).toBe(false);
  });
});

describe("shouldApplyBroadcast", () => {
  it("skips the window's own echo", () => {
    expect(shouldApplyBroadcast("main", "main")).toBe(false);
    expect(shouldApplyBroadcast("browse", "main")).toBe(true);
  });
});
