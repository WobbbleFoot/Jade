/**
 * How the user left the card browser: row density, cards/notes mode, sort order and chosen
 * columns. Remembered on this device (like the sidebar and the window), so the browser reopens
 * the way it was closed, tomorrow as well. It is view state, not collection data: nothing is
 * written to the collection, so there is nothing to undo or sync, and the reference format's own
 * browser keys are left alone.
 */
import type { TableDensity } from "../../design/primitives/Table";
import type { BrowserColumn, BrowserMode } from "../../ipc/bindings";

export const BROWSER_VIEW_KEY = "athena.browser.view";

export interface BrowserView {
  density: TableDensity;
  mode: BrowserMode;
  /** Sort column and direction. */
  column: BrowserColumn;
  reverse: boolean;
  /** Columns chosen per mode; a mode without an entry shows its defaults. */
  columns: Partial<Record<BrowserMode, BrowserColumn[]>>;
}

export const DEFAULT_BROWSER_VIEW: Readonly<BrowserView> = {
  density: "regular",
  mode: "cards",
  column: "sortField",
  reverse: false,
  columns: {},
};

/** Every column the core knows. A `Record`, so a column the core gains fails to compile here. */
const COLUMNS: Readonly<Record<BrowserColumn, true>> = {
  sortField: true,
  question: true,
  answer: true,
  deck: true,
  due: true,
  interval: true,
  ease: true,
  stability: true,
  retrievability: true,
  reps: true,
  lapses: true,
  cardCreated: true,
  cardModified: true,
  noteModified: true,
  notetype: true,
  template: true,
  tags: true,
  position: true,
  flag: true,
  originalPosition: true,
  cardCount: true,
};

const isColumn = (v: unknown): v is BrowserColumn =>
  typeof v === "string" && Object.hasOwn(COLUMNS, v);

function columnList(v: unknown): BrowserColumn[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = v.filter(isColumn);
  return list.length > 0 ? list : undefined;
}

/** Coerces stored JSON (any shape, any version) into a valid view, field by field. */
export function sanitizeBrowserView(input: unknown): BrowserView {
  const raw: Record<string, unknown> =
    typeof input === "object" && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const d = DEFAULT_BROWSER_VIEW;
  const stored: Record<string, unknown> =
    typeof raw["columns"] === "object" && raw["columns"] !== null
      ? (raw["columns"] as Record<string, unknown>)
      : {};
  const columns: BrowserView["columns"] = {};
  for (const mode of ["cards", "notes"] as const) {
    const list = columnList(stored[mode]);
    if (list) columns[mode] = list;
  }
  return {
    density: raw["density"] === "compact" ? "compact" : d.density,
    mode: raw["mode"] === "notes" ? "notes" : d.mode,
    column: isColumn(raw["column"]) ? raw["column"] : d.column,
    reverse: typeof raw["reverse"] === "boolean" ? raw["reverse"] : d.reverse,
    columns,
  };
}

export type ViewStorage = Pick<Storage, "getItem" | "setItem">;

/** `localStorage` when usable (null in private modes that throw on access). */
export function defaultViewStorage(): ViewStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadBrowserView(storage: ViewStorage | null): BrowserView {
  try {
    const text = storage?.getItem(BROWSER_VIEW_KEY);
    return sanitizeBrowserView(text ? (JSON.parse(text) as unknown) : null);
  } catch {
    return { ...DEFAULT_BROWSER_VIEW };
  }
}

export function saveBrowserView(storage: ViewStorage | null, view: BrowserView): void {
  try {
    storage?.setItem(BROWSER_VIEW_KEY, JSON.stringify(view));
  } catch {
    // Not remembered; the browser still works.
  }
}
