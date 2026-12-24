/**
 * Pure helpers for the Today screen (P11.01). No scheduling here: every count comes from the
 * backend's `study_deck_tree` (P05.05); this module only reshapes it for display.
 */
import type {
  DeckId,
  DeckTreeNodeWithCounts,
  GraphsData,
  ReviewDay,
  TodayStats,
} from "../../ipc/bindings";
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

/** Cards due in a deck today (new, learning and to review, as core counts them). */
export function dueCount(node: DeckTreeNodeWithCounts): number {
  return node.newCount + node.learnCount + node.reviewCount;
}

/** At most this many deck tiles on Today (owner, 2026-11-30: "Due decks, max eight"). */
export const TODAY_TILE_MAX = 8;

export interface TodayTiles {
  /** Top-level decks with cards due, in core's order (by name), at most `max`. */
  tiles: DeckTreeNodeWithCounts[];
  /** Top-level decks with cards due that did not fit. */
  moreDue: number;
  /** Top-level decks with nothing due today. */
  nothingDue: number;
  /** Top-level decks, the number the Decks link and the Decks page's lead count (DECK-COUNT-TOPLEVEL). */
  topLevel: number;
}

/** Today's tiles and what the line under them says is not shown (DESIGN_SYSTEM §5.1). */
export function todayTiles(root: DeckTreeNodeWithCounts, max = TODAY_TILE_MAX): TodayTiles {
  const due = root.children.filter((d) => dueCount(d) > 0);
  return {
    tiles: due.slice(0, max),
    moreDue: Math.max(0, due.length - max),
    nothingDue: root.children.length - due.length,
    topLevel: root.children.length,
  };
}

/** More than fits on the tile's one line; a deck can have thousands of subdecks with long names. */
const SUBDECK_NAMES = 20;
const SUBDECK_CHARS = 300;

/** The names of a deck's direct subdecks, for the tile's one-line list; "…" for those left out. */
export function subdeckNames(node: DeckTreeNodeWithCounts): string[] {
  const names: string[] = [];
  let room = SUBDECK_CHARS;
  for (const { name } of node.children) {
    if (names.length === SUBDECK_NAMES || room <= 0) return [...names, "…"];
    names.push(name.length > room ? `${Array.from(name).slice(0, room).join("")}…` : name);
    room -= name.length;
  }
  return names;
}

export type Lead = { kind: "waiting" | "toGo"; cards: number } | { kind: "done" | "none" };

/**
 * The hero's sentence: what is waiting, what is left once something was studied today, that
 * everything due is studied, or (nothing was due and nothing studied) that nothing is due.
 * `doneToday` is `null` when today's stats could not be read: then it never claims that
 * nothing was due.
 */
export function leadOf({ due, doneToday }: { due: number; doneToday: number | null }): Lead {
  if (due === 0) return { kind: doneToday === 0 ? "none" : "done" };
  return { kind: doneToday !== null && doneToday > 0 ? "toGo" : "waiting", cards: due };
}

/**
 * The hero ring: today's answers (`done`, shown as "25 studied"; owner, 2026-12-02) and how full
 * the ring is. Core counts answers, repeats included, while what is left is counted in cards, so
 * `max` (answers + cards still due, at least 1) only sets the fill and is never shown as a total.
 */
export function dailyProgress(
  today: TodayStats | null,
  summary: Summary,
): { done: number; max: number } {
  const done = today?.answerCount ?? 0;
  const remaining = summary.newCount + summary.learnCount + summary.reviewCount;
  return { done, max: Math.max(1, done + remaining) };
}

/** What Today reads and keeps (SCREEN-DATA-WARM): `loadToday` in `warm.ts`. */
export interface TodayData {
  tree: DeckTreeNodeWithCounts;
  /** Null when the stats could not be read. */
  graphs: GraphsData | null;
  /** Consecutive study days; 0 hides the line (core's contract). */
  streak: number;
}

/** Today's ring from its data; none when the stats are unknown (Today then shows no ring). */
export function todayRing(data: TodayData): { done: number; max: number } | null {
  return data.graphs ? dailyProgress(data.graphs.today, summarize(data.tree)) : null;
}

/** Review history → heatmap cells (total answers per day offset). */
export function heatmapDays(reviews: readonly ReviewDay[]): { day: number; count: number }[] {
  return reviews.map((r) => ({
    day: r.day,
    count: r.learn + r.relearn + r.young + r.mature + r.filtered,
  }));
}

/**
 * A brand-new collection: no decks, or only an untouched Default deck (no subdecks, no cards).
 * A Default deck holding cards with nothing due today is not empty (core's `totalCards`): it
 * stays reachable on Today and Decks (AW-REF-a-fix review).
 */
export function isEmptyCollection(root: DeckTreeNodeWithCounts): boolean {
  if (root.children.length === 0) return true;
  if (root.children.length > 1) return false;
  const only = root.children[0];
  return (
    only?.deckId === DEFAULT_DECK_ID &&
    only.children.length === 0 &&
    only.totalCards === 0 &&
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

/**
 * Replaces a deck's own name in its full name (an inline rename keeps the deck where it is).
 * `ownName` is the tree node's name: past core's nesting limit it has more than the last level.
 */
export function renamedFullName(
  fullName: string,
  newName: string,
  ownName: string = leafName(fullName),
): string {
  return fullName.slice(0, fullName.length - ownName.length) + newName;
}

/** Every deck id currently collapsed (the tree's `expanded` is the complement). */
export function expandedIds(index: ReadonlyMap<DeckId, DeckIndexEntry>): string[] {
  const out: string[] = [];
  for (const [id, entry] of index) {
    if (!entry.node.collapsed && entry.node.children.length > 0) out.push(String(id));
  }
  return out;
}
