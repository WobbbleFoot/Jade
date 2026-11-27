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
      return dim(CELL_STRINGS.new(value.value.position));
    case "notStudied":
      return dim(CELL_STRINGS.notStudied);
    case "learning":
      return dim(CELL_STRINGS.learning);
    case "filtered":
      return dim(CELL_STRINGS.filtered);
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
