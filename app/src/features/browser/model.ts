/**
 * Pure Browser helpers (P11.09): sidebar tree → search terms, row paging, column defaults and
 * autocomplete. No searching here: search text is built and run by core (`search_build`,
 * `browser_search`), this only decides *which* terms and *which* row ids to ask for.
 */
import type {
  BrowserColumn,
  BrowserColumnInfo,
  BrowserMode,
  DeckTreeNode,
  Flag,
  SearchTerm,
  StateSearch,
  TagTreeNode,
} from "../../ipc/bindings";
import type { TreeNode } from "../../design/primitives/Sidebar";
import { FLAG_NAMES, STATE_NAMES, STRINGS } from "./strings";

// ---------------------------------------------------------------------------------------------
// Sidebar

const TERM_PREFIX = "term:";

export function termId(term: SearchTerm): string {
  return TERM_PREFIX + JSON.stringify(term);
}

/** The search term a sidebar row stands for, or null for section headers. */
export function termOf(id: string): SearchTerm | null {
  if (!id.startsWith(TERM_PREFIX)) return null;
  try {
    return JSON.parse(id.slice(TERM_PREFIX.length)) as SearchTerm;
  } catch {
    return null;
  }
}

/** How a sidebar click combines with the current search (DESIGN_SYSTEM §5.5). */
export type Combine = "replace" | "and" | "or";

export function combineFor(event: {
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}): Combine {
  if (event.altKey) return "and";
  if (event.metaKey || event.ctrlKey) return "or";
  return "replace";
}

/** Terms to send to `search_build` for a sidebar click. */
export function termsFor(combine: Combine, current: string, term: SearchTerm): SearchTerm[] {
  return combine === "replace" || current.trim() === "" ? [term] : [{ text: current }, term];
}

function deckNodes(node: DeckTreeNode, path: string): TreeNode[] {
  return node.children.map((child) => {
    const full = path === "" ? child.name : `${path}::${child.name}`;
    return {
      id: termId({ deck: full }),
      label: child.name,
      children: child.children.length > 0 ? deckNodes(child, full) : undefined,
    };
  });
}

function tagNodes(tags: readonly TagTreeNode[]): TreeNode[] {
  return tags.map((t) => ({
    id: termId({ tag: t.fullName }),
    label: t.name,
    children: t.children.length > 0 ? tagNodes(t.children) : undefined,
  }));
}

export interface SidebarData {
  saved: Readonly<Record<string, string>>;
  decks: DeckTreeNode | null;
  notetypes: readonly string[];
  tags: readonly TagTreeNode[];
}

export const FLAGS = Object.keys(FLAG_NAMES) as Exclude<Flag, "none">[];
export const STATES = Object.keys(STATE_NAMES) as StateSearch[];

export function sidebarNodes(data: SidebarData): TreeNode[] {
  const s = STRINGS.sidebar;
  const section = (id: string, label: string, children: TreeNode[]): TreeNode => ({
    id: `section:${id}`,
    label,
    section: true,
    children,
  });
  const saved = Object.entries(data.saved).map(([name, text]) => ({
    id: termId({ text }),
    label: name,
  }));
  return [
    ...(saved.length > 0 ? [section("saved", s.saved, saved)] : []),
    section("today", s.today, [
      { id: termId({ addedInDays: 1 }), label: s.addedToday },
      { id: termId({ text: "edited:1" }), label: s.editedToday },
      { id: termId({ ratedInDays: 1 }), label: s.studiedToday },
      { id: termId({ text: "rated:1:1" }), label: s.againToday },
    ]),
    section(
      "flags",
      s.flags,
      FLAGS.map((flag) => ({ id: termId({ flag }), label: FLAG_NAMES[flag] })),
    ),
    section(
      "states",
      s.states,
      STATES.map((state) => ({ id: termId({ state }), label: STATE_NAMES[state] })),
    ),
    section("decks", s.decks, data.decks ? deckNodes(data.decks, "") : []),
    section(
      "notetypes",
      s.notetypes,
      data.notetypes.map((name) => ({ id: termId({ notetype: name }), label: name })),
    ),
    section("tags", s.tags, tagNodes(data.tags)),
  ];
}

