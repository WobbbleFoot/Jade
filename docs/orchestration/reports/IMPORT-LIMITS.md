# Report IMPORT-LIMITS: limits on nested and repeated content
**Agent:** core-storage · **Branch:** agent/core-storage/IMPORT-LIMITS · **Base:** lane/base-core@759db5ec
**Status:** DONE

## Summary
All five findings (H1, C2, C3, C4, C7) hold; each had a red test on the unfixed code first. Constants: `crates/core/src/limits.rs` (`MAX_NESTING` = 100, `MAX_RENDERED_BYTES` = 32 MiB); package caps stay in `import_export/package/limits.rs`.
- **H1** Deck names keep at most 100 levels; deeper ones are joined to the last with `-`, never refused: add, rename, edit, move (subdecks too), filtered deck, `.apkg`, `.colpkg`, CSV. `build_deck_tree` never returns more than 100 levels, which bounds everything that recurses over it (counts, Insights, serialising, dropping, the UI). Decks stored deeper are listed next to their parent; Check Database flattens them.
- **C2** The same for tags. The tag tree is built from slices of the names, without copies of every prefix.
- **C3** More than 100 nested sections or parentheses are an ordinary error (`sectionsTooDeep`, `nestedTooDeep`).
- **C4** A side past 32 MiB shows the inline template error (`outputTooLarge`). Clozes, filters, typed answers and LaTeX links stop at the same cap.
- **C7** Media map entries are counted on the raw map, without storing them, before decoding (Latest and legacy).

## Red and green (`limits_tests.rs`, a 2 MiB thread where something recurses)
| Finding | Red without the fix | Green |
|---|---|---|
| H1 tree | SIGABRT (stack overflow) at 3,000 stored levels: `a_collection_that_already_holds_very_deep_decks_opens`. The committed test stores 1,500 (30 s became 7 s); without the fix that fails its depth check instead of overflowing | pass |
| H1 ways in | 6 fail: `.apkg` with the reported 12,000 levels, `.colpkg`, CSV, add/rename/edit/filtered, moved subtree, Check Database | pass |
| C2 | SIGABRT: `a_collection_that_already_holds_a_very_deep_tag_opens_browse`; 2 fail | pass |
| C3 | 3 SIGABRT: sections, stored note type, searches | pass |
| C4 | 3 fail: repeated field, nested clozes, typed answer | pass |
| C7 | `media_map_entries_are_counted_before_they_are_decoded` fails | pass |

Unchanged content: `names_of_real_decks_and_tags_do_not_change` (1 to 12, 30 and 100 levels), `large_real_content_renders_in_full` (8 MiB table, 1,000 nested cloze pairs); both pass with and without the fix.
UI: the Decks page and the browser and tag walks at 100 levels (`decks.test.tsx`, `browser.test.tsx`).

## Checks
- `cargo nextest run -p jade-core --lib` over decks, tags, template, search, cloze, import_export, dbcheck, queue, filtered, stats, notetype: 1085 passed. Two tests were split or made smaller after that run; those and their neighbours ran again, 6 red without the fix and 6 green with it. Clippy `-p jade-core --all-targets -D warnings` on the final code: clean. `cargo fmt`: clean.
- App: Vitest on the touched tests and `src/i18n` (149), ESLint, Prettier, `tsc`: green. `export_bindings` writes the same `bindings.ts`.
- Speed, measured alone in a debug build, median of 3 runs, before and after: deck tree with counts (500 decks) 44.8 and 44.3 ms; tag tree (8,000 tags) 327 and 280 ms; one card side with 40 clozes 0.77 and 0.77 ms; search parse 0.11 and 0.10 ms. The deck tree varied by up to 20 ms between runs, so this shows no slowdown, not a gain. No release build was timed.
- **Not run:** the full Rust suite, parity suite, Playwright, whole-app Vitest, Windows and macOS (the master's full check). Commits 1 to 3 were not compiled one by one, only the final tree.

## Anki lines
- `rslib/src/decks/addupdate.rs:150-167`: adding a deck fails when more than 11 levels are missing. No limit on the total: a package holding every parent imports at any depth (`import_export/package/apkg/import/decks.rs:52-61`). None for tags, sections or search groups.
- ANKI_ANALYSIS §3.7 and §12 now say this and Jade's deviations.

## Decisions
Owner answers applied: A-Q20 (a flattened name is counted in the import log like a cleaned one), A-NAME-JADE, A-ANKI-REF. Skills loaded: none (the step's rules were specific enough).
1. **100, not Anki's 11.** 11 counts missing parents, not levels. As a total it would rename decks that real Anki accepts, on every `.colpkg` restore. As a count of missing parents it would give other names when a package is imported again (the parents then exist).
2. 32 MiB rather than the suggested 16: fields can hold pictures as data URIs, shown on both sides.
3. `from_human_name` doesn't limit: lookups, export and backup need a stored deep name as it is.
4. No existing test or fixture was changed to fit; two UI tests and one Rust module gained cases.

## Requests to master
- `lib.rs` gained one private line, `mod limits;` (your file; no public item).
- Contract: `TemplateIssue` has a new kind `sectionsTooDeep {limit}`, because the note type editor must name this mistake (`ipc.md`, `public-api.txt`, `bindings.ts`, one English string).

## Noticed, not changed
- A collection already holding thousands of nested levels opens, but slowly (its names alone are very large) until Check Database runs.
- `export_decks` lists every parent of every exported deck, so exporting such a collection is slow too.
- A long chain of `hint` filters copies the text once per filter (time, not memory; like C11).
