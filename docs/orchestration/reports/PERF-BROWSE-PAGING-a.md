# PERF-BROWSE-PAGING-a report

## Summary
- Branch `agent/queues-search/PERF-BROWSE-PAGING-a` from `a49ec9b`, commit `21fe56e` plus this report. Status: DONE.
- `write_single_field` (`crates/core/src/search/sqlwriter.rs`) now writes Anki's positional clause for plain-mode ASCII patterns: `n.flds LIKE '%<US>' || ?N || '<US>%' ESCAPE '\'` (the pattern bound once, `%` for the other fields, the field count read from the `fields` rows). It replaces the per-row `field_at_index(n.flds, ord) LIKE ?N` string allocation. Anki reference: `rslib/src/search/sqlwriter.rs:690-725`.
- Unchanged paths: regex (`re:`), non-ASCII, `nc:`, the match-all `*` (kept as an always-true comparison, so `back:*` still matches empty fields as before), and any pattern holding a literal `\x1f`. No IPC change, no sort change (the `c.id`/`n.id` tie-break stays).
- Design note: the clause is exact with no confirmation step. A note with exactly N fields has N-1 separators, and the template consumes all of them, so a `*` or `_` cannot straddle one. A pattern containing a separator breaks that argument, so it keeps the per-field path. Notes whose field count differs from their notetype are outside the positional path (Anki has the same limit).
- Tests first, all green: golden SQL (literal, first field, wildcard, separator, match-all, non-ASCII); an injection test; a differential test against an independent Rust regex oracle of the old per-row semantics. It covers `x`, `*x*`, `x*`, `*x`, `_`, `*`, `**`, `a%b`, `a_b`, `a\_b`, `a\\b`, separator-adjacent wildcards, empty fields, and same-named fields at different positions across three note types (`A` at ord 0, `a` at ord 1, a one-field type). The G2 search fixtures replay unchanged (`just parity`).
- Bench: `benches/browser_first_page.rs` gains `browser field search: back:*explanation*` (200k). One back in 1000 now holds "an explanation of the word". Numbers below.


## Bench (quiet slot, release, 200k, criterion 10 samples; median [low high])
Start 2026-11-30 10:32:30Z, load 1.36; end 10:37:06Z, load 1.58. "Before" = base `sqlwriter.rs` from a49ec9b with the new bench kept; "after" = this branch.

| Case | Before | After |
|---|---|---|
| first page, full sort + 50 rows | 317.68 ms [312.81, 322.86] | 328.35 ms [315.81, 341.66] |
| first page, paged (LIMIT 50) + 50 rows | 16.61 ms [16.12, 17.43] | 16.28 ms [16.00, 16.65] |
| `back:*explanation*` (200 matches) | 45.68 ms [44.23, 47.23] | 26.50 ms [26.26, 26.70] |

Reading: the field search is 1.7x faster (about 19 ms saved) and under the 150 ms budget. The other cases did not move beyond noise (the unpaged full-sort case overlaps within its range; it does not use a field search).
Honest caveat: the 306 ms in the audit did not reproduce even "before" (45.7 ms here). The bench's `back` field is short and only 0.1% of rows match, and the audit's data or query path (for example a sort or the total count on top) differed. So this bench shows the improvement, not the audit's breach; the remaining cost on a heavier real collection is likely the sort and the count (PERF-BROWSE-PAGING-b), not the field LIKE.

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
