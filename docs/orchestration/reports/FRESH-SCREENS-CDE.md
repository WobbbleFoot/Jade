# Report FRESH-SCREENS-CDE — Browse, the import result, the new deck's toast and Study follow changes made elsewhere
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/FRESH-SCREENS-CDE · **Base:** d921d922b (master/BATCH-263)
**Status:** DONE

## Rows of V1-WIRING order 8, checked first
| Row | State |
|---|---|
| 10, 38, 75, S-Insights/Today after studying; one central place | done on main by parts a and b (`ipc/queries.ts`; "Insights reads again on the visit after an answer" in `ipc/op-changes.test.tsx`) |
| 13 profile switch | done on main by part b |
| 17 Browse stays old | **part c, here** |
| 12 Browse Imported | **part d, here** |
| 72 = M7 restore's card count | **part d, here** |
| M8 the toast names the real deck | **part d, here** |
| S2 Study | the queue part was done by STUDY-OPTIONS-LIVE (`refreshQueue`); the edited note is **part e, here** |

## What changed
**c. Browse.** It listens with the existing `useOpApplied`.
- Another window's answer, flag or edit: the rows on screen are read again in place.
- Rows added or removed elsewhere, and any change in this window that Browse didn't make (Edit > Undo, import, maintenance): the search runs again behind the table and the results are swapped in one commit. No "Loading", no blank cells; selection, cursor, scroll and inspector stay on their card. `browser_index_of` finds the new rows, so no long id list is fetched. This closes the known gap: a row deleted in another window goes at once.
- The sidebar re-reads itself when decks, tags or note types change.
- `browser/own-ops.ts` tells Browse's own commands from the rest: each claims the one event with its op and changes. The plan's "ignore own events for 250 ms" would have swallowed an Edit > Undo pressed right after an autosave.

**d.** Browse Imported passes `nid:…`, and the frame's sheet is now typed by the sheet itself, so this mismatch no longer compiles. The restore result counts the cards in the collection; if that fails it shows only the title. The "Created" toast reads the saved deck's name back.

**e.** A note or note type edited in another window redraws Study's card on its side. A card that renders the same keeps its frame, so nothing flashes and no audio plays again.

## Evidence
**Green:** 351 passed (all of `features/browser` and `features/import`, plus the touched tests in home and study); `tsc` and ESLint clean.
**Red,** one thing broken at a time:

| Broken | Red |
|---|---|
| Browse hears nothing | 6 of 10 in `browser/refresh.test.tsx` |
| the quiet refresh is the old one | "a row deleted in another window goes, behind the table; the rest stays put" |
| rows found gone aren't asked for again | "a row found gone, then brought back, shows its cells again" |
| Browse's own events aren't claimed | "the Browser's own bulk action searches once" |
| Browse Imported passes bare ids | the `.apkg` results test |
| the media count is shown | "a restore says how many cards there are now…" |
| the typed name is shown | "the toast names the deck as core saved it…" |
| Study ignores an edit elsewhere | "a note edited in another window is drawn anew…" |
| an equal render replaces the card | "refreshCurrent changes nothing for a card that renders the same" |

The Browse ones ran before a last change to how the table reports its rows on screen (an early version read the rows once too often; three existing Browse tests caught it). The change's events in `refresh.test.tsx` are the real core's, from `op-changes.fixture.json`.

## Existing tests changed
`import.test.tsx`: Browse Imported expected an array of ids, which was the bug (row 12); it now expects the exact search text.

## Known limits
- If rows come or go elsewhere while one of Browse's action dialogs is open and the selection can't be followed, confirming closes the dialog and says "The results changed, so nothing was changed" (since BROWSE-r3; revision 2 did nothing there, without a word). Where the selection can be followed, the action runs on the same cards.
- A selection that reaches past the loaded pages (Select All on a long list) is dropped when rows come or go elsewhere, as after an own op today.
- An edit elsewhere that makes a row stop matching the search leaves it listed, as Browse's own edits do.

## Not run
The full suites, Playwright, the gates, the real app: GitHub. No Rust changed.
Skills used from earlier in this session: tdd, react-best-practices.

## Revision 1 (review: seven findings, all right)
Base: master/BATCH-266 merged. One conflict, `session.ts` `refreshCurrent`: both rules kept, so only what changed is redrawn and a changed card's typed answer is compared with the new text.

