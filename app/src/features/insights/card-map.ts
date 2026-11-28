/**
 * Card Map arrangement (P18.05b2, plan §8.3): which cards the map shows and in what order.
 *
 * These are pure functions over the columnar `DeckMap` core returns. They only choose and order
 * what core already computed; they compute no statistic (CLAUDE.md: no logic in React). The
 * result is a list of positions into the map's columns, so a 50,000-card deck allocates one
 * array of numbers, not 50,000 objects.
 *
 * Filters (all combine with AND; an unchecked chip filters nothing):
 *   Wrong only      cards whose last counted answer was wrong (the red tiles of "Last answer").
 *   Never answered  cards with no counted answer (right + wrong = 0).
 *   Hide inactive   drops suspended and buried cards.
 * Sorts:
 *   Added       the order the server delivered (position order).
 *   Due         `dueDay` ascending; new cards carry the largest value and so come last.
 *   Most wrong  wrong / (right + wrong) descending; never-answered cards last.
 * Every tie keeps the server order, so the result never depends on the engine's sort.
 */
import type { TileData } from "../../design/insights/TileGrid";
import type { TileInactive, TileState } from "../../design/insights/messages";
import type { DeckMap, LastResult } from "../../ipc/bindings";

export interface MapFilters {
  wrongOnly: boolean;
  neverAnswered: boolean;
  hideInactive: boolean;
}

export const NO_FILTERS: MapFilters = {
  wrongOnly: false,
  neverAnswered: false,
  hideInactive: false,
};

export type MapSort = "added" | "due" | "mostWrong";

const STATE_OF: Readonly<Record<LastResult, TileState>> = {
  right: "right",
  wrong: "wrong",
  none: "unseen",
};

/** Number of cards in the map (the columns share one length; the shortest wins if they do not). */
export function mapLength(map: DeckMap): number {
  return Math.min(
    map.cardIds.length,
    map.right.length,
    map.wrong.length,
    map.lastResult.length,
    map.state.length,
    map.dueDay.length,
  );
}

/** The wrong share of the answers, or null when there are none. */
function wrongShare(map: DeckMap, i: number): number | null {
  const right = map.right[i] ?? 0;
  const wrong = map.wrong[i] ?? 0;
  const total = right + wrong;
  return total > 0 ? wrong / total : null;
}

function keeps(map: DeckMap, i: number, filters: MapFilters): boolean {
  if (filters.wrongOnly && map.lastResult[i] !== "wrong") return false;
  if (filters.neverAnswered && (map.right[i] ?? 0) + (map.wrong[i] ?? 0) !== 0) return false;
  if (filters.hideInactive && map.state[i] !== "active") return false;
  return true;
}

/** Positions into the map's columns: the cards to show, in display order. */
export function arrangeCards(map: DeckMap, filters: MapFilters, sort: MapSort): number[] {
  const shown: number[] = [];
  const n = mapLength(map);
  for (let i = 0; i < n; i++) if (keeps(map, i, filters)) shown.push(i);
  if (sort === "due") {
    shown.sort((a, b) => (map.dueDay[a] ?? 0) - (map.dueDay[b] ?? 0) || a - b);
  } else if (sort === "mostWrong") {
    const share = new Map<number, number | null>();
    for (const i of shown) share.set(i, wrongShare(map, i));
    shown.sort((a, b) => {
      const sa = share.get(a) ?? null;
      const sb = share.get(b) ?? null;
      if (sa === null || sb === null) {
        if (sa === sb) return a - b; // both never answered
        return sa === null ? 1 : -1; // never-answered last
      }
      return sb - sa || a - b;
    });
  }
  return shown;
}

export function inactiveOf(map: DeckMap, i: number): TileInactive | null {
  const state = map.state[i];
  return state === "suspended" || state === "buried" ? state : null;
}

/** What the tile grid draws for the card at position `i`. */
export function tileAt(map: DeckMap, i: number): TileData {
  return {
    state: STATE_OF[map.lastResult[i] ?? "none"],
    right: map.right[i] ?? 0,
    wrong: map.wrong[i] ?? 0,
    inactive: inactiveOf(map, i),
  };
}

/** Card ids in display order (built on demand: opening a card, not on every render). */
export function orderedCardIds(map: DeckMap, order: readonly number[]): number[] {
  return order.map((i) => map.cardIds[i] ?? 0);
}
