/** Pure helpers for the deck extras (P12.08). No scheduling, no rendering. */
import type { Deck, ExportAnkiPackageOptions } from "../../../ipc/bindings";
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

export interface ExportChoices {
  withScheduling: boolean;
  withMedia: boolean;
  withDeckConfigs: boolean;
  legacy: boolean;
}

export const DEFAULT_EXPORT: ExportChoices = {
  withScheduling: true,
  withMedia: true,
  withDeckConfigs: true,
  legacy: false,
};

export function exportOptionsFor(deckId: number, c: ExportChoices): ExportAnkiPackageOptions {
  return { scope: { deck: deckId }, ...c };
}

/** Appends `.apkg` when missing; trims whitespace. Empty stays empty. */
export function normaliseExportPath(path: string): string {
  const p = path.trim();
  if (p === "") return "";
  return p.toLowerCase().endsWith(".apkg") ? p : `${p}.apkg`;
}

/** A job id for progress events; the value is only a correlation token. */
export function nextJobId(): number {
  return Math.floor(Math.random() * 2 ** 31);
}
