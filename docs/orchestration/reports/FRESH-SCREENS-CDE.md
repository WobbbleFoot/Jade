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
- If rows come or go elsewhere while one of Browse's action dialogs is open, confirming says "The results changed, so nothing was changed", as after a new search. Nothing wrong is done; the user repeats it.
- A selection that reaches past the loaded pages (Select All on a long list) is dropped when rows come or go elsewhere, as after an own op today.
- An edit elsewhere that makes a row stop matching the search leaves it listed, as Browse's own edits do.

## Not run
The full suites, Playwright, the gates, the real app: GitHub. No Rust changed.
Skills used from earlier in this session: tdd, react-best-practices.
