# Report IMPORT-LIMITS: limits on nested and repeated content
**Agent:** core-storage · **Branch:** agent/core-storage/IMPORT-LIMITS · **Base:** lane/base-core@759db5ec
**Status:** DONE, with one fix round after review (on `agent/core-storage/IMPORT-LIMITS-fix1`, see below)

## Summary
All five findings (H1, C2, C3, C4, C7) hold; each had a red test on the unfixed code first. Constants: `crates/core/src/limits.rs` (`MAX_NESTING` = 99, `MAX_RENDERED_BYTES` = 32 MiB); package caps stay in `import_export/package/limits.rs`.
- **H1** Deck names keep at most 99 levels; deeper ones are joined to the last with `-`, never refused: add, rename, edit, move (subdecks too), filtered deck, `.apkg`, `.colpkg`, CSV. Sync copies rows as they are. `build_deck_tree` never returns more than 99 levels, which bounds everything that recurses over it (counts, Insights, serialising, dropping, the UI). Decks stored deeper are listed next to their parent; Check Database flattens them.
- **C2** The same for tags. The tag tree is built from slices of the names, without copies of every prefix.
- **C3** More than 99 nested sections or parentheses are an ordinary error (`sectionsTooDeep`, `nestedTooDeep`).
- **C4** A side past 32 MiB shows the inline template error (`outputTooLarge`). Clozes, filters, typed answers and LaTeX links stop at the same cap.
- **C7** Media map entries are counted on the raw map, without storing them, before decoding (Latest and legacy).

## Red and green (`limits_tests.rs`, a 2 MiB thread where something recurses)
| Finding | Red without the fix | Green |
|---|---|---|
| H1 tree | SIGABRT (stack overflow) at 3,000 stored levels: `a_collection_that_already_holds_very_deep_decks_opens`. The committed test stores 1,500; without the fix that fails its depth check instead of overflowing | pass |
| H1 ways in | 6 fail: `.apkg` with the reported 12,000 levels, `.colpkg`, CSV, add/rename/edit/filtered, moved subtree, Check Database | pass |
| C2 | SIGABRT: `a_collection_that_already_holds_a_very_deep_tag_opens_browse`; 2 fail | pass |
| C3 | 3 SIGABRT: sections, stored note type, searches | pass |
| C4 | 3 fail: repeated field, nested clozes, typed answer | pass |
| C7 | `media_map_entries_are_counted_before_they_are_decoded` fails | pass |

Unchanged content: `names_of_real_decks_and_tags_do_not_change` (1 to 12, 30 and 99 levels), `large_real_content_renders_in_full` (8 MiB table, 1,000 nested cloze pairs); both pass with and without the fix.

## Fix round (all three findings of the review hold)
1. **Subdecks moved past the limit** (`decks/update.rs`): a flattened subdeck could take the name of a sibling that wasn't written yet, and the move failed. Flattened names are now written last. Red: `a_flattened_subdeck_never_takes_the_name_of_another` ("UNIQUE constraint failed: decks.name"). `.colpkg` and Check Database already did it in a safe order.
2. **Full names of deeper decks** (`decks/tree.rs`): such a node now holds every level below the node it hangs from, so the joined names are the stored ones (Change Deck, the Browse sidebar, Insights). Past 99 more levels the id stands for all but the last: at 12,000 stored levels the tree is 2.2 MB of JSON, and full names alone would be about 216 MB (calculated). Such a label is unique, but it is not the stored name, so clicking it in the sidebar finds nothing. Inline rename on the Decks and deck pages replaced only the last level; it now replaces the node's name. Red: `names_joined_along_the_tree_are_the_stored_names`, `a_deck_far_past_the_limit_is_never_shown_as_another_one`; UI: `decks.test.tsx`, `deck.test.tsx`, `model.test.ts`.
3. **Anki's own limit** (`limits.rs`): 99, not 100, for all four kinds; ANKI_ANALYSIS corrected. Red: `the_deck_tree_is_as_deep_as_ankis`. `deeply_nested_searches_are_an_ordinary_search_error` (new in this step) assumed an even limit and now works out the expected count.
- **Missing part, 12,000 stored levels:** run once in a debug build (`a_collection_with_as_many_stored_levels_as_reported_opens`, ignored by default). It opens in 1 ms; the counts tree, plain tree, tag tree and Insights together take 194 s (3 to 5 s at 1,500 levels), without overflow. A release build was not timed.
- **Missing part, sync:** confirmed, `sync_apply_small` writes deck and tag rows as they are. Left so on purpose: both sides must hold the same names. `deep_names_that_arrive_by_sync_keep_their_name_and_open` covers it (passes with and without this round); ANKI_ANALYSIS §3.7 now says it.

