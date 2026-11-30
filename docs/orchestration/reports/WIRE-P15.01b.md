# WIRE-P15.01b: the Browser uses the paged search command

Status: PARTIAL (bench needs a quiet slot). Branch `agent/ui-authoring/WIRE-P15.01b`, base main `abe47bc2` (no fast-forward needed; it was already the tip).

## Summary
- `Browser` now calls `browserSearchPage` (100 ids per page + total). Page 0's total sizes the grid; only pages within one page of the window are fetched; in-flight pages are shared; the unpaged `browserSearch` is called only to resolve a selection that reaches past the loaded pages.
- New `pages.ts` (`ResultPages`): one search generation's ids, `idAt`, `loadPage` (dedupe), `knownIds`, `resolve`. `api.ts`: `useBrowserTable` (generation counter, `generationRef`, `refresh()` returns the new pages) and `useRowCache(api, pages, columns, mode)` (cells keyed by generation|mode|columns). `ResultsTable` keys rows by index (`getRowKey = identity`); the Table primitive is untouched.
- Selection is `{generation, keys, held}`: indices of one generation. A new search, sort, mode or retry clears it (safety a). After a bulk op or undo the selection is carried over by id (`held`, then re-indexed with one unpaged search in the background), so the existing flow (suspend then mark) still works.
- Bulk actions (`BulkActions.tsx`) take `selectedCount`, `generation`, `resolve(generation, want)`; `stale` shows `browser.actions.stale` (i18n) and does nothing (safety b). Select-all resolves with one unpaged call for that generation's own query, refused if its length differs from page 0's total (safety c).
- Mock: the paged `browserSearchPage` in `scenarios/browser.ts` handles `cid:` and `nid:` in both modes.
- Gallery `hugeApi` / `empty` / `failing` moved to the paged command; existing tests moved from `browserSearch` to `browserSearchPage` (assertions gain `0, 100`). `idsToFetch` in `model.ts` is now unused but kept with its test (not mine to delete a test).

## Owner answers read (line numbers in docs/ANSWERS_FOR_OPEN_QUESTIONS.md)
A-Q24 l.95; A-P06.03 l.134; A-APPLE-WEB-3 l.221; A-NAME-JADE l.239; A-P16.01 l.110; A-Q6 l.59; A-ANKI-REF l.165. Nothing in them changes this step (no user-visible name used; Q6 is for external readers; no network).

## Tests (`paged.test.tsx`, 20 new; 74 pass in the folder)
1 page 0 only + total sizes grid, no unpaged call; 2 pages near window never past total; 3 dedupe + cache; 4 sort refetches page 0; 5 mode refetches page 0; 6 column change re-runs rows only; 7 keyboard over unloaded rows; 8 aria-rowcount/rowindex/aria-busy for unloaded rows; 9 error + Try Again; 10 stale answer ignored; 11 paged mock cid:/nid:; 12 no px/row-height in api.ts/pages.ts/ResultsTable.tsx; 13 refresh refetches page 0. Safety: (a) cleared on generation change, (b) action refuses when results moved mid-flight, (c) select-all uses that generation's unpaged ids once, (c2) length mismatch refuses, (d) an index acts on the id that was in that row, (e) op keeps the same cards selected by id when order changes, (f) the unpaged call uses the pages' query, and a loaded page that disagrees with the unpaged order refuses.
Mutation check: breaking (a) (selection not tied to generation) and (b) (freshness check) turns those tests red.
Honest note: I wrote the tests and the implementation in one pass and first ran them after implementing; the red proof is the two mutations above, plus the existing `bulk.test` failure that exposed the lost-selection-after-op regression (fixed by `held`).

## Gates
`just check-fast`: OK (12 changed files; vitest related 47 files, 543 tests). Quick gate: `G0 PASS — app (16s)`, `G1 PASS — vitest 591 (65s)`, `G8 PASS — brand clean · Rust licences ok (1s)`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (82s)`.

## Decisions, assumptions, surprises
- The "typed but not run" text in the search box is not testable through blur: the SearchField commits on blur, so the (c) test cannot type and focus the grid. The property is covered at unit level (f) because the query lives in `ResultPages`.
- jsdom has no layout, so "End scrolls to the last page and fetches it" is not unit-testable (Table's virtual window does not move). Left to e2e; test 7 covers placeholders instead.
- Active row keeps its index across generations (matches the Table's own highlight); the inspector then shows whatever is at that index in the new result. This is display only; bulk actions never use it.
- Loading state flashes the empty/Loading state on refresh (as `useAsync` did before).
- Cost: every bulk op with a non-empty selection triggers one background unpaged `browserSearch` (about 320 ms at 200k per the plan) to re-index the held ids. Cheaper alternative needs a core "index of id" command; suggest as a CCR only if the bench says it matters.
- Dialog pinning (a dialog opened on one generation confirming on another) was dropped: dialogs are modal, the selection is gone at a new generation, so a confirm resolves empty; the mid-flight race (b) is covered.
- Nothing in `api.ts`/`pages.ts` knows pixels or rows per screen; row heights remain the Table's tokens (test 12).

## Follow-ups
- QUIET SLOT NEEDED: browser_first_page bench (full vs paged, `cid:`, `back:*explanation*`), ~10 min.
- Optional e2e: End key fetches the last page at 200k.

## Bench (quiet slot; `cargo bench -p athena-core --bench browser_first_page`, 200k cards)
Start: `08:19:09 up 2 days, 22:41, load average: 0.63, 1.00, 2.77` / `Mon Nov 30 01:19:09 PM UTC 2026`. End: `08:21:37 up 2 days, 22:43, load average: 1.14, 1.18, 2.58` / `Mon Nov 30 01:21:37 PM UTC 2026`.
- Full (unpaged search sorted by sort field + 50 rows): 286.61 ms [285.95, 287.31]; split: search 292 ms, rows 6.7 ms.
- Paged (LIMIT 50 + 50 rows): 15.09 ms [15.06, 15.13]. About 19x faster; inside the 150 ms budget.
- `back:*explanation*` (200k, unpaged): 26.19 ms [26.06, 26.35].
- One unpaged re-index after a bulk op (the held-id restore) is the "full" search with no rows: about 290 ms at 200k, in the background. Not a separate bench case.
- `cid:`: the bench has no `cid:` case and `crates/core/benches` is outside my paths, so not measured. Suggest the owner of that file adds one (`cid:1,2,3` paged, cards mode).
