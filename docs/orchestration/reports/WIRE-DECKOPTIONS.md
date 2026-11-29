# Report WIRE-DECKOPTIONS — the deck "Options" button does nothing (R29)
**Agent:** platform · **Branch:** agent/platform/WIRE-DECKOPTIONS · **Head:** 9291313 (code; the report and notes are the next commit) · **Base:** main@6c42b38
**Status:** DONE

## Summary
- Root cause: `openDeckOptions` had no default handler. Only the Study screen registered one, and its fallback toasts "isn't available". So the deck page "Options" button and Today's row-menu "Options" dispatched into nothing (`dispatch` returned false).
- Fix (one line, `app/src/platform/windows.ts`): `openDeckOptions: "deckOptions"` in `WINDOW_ACTIONS`, with a comment that the window shows the current deck and takes no parameter. `registerDefaultHandlers` already maps every entry to `openWindow(kind)`. No Rust or capability change: the action has a bare "O" key and no native accelerator (A-Q18 holds), `windows_open` is in `cmds-base`, and `commands-deck-options.json` covers the window.
- Decision D (option 1, accept): bare "O" now opens Deck Options for the current deck from any main-window screen, like "I" does for Card Info. Pinned by a test.
- New ratchet `handlers-coverage.test.ts` (master-approved): a dispatched action literal or a catalogue action with no handler fails CI, with an allowlist that carries the follow-up step ids and fails when stale, plus non-vacuity controls.
- "Done when":
  - Tests red before the fix, green after: yes. Before (fix removed): `windows.test.ts` 3/3 failed, `deck-options-wire.test.tsx` 2/2 failed (only `decksSetCurrent` was called, `windowsOpen` never), ratchet "every dispatched action literal..." failed with `[ 'openDeckOptions' ]`. After: `src/platform` 7 files, 45 tests pass; with `src/app-frame`, `features/deck`, `home`, `study`: 37 files, 313 tests pass.
  - Ratchet non-vacuity control: yes (6 seeded cases, below).
  - Quick gate: PASS (G0, G1 vitest 1731, G8).
  - "What to click in `just dev`": below.
- Quick gates: G0 PASS, G1 PASS (vitest 1731), G8 PASS.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `platform/windows.test.ts` "maps Deck Options to its window and label" | `WINDOW_ACTIONS.openDeckOptions === "deckOptions"`, `windowLabel("deckOptions") === "deck-options"` | A-Q18 |
| `platform/windows.test.ts` "opens the Deck Options window from the bus, with no parameter" | `registerDefaultHandlers(bus)` then `dispatch("openDeckOptions","program")` returns true and calls `windowsOpen({window:"deckOptions"})` | |
| `platform/windows.test.ts` "opens Deck Options from the bare O key on any main-window screen" | Decision D: the bare "O" keydown on the real bus opens the window | decision D |
| `platform/deck-options-wire.test.tsx` "deck page: Options..." | `DeckOverview` "Options" calls `decksSetCurrent(deckId)` then `windowsOpen({window:"deckOptions"})`, in that order | |
| `platform/deck-options-wire.test.tsx` "Today row menu: Options..." | Same through `TodayScreen`'s row context menu (it was easy to drive, so kept) | |
| `platform/handlers-coverage.test.ts` (12 tests) | Scans non-test sources. Dispatch literals (`dispatch("x")`, `current("x")`, `withCurrent(id,"x")`) need a handler in `WINDOW_ACTIONS`, `app-frame/`, `platform/` or the dispatcher's own `features/<x>/`. Every catalogue action needs a handler anywhere. Both allowlists must be non-stale and name a step. | |
| ratchet non-vacuity (6 tests) | A seeded dispatch with no handler fails; a seeded catalogue action fails; a handler by either route (`useActionHandlers` key, `bus.register`) passes; a dispatch whose only handler is on another screen fails (the Deck Options bug); a frame or same-feature handler passes; a comment or a dispatch literal is not counted as a handler | |

Both tests 3 and 4 of the plan are in `deck-options-wire.test.tsx`; no test was dropped.

## What to click in `just dev`
1. Today: right-click (or the row menu of) a deck, choose "Options". The Deck Options window opens, and its heading reads "Options for <that deck>".
2. Open a deck (the deck page), click "Options" in its action row. The window opens on that deck. Pick a different deck, click Options again: the same window is focused and shows the new deck (the app sets the current deck before opening).
3. On the Today screen or a deck page, with nothing focused in a text field, press "O". The window opens on the current deck (decision D). In a text field "O" types an "o".
4. While studying, "O" and the Reviewer menu's "Options" still do what the Reviewer does today (toast "isn't available"): that is WIRE-STUDY-ACTIONS, building in parallel.
5. Not expected to work yet: Help, Keyboard Shortcuts, Check Database/Media, Empty Cards, Zoom (see the ratchet gaps).
Not run here: the real Tauri runtime (no `just dev`, no smoke). The IPC command and capability coverage is by the existing `windows_open` / `cmds-base` / `commands-deck-options.json` tests, unchanged.

