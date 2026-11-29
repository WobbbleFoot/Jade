# STUDY-ANSWER-MENU (+ CARDINFO-FOCUS-RETURN): approved plan (ui-study abde754ac12776fa3 phase 1; master PLAN-OK 2026-11-29)

## Key constraint (from phase 1)
Space and 1–4 are bare catalogue keys. Once `showAnswer`/`answerX` have bus handlers, `installKeyboardShortcuts` would take those keys, `preventDefault` them, and bypass the Reviewer's guards: `repeat`, the dialog key guard, and the time-limit sheet. So the new handlers serve the **menu and palette only**. Keyboard input stays on the Reviewer's own path.

## Files
- `features/study/Reviewer.tsx` (about 35 lines). Register `showAnswer`, `answerAgain`, `answerHard`, `answerGood` and `answerEasy` with `useActionHandlers`. Each handler:
  - accepts the sources "menu" and "palette"; returns `DECLINED` for "keyboard"; rejects "program";
  - is a no-op when `limit.open`, or when a modal is open (local `modalOpen()`: `[role=dialog]:not([data-command-palette]), [role=alertdialog]`; check that the palette carries `data-command-palette`);
  - calls `session.reveal()` or `session.answer(rating)`, so the session's phase gates apply.
  `showAnswer` never grades. Two-button mode uses the key mapping: Again → again, Hard/Good/Easy → good.
- `features/study/actions.ts` (2 lines): add the five actions to `FRAME_FORBIDDEN`. This is defence in depth for A-P11.04.
- `features/study/StudyScreen.tsx` (about 12 lines), CARDINFO-FOCUS-RETURN:
  - state becomes `{ cardId, open } | null`;
  - close sets `open: false` and keeps the card id;
  - the lazy sheet stays mounted after its first open, so Base UI restores focus.
  If the ••• opener is recorded as the menu item instead of the ••• button, fall back to focusing the card region ("Card area").
- **GRANTED (platform's files):** `platform/bus.ts` and `bus.test.ts`, about 35 lines:
  - `export const DECLINED = Symbol("declined")`;
  - `ActionHandler` may return it;
  - `dispatch` returns false for a DECLINED result, so `installKeyboardShortcuts` does not `preventDefault`.
  This is additive, and existing handlers keep today's behaviour.
- **GRANTED:** `platform/handlers-coverage.test.ts`: delete the five `STUDY-ANSWER-MENU (proposed)` KNOWN_GAPS lines.

## Tests (red first)
Numbered as in phase 1:
1–9 Reviewer and actions tests:
- `showAnswer` reveals but never grades;
- answer actions do nothing in the question phase and give the right rating after a reveal;
- only one grade per card shown;
- two-button mapping;
- no grade while a dialog or the time-limit sheet is open;
- the palette works while the palette dialog is in the DOM;
- "keyboard" and "program" sources don't grade;
- `frameActionForKey` returns null for Space and 1–4.

10–12 Real keyboard layer:
- Space reveals and then 1 answers once; a `repeat` keydown doesn't answer;
- Space on a button inside the Card Info sheet is not `defaultPrevented`;
- a menu dispatch grades once.

13 `bus.test.ts`: DECLINED, compared with a normal handler and with one returning boolean false.

14 Ratchet: red until the handlers exist, then green.

15–18 Focus return:
- after ••• then Esc, focus is on the "More actions" button;
- after "i" then Esc, focus returns to the card region;
- reopening for the next card fetches that card;
- no dialog is left behind.

The existing WIRE-STUDY-ACTIONS key-guard test stays green.

## Master decisions
- Grant all three platform paths. No fallback.
- The palette lists Show Answer and Again–Easy while studying; in the wrong phase they silently do nothing, like the keys. Accepted.
- Two-button mode: the Hard and Easy menu items grade "good", as keys 2 and 4 do. Accepted.
- A menu grade while a sheet is open silently does nothing. Accepted.
- No 250 ms delay on the menu path: native menu events can't be forged by card JS. The frame route stays closed twice: by the keyboard-source decline and by FRAME_FORBIDDEN.
- If the jsdom focus test can't reproduce Base UI's focus handling, assert `document.activeElement` and say so.
- The Edit sheet's own unmount pattern belongs to the editor owner, in EDITNOTE-OUTSIDE-STUDY.
- MODAL-KEY-GUARD (keyboard-path part, about 60 lines, platform) is a separate step, queued. Native-menu policy comes later.

## Build
- Base: main after WIRE-STUDY-ACTIONS and WIRE-DECKOPTIONS merge.
- Merge before AW-REF (P19.04). Name the tests in the report.
- Size about 330 lines: about 65 source, about 265 tests.
