/**
 * Every label the Browser shows (P11.09). English only until i18n lands (P15.05), which replaces
 * this module with message lookups; keep the keys stable. Column headers arrive from core as
 * i18n keys (`browser.column.*`) and are resolved by `columnLabel`.
 */
import type { Flag, StateSearch } from "../../ipc/bindings";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);
const fmt = (n: number) => n.toLocaleString("en");

const COLUMNS: Readonly<Record<string, string>> = {
  "browser.column.sortField": "Sort Field",
  "browser.column.question": "Question",
  "browser.column.answer": "Answer",
  "browser.column.deck": "Deck",
  "browser.column.due": "Due",
  "browser.column.interval": "Interval",
  "browser.column.ease": "Ease",
  "browser.column.stability": "Stability",
  "browser.column.retrievability": "Retrievability",
  "browser.column.reps": "Reviews",
  "browser.column.lapses": "Lapses",
  "browser.column.cardCreated": "Created",
  "browser.column.cardModified": "Card Modified",
  "browser.column.noteModified": "Note Modified",
  "browser.column.notetype": "Note Type",
  "browser.column.template": "Card Type",
  "browser.column.tags": "Tags",
  "browser.column.position": "Position",
  "browser.column.flag": "Flag",
  "browser.column.originalPosition": "Original Position",
  "browser.column.cardCount": "Cards",
};

/** Header label for a core column key; unknown keys fall back to the column id, never the raw key. */
export function columnLabel(labelKey: string): string {
  return COLUMNS[labelKey] ?? labelKey.replace(/^browser\.column\./, "");
}

export const FLAG_NAMES: Readonly<Record<Exclude<Flag, "none">, string>> = {
  red: "Red",
  orange: "Orange",
  green: "Green",
  blue: "Blue",
  pink: "Pink",
  turquoise: "Turquoise",
  purple: "Purple",
};

export const STATE_NAMES: Readonly<Record<StateSearch, string>> = {
  new: "New",
  learn: "Learning",
  review: "Review",
  due: "Due",
  suspended: "Suspended",
  buried: "Buried",
};

export const STRINGS = {
  window: { title: "Browse", panes: "Browser panes", inspectorSeparator: "Resize inspector" },
  sidebar: {
    label: "Browser sidebar",
    saved: "Saved Searches",
    today: "Today",
    addedToday: "Added Today",
    editedToday: "Edited Today",
    studiedToday: "Studied Today",
    againToday: "Again Today",
    flags: "Flags",
    states: "Card State",
    decks: "Decks",
    notetypes: "Note Types",
    tags: "Tags",
    hint: "Option-click to narrow the search (AND), Command-click to widen it (OR).",
  },
  search: {
    label: "Search cards",
    labelNotes: "Search notes",
    placeholder: "Search",
    clear: "Clear search",
    suggestions: "Search suggestions",
    recents: "Recent searches",
    invalid: "This search couldn’t be understood. Check quotes, brackets and colons.",
    invalidTitle: "No results until the search is fixed",
    failed: "Searching failed. Try again in a moment.",
    retry: "Try Again",
  },
  mode: { label: "Show", cards: "Cards", notes: "Notes" },
  view: {
    menu: "View",
    density: "Row density",
    regular: "Regular",
    compact: "Compact",
    columns: "Columns",
    openNewWindow: "Open in New Window",
  },
  table: {
    cards: "Cards",
    notes: "Notes",
    emptyTitle: "Nothing matches",
    emptyBody: "Try a broader search, or clear it to see everything.",
    clearSearch: "Show All",
    loading: "Searching…",
    columnsMenu: "Columns",
    rowMenu: "Row actions",
    suspended: "Suspended",
    buried: "Buried",
    marked: "Marked",
    flag: (name: string) => `${name} flag`,
  },
  status: {
    shown: (n: number, notes: boolean) =>
      `${fmt(n)} ${notes ? plural(n, "note", "notes") : plural(n, "card", "cards")} shown`,
    selected: (n: number) => `${fmt(n)} selected`,
  },
  inspector: {
    tabs: "Inspector",
    editor: "Editor",
    preview: "Preview",
    none: "No selection",
    noneBody: "Select a card or note to see it here.",
    multiple: (n: number) => `${fmt(n)} selected`,
    multipleBody: "Use the toolbar or the context menu to change them together.",
    field: (name: string) => name,
    loadFailed: "This item couldn’t be loaded.",
    previewTitle: "Card preview",
    previewNotes: "Switch to Cards to preview a single card.",
    readOnly: "Editing in the Browser arrives in a later update.",
  },
} as const;

/** Typed-cell labels (A-P06.03: core sends `{kind, value}`, the UI words it). */
export const CELL_STRINGS = {
  new: (position: number) => `New #${fmt(position)}`,
  notStudied: "(new)",
  learning: "(learning)",
  filtered: "(filtered)",
  day: (n: number) => `${fmt(n)} ${plural(n, "day", "days")}`,
  decks: (n: number) => `${fmt(n)} decks`,
};
