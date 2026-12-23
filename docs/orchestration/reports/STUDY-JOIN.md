# STUDY-JOIN

Branch `agent/ui-study/STUDY-JOIN` from BATCH-265 (`8267e7818`): one merge commit per branch, in this order.

| Step | Branch | Merge |
|---|---|---|
| 1 | STUDY-WIRE-A2 `d1bd2a245` | `d0c41a59c` |
| 2 | STUDY-WIRE-B-FIX `33a2558b5`, then K1 (`effffd9b9` red, `4c8160445`) | `540af405c` |
| 3 | STUDY-WIRE-C-fix1 `6e37d308c`, then TYPED-ANSWERS-r2 (`0a99ca1f0` red, `e2b7ffcd6`) | `29e97764d` |
| 4 | MATHJAX-FIX `1708c1b59` | `4b527583a` |
| 5 | CARD-BASE-CSS-FIX `2d08c2f2a` | `0baa797cb` |
| 6 | OPTIONS-WINDOW-a-fix1 `cb0beee63` | `3b7114e06` |
| 7 | KEYS-FOLLOWUP `bca96882c` | `0a59076fc` |
| 8 | IO-PARITY-FIX `e575f805c`, then its real-webview proof (`card_media_proof.rs`) | `17eca9234` |

## Where two sides disagreed
- **Options and queue read again:** `session.refreshQueue()` is the one path, from main's `useOpApplied`, for options saved in
  another window and for a flag undone here. C's second listener, `refreshOptions` and `refreshFlags` are gone. The card,
  its side and its timer stay; an answer in flight counts once. After an undone flag the undo chip goes, as after any refresh.
- **Raised limits (step 6):** Study's end screen still restarts the session, so its numbers are read anew. Mid-session nothing restarts.
- **Links in formulas:** native, only by the user's own act, on the private port, like every link (B's rule over MATHJAX's).
  An SVG link has only its written address, so that is what is compared and opened.
- **Browse preview:** one frame for every row (MATHJAX), with the chords of KEYS-FOLLOWUP.
- **Type-in box keys:** Browse, Find, the flags (KEYS-FOLLOWUP) and F5, all read through `native.ts`.

## K1 and the review's findings
- While the question's box has the keyboard, what the user types goes to it wherever a script puts the focus, until a real
  pointer press elsewhere or a real Tab. If the deck's script removes the box, typing keys go nowhere until then; ↩ reveals.
- The frame takes only trusted messages from its parent. Before, a card could construct one and feed the frame a render.
- Several type-in boxes: the first one is the answer. `useCardKeepsKeys` is on only while a card shows. A card that replaces
  another gives its box the focus unless the user reached a control with Tab or is in a text field.
- An answer, the next card and the first card wait no longer than on main: the options are read beside the card, and a save
  meanwhile no longer makes a starting card wait for a second read (20 ms per call: 61 ms before, 41 ms after, main 41 ms).
- A click the browser makes from a `keypress` or `keyup` alone counts as a key's click (STUDY-WIRE B).
- GitHub's WebKit failure of "a hostile card can't turn a harmless key into a flag": there the focus was still in the type-in box
  at `Meta+1`, and flags did nothing from the box. KEYS-FOLLOWUP lets them out; the test now runs from the box and from the card.

## Tests changed, none weaker
- `runtime.test.ts`: "a grade key still held goes to the host" is now "is dropped, not typed and not sent" (a held "-" would
  bury). The two MathJax link tests (unit and `mathjax.spec.ts`) read the private port and need a trusted click.
- `Reviewer.options.test.tsx`: sends the app's change events instead of invalidating a query; `refreshQueue()` for `refreshFlags()`.
- `type-answer.spec.ts`: no exemption for a digit in the "card" attacks any more.
- `options-window.test.tsx`: the options window's call has main's two new fields. Under an open sheet Deck Options is refused
  (KEYS-GUARD, main's rule); the "Close Import" toast is tested with a sheet that opens while the deck is read.
- `options-window-core.test.tsx`: the dialog's button is "Change Limit" on main, and the app's start may take more than a second.
- `mathjax.spec.ts`: the new text colour is a `.card.nightMode` one, as night colours now beat a deck's day ones (CARD-BASE-CSS).
