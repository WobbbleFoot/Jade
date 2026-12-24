/**
 * Every label the Browser shows (P11.09). English only until i18n lands (P15.05), which replaces
 * this module with message lookups; keep the keys stable. Column headers arrive from core as
 * i18n keys (`browser.column.*`) and are resolved by `columnLabel`.
 */
import type { Platform } from "../../design/theme";
import { t } from "../../i18n/ns/browser";
import type { Flag, StateSearch } from "../../ipc/bindings";

const COLUMNS: Readonly<Record<string, string>> = {
  "browser.column.sortField": t("browser.COLUMNS.browser.column.sortField"),
  "browser.column.question": t("browser.COLUMNS.browser.column.question"),
  "browser.column.answer": t("browser.COLUMNS.browser.column.answer"),
  "browser.column.deck": t("browser.COLUMNS.browser.column.deck"),
  "browser.column.due": t("browser.COLUMNS.browser.column.due"),
  "browser.column.interval": t("browser.COLUMNS.browser.column.interval"),
  "browser.column.ease": t("browser.COLUMNS.browser.column.ease"),
  "browser.column.stability": t("browser.COLUMNS.browser.column.stability"),
  "browser.column.retrievability": t("browser.COLUMNS.browser.column.retrievability"),
  "browser.column.reps": t("browser.COLUMNS.browser.column.reps"),
  "browser.column.lapses": t("browser.COLUMNS.browser.column.lapses"),
  "browser.column.cardCreated": t("browser.COLUMNS.browser.column.cardCreated"),
  "browser.column.cardModified": t("browser.COLUMNS.browser.column.cardModified"),
  "browser.column.noteModified": t("browser.COLUMNS.browser.column.noteModified"),
  "browser.column.notetype": t("browser.COLUMNS.browser.column.notetype"),
  "browser.column.template": t("browser.COLUMNS.browser.column.template"),
  "browser.column.tags": t("browser.COLUMNS.browser.column.tags"),
  "browser.column.position": t("browser.COLUMNS.browser.column.position"),
  "browser.column.flag": t("browser.COLUMNS.browser.column.flag"),
  "browser.column.originalPosition": t("browser.COLUMNS.browser.column.originalPosition"),
  "browser.column.cardCount": t("browser.COLUMNS.browser.column.cardCount"),
};

/** Header label for a core column key; unknown keys fall back to the column id, never the raw key. */
export function columnLabel(labelKey: string): string {
  return COLUMNS[labelKey] ?? labelKey.replace(/^browser\.column\./, "");
}

export const FLAG_NAMES: Readonly<Record<Exclude<Flag, "none">, string>> = {
  red: t("browser.FLAG_NAMES.red"),
  orange: t("browser.FLAG_NAMES.orange"),
  green: t("browser.FLAG_NAMES.green"),
  blue: t("browser.FLAG_NAMES.blue"),
  pink: t("browser.FLAG_NAMES.pink"),
  turquoise: t("browser.FLAG_NAMES.turquoise"),
  purple: t("browser.FLAG_NAMES.purple"),
};

export const STATE_NAMES: Readonly<Record<StateSearch, string>> = {
  new: t("browser.STATE_NAMES.new"),
  learn: t("browser.STATE_NAMES.learn"),
  review: t("browser.STATE_NAMES.review"),
  due: t("browser.STATE_NAMES.due"),
  suspended: t("browser.STATE_NAMES.suspended"),
  buried: t("browser.STATE_NAMES.buried"),
};

export const STRINGS = {
  window: {
    title: t("browser.window.title"),
    panes: t("browser.window.panes"),
    inspectorSeparator: t("browser.window.inspectorSeparator"),
  },
  sidebar: {
    label: t("browser.sidebar.label"),
    saved: t("browser.sidebar.saved"),
    today: t("browser.sidebar.today"),
    addedToday: t("browser.sidebar.addedToday"),
    editedToday: t("browser.sidebar.editedToday"),
    studiedToday: t("browser.sidebar.studiedToday"),
    againToday: t("browser.sidebar.againToday"),
    flags: t("browser.sidebar.flags"),
    states: t("browser.sidebar.states"),
    decks: t("browser.sidebar.decks"),
    notetypes: t("browser.sidebar.notetypes"),
    tags: t("browser.sidebar.tags"),
    hint: (platform: Platform) => t("browser.sidebar.hint", { platform }),
  },
  search: {
    label: t("browser.search.label"),
    labelNotes: t("browser.search.labelNotes"),
    placeholder: t("browser.search.placeholder"),
    clear: t("browser.search.clear"),
    suggestions: t("browser.search.suggestions"),
    recents: t("browser.search.recents"),
    invalid: t("browser.search.invalid"),
    invalidTitle: t("browser.search.invalidTitle"),
    failed: t("browser.search.failed"),
    retry: t("browser.search.retry"),
  },
  mode: {
    label: t("browser.mode.label"),
    cards: t("browser.mode.cards"),
    notes: t("browser.mode.notes"),
  },
  view: {
    menu: t("browser.view.menu"),
    density: t("browser.view.density"),
    regular: t("browser.view.regular"),
    compact: t("browser.view.compact"),
    columns: t("browser.view.columns"),
    openNewWindow: t("browser.view.openNewWindow"),
  },
  table: {
    cards: t("browser.table.cards"),
    notes: t("browser.table.notes"),
    emptyTitle: t("browser.table.emptyTitle"),
    emptyBody: t("browser.table.emptyBody"),
    clearSearch: t("browser.table.clearSearch"),
    loading: t("browser.table.loading"),
    columnsMenu: t("browser.table.columnsMenu"),
    rowMenu: t("browser.table.rowMenu"),
    suspended: t("browser.table.suspended"),
    buried: t("browser.table.buried"),
    marked: t("browser.table.marked"),
    flag: (name: string) => t("browser.table.flag", { name }),
  },
  status: {
    shown: (n: number, notes: boolean) =>
      t("browser.status.shown", { n, mode: notes ? "notes" : "cards" }),
    selected: (n: number) => t("browser.status.selected", { n }),
  },
  inspector: {
    tabs: t("browser.inspector.tabs"),
    editor: t("browser.inspector.editor"),
    editMasks: t("browser.inspector.editMasks"),
    masksTitle: t("browser.inspector.masksTitle"),
    preview: t("browser.inspector.preview"),
    none: t("browser.inspector.none"),
    noneBody: t("browser.inspector.noneBody"),
    multiple: (n: number) => t("browser.inspector.multiple", { n }),
    multipleBody: t("browser.inspector.multipleBody"),
    field: (name: string) => name,
    loadFailed: t("browser.inspector.loadFailed"),
    previewTitle: t("browser.inspector.previewTitle"),
    previewNotes: t("browser.inspector.previewNotes"),
    saved: t("browser.inspector.saved"),
    saveFailedPrevious: t("browser.inspector.saveFailedPrevious"),
    reloadIgnored: t("browser.inspector.reloadIgnored"),
  },
} as const;

/** Typed-cell labels (A-P06.03: core sends `{kind, value}`, the UI words it). */
export const CELL_STRINGS = {
  new: (position: number) => t("browser.new", { position }),
  notStudied: t("browser.notStudied"),
  learning: t("browser.learning"),
  filtered: t("browser.filtered"),
  day: (n: number) => t("browser.day", { n }),
  decks: (n: number) => t("browser.decks", { n }),
};
