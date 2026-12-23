/** Pure helpers for the deck extras (P12.08). No scheduling, no rendering. */
import type { Deck } from "../../../ipc/bindings";
import { normalOf, withNormal } from "../logic";

export interface DescriptionDraft {
  text: string;
  markdown: boolean;
}

export function descriptionOf(deck: Deck): DescriptionDraft | null {
  const n = normalOf(deck);
  return n ? { text: n.description, markdown: n.markdownDescription } : null;
}

export function withDescription(deck: Deck, d: DescriptionDraft): Deck {
  return withNormal(deck, { description: d.text, markdownDescription: d.markdown });
}

export function sameDescription(a: DescriptionDraft, b: DescriptionDraft): boolean {
  return a.text === b.text && a.markdown === b.markdown;
}
