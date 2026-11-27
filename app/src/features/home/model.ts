/**
 * Pure helpers for the Today screen (P11.01). No scheduling here: every count comes from the
 * backend's `study_deck_tree` (P05.05); this module only reshapes it for display.
 */
import type { DeckId, DeckTreeNodeWithCounts, ReviewDay, TodayStats } from "../../ipc/bindings";
import type { TreeMove } from "../../design/primitives/Sidebar";

export type TimeOfDay = "morning" | "afternoon" | "evening";

/** The greeting's part of the day: 05–11 morning, 12–17 afternoon, otherwise evening. */
export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}

/** The id of the built-in Default deck (it can't be deleted). */
export const DEFAULT_DECK_ID = 1;

export interface DeckIndexEntry {
  node: DeckTreeNodeWithCounts;
  /** Full "A::B::C" name. */
  fullName: string;
  parentId: DeckId | null;
}

/** Every deck under the (virtual) root, by id, with its full name and parent. */
export function indexDecks(root: DeckTreeNodeWithCounts): Map<DeckId, DeckIndexEntry> {
  const out = new Map<DeckId, DeckIndexEntry>();
  const walk = (
    list: readonly DeckTreeNodeWithCounts[],
    prefix: string,
    parentId: DeckId | null,
  ) => {
    for (const node of list) {
      const fullName = prefix ? `${prefix}::${node.name}` : node.name;
      out.set(node.deckId, { node, fullName, parentId });
      walk(node.children, fullName, node.deckId);
    }
  };
  walk(root.children, "", null);
  return out;
}

export interface Summary {
  newCount: number;
  learnCount: number;
  reviewCount: number;
  estimatedMinutes: number;
  /** Nothing left to study today. */
  done: boolean;
}

/**
 * Core's estimate in minutes, or null when it has none (A-P05.05: no answers in the last
 * 30 days). The contract field is a plain number today, so 0 means "no estimate"; a fractional
 * value below 1 is "under a minute" (CCR in the P11.01 report: make it `number | null`).
 */
export function estimateOf(minutes: number | null | undefined): number | null {
  return minutes === null || minutes === undefined || minutes <= 0 ? null : minutes;
}

/** Today's totals as the backend reports them on the root node. */
export function summarize(root: DeckTreeNodeWithCounts): Summary {
  const { newCount, learnCount, reviewCount, estimatedSecs } = root;
  const estimatedMinutes = estimatedSecs === null ? 0 : estimatedSecs / 60;
  return {
    newCount,
    learnCount,
    reviewCount,
    estimatedMinutes,
    done: newCount + learnCount + reviewCount === 0,
  };
}

/** Reviews done today vs. done + still due (the ring's max is at least 1). */
export function dailyProgress(
  today: TodayStats | null,
  summary: Summary,
): { done: number; total: number } {
  const done = today?.answerCount ?? 0;
  const remaining = summary.newCount + summary.learnCount + summary.reviewCount;
  return { done, total: Math.max(1, done + remaining) };
}

/** Review history → heatmap cells (total answers per day offset). */
export function heatmapDays(reviews: readonly ReviewDay[]): { day: number; count: number }[] {
  return reviews.map((r) => ({
    day: r.day,
    count: r.learn + r.relearn + r.young + r.mature + r.filtered,
  }));
}

/**
 * A brand-new collection: no decks, or only an untouched Default deck (no subdecks, nothing due).
 * A Default deck holding cards that aren't due yet also matches; the backend will expose a card
 * count to tell them apart (OPEN_QUESTIONS candidate in the P11.01 report).
 */
export function isEmptyCollection(root: DeckTreeNodeWithCounts): boolean {
  if (root.children.length === 0) return true;
  if (root.children.length > 1) return false;
  const only = root.children[0];
  return (
    only?.deckId === DEFAULT_DECK_ID &&
    only.children.length === 0 &&
    only.newCount + only.learnCount + only.reviewCount === 0
  );
}

/**
 * The new parent for a drag & drop move. The backend keeps decks sorted by name, so dropping
 * before/after a row means "beside it" (same parent); `null` is the top level. Returns
 * `undefined` when the parent wouldn't change (nothing to do).
 */
export function parentForMove(
  move: TreeMove,
  index: ReadonlyMap<DeckId, DeckIndexEntry>,
): DeckId | null | undefined {
  const id = Number(move.id);
  const target = Number(move.targetId);
  const current = index.get(id)?.parentId ?? null;
  const next = move.position === "inside" ? target : (index.get(target)?.parentId ?? null);
  return next === current ? undefined : next;
}

/** The leaf name of a full deck name. */
export function leafName(fullName: string): string {
  return fullName.split("::").at(-1) ?? fullName;
}

/** Replaces the leaf of a full name (an inline rename keeps the deck where it is). */
export function renamedFullName(fullName: string, newLeaf: string): string {
  const parts = fullName.split("::");
  parts[parts.length - 1] = newLeaf;
  return parts.join("::");
}

/** Every deck id currently collapsed (the tree's `expanded` is the complement). */
export function expandedIds(index: ReadonlyMap<DeckId, DeckIndexEntry>): string[] {
  const out: string[] = [];
  for (const [id, entry] of index) {
    if (!entry.node.collapsed && entry.node.children.length > 0) out.push(String(id));
  }
  return out;
}
