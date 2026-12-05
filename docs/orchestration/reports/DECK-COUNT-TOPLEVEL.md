# DECK-COUNT-TOPLEVEL — report (Apple Designer)

**Status:** PARTIAL — built, gates and pictures green; the master's review and the owner's check pending.
**Branch:** `agent/apple-designer/DECK-COUNT-TOPLEVEL` from origin/main `97537466`. Done by me (a tiny edit; no helper).
**Owner:** "there are only 4 decks but under the Decks header, it shows 6 total" → choice "Top-level only" (2026-12-05, via the master). Helper's note: `docs/helper/DECK-COUNT-MISMATCH.md` (record).

## Change (`3f8ec1a1`)
- `features/home/DecksScreen.tsx`: the lead passes `load.tree.children.length` instead of the recursive `deckCount`. `home.decks.pageLead` is unchanged ("4 decks, nothing due today.").
- `features/home/model.ts`: `total`'s doc comment no longer says the Decks page leads with it (`deckCount` stays; Today's "All decks"/"Your deck" link uses it).
- `docs/DESIGN_SYSTEM.md` §5.1 (A-HOME-DECKS-LINK line) and §5.1a (the lead rule).
- **Hidden rows:** the count and DeckList read the same array (`root.children`). An empty Default is removed by core before the UI sees it (`crates/core/src/decks/tree.rs:182` `hide_default_deck`, called at `:259`), Anki parity; the new test also pins the number to the rendered level-1 rows.

## Tests
- **Changed, before → after:** `decks.test.tsx` "leads with every deck in the collection, subdecks included" (expected `store.decks.length`) → "leads with the top-level decks only: the rows the list shows" (expects the number of `aria-level="1"` tree items, equal to the store's top-level decks, with a guard that the mock has subdecks so a whole-tree count can't pass).
- Red on main (`Unable to find … /^4 decks?, /`), green with the fix, revert-red (main's `DecksScreen.tsx` back → red again).
- vitest `src/features/home`: 4 files, 97/97. eslint, prettier, typecheck clean.

## Gates
- Quick PASS G0 G1 G8. G7 PASS: total 2,442,135 B (+2 B), startup 542,804 B (unchanged).
- Pictures (slot, 19:51Z, load 4.0): `gallery.visual -g "decks|frame"` `=all`. 8 rewritten, each differing only in the lead line's box (x 89–419, y 188–208; 2,432–3,204 px YIQ): decks light/dark/light-hc, deep-jade light/dark, decks-worst light/dark/light-hc. Viewed `decks-light`: "7 decks, 14 cards due today." → "4 decks, 14 cards due today." over 4 top-level rows (Biology, Default, Japanese, Spanish). `frame-light` (456 px, the gate's self-check: "Expected to fail, but passed" after the rewrite) and `frame-reduced-motion` (0 px) restored. Two no-update runs: 23/23 each.

## Review round 1 (master: CHANGES_REQUESTED; fixed by me, `d1fd9e59`)
1. **Today's link:** `TodayTiles.total` (whole tree) → `topLevel` (`root.children.length`); `TodayScreen` passes it to `decks.all`. One top-level deck with a subdeck now says "Your deck" on Today and "1 deck" on Decks. The now unused `deckCount` and its unit test are removed.
2. **Decks test:** exact "N decks, " (no `s?`); new case "1 deck, " for one top-level deck with two subdecks.
3. **model.test comment** fixed with the rename.
- **New tests:** home.test "says "Your deck" for one top-level deck, even with subdecks"; decks.test "says "1 deck" …". All three new/changed DECK-COUNT tests red against main's sources, green here.
- **Changed, before → after:** model.test `todayTiles` `total: 6` → `topLevel: 4`, `total: 12` → `topLevel: 12`; "counts every deck under the root, at every level" removed with `deckCount`.
- **Pictures:** none expected to move: the gallery's Today trees have 200 top-level decks (worst), the mock's 4 (typical), 2, or one Default with no subdecks (empty), so `decks.all` gives the same word as before in each.
- vitest `src/features/home` 4 files 98/98; eslint, prettier, typecheck clean; quick PASS G0 G1 G8; G7 PASS total 2,442,096 B (−39 B vs the first version), startup 542,804 B.
