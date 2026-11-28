/**
 * The command palette's data (DESIGN_SYSTEM §4, §5.11): items, ordering into groups, and the
 * recents list. Pure apart from the storage passed in.
 */
import { fuzzyMatch } from "./fuzzy";

export type PaletteGroupId = "recent" | "navigation" | "actions";

export interface PaletteItem {
  /** Stable id (recents are stored by id): `action:<MenuAction>` or `go:<screen>`. */
  readonly id: string;
  readonly title: string;
  readonly group: Exclude<PaletteGroupId, "recent">;
  /** "Mod+Shift+K" grammar; rendered with the platform's glyphs. */
  readonly shortcut?: string | undefined;
  /** Extra search words (synonyms), never shown. */
  readonly keywords?: readonly string[] | undefined;
  readonly run: () => void;
}

export interface RankedItem {
  readonly item: PaletteItem;
  /** Matched positions in the title. */
  readonly indices: readonly number[];
}

export interface PaletteSection {
  readonly group: PaletteGroupId;
  readonly items: readonly RankedItem[];
}

/** Keyword hits rank below title hits. */
const KEYWORD_PENALTY = 50;
export const MAX_RECENTS = 5;

function score(item: PaletteItem, query: string): RankedItem & { score: number } {
  const title = fuzzyMatch(query, item.title);
  let best: number | null = null;
  for (const keyword of item.keywords ?? []) {
    const match = fuzzyMatch(query, keyword);
    if (match && (best === null || match.score > best)) best = match.score;
  }
  const byKeyword = best === null ? Number.NaN : best - KEYWORD_PENALTY;
  // A weak title match must not hide a strong keyword match: in a translated (or pseudo) locale
  // the title can match the typed English word only loosely, while the item's own keyword matches
  // it exactly. Take the better of the two; the title's indices still drive the highlight.
  if (title) {
    const score = Number.isNaN(byKeyword) ? title.score : Math.max(title.score, byKeyword);
    return { item, indices: title.indices, score };
  }
  return { item, indices: [], score: byKeyword };
}

/**
 * Groups and ranks `items` for `query`: Recent (most recent first; by score when searching),
 * then Go To, then Actions, each sorted by score with table order breaking ties. Empty groups
 * are dropped. Recent items aren't repeated in their own group.
 */
export function rankPalette(
  items: readonly PaletteItem[],
  query: string,
  recents: readonly string[],
): PaletteSection[] {
  const scored = items.map((item, order) => ({ ...score(item, query), order }));
  const matched = scored.filter((entry) => !Number.isNaN(entry.score));
  const recentRank = new Map(recents.slice(0, MAX_RECENTS).map((id, rank) => [id, rank]));
  const searching = query.trim() !== "";
  const byScore = (a: (typeof matched)[number], b: (typeof matched)[number]) =>
    b.score - a.score || a.order - b.order;

  const recent = matched
    .filter((entry) => recentRank.has(entry.item.id))
    .sort((a, b) =>
      searching
        ? byScore(a, b)
        : (recentRank.get(a.item.id) ?? 0) - (recentRank.get(b.item.id) ?? 0),
    );
  const rest = (group: PaletteItem["group"]) =>
    matched
      .filter((entry) => entry.item.group === group && !recentRank.has(entry.item.id))
      .sort(searching ? byScore : (a, b) => a.order - b.order);

  const sections: PaletteSection[] = [
    { group: "recent", items: recent },
    { group: "navigation", items: rest("navigation") },
    { group: "actions", items: rest("actions") },
  ];
  return sections
    .map(({ group, items: ranked }) => ({
      group,
      items: ranked.map(({ item, indices }) => ({ item, indices })),
    }))
    .filter((section) => section.items.length > 0);
}

export interface RecentsStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export const RECENTS_KEY = "athena.palette.recents";

export function readRecents(storage: RecentsStorage | null): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(RECENTS_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string").slice(0, MAX_RECENTS)
      : [];
  } catch {
    return [];
  }
}

/** Moves `id` to the front and stores the list. Returns the new list. */
export function pushRecent(storage: RecentsStorage | null, id: string): string[] {
  const next = [id, ...readRecents(storage).filter((other) => other !== id)].slice(0, MAX_RECENTS);
  try {
    storage?.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: recents are a convenience, keep going.
  }
  return next;
}

/** `localStorage` when usable (null in private modes that throw on access). */
export function defaultRecentsStorage(): RecentsStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
