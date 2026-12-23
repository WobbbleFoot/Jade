# Report BROWSE-WIRE-AE — Find, Card Info and a deck's page work in Browse; the note being typed in is left alone
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/BROWSE-WIRE-AE, on top of agent/ui-authoring/FRESH-SCREENS-CDE @ 3886a8657
**Status:** DONE without #30

## Rows
| Row | State |
|---|---|
| #21, #70 (M5), #71 (M6), #80, #81 (M10) | done earlier by BROWSE-WIRE b + c |
| HOST-WIRE | did none of #18, #19, #23, #30; it opened Browse on a search from Add and exports the selection |
| #18 Find | **here** |
| #19 Card Info | **here** |
| #23 deck page | **here** |
| #30 occlusion editing | waits for IO-PARITY (not in this base), as decided |

## What changed
- **#18:** Edit > Find and the toolbar's Search put the focus in Browse's search box with its text selected. Elsewhere they open the palette as before.
- **#19:** Card Info shows the card under the cursor; in notes mode the note's first card; without a row, "No card selected". What is typed in the inspector is saved first, because Card Info's Edit reads the note from core. Browse's own window gets the approved `cmds-stats-card`.
- **#23:** Browse Deck opens Browse on the search core writes for the deck's name (`searchBuild`), so quotes, `_` and `*` in names are right. The deck is no longer made current for it.
- **Inspector (ASK-FOLLOWUP's guard and the background refreshes).** The refresh itself never remounted the editor. But any note added, deleted or edited anywhere did: the form was saved, locked and built anew, which took the focus and a half-typed tag. Now the editor first asks core whether its own note or note type changed, and does nothing if not. If it did change, a half-typed tag is committed and saved before the form reloads. This also keeps the "couldn't be saved" question open when something unrelated happens.
