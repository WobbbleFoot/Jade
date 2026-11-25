/**
 * Option filtering for pickers (Combobox): case- and accent-insensitive, every query word must
 * appear somewhere in the label or keywords ("spa vo" matches "Spanish::Vocab"). Pure.
 */

/** Lower-case, strip diacritics (NFD + combining marks), collapse whitespace. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function matchesQuery(query: string, ...haystacks: readonly string[]): boolean {
  const words = foldText(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const text = foldText(haystacks.join(" "));
  return words.every((word) => text.includes(word));
}
