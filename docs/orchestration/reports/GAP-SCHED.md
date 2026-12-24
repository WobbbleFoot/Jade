# Report GAP-SCHED — Steps, older FSRS parameters and a true sentence
**Agent:** scheduler · **Branch:** agent/scheduler/GAP-SCHED · **Base:** master/BATCH-295 (7adc71abe)

## Summary
- **G8 (and G6):** saving a preset with other steps, giving a deck another preset and deleting a preset now work out the steps left on that deck's learning and relearning cards again, cards held by a filtered deck included, in the same undo step. Each type of card changes only when its own list did.
- **G7:** `DeckConfig::shown()` puts the parameters scheduling uses in an empty (or refused) FSRS-6 list, so the options screen shows, checks and tunes against them. Saving another option leaves the stored sets as they were. Emptying the field clears the older sets too, so the defaults apply.
- **G26:** cancelling or failing the memory update says that smart scheduling is on. A switch that can't be turned on says so. An error that comes after the switch was written is no longer called "couldn't be changed".

## Reference (tools/parity/anki-ref/rslib/src)
- G8: `deckconfig/update.rs:282`, `:332-362`; `card/mod.rs:252-274`, `:461-475`; cards: `search/builder.rs:132-139`, `search/sqlwriter.rs:173-179`.
- G7: `deckconfig/update.rs:96-106`, `:186-192`.

## Tests added
| Test | What it proves |
|---|---|
| `deckconfig::steps_change_tests` (3) | ANALYSIS §6.2: nine step changes, six of them from Anki's own tests (`update.rs:569-627`); other cards untouched; undo and redo; the three ways in |
| `deckconfig::tests` (3) | G7: the shown set, saving another option, emptying and cloning |
| `fsrs.test.tsx` (5) | G26: cancel, failure, switch refused, error after the write. G7: the older set is shown and sent |

No fixture made by real Anki covers a Deck Options save, so the numbers come from Anki's tests and code.

## Decisions & assumptions
Owner answers applied: A-ANKI-REF, A-NAME-JADE
Skills loaded: tdd
1. A deck whose preset is missing: no change, as in Anki.
2. A refused FSRS-6 list with a usable older set shows the older set, because scheduling uses it. Anki shows the refused one.
3. `config_set_bool` can return an error after writing the switch, so the screen reads the switch back.

## Requests to master
- New words for the designer: `fsrs.recomputeCancelled` "Cancelled. Smart scheduling is on, but some cards may not have memory estimates yet." Now used for the first time: `fsrs.recomputeFailed` "Card memory couldn’t be updated. FSRS is on, but older cards may lack estimates." (it says FSRS where the switch says smart scheduling).

## Risks noticed
- One Save that edits preset A and also moves the deck from A to B adjusts its cards twice (A old, A new, B); Anki compares A old with B once. The screen sends two operations (`api.ts`), so undo is also one step per operation, not per Save.
