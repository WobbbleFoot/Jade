/**
 * The reviewer bar's deck path (DESIGN_SYSTEM §5.3 "Bar"): a deck name's parts ("::" in the
 * collection) joined by " › ". The bar shows the last two; the tooltip shows them all.
 */
import { STUDY_STRINGS } from "./strings";

const parts = (name: string): string[] => name.split("::").filter((part) => part !== "");

/** The whole path: "Languages::Spanish::Vocabulary" → "Languages › Spanish › Vocabulary". */
export function fullDeckPath(name: string): string {
  return parts(name).join(STUDY_STRINGS.deckPathSeparator);
}

/** The last two parts: "Languages::Spanish::Vocabulary" → "Spanish › Vocabulary". */
export function deckPath(name: string): string {
  return parts(name).slice(-2).join(STUDY_STRINGS.deckPathSeparator);
}
