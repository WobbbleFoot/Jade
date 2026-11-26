/**
 * Formats the typed browser cells core sends (`{ kind, value }`, A-P06.03) through our own
 * strings. Core never sends display text for markers, so the UI can translate and style them.
 */
import type { BrowserCell, CellValue } from "../../ipc/bindings";
import { FLAG_NAMES, STRINGS } from "./strings";

export interface FormattedCell {
  text: string;
  /** A marker rather than content (e.g. "New"): drawn dimmed. */
  dim: boolean;
  /** Suspended or buried due date (shown in parentheses). */
  hidden: boolean;
}

const plain = (text: string): FormattedCell => ({ text, dim: false, hidden: false });
const marker = (text: string): FormattedCell => ({ text, dim: true, hidden: false });

/** `YYYY-MM-DD` (a local calendar date) shown in the user's locale; unparsable input is kept. */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(d);
}

export function formatCellValue(value: CellValue): FormattedCell {
  const s = STRINGS.cells;
  switch (value.kind) {
    case "empty":
      return plain("");
    case "text":
      return plain(value.value);
    case "number":
      return plain(value.value.toLocaleString("en"));
    case "date":
      return plain(formatDate(value.value));
    case "new":
      return marker(s.new(value.value.position));
    case "notStudied":
      return marker(s.notStudied);
    case "learning":
      return marker(s.learning);
    case "filtered":
      return marker(s.filtered);
    case "due": {
      const date = formatDate(value.value.date);
      return value.value.hidden
        ? { text: s.dueHidden(date), dim: true, hidden: true }
        : plain(date);
    }
    case "interval":
    case "stability":
      return plain(s.days(value.value.days));
    case "ease":
    case "difficulty":
    case "retrievability":
      return plain(s.percent(value.value.percent));
    case "flag":
      return value.value === "none" ? plain("") : plain(FLAG_NAMES[value.value]);
    case "decks":
      return plain(s.decks(value.value.count));
  }
}

export function formatCell(cell: BrowserCell | undefined): FormattedCell {
  return cell ? formatCellValue(cell.value) : plain("");
}
