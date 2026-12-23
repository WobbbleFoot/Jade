# Report BROWSER-SORT — browser sort keys, states and card properties as Anki
**Agent:** queues-search · **Branch:** agent/queues-search/BROWSER-SORT · **Base:** lane/base-core@759db5ec5
**Status:** DONE with a fix round on `agent/queues-search/BROWSER-SORT-fix` (on top of 882f3188c); the 150 ms budget is not measured on an idle machine (see Speed)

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
- **Fix round.** The review was right that the FSRS keys were too dear: a JSON parse per card. `plain_memory_data` (`sqlfuncs.rs`) now reads the form Jade and Anki write directly; any other document still goes to the parser, so no result changes. Red with the reader stubbed out: 10 run, 2 failed (`stored_card_data_takes_the_direct_reader`, `direct_reader_never_differs_from_the_parser`: every one-byte change of a stored document). Green (`search::`, `browser::`): 176 passed; clippy `--all-targets` and fmt clean.
- Measured in one release process, taking turns, 200k one-card notes, FSRS on, page + total + 50 rows, 2 passes of 30 (temporary harness, not committed). Load was 11-17, so times are upper bounds. "x Due" = median over Due's median, worse pass; "lowest" = fastest wall ms seen:

| Column | notes, no search: x Due, before → after | lowest after | notes, `deck:Default`: x Due (lowest) | cards: x Due (lowest) |
|---|---|---|---|---|
| Due | 1 | 124 | 1 (190) | 1 (164) |
| Ease (FSRS) | 1.61 → 1.28 | 136 | 1.38 → 1.16 (212) | 1.46 → 1.21 (198) |
| Stability | 1.64 → 1.27 | 135 | 1.39 → 1.17 (237) | 1.48 → 1.27 (226) |
| Retrievability | 1.73 → 1.43 | 175 | 1.47 → 1.24 (271) | 1.66 → 1.34 (258) |
| Interval, Reps, Lapses, Card Modified | 0.83-0.93 | 100-113 | 0.90-0.96 (161-193) | 0.94-1.02 (177-205) |

- **Notes, no search:** every changed column but Retrievability ran under 150 ms even on the loaded machine. Retrievability is inferred only: 1.43 x the quiet Due page (91.2 ms, ARCHITECTURE §7) is about 130 ms.
- **Cards:** inferred: at most 1.34 x the quiet Due page (50.1 ms) is about 67 ms.
- **Notes with a search that matches every card (`deck:Default`): not shown in budget.** Due alone is 107-138 ms quiet in a similar bench (ARCHITECTURE §7), so Ease comes to 124-160 ms and Retrievability to 132-171 ms. If the quiet bench confirms that, making the FSRS columns unsortable in notes mode as Anki does (`browser_table.rs:237-243`, an IPC change) or accepting the figure is the owner's call.
- **Slower than before this step** (first round, CPU ms at load 10-27): notes mode with a search that filters cards, for example Reps with `deck:Default` 170 → 212 and with `is:learn` 59 → 93, because it must read the unmatched cards, as Due does.
- To settle it: `cargo bench -p jade-core --bench browser_first_page -- "sort columns"` in a quiet slot.

## Not run
Bench on an idle machine; the full Rust suite; app tests (no app change); the quick gate (told not to). In the fix round the neighbour and testkit parity runs were not repeated.

## Follow-ups
- **Needs a queued step:** notes mode sorts Deck by the first deck's name among the matched cards, though the cell shows a deck count; Anki sorts by `COUNT(DISTINCT did)`, then the deck (`note_decks_order.sql`). Not in finding 31, so left alone.
- `prop:r` and the filtered-deck orders could use the faster `fsrs_retrievability`.
- The parity fixture `search.json` has no suspended or buried learning card; adding one needs a run of Anki.

Skills loaded: red-green-proof, m10-performance. Owner answers applied: none for this step.
