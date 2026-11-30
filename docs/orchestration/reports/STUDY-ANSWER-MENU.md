# Report STUDY-ANSWER-MENU (+ CARDINFO-FOCUS-RETURN) — Study menu answer items; focus return from the study Card Info sheet

**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-ANSWER-MENU · **Head:** see `git log` (report commit) · **Base:** main@a5537fd
**Status:** DONE

## Summary

- The Study menu's Show Answer, Again, Hard, Good and Easy items (and the same entries in the command palette) now reach the session. `Reviewer.tsx` registers the five actions with `useActionHandlers`. They serve the sources "menu" and "palette" only; "keyboard" and "program" return the new `DECLINED`. They do nothing while `limit.open` or while a dialog/alertdialog other than the palette is in the DOM. They call `session.reveal()` / `session.answer()`, so phase gates and one-grade-per-card apply. Two-button mode uses the key mapping (Again → again; Hard, Good, Easy → good).
- Keys stay on the reviewer's own guarded path (repeat, dialog and time-limit guards). `platform/bus.ts` (granted) gained `export const DECLINED = Symbol("declined")`; `ActionHandler` may return it; `dispatch` returns false for it, so `installKeyboardShortcuts` does not `preventDefault`. Additive: existing handlers behave as before.
- `actions.ts`: the five actions added to `FRAME_FORBIDDEN` (card JS can never reach them through a forged frame key; A-P11.04 defence in depth).
- CARDINFO-FOCUS-RETURN: `StudyScreen` keeps the lazy Card Info sheet mounted after its first open (`{ cardId, open } | null`; close sets `open: false`, the next open replaces the card), so Base UI restores focus and plays the exit. `Reviewer` parks focus on the "Card area" region before calling `onCardInfo` when nothing is focused (the `I` key), so there is an opener to go back to.
- Ratchet: the five `STUDY-ANSWER-MENU (proposed)` KNOWN_GAPS lines are deleted (the only edit to `handlers-coverage.test.ts`).
- "Done when": plan tests 1–18 all present and green (named below). Tests that were red first: 1, 3, 4, 5, 6, 6b, 7, 8, 9, 11\*, 12, 13, 14, 16. Tests 2, 10, 10b, 15, 17, 18 were already green on the base (see Decisions 5): they are regression guards. The WIRE-STUDY-ACTIONS key-guard test stays green.
  (\*11 was red only because of a wrong assertion of mine, see Decisions 6; as a behaviour test it also passed before the change.)
- Quick gates: PASS. `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (385s)` (G0 app, G1 vitest 1786 tests, G8 brand/licences), re-run in full after a lint fix (an `ActionHandler` void-in-union eslint disable with reason) and a tsc fix (typed `vi.fn<ActionHandler>` in `bus.test.ts`).
- e2e: one spec could be affected (reviewer keys with the new bus handlers present): `e2e/a11y/keyboard.flows.spec.ts`, run alone once: 27 passed (1.7 min). The full Playwright suite is left to hosted CI.

## Tests added

