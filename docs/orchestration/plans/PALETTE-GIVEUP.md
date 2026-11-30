# PALETTE-GIVEUP — approved plan (design-system aa7bd1dbdda1cc75d phase 1, 2026-11-30)

## Change
- `app/src/app-frame/type-ahead.ts:19`: `GIVE_UP_MS` 2000 → 5000.
- Reword the comment. The keys are dropped, not given back. The clock is a backstop for "the palette's code is still loading", sized at about 1.9× the worst mount seen (2.67 s). A later step may disarm on the load's own failure instead.
- No UI change. Nothing else changes in `AppFrame.tsx` or `CommandPalette.tsx`.

## Tests (`type-ahead.test.ts`, fake timers only, `afterEach` restores real timers)
- **New, 4.9 s claim:** delivers `{text:"s", escape:true}`, and the keys never reached the page. Red at 2000.
- **New, 5 s unclaimed:** the buffer is empty and the listener is gone (the next key is not prevented). This pins the upper bound.
- **New, re-arm extends the window:** arm, wait 3 s, re-arm, wait 3 s: still armed and keeps keys.
- **Existing "gives the keys back when nothing claims them":** 2500 → 5000 under fake timers, with the same assertion. Title renamed to "stops recording when nothing claims the buffer", because the old title described behaviour the code never had.

## Cost (named)
If the palette never mounts, printable keys, Backspace and a bare Escape typed in the next 5 s (was 2 s) are swallowed. Chords, Tab, arrows and Enter pass through. Both `commandPalette` and `find` arm the buffer (`AppFrame.tsx:318`, `:363`). It is one shared buffer and one timer.

## Master's answers (PLAN-OK, 2026-11-30)
1. Approved as written. Include the re-arm test.
2. **The existing test's 2500 → 5000 is approved by the master, with no owner question.**
   - It follows an agreed constant change, and the assertion's meaning ("an unclaimed buffer is released after the give-up time") is unchanged. Nothing is weakened or skipped.
   - The title rename is approved, because the old title was factually wrong.
   - List both, before and after, in the report.
3. The report includes the backstop line. The `:58` contention re-run happens at merge (BATCH-18), not in this step.
4. Effort high (fix). Merges with PALETTE-E2E-VACUOUS in BATCH-18.
