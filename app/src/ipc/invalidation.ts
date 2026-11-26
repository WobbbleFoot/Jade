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

function key(prefix: QueryKeyPrefix): string {
  return prefix.join("\u0000");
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
  return [...seen.values()];
}

/** True when `queryKey` starts with `prefix` (TanStack's partial-key matching rule). */
export function matchesPrefix(queryKey: readonly unknown[], prefix: QueryKeyPrefix): boolean {
  return prefix.every((part, i) => queryKey[i] === part);
}

/** Whether a window should handle an `op_changes` broadcast (it already handled its own). */
export function shouldApplyBroadcast(originWindow: string, currentWindow: string): boolean {
  return originWindow !== currentWindow;
}