## Checks
- **This round:** `cargo nextest run -p jade-core --lib` over limits, decks, tags, template, search, cloze, import_export, dbcheck, queue, filtered, stats, notetype, sync_client: 1,125 passed, 1 failed (the search test above); after correcting it, limits, decks and the note type lint ran again, all green. Clippy `-p jade-core --all-targets -D warnings`, `cargo fmt`: clean on the final code. App: Vitest on the touched tests and `src/i18n`, `tsc`, ESLint, Prettier: green. `export_bindings` changed one comment; `public-api.txt` is unchanged.
- **Speed, first round** (debug build, median of 3, before and after): deck tree with counts (500 decks) 44.8 and 44.3 ms; tag tree (8,000 tags) 327 and 280 ms; one card side with 40 clozes 0.77 and 0.77 ms; search parse 0.11 and 0.10 ms. This round adds one short scan of each deck's name to the tree and was not timed again.
- **Not run:** the full Rust suite with `crates/core/tests/it`, the parity suite, Playwright, whole-app Vitest, Windows and macOS (the master's full check); any release build. The commits were not compiled one by one, only the final tree.

## Anki lines
- `rslib/src/decks/tree.rs:36-38`: the deck tree has at most 99 levels; a deeper deck keeps its name and is shown next to its parent. The first round missed this and took 100.
- `rslib/src/decks/addupdate.rs:150-167`: adding a deck fails when more than 11 levels are missing. Neither limits the stored name (`import_export/package/apkg/import/decks.rs:52-61`). None for tags, sections or search groups. ANKI_ANALYSIS §3.7 and §12 now say this and Jade's deviations.

## Decisions
Owner answers applied: A-Q20 (a flattened name is counted in the import log like a cleaned one), A-NAME-JADE, A-ANKI-REF. Skills loaded: none.
1. **99, the depth of Anki's deck tree, not its 11.** 11 counts missing parents, so the same package imported again would give other names. One value for all four kinds.
2. 32 MiB rather than the suggested 16: fields can hold pictures as data URIs, shown on both sides.
3. `from_human_name` doesn't limit: lookups, export and backup need a stored deep name as it is. Sync doesn't either: both sides must hold the same names.
4. No test or fixture from before this step was changed to fit.

## Requests to master
- **Branch:** the builder's worktree still has `agent/core-storage/IMPORT-LIMITS` checked out and my session may not touch another worktree, so the fix commits are on `agent/core-storage/IMPORT-LIMITS-fix1`, cut from `db4cd6486`. The step branch can be fast-forwarded to it.
- `lib.rs` gained one private line, `mod limits;` (your file; no public item).
- Contract: `TemplateIssue` has a new kind `sectionsTooDeep {limit}` (`ipc.md`, `public-api.txt`, `bindings.ts`, one English string). `DeckTreeNode.name` has several levels for a deck past the limit (`ipc.md`, a comment in `bindings.ts`).

## Noticed, not changed
- `export_decks` lists every parent of every exported deck, so exporting a collection with thousands of stored levels is slow.
- A long chain of `hint` filters copies the text once per filter (time, not memory; like C11).
