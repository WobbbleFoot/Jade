# PERF-BROWSE-PAGING-a report

## Summary
- Branch `agent/queues-search/PERF-BROWSE-PAGING-a` from `a49ec9b`, commit `21fe56e` plus this report. Status: PARTIAL (code, tests and gates done; the bench before/after waits for a quiet slot).
- `write_single_field` (`crates/core/src/search/sqlwriter.rs`) now writes Anki's positional clause for plain-mode ASCII patterns: `n.flds LIKE '%<US>' || ?N || '<US>%' ESCAPE '\'` (the pattern bound once, `%` for the other fields, the field count read from the `fields` rows). It replaces the per-row `field_at_index(n.flds, ord) LIKE ?N` string allocation. Anki reference: `rslib/src/search/sqlwriter.rs:690-725`.
- Unchanged paths: regex (`re:`), non-ASCII, `nc:`, the match-all `*` (kept as an always-true comparison, so `back:*` still matches empty fields as before), and any pattern holding a literal `\x1f`. No IPC change, no sort change (the `c.id`/`n.id` tie-break stays).
- Design note: the clause is exact with no confirmation step. A note with exactly N fields has N-1 separators, and the template consumes all of them, so a `*` or `_` cannot straddle one. A pattern containing a separator breaks that argument, so it keeps the per-field path. Notes whose field count differs from their notetype are outside the positional path (Anki has the same limit).
- Tests first, all green: golden SQL (literal, first field, wildcard, separator, match-all, non-ASCII); an injection test; a differential test against an independent Rust regex oracle of the old per-row semantics. It covers `x`, `*x*`, `x*`, `*x`, `_`, `*`, `**`, `a%b`, `a_b`, `a\_b`, `a\\b`, separator-adjacent wildcards, empty fields, and same-named fields at different positions across three note types (`A` at ord 0, `a` at ord 1, a one-field type). The G2 search fixtures replay unchanged (`just parity`).
- Bench: `benches/browser_first_page.rs` gains `browser field search: back:*explanation*` (200k). One back in 1000 now holds "an explanation of the word". Not run (quiet slot).

QUIET SLOT NEEDED: browser_first_page bench before/after, ~10 min

## Gates
- `just check-fast`: OK, 997 tests passed.
- Quick gate (`tools/gates/run.sh --level quick --paths ...`): G0 PASS (rust), G1 PASS (rust 997), G8 PASS. Others skip (touched-only).
- `just parity`: 12/12 passed (including `parity search`).

## Findings
- `\%` is an unknown search escape (`unknownEscape`); `%` is literal unescaped. Not changed.
- The mutation check of a confirm clause showed it is unneeded (see the design note); the shipped code has none.

## CCRs
None.

Owner answers applied: A-P16.01 (budget as acceptance criterion, bench extended), A-Q6, A-ANKI-REF (Anki's source quoted at `sqlwriter.rs:690-725`, `search/mod.rs:357-389`), A-P06.03 (typed browser cells untouched).