## Ratchet details and findings
- The scan is static: `import.meta.glob("../**/*.{ts,tsx}", { query: "?raw" })` minus tests, bindings and the mock. A handler counts when it is a key of a `useActionHandlers({...})` object, a `.register("x", ...)` call, a `MenuAction[] = [...]` table in a file that registers handlers (the Reviewer's loop), or a `FLAG_ACTIONS` key when the Reviewer spreads it.
- Why a dispatch needs a handler "it can rely on": my first version accepted a handler anywhere, and it passed on main, because the Reviewer registers `openDeckOptions`. The ratchet would have missed the very bug. The scoped rule fails on main for exactly `openDeckOptions` and passes after the fix.
- Reviewer/StudyScreen dispatch literals: `bus.dispatch(action, ...)` in `ReviewerActions.tsx` uses a variable, so it is not scanned. `Reviewer.tsx`'s `bus.dispatch("buryCard")` is covered by the Reviewer's own handlers in the same feature. They need no allowlist entry.
- Allowlist (`KNOWN_GAPS`, catalogue actions nobody handles; `DISPATCH_GAPS`, dispatches with a handler only elsewhere), each with its step:
  - `checkDatabase`, `checkMedia`, `emptyCards`: MAINTENANCE-MOUNT.
  - `zoomIn`, `zoomOut`, `zoomReset`: ZOOM.
  - `openHelp`, `showShortcuts`: AW-REST (P19.09), as the dispatch brief said.
  - `editNote` (dispatch gap): Card Info's Edit button falls back to `dispatch("editNote")` when it has no `onEdit` prop; only the Reviewer handles it. I tagged it "WIRE-STUDY-ACTIONS (card-info Edit; confirm)": **master/ui-study please confirm** it is in that step, or name another.
  - **`showAnswer`, `answerAgain`, `answerHard`, `answerGood`, `answerEasy`** (new, not in the master's list): the native Study menu items send these, but only the reviewer's keys reach the session, so the menu items do nothing. Tagged "STUDY-ANSWER-MENU (proposed)". Suggest a step for ui-study.
- Differences from the master's list: `openDeckOptions`/`openCardInfo` while studying are WIRE-STUDY-ACTIONS (fixed there, no entry); `newDeck`, `newFilteredDeck` and `createBackup` do have handlers (Today screen, `AppFrame` overlay, `HeadlessMounts`), so the static scan sees them as handled and a stale entry would fail. NEWDECK-ANYWHERE therefore has no entry. The scan cannot see "handled only while a given screen is mounted" for catalogue actions; `newDeck` is only on Today.
- Limits: it cannot see a handler that is registered but never mounted, or an action dispatched through a variable. It guards the wiring class of R27/R29 bugs, not every dead button.

## Decisions & assumptions
Owner answers applied: A-Q24 (windows opened from the app are the same set; Stats stays main-window only, untouched), A-Q18 (no native accelerator is added for "O"; it stays a bus-handled bare key), A-APPLE-WEB (nothing under `app/src/features/**` edited; the tests import features but add no code there), A-P16.01 (no name or licence text touched), A-ANKI-REF (no reference behaviour changed).
Skills loaded: tauri-v2, tauri-ipc, tauri-calling-rust, tauri-frontend-events, tauri-testing (the first tool calls, as the dispatch required).
1. Tests 3/4 live in one file, `deck-options-wire.test.tsx`, importing `DeckOverview`/`TodayScreen` from features (read-only use, allowed by the lint config).
2. The ratchet allowlist was changed from the dispatch/plan text for the reasons above (real scan results beat the estimated list).
3. Protocol slip: once I edited a file with a python heredoc through Bash (the ratchet's scanner rewrite) instead of the Edit tool. The result was reviewed and tested; all later edits used Edit/Write.
4. Deck Options opens on `curDeck`; if the current deck is later deleted the window shows its existing "Options couldn't be loaded" with Try Again (WIRE-WINDOWS).

## Requests to master
- Dependencies: none. CCRs: none (CCR-WINDOW-PARAMS stays open: a parameter would let the window open on a chosen deck without the `decksSetCurrent` first).
- Cross-path: none.
- Follow-ups: (a) a step for the Study menu answer items (STUDY-ANSWER-MENU); (b) confirm the `editNote` tag; (c) when MAINTENANCE-MOUNT, ZOOM and AW-REST land, delete their entries or the ratchet fails; (d) MENU-UNHANDLED-FEEDBACK stays separate (an unhandled native menu click is still silent).

## Risks noticed
- Bare "O" opens a window from anywhere in the main window, including while the Study screen is mounted before WIRE-STUDY-ACTIONS lands: the Reviewer's own handler wins on the stack (it toasts "isn't available"), then the default returns on unmount. After that step the Reviewer should call `openWindow("deckOptions")` (or drop its handler so the default applies).
- The ratchet reads every source at test time (about 15 s on a loaded box for the file); it adds one `import.meta.glob` of raw sources to the vitest run.

## Gates
`tools/gates/run.sh --level quick --paths app/src/platform` at 9291313 (the code commit; nothing changed after prettier and eslint, which were clean before it), run in full once:
- G0 PASS — app (412s)
- G1 PASS — vitest 1731 (316s)
- G8 PASS — brand clean, Rust licences ok (6s)
- GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (734s)
Playwright was not run (apple-designer's G6 needs a quiet machine).
