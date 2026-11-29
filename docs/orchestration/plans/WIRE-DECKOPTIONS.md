# WIRE-DECKOPTIONS — approved plan (platform, a856e2eb214d74009 phase 1; master PLAN-OK 2026-11-29)

**Fix:** add `openDeckOptions: "deckOptions"` to `WINDOW_ACTIONS` in `app/src/platform/windows.ts`, with a one-line comment: the window shows the current deck and takes no parameter. `registerDefaultHandlers` (`platform/index.ts`) already maps every `WINDOW_ACTIONS` entry to `openWindow(kind)`. Rust and capabilities need no change: the action has a bare "O" key with no native accelerator (A-Q18 holds), `windows_open` is in `cmds-base`, and `commands-deck-options.json` covers the window's commands.

**Tests (red on main, green after the fix):**
1. `app/src/platform/windows.test.ts` (new), bus test: `registerDefaultHandlers(createCommandBus())`, then `dispatch("openDeckOptions","program")`. It returns true, and `windowsOpen` is called with `{ window: "deckOptions" }` (`mockCommands`, as in `bus.test.ts`).
2. Table test: `WINDOW_ACTIONS.openDeckOptions === "deckOptions"`, and `windowLabel("deckOptions") === "deck-options"`.
3. `app/src/platform/deck-options-wire.test.tsx` (new): `DeckOverview` inside `CommandBusContext.Provider` with a real bus plus default handlers, on the mock IPC. Clicking "Options" calls `decksSetCurrent(deckId)` and then `windowsOpen({window:"deckOptions"})`, in that order.
4. Today row menu: the same assertion through `TodayScreen`'s row menu "Options", if it is easy to drive; otherwise drop it and say so.
5. **Approved by the master:** the ratchet `app/src/platform/handlers-coverage.test.ts`.
   - It scans non-test sources for dispatched action literals (`dispatch("x")`, `current("x")`, `withCurrent(id,"x")`).
   - Each one must be in `WINDOW_ACTIONS` or registered by some `useActionHandlers`/`bus.register` key.
   - It has an explicit allowlist of known gaps. Each entry has a comment naming its follow-up step id: MAINTENANCE-MOUNT, ZOOM, HELP-SHORTCUTS, NEWDECK-ANYWHERE.
   - A non-vacuity control: a seeded fake dispatch with no handler must fail.
6. **Decision D = option 1 (accept):** bare "O" opens Deck Options for the current deck from any main-window screen, as "I" does for Card Info. Pin it in a test.

**Not in this step:** no edits under `app/src/features/**` (A-APPLE-WEB lane). No feedback for an unhandled native menu click (separate step, MENU-UNHANDLED-FEEDBACK). No window-parameter CCR (CCR-WINDOW-PARAMS).

**Report:** a "what to click in `just dev`" list: Today row menu > Options; deck page > Options; check that the window shows that deck.

**Base:** main after PR #6 (BATCH-9) merges. Size about 150 lines.
