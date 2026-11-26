/**
 * Fuzzy matching for the command palette (DESIGN_SYSTEM §5.11). Each whitespace-separated query
 * token must appear in the text as a case-insensitive subsequence. Scores favour, in order:
 * whole-word prefixes, contiguous runs, word starts, and early matches, so "nd" ranks
 * "New Deck…" above "Add Note…" and "sync" ranks "Sync" above "Async Something".
 */

export interface FuzzyMatch {
  readonly score: number;
  /** Matched character positions in the text, ascending (for highlighting). */
  readonly indices: readonly number[];
}

const isWordStart = (text: string, i: number) => i === 0 || /[\s\-_/.(…]/.test(text[i - 1] ?? "");

/** Folds case and accents so "resume" finds "Résumé". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function matchToken(text: string, folded: string, token: string): FuzzyMatch | null {
  // Contiguous match at a word start: the strongest signal.
  for (let start = folded.indexOf(token); start !== -1; start = folded.indexOf(token, start + 1)) {
    if (isWordStart(text, start)) {
      const indices = Array.from({ length: token.length }, (_, k) => start + k);
      return { score: 100 + token.length * 10 - start, indices };
    }
  }
  // Otherwise a subsequence, preferring the next word start when one is ahead.
  const indices: number[] = [];
  let score = 0;
  let from = 0;
  for (const char of token) {
    const first = folded.indexOf(char, from);
    if (first === -1) return null;
    const previous = indices.at(-1);
    let found = first;
    // Keep a contiguous run; otherwise jump ahead to a word start holding the char, if any.
    if (previous === undefined || first !== previous + 1) {
      for (let i = first; i < folded.length; i += 1) {
        if (folded[i] === char && isWordStart(text, i)) {
          found = i;
          break;
        }
      }
    }
    if (previous !== undefined && found === previous + 1) score += 15;
    if (isWordStart(text, found)) score += 10;
    score += 1 - Math.min(found - from, 10) * 0.5;
    indices.push(found);
    from = found + 1;
  }
  return { score, indices };
}

/** Scores `text` against `query`; `null` if any token is missing. An empty query matches all. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { score: 0, indices: [] };
  const folded = fold(text);
  // NFD folding can change length; fall back to the original text positions when it doesn't.
  const positional = folded.length === text.length;
  let score = 0;
  const indices = new Set<number>();
  for (const token of tokens) {
    const match = matchToken(text, folded, token);
    if (!match) return null;
    score += match.score;
    if (positional) for (const i of match.indices) indices.add(i);
  }
  // Shorter texts are tighter matches.
  score -= text.length * 0.1;
  return { score, indices: [...indices].sort((a, b) => a - b) };
}
