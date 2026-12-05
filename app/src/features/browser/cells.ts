import type { CellValue } from "../../ipc/bindings";
import { CELL_STRINGS, FLAG_NAMES } from "./strings";

/** Display-only formatting of a typed cell; nothing here computes dates or intervals. */
export interface CellDisplay {
  text: string;
  /** "dim" for placeholder markers and hidden (suspended/buried) due dates. */
  tone: "normal" | "dim";
}

const n = (v: number) => v.toLocaleString("en");
const normal = (text: string): CellDisplay => ({ text, tone: "normal" });
const dim = (text: string): CellDisplay => ({ text, tone: "dim" });
/** Suspended or buried: the Due text goes in parentheses (parity, ANALYSIS §17). */
const wrapHidden = (text: string, hidden: boolean) => (hidden ? `(${text})` : text);

export function formatCell(value: CellValue | undefined): CellDisplay {
  if (!value) return normal("");
  switch (value.kind) {
    case "empty":
      return normal("");
    case "text":
      return normal(value.value);
    case "number":
      return normal(n(value.value));
    case "date":
      return normal(value.value);
    case "new":
      return dim(wrapHidden(CELL_STRINGS.new(value.value.position), value.value.hidden));
    case "notStudied":
      return dim(CELL_STRINGS.notStudied);
    case "learning":
      return dim(CELL_STRINGS.learning);
    case "filtered":
      // "(filtered)" is wrapped again, so a hidden one reads "((filtered))" (parity).
      return dim(wrapHidden(CELL_STRINGS.filtered, value.value.hidden));
    case "due":
      return value.value.hidden ? dim(`(${value.value.date})`) : normal(value.value.date);
    case "interval":
      return normal(CELL_STRINGS.day(value.value.days));
    case "ease":
    case "difficulty":
    case "retrievability":
      return normal(`${n(value.value.percent)}%`);
    case "stability":
      return normal(CELL_STRINGS.day(value.value.days));
    case "flag":
      return normal(value.value === "none" ? "" : FLAG_NAMES[value.value]);
    case "decks":
      return normal(CELL_STRINGS.decks(value.value.count));
  }
}