1. **Lost update.** One refresh at a time; a change during it is read by one more right after.
2. **Selection on another card.** Positions count only if they fit every loaded page of the new results; if not, it tries again, twice, then keeps the selection as ids without showing it on rows until it can tell. A row carried through a refresh also keeps the id it was selected with, and every action uses that id, whatever row it is drawn on. If the two ever disagree, the action says the results changed and does nothing. `carryOver` (sorts and own ops), which had the same weakness before this branch, follows the same rules.
3. **Scroll.** The row at the top of the view stays there and the cursor moves without scrolling. If that row went, the next one left takes its place; if it alone was sorted elsewhere, the view doesn't follow it. Scrolled to the very top, the table stays at the top, so a new first row shows. Done in `ResultsTable`; the shared Table is untouched.
4. **Study.** While the window has no focus, the redraw waits and happens once when it is back (`study/useOnceFocused.ts`; it also looks every 250 ms, since focus that lands straight in the card's frame sends the window no event). `CardFrame` gets a `cardId`: the same card with other text keeps what was typed in its box and plays its audio again only if that side's audio changed. `session.ts` changed only in the merge; `StudyScreen.tsx` by two lines, `Reviewer.tsx` by one.
5. `updateNote` and `findAndReplace` count as adding rows when they changed cards.
6. Many changes make one refresh; while the page is hidden nothing is read, and it catches up once when shown.
7. No sidebar read for an answer or its undo.

**Also different now:** zooming the card no longer plays its audio again, by the same rule.
**Not done, from "Missing parts":** a sync still sends no `op_changes` (needs Rust and its own row; sync isn't in v1), and no test runs a long `nid:` list through core's search.

**Evidence, revision 1.** Green: 918 tests (all of `features/browser` and `features/study`, `CardFrame.test.tsx`, `platform/leave.test.tsx`), `tsc` and ESLint clean. Red: eleven things broken one at a time, each turned its own test red (two refreshes at once, positions trusted by the total, the same in `carryOver`, view not following its row, cursor scrolling to itself, reading while hidden, sidebar after an answer, an edit never adding rows, redraw behind the user, audio again, typed text lost). New tests: 10 in `browser/refresh.test.tsx` (4 of them on the scroll position, the plan's missing test), 3 in `CardFrame.test.tsx`; the Study one now covers focus. No existing assertion got weaker.
Not run: the full suites, Playwright, the gates, the real app (focus between two real windows, and scrolling, which jsdom only imitates).

## Revision 2 (second review; it replaces what revision 1 says in items 2 and 3 about kept ids)
The coordinator's rule: a quiet refresh keeps the selection only when every selected card is seen on a loaded page of the new results at its new place. Else it goes, without a word.

1. **Selection.** `known` is gone; an action takes the ids on show. Selection beyond the loaded pages, Select All, a page that contradicts, a change by the user meanwhile and the last try: dropped. A card that was deleted only leaves the selection. Sorts and the Browser's own actions (`carryOver`) read the whole order anyway: `ResultPages.adopt` takes it for every page not loaded yet, so no page can load later with another card there. Where that order doesn't fit the pages, those two still hold the selection by id, as before this branch.
2. **Scroll.** The row at the top is followed in every case, the last try and a dropped selection included. The cursor's own page is read too; if the cursor can't be confirmed there it goes to none without scrolling.
3. **End of the list.** The position is taken right before the commit and set as an absolute one.
4. **Sidebar.** Only the deck flag of an answer is ignored; a first leech's tag shows. `answerLeech` is new in the real-core fixture.
5. **Card audio.** `keepAudio` (new in the frame protocol): a redraw with the same playlist leaves the sound and the speech alone. The frame remembers that a card's sound is still due, so a render replaced before it was drawn plays once, look-only ones included.
6. **Shift range.** Table takes an optional controlled anchor (`anchorIndex`, `onAnchorChange`; without it nothing changes). Browse carries it with its card; if the anchor's or the cursor's card can't be confirmed, the whole selection goes.

**Tests changed.** `refresh.test.tsx`, "an order that never settles": it pinned the selection held by id, which the new rule drops; it now expects no selection, no action, and that a click acts on the card on show. `decks.test.tsx`, the deck name toast (part d): it was red from the start, because the mock refuses a second "Spanish" and I had not run the file; it now adds "Italian" with the same checks.
**Merging BATCH-287:** a restore now names the profile instead of a number of cards, so the card count of part d and its test went away with that text.

Evidence is in `BROWSE-WIRE-AE.md` (one head for both).