| Test / suite                                                                                                                               | What it proves                                                                                                                  | RULE / doc §                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `features/study/ReviewerAnswerMenu.test.tsx` > "Study menu: Show Answer" > reveals the card and never grades it (1)                        | `showAnswer` from the menu reveals; a second one changes nothing; no answer is recorded                                         | DESIGN_SYSTEM §5.3           |
| …> "Study menu: answers" > do nothing while the question is showing (2)                                                                    | wrong phase: silent no-op, like the keys                                                                                        | §5.3                         |
| …> grade the card shown with the matching rating after a reveal (3)                                                                        | Again/Hard/Good/Easy → again/hard/good/easy                                                                                     | §5.3                         |
| …> give one grade per card shown, however many items fire (4)                                                                              | three grades dispatched in one tick (menu, menu, palette) give one answer                                                       | A-P11.04                     |
| …> follow the two-button key mapping (5)                                                                                                   | Again → again; Hard/Good/Easy → good                                                                                            | A-Q18 modes                  |
| …> "Study menu: modal guard" > does not grade or reveal while a dialog or alert dialog is open (6)                                         | `[role=dialog]` and `[role=alertdialog]` pause the menu                                                                         | WIRE-STUDY-ACTIONS key guard |
| …> does not grade while the time-limit sheet is open (6b)                                                                                  | time-limit sheet pauses the menu like the keys                                                                                  | A-P11.04 / P11.05b           |
| …> works from the palette while the palette's own dialog is in the DOM (7)                                                                 | `[data-command-palette]` dialog does not count as a modal                                                                       |                              |
| …> "Study menu: sources" > decline the keyboard and reject program dispatches (8)                                                          | keyboard/program return unhandled (false) and do not reveal or grade                                                            | ADR-0006, A-P11.04           |
| `features/study/actions.test.ts` > never maps Space or 1-4 to an answer action (9)                                                         | `frameActionForKey` returns null for Space, 1–4 (linux and mac)                                                                 | A-P11.04                     |
| `ReviewerAnswerMenu.test.tsx` > "…real keyboard layer" > Space reveals, then 1 answers exactly once; a repeat keydown does not answer (10) | real `installKeyboardShortcuts` + Reviewer: one grade, repeat ignored, Space is `defaultPrevented` once handled by the reviewer | §5.3                         |
| …> a held Space does not reveal and answer in one go (10b)                                                                                 | repeat Space after reveal does not grade                                                                                        | §5.3                         |
| `StudyScreen.test.tsx` > "StudyScreen actions" > Space on a button inside the Card Info sheet is not defaultPrevented (11)                 | with the real layer installed (`installCommandBus`) the answer handlers do not take Space inside a sheet                        | WIRE-STUDY-ACTIONS           |
| `ReviewerAnswerMenu.test.tsx` > a menu dispatch grades once even with the keyboard layer installed (12)                                    | no double grade menu + layer                                                                                                    |                              |
| `platform/bus.test.ts` > lets a handler decline: dispatch is false and the key keeps its default (13a)                                     | DECLINED → dispatch false, key not `preventDefault`ed                                                                           |                              |
| `platform/bus.test.ts` > treats a normal handler and one returning false as handled (13b)                                                  | unchanged behaviour for `undefined` and `false` returns                                                                         |                              |
| `platform/handlers-coverage.test.ts` > every catalogue action has a handler or a known-gap entry (14)                                      | red with the five gap lines deleted until the handlers existed; green now                                                       | handlers ratchet             |
| `StudyScreen.test.tsx` > "Card Info focus return" > goes back to the ••• button after opening from the menu and pressing Esc (15)          | focus on "More actions" after close                                                                                             | WCAG 2.4.3                   |
| …> goes back to the card area after opening with I and pressing Esc (16)                                                                   | focus on the "Card area" region                                                                                                 | WCAG 2.4.3                   |
| …> fetches the next card's info when reopened for the next card (17)                                                                       | `statsCard` called for card 1 then card 2                                                                                       |                              |
| …> leaves no dialog behind, however often it is opened and closed (18)                                                                     | no `[role=dialog]` left in the DOM after three open/close cycles                                                                |                              |

apple-designer: keep these green in AW-REF (all are behaviour tests; they select by role and name, not by class).

## Decisions & assumptions

