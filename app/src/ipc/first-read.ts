/**
 * The decks, asked for as soon as the script runs (PERF-START): React takes about 100 ms to draw
 * the frame before the first screen could ask itself. Today takes the answer once, for its first
 * read; every later read asks again.
 */
import { commands } from "./bindings";
import { collectionEpoch } from "./collection-epoch";

/** Older than this, the answer is not used: something may have changed since. */
export const FRESH_MS = 2000;

function ask() {
  const tree = commands.studyDeckTree();
  const streak = commands.statsStudyStreak();
  // Whoever takes them handles a failure; if nobody does, it is not an error of its own.
  tree.catch(() => undefined);
  streak.catch(() => undefined);
  return { tree, streak, at: performance.now(), epoch: collectionEpoch() };
}

let first: ReturnType<typeof ask> | null = null;

export function readDecksAhead(): void {
  first = ask();
}

/** The answer on its way, for the first caller, if it is fresh and of the collection that is open. */
export function takeDecksAhead(): Pick<ReturnType<typeof ask>, "tree" | "streak"> | null {
  const taken = first;
  first = null;
  if (taken?.epoch !== collectionEpoch()) return null;
  return performance.now() - taken.at < FRESH_MS ? taken : null;
}