/** Coerces the `savedFilters` config value (name → search) into a clean map. */
export function savedSearches(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Columns

const DEFAULTS: Readonly<Record<BrowserMode, readonly BrowserColumn[]>> = {
  cards: ["sortField", "template", "deck", "due", "interval", "ease", "tags"],
  notes: ["sortField", "notetype", "cardCount", "deck", "tags"],
};

export function columnsForMode(all: readonly BrowserColumnInfo[], mode: BrowserMode) {
  return all.filter((c) => (mode === "cards" ? c.cardsMode : c.notesMode));
}

/** Default visible columns for a mode, limited to what core offers (at least one). */
export function defaultColumns(
  all: readonly BrowserColumnInfo[],
  mode: BrowserMode,
): BrowserColumn[] {
  const available = columnsForMode(all, mode).map((c) => c.column);
  const picked = DEFAULTS[mode].filter((c) => available.includes(c));
  return picked.length > 0 ? picked : available.slice(0, 1);
}

/** Toggles a column; the last visible column can't be hidden. */
export function toggleColumn(
  visible: readonly BrowserColumn[],
  column: BrowserColumn,
): BrowserColumn[] {
  if (visible.includes(column))
    return visible.length > 1 ? visible.filter((c) => c !== column) : [...visible];
  return [...visible, column];
}

// ---------------------------------------------------------------------------------------------
// Row paging

export const PAGE_SIZE = 100;

/**
 * Ids to fetch so that rows `[start, end)` are loaded: whole pages, skipping ids already cached
 * or in flight. Never more than a few pages, whatever the result size (200k rows).
 */
export function idsToFetch(
  ids: readonly number[],
  range: { start: number; end: number },
  has: (id: number) => boolean,
  pageSize = PAGE_SIZE,
): number[] {
  if (range.end <= range.start) return [];
  const first = Math.floor(range.start / pageSize) * pageSize;
  const last = Math.min(ids.length, Math.ceil(range.end / pageSize) * pageSize);
  const out: number[] = [];
  for (let i = first; i < last; i++) {
    const id = ids[i];
    if (id !== undefined && !has(id)) out.push(id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Autocomplete

export interface SuggestionSource {
  decks: readonly string[];
  tags: readonly string[];
  notetypes: readonly string[];
}

const quote = (s: string) => (/[\s"():]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/**
 * Completions for the token being typed (`deck:`, `tag:`, `note:`, `is:`, `flag:`): each value
 * is the whole search text with that token completed.
 */
export function completions(
  text: string,
  src: SuggestionSource,
  limit = 8,
): { value: string; label: string }[] {
  const m = /(^|\s)(-?)(deck|tag|note|is|flag):("?)([^\s"]*)$/i.exec(text);
  if (!m) return [];
  const [, , neg = "", key = "", , partial = ""] = m;
  const head = text.slice(0, m.index + (m[1]?.length ?? 0));
  const lower = partial.toLowerCase();
  const pool: readonly string[] =
    key.toLowerCase() === "deck"
      ? src.decks
      : key.toLowerCase() === "tag"
        ? src.tags
        : key.toLowerCase() === "note"
          ? src.notetypes
          : key.toLowerCase() === "is"
            ? STATES
            : ["1", "2", "3", "4", "5", "6", "7", "0"];
  return pool
    .filter((v) => v.toLowerCase().includes(lower))
    .slice(0, limit)
    .map((v) => {
      const token = `${neg}${key.toLowerCase()}:${quote(v)}`;
      return { value: `${head}${token} `, label: token };
    });
}

/**
 * Flattens the deck tree into full names (`A::B`). `normalOnly` leaves out filtered decks (cards
 * can't be moved into one) but keeps a normal deck under one.
 */
export function deckNames(root: DeckTreeNode | null, normalOnly = false): string[] {
  const out: string[] = [];
  const walk = (node: DeckTreeNode, path: string) => {
    for (const c of node.children) {
      const full = path === "" ? c.name : `${path}::${c.name}`;
      if (!(normalOnly && c.filtered)) out.push(full);
      walk(c, full);
    }
  };
  if (root) walk(root, "");
  return out;
}

export function tagNames(tags: readonly TagTreeNode[]): string[] {
  return tags.flatMap((t) => [t.fullName, ...tagNames(t.children)]);
}
