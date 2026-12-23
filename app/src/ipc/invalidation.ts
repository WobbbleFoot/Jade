// Single map from an op's `OpChanges` to the query-key prefixes it makes stale (P09.02,
// ARCHITECTURE §5). Query keys start with the command namespace, e.g. ["decks", "tree"],
// ["study", "counts", deckId]. Library-agnostic so the TanStack Query hooks (queries.ts) and
// the `op_changes` listener share it.
import type { OpChanges } from "./bindings";

/** First element of every read query key: the command namespace in bindings.ts. */
export type QueryNamespace =
  | "collection"
  | "decks"
  | "deckConfig"
  | "config"
  | "tags"
  | "notes"
  | "notetypes"
  | "render"
  | "scheduler"
  | "study"
  | "search"
  | "browser"
  | "stats"
  | "media"
  | "app"
  | "profiles"
  | "import"
  | "export"
  | "sync"
  | "maintenance";

export type QueryKeyPrefix = readonly [QueryNamespace, ...string[]];

const MAP: Record<keyof OpChanges, readonly QueryKeyPrefix[]> = {
  cards: [["browser"], ["search"], ["stats"], ["study"], ["scheduler"], ["notes", "cardIds"]],
  notes: [["notes"], ["browser"], ["search"], ["render"]],
  decks: [["decks"], ["study"], ["browser", "sidebar"]],
  tags: [["tags"], ["browser", "sidebar"]],
  notetypes: [["notetypes"], ["render"], ["notes"], ["browser"]],
  config: [["config"]],
  deckConfig: [["deckConfig"], ["decks", "config"], ["study"]],
  studyQueues: [["study"], ["scheduler"]],
  browserTable: [
    ["browser", "rows"],
    ["browser", "search"],
  ],
  noteText: [["render"], ["notes"]],
  // Every real mutation sets mtime; only the undo/redo labels depend on it alone.
  mtime: [["collection", "undoStatus"]],
};

/**
 * Screen aggregates, the second kind of query key (SCREEN-DATA-WARM, `features/home/warm.ts`):
 * one key holds a whole screen's answer, read from several namespaces. It sits under the
 * namespace of its main read (`["study", "deckTree", <screen>, ...]`), so that namespace's
 * invalidations reach it; `alsoReads` lists the other namespaces it reads, whose invalidations
 * must reach it too.
 */
export const SCREEN_AGGREGATES = {
  /** Today: the deck tree, plus today's stats graphs (with the rollover hour) and the streak. */
  today: { key: ["study", "deckTree", "home:today"], alsoReads: [["stats"], ["config"]] },
  /** Decks: the deck tree only. */
  decks: { key: ["study", "deckTree", "home:decks"], alsoReads: [] },
  /**
   * A deck's overview: the tree, the deck, its forecast (stats, rollover hour), congrats info.
   * The deck read needs no entry: every change that makes a `["decks", ...]` read stale also
   * names `["study"]` (decks, deckConfig), which covers this key.
   */
  deckOverview: {
    key: ["study", "deckTree", "deck:overview"],
    alsoReads: [["stats"], ["config"]],
  },
} as const satisfies Record<string, { key: QueryKeyPrefix; alsoReads: readonly QueryKeyPrefix[] }>;

function key(prefix: QueryKeyPrefix): string {
  return prefix.join("\u0000");
}

/** One prefix covers the other (either is a prefix of the other). */
function overlaps(a: QueryKeyPrefix, b: QueryKeyPrefix): boolean {
  return matchesPrefix(a, b) || matchesPrefix(b, a);
}

/**
 * The query-key prefixes to invalidate for `changes`, de-duplicated, in stable order.
 * An empty result means nothing to refetch (a no-op).
 */
export function invalidateFor(changes: OpChanges): QueryKeyPrefix[] {
  const seen = new Map<string, QueryKeyPrefix>();
  for (const flag of Object.keys(MAP) as (keyof OpChanges)[]) {
    if (!changes[flag]) continue;
    for (const prefix of MAP[flag]) seen.set(key(prefix), prefix);
  }
  const stale = [...seen.values()];
  // A screen aggregate is stale when anything it reads is, unless a prefix already covers it.
  for (const { key: aggregate, alsoReads } of Object.values(SCREEN_AGGREGATES)) {
    if (stale.some((p) => matchesPrefix(aggregate, p))) continue;
    if (alsoReads.some((r) => stale.some((p) => overlaps(p, r))))
      seen.set(key(aggregate), aggregate);
  }
  return [...seen.values()];
}

/** True when `queryKey` starts with `prefix` (TanStack's partial-key matching rule). */
export function matchesPrefix(queryKey: readonly unknown[], prefix: QueryKeyPrefix): boolean {
  return prefix.every((part, i) => queryKey[i] === part);
}

/**
 * How a window handles an `op_changes` broadcast. Both kinds are applied (FRESH-SCREENS a): one of
 * its own reaches the screens that didn't make the change, which nobody else would tell.
 */
export function broadcastFrom(originWindow: string, currentWindow: string): "own" | "other" {
  return originWindow === currentWindow ? "own" : "other";
}
