# PALETTE-ESC-TEST — plan (design-system a70cc11d868debe4e phase 1, 2026-11-30)

## Finding
- `CommandPalette.tsx:111-118`, `takeTypeAhead()`: line 117, `if (typed.escape) onClose();`, is the only thing that closes the palette on a buffered Escape. The reason is that `type-ahead.ts`'s capture listener stops propagation, so Base UI never sees that Escape.
- No existing test fails without line 117:
  - `type-ahead.test.ts` never mounts the palette;
  - the `AppFrame.test` Escape arrives after focus;
  - `frame-logic` and `rtl-isolation` never arm the buffer;
  - the e2e `a11y/palette-type-ahead.spec.ts:58` probably passes vacuously (not confirmed).
- The typed-text branch (lines 113-116) has no unit test.

## Approach
New file `app/src/app-frame/command-palette-type-ahead.test.tsx`: a jsdom test, no timers, using the real buffer and the real `CommandPalette`.
- **A:** arm, press Escape on the body, render `open`. Expect `onOpenChange(false)` exactly once. Red without line 117.
- **B:** arm, type `s y x ⌫ n`, render. Expect the input to read "syn", only "Sync…" listed, the first option active, and no close. Red without lines 113-116.
- **C (optional):** the `onFocus` drain (line 234), only if it can be made deterministic. Otherwise skip it and say so.
- `afterEach` disarms.

Red proofs: delete the lines locally, run (red), restore, run (green), for both A and B. The deletions are never committed. Then the quick gate. About 80 lines; no production change.

## Master's answers (PLAN-OK pending apple-designer's read, 2026-11-30)
1. **Approved** as written: A and B required, C only if deterministic.
2. **The e2e evidence run is allowed once:** `palette-type-ahead.spec.ts` only, Chromium, `--workers=1`, with line 117 deleted locally. Report whether it passes. Five Rust builds are running, so a timing-sensitive pass or fail under load is evidence only.
   - If it passes with the line deleted, the spec is vacuous. Report it with your diagnosis.
   - Don't edit `app/e2e/`: it is shared with apple-designer, and the fix would be a joint follow-up.
3. **No production change.** If you find a real bug, stop and report.
4. **Effort medium.**

## apple-designer's read (apple-designer-f7, 2026-11-30): no objection
- If the e2e spec is vacuous, the report carries the diagnosis, and the master forwards it to apple-designer, whose AW-MOTION names the first-key specs.
- Merge before AW-PRIM branches.
