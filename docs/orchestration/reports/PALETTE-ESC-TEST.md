# PALETTE-ESC-TEST report (design-system)

## Summary
- New `app/src/app-frame/command-palette-type-ahead.test.tsx` (jsdom, no timers, real buffer and real CommandPalette). No production change.
  - A: Escape buffered before mount -> `onOpenChange(false)` exactly once.
  - B: buffered `s y x Backspace n` -> input "syn", one option ("Sync…"), first active (aria-selected, aria-activedescendant), no close.
  - C (onFocus drain, line 234): skipped, not deterministic without timers.
- Base note: the worktree started at aa624ca; I branched `agent/design-system/PALETTE-ESC-TEST` from main 2ed76cc (plan file exists only there).

## Red proofs (deletions never committed)
- Line 117 deleted: `FAIL ... closes once when Escape was pressed before the palette mounted` / `AssertionError: expected "vi.fn()" to be called 1 times, but got 0 times`; Tests 1 failed | 1 passed. Restored: 2 passed.
- Lines 113-116 deleted: `× takes the typed text into the query and filters, without closing` / `Expected the element to have value:` (received empty); Tests 1 failed | 1 passed. Restored: 2 passed.

## E2E evidence run (for apple-designer)
- 2026-11-30 09:35:59Z, `pnpm exec playwright test e2e/a11y/palette-type-ahead.spec.ts --project=chromium --workers=1`, line 117 deleted locally (restored after): **4 passed** (30.6 s), including `:58` "Escape pressed straight after the shortcut closes the palette again". The spec is vacuous for this branch.
- Diagnosis (probable, not confirmed; no e2e edits were allowed): the spec delays every rAF by 1 s, and the palette needs the lazy chunk plus several chained frames to mount. The probe frame queued after `networkidle` resolves before the palette has mounted, so `toHaveCount(0)` passes at once and the test ends before a wrongly open palette could appear. A fix would wait for the palette to be observably mounted in a control run (or assert after a fixed number of frames / with no rAF delay on the Escape case); a joint follow-up with apple-designer, since the first-key specs sit under AW-MOTION.

## Gates
G0 PASS (127s), G1 PASS vitest 14 (27s), G8 PASS (2s). GATES quick: PASS G0 G1 G8.

Owner answers applied: A-P16.01, A-Q6, A-ANKI-REF (all), A-APPLE-WEB, A-APPLE-WEB-2 read; nothing in them conflicted with this test-only step.
