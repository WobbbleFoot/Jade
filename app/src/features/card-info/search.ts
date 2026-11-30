/**
 * The Browse search for one card (CARDINFO-BROWSE). The core's search parser reads `cid:<id>`
 * (crates/core search/parser.rs); this is the one place the string is built.
 */
export function cardSearch(cardId: number): string {
  return `cid:${cardId}`;
}
