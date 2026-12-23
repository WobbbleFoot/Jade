# Report BROWSER-SORT — browser sort keys, states and card properties as Anki
**Agent:** queues-search · **Branch:** agent/queues-search/BROWSER-SORT · **Base:** lane/base-core@759db5ec5
**Status:** DONE; the 150 ms budget is not measured on an idle machine (see Speed)

## Findings (all six proven red on the base, then green; none dropped)
Anki paths are under `tools/parity/anki-ref/rslib/src/`. Tests are in `search/column_sort_tests.rs` unless named.
| # | Was | Now, as Anki | Tests |
|---|---|---|---|
| 29 | Retrievability sorted by stability | the retrievability now, with the home due (`search/mod.rs:381-388`) | `retrievability_sorts_by_retrievability`, `retrievability_sort_reads_the_original_due` |
| 30 | Ease with FSRS sorted by `factor` | the difficulty shown, as Anki's Difficulty column (`mod.rs:380`); FSRS off unchanged (`:368`) | `ease_sorts_by_difficulty_with_fsrs` |
| 31 | notes mode sorted by `MIN` over the matched cards | sum, average or latest over all the note's cards (`note_{reps,lapses,interval,ease,cards}_order.sql`, `card_mod_order.sql`) | `notes_mode_card_columns_match_anki_port` (literal port of Anki's queries: 198 of 216 cases wrong before), `notes_mode_reps_sort_by_the_sum`, `shown_values_are_in_sort_order` |
| 32 | `is:learn` by queue | by type (`search/sqlwriter.rs:470-475`) | `is_learn_keeps_suspended_and_buried_cards` (sqlwriter_tests) |
| 33 | `prop:r` NULL for new cards | false, so `-prop:r` keeps them (`:436-447`) | `negated_prop_r_keeps_new_cards` (sqlwriter_tests) |
| 34 | `is:due` by `odue`, `prop:pos` by `due` | the other way round (`:483-497`, `:398-405`) | `is_due_reads_the_current_due`, `prop_pos_reads_the_original_position` (sqlwriter_tests) |

Red: 174 run, 14 failed (the 12 behaviour tests, plus `keyed_rows_source_computes_costly_keys_once` and `sort_functions_agree_with_card_data`, which name new SQL). Green, same filter (`search::`, `browser::`): 174 passed. Neighbours (filtered, custom study, planner, retrievability): 85 passed. testkit parity: 30 passed. clippy `-p jade-core --all-targets`: clean. `cargo fmt --check`: clean. After these runs only a comment in `sqlwriter.rs` changed.

## Decisions
1. The notes-mode Interval **cell** also averaged learning cards (interval 0). It now averages types 2 and 3, as Anki (`browser_table.rs:593-601`), and is empty with none; an all-new note still says "New". Test: `notes_mode_interval_leaves_learning_cards_out`.
2. FSRS Ease, cards mode: cards without a difficulty come first ascending, last descending (Anki's Difficulty column), not "new cards last" as the audit suggested.
3. Anki can't sort notes mode by Stability, Difficulty or Retrievability (`browser_table.rs:237-243`). Jade shows their average there, so it sorts by it; making them unsortable needs an IPC change.
4. Notes mode, descending: notes without the value come last in ascending id order, as the port gives. That also settles Stability and Retrievability of the queued NOTES-DESC-NULL-COLUMNS.
5. CardCount had the same matched-cards fault and is fixed with the group.
6. Two SQL functions in `sqlfuncs.rs` read only the memory state of `cards.data`; a test pins them to `CardData::from_json` and `extract_fsrs_retrievability`.

## Tests changed (pinned the wrong behaviour)
- `order_clause_snapshot_every_column`, `build_query_snapshot_every_column`: the Retrievability, Stability, Ease, Interval, Reps, Lapses and CardModified lines (Anki `mod.rs:355-433` and the `.sql` files above). Stability in cards mode keeps its order; only its SQL text changed.
- `positions_tests`: three more `cards.data` values, helpers made `pub(super)`; `keyed_rows_source…`: two more cases.

## Speed
- Plans: `card_value_columns_plan_like_due` pins with EXPLAIN QUERY PLAN that each column has the Due page's plan (one scan, one `TEMP B-TREE FOR ORDER BY`), both modes, both one-pass forms.
- The machine was at load 10-27, so the bench's absolute times are 3-6 times too high (Due, cards: 300 ms here, 47-50 ms in an earlier quiet report) and **no page is proven under 150 ms**. Compared instead: old and new keys in one process, taking turns, lowest CPU ms of 13, 200k one-card notes, page + total + 50 rows (temporary harness, not committed):

| Column | cards: old → new (Due 192) | notes: old → new (Due 125) | notes, `deck:Default` (Due 232) |
|---|---|---|---|
| Interval | 231 → 229 | 104 → 119 | 178 → 244 |
| Reps / Lapses | 159 → 176 / 181 → 187 | 121 → 127 / 103 → 100 | 170 → 212 / 147 → 207 |
| Card Modified | 228 → 226 | 106 → 109 | 146 → 194 |
| Ease (FSRS) | 267 → 351 | 197 → 271 | 213 → 304 |
| Retrievability | 284 → 297 | 247 → 286 | 241 → 263 |
| Stability | 401 → 369 | 274 → 225 | 318 → 310 |

- Finding 31's columns cost about what the Due page costs. **Slower than before:** a notes-mode search that filters cards (it must read the unmatched cards, as Due does) and Ease with FSRS (it reads `cards.data`). `is:learn` pages in cards mode: 39-52 before and after.
- The notes-mode FSRS averages cost about twice the Due page (70 ms quiet), so they may be near or over 150 ms. Please run `cargo bench -p jade-core --bench browser_first_page -- "sort columns"` in a quiet slot.

## Not run
Bench on an idle machine; the full Rust suite; app tests (no app change); the quick gate (told not to).

## Follow-ups
- Notes mode sorts Deck by the first deck's name; Anki sorts by the number of decks first (`note_decks_order.sql`).
- `prop:r` and the filtered-deck orders could use the faster `fsrs_retrievability`.
- The parity fixture `search.json` has no suspended or buried learning card; adding one needs a run of Anki.

Skills loaded: red-green-proof, m10-performance. Owner answers applied: none for this step.