Owner answers applied: A-P11.04 (card JS cannot forge answers: keyboard-source decline + `FRAME_FORBIDDEN`, test 8/9), A-Q18 (two-button mapping as the keys), A-APPLE-WEB / A-APPLE-WEB-2 (behaviour only, existing classes only, no styling), A-AW-MERGE (tests named for AW-REF), A-P16.01, A-ANKI-REF (key mapping as the reviewer's keys; no scheduling change), "all" set.
Skills loaded: impeccable, accessibility-compliance, break-ui, tauri-frontend-events, vitest-v4.

1. **"Rejects program" is implemented as DECLINED too.** The plan says "returns DECLINED for keyboard; rejects program". A program dispatch means "something in the app did it, not the user"; returning DECLINED reports it as unhandled (false) and does nothing, which is what "reject" needs. Nothing in the app dispatches these five actions with "program" today (auto-advance calls `session` directly).
2. **Modal guard selector** `[role="dialog"]:not([data-command-palette]), [role="alertdialog"]` is a module-level `modalOpen()` in `Reviewer.tsx`. The palette's Base UI popup carries `data-command-palette` (`app-frame/CommandPalette.tsx:322`), checked. The Voice dialog (`runActionKey.voiceDialog`) is a dialog, so it pauses the menu too.
3. **No MODAL-KEY-GUARD work.** The keyboard-path part (catalogue keys such as O, E, flags reaching the bus while a sheet is open) is the separate queued step.
4. **Focus parking lives in `Reviewer.tsx`, not `StudyScreen.tsx`.** The plan said "fall back to focusing the card region ('Card area')" and put the file change in StudyScreen. The card region's ref (`scroller`) is in the Reviewer, so wrapping `onCardInfo` there is a 4-line change with no DOM query, and it keeps the `StudyScreen.tsx` diff to the sheet state only (the EDITNOTE-OUTSIDE-STUDY lane edits one line of that file).
5. **Tests that could not be red first.** On this base, the focus tests 15, 17, 18 already passed (the sheet's opener memory returns to the ••• button even with the unmount-on-close pattern, and the unmount leaves nothing behind) and 10/10b/2 passed because the reviewer's key path was already guarded. They guard the new behaviour (`DECLINED` and the keep-mounted state change could regress them). Only 16 was red for the focus part. Not fakeable: the jsdom focus tests assert `document.activeElement` (`toHaveFocus`), which is what Base UI sets; no Base UI internals are mocked.
6. **Test 11's assertion.** While the sheet is open the screen behind is `aria-hidden`, so the "Show Answer" button check needs `{ hidden: true }`. The behaviour assertion (`defaultPrevented === false`, no answer) is the load-bearing one.
7. **Palette lists the five items while studying** and silently does nothing in the wrong phase (master decision, accepted). A menu grade while a sheet is open silently does nothing (accepted).
8. **Not done, by plan:** no 250 ms delay on the menu path; native-menu policy (the native Study menu items carry Space and 1–4 as accelerators; if the OS menu delivers those as `menu` events on macOS/Linux they are guarded only by phase, modal and limit checks, not by `repeat`). Flagging it for the native-menu policy step: worth checking in a real Tauri build that a held Space does not arrive as repeated `menu_action` events.
9. **`handlers-coverage.test.ts`:** only the five lines deleted.

## Requests to master

- Dependencies: none.
- CCRs: none. (`ActionHandler` return type widened additively by `| typeof DECLINED`; granted.)
- Cross-path edits: only the granted `platform/bus.ts`, `bus.test.ts`, `handlers-coverage.test.ts`.
- Integration: EDITNOTE-OUTSIDE-STUDY also edits `StudyScreen.tsx` (one line, `onNoteSaved`) and `CardInfoSheet.tsx`; my `StudyScreen.tsx` change is confined to the `info` state, the `onCardInfo` prop and the `<LazyCardInfoSheet>` block.
- Follow-up: the native-menu question in Decisions 8.

## Risks noticed

- `DECLINED` is a `Symbol`: a handler returning a Promise that resolves to it is not recognised (sync only). All current handlers that use it are sync.
- The five handlers sit on the reviewer's `useActionHandlers` stack: while the Reviewer is mounted they shadow any frame handler for those actions (there is none; the ratchet confirms).

## What to click in `just dev`

1. Open a deck and press Study (or "Study now"). The question shows.
2. In the macOS/Linux menu bar: Study > Show Answer: the answer appears and no grade is recorded. (In the browser mock there is no native menu: use the command palette, ⌘/Ctrl+K, and type "Show Answer".)
3. Study > Good (or palette "Good"): the card is graded Good and the next question appears. Choose Again/Hard/Easy the same way on later cards.
4. On a question (not revealed) choose Study > Good: nothing happens, like pressing 3.
5. Turn on Settings > Study > two-button mode: Study > Hard grades Good (like key 2).
6. Press `i` (Card Info opens), then Esc: focus returns to the card area (a focus ring around the card). Open ••• > Card Info, then Esc: focus returns to the ••• button. While Card Info is open, the Study menu's answer items do nothing.
7. Keys still behave: Space reveals, 1–4 grade; hold Space and it does not reveal-and-grade in one go.

## Screenshots (UI steps)

None: no visual change (behaviour only, existing classes, no styling).
