/**
 * FRESH-SCREENS a: the real core's `op_changes` (written by
 * app/src-tauri/src/profile/op_changes_fixture.rs, which fails when core reports anything else)
 * reach the reads each screen shows.
 */
import {
  invalidateFor,
  matchesPrefix,
  type QueryKeyPrefix,
  SCREEN_AGGREGATES,
} from "./invalidation";
import fixture from "./op-changes.fixture.json";

const READS = {
  today: SCREEN_AGGREGATES.today.key,
  decks: SCREEN_AGGREGATES.decks.key,
  deckPage: SCREEN_AGGREGATES.deckOverview.key,
  insights: ["stats", "insightsTree"],
  note: ["notes", "get"],
  card: ["render", "card"],
  browseRows: ["browser", "rows"],
  undoLabels: ["collection", "undoStatus"],
} as const satisfies Record<string, QueryKeyPrefix>;
type Read = keyof typeof READS;

const COUNTS: Read[] = ["today", "decks", "deckPage", "insights"];

/** What the user must see change after each op. */
const SHOWS: Record<string, Read[]> = {
  addNote: [...COUNTS, "browseRows"],
  answer: [...COUNTS, "browseRows"],
  undoAnswer: [...COUNTS, "browseRows"],
  flag: ["browseRows"],
  editNote: ["note", "card", "browseRows"],
  emptyCards: [...COUNTS, "browseRows"],
  deleteNote: [...COUNTS, "note", "browseRows"],
  undoDeleteNote: [...COUNTS, "note", "browseRows"],
  import: [...COUNTS, "note", "browseRows"],
  undoImport: [...COUNTS, "note", "browseRows"],
  answerLeech: [...COUNTS, "browseRows"],
};

const stale = (name: string) => {
  const entry = fixture.find((e) => e.name === name);
  if (!entry) throw new Error(`${name} is not in the fixture`);
  const prefixes = invalidateFor(entry.changes);
  return (Object.keys(READS) as Read[]).filter((read) =>
    prefixes.some((prefix) => matchesPrefix(READS[read], prefix)),
  );
};

describe("the real core's changes reach the screens", () => {
  it("covers every op in the fixture", () => {
    expect(fixture.map((e) => e.name).sort()).toEqual(Object.keys(SHOWS).sort());
  });

  it.each(Object.entries(SHOWS))("%s", (name, reads) => {
    expect(stale(name)).toEqual(expect.arrayContaining([...reads, "undoLabels"]));
  });

  it("an answer re-reads no note and re-renders no card", () => {
    expect(stale("answer")).not.toContain("note");
    expect(stale("answer")).not.toContain("card");
  });
});
