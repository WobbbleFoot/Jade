# PALETTE-E2E-VACUOUS report

## Summary
- Branch `agent/design-system/PALETTE-E2E-VACUOUS` from main f8abb75 (no fast-forward needed). One file changed: `app/e2e/a11y/palette-type-ahead.spec.ts`, the `:58` test only.
- The test now holds the CommandPalette chunk, records a sticky mount marker (MutationObserver), counts Escapes that the type-ahead buffer did not take, asserts all of that while the chunk is held, releases, polls the marker, asserts a retrying `toHaveCount(0)`, then Add focused. No rAF delay, no `waitForTimeout`, `skip`, `only` or eslint-disable. Window fields typed locally with `as unknown as {…}`.
- Status: PARTIAL. Workers=1 proofs are done. The contention x20 run waits for the quiet slot.
- **Deviation from the approved plan (decision for the master to note):** the Escape counter is a **capture** listener on `document.documentElement` (added after load), not a bubble listener on `window`. A window bubble counter is vacuous in this scenario: with the buffer not armed it still read 0 (see proof 4). Reason and evidence below.
- Owner answers applied: A-P16.01 (no product change), A-Q6, A-ANKI-REF (all: nothing in scope touches them), A-APPLE-WEB, A-APPLE-WEB-2, A-APPLE-WEB-3 (test-only; keyboard-only flow, Add focus restore asserted).

## What a vacuous pass would look like, and how each proof rules it out
| Guard | A vacuous pass would be | Ruled out by |
|---|---|---|
| Marker (`__paletteMounted`) | the marker never set: the shortcut did nothing or the palette never mounted, so `toHaveCount(0)` passes on a page that never had a palette (the old test) | `expect.poll(marker).toBe(true)` before the final count; mutation 2 (shortcut no longer opens) fails there, received false |
| Escape counter | the counter above 0: the Escape reached the page instead of the buffer (buffer not armed), so the "Escape closes the palette" result would come from somewhere else | asserted `{mounted:false, escapes:0}` while held, and `escapes === 0` at the end; mutation 1 (`armTypeAhead` skipped) fails there with escapes 1 |
| `toHaveCount(0)` | passing with `if (typed.escape) onClose();` (CommandPalette.tsx:117) deleted: it would pass on a palette that stayed open | the 10 runs with that line deleted all fail at the retrying `toHaveCount(0)`, Received 1 |

## Proofs (workers=1, Chromium, `PW_PORT=14871`, `--output` under `.claude/tmp/PALETTE-E2E-VACUOUS/out`)
Nothing mutated is committed. Every mutation was shown with `git diff app/src` before the run and reverted with `git checkout -- <file>` (status afterwards: only the spec modified).

1. **Red x10, line 117 deleted.** `git diff app/src`:
   ```
   @@ -114,7 +114,6 @@ function PaletteBody({
          setQuery((current) => current + typed.text);
          setActive(0);
        }
   -    if (typed.escape) onClose();
      };
   ```
   Result: `10 failed`; each: `Error: expect(locator).toHaveCount(expected) failed / Expected: 0 / Received: 1 / > 120 | await expect(page.locator("[data-command-palette]")).toHaveCount(0);` (the final, post-marker count, line 120; never a marker timeout). Each run took ~7 s (the 5 s retry).
2. **Green x20, line restored:** `20 passed (2.0m)` (each 2.1-6.6 s; the slower ones coincided with other agents' load).
3. **Whole spec x5, green:** `20 passed (1.7m)` (4 tests x 5): `:20`, `:39`, `:58`, `:126` all passed 5 times.
4. **Marker/counter guard mutations (both revert cleanly):**
   - `armTypeAhead()` skipped (`void armTypeAhead;` in `armPaletteTypeAhead`): 3/3 red at `expect(await state()).toEqual({ mounted: false, escapes: 0 })` (line 116, escapes 1 instead of 0).
   - Shortcut no longer opens the palette (`setPaletteOpen((open) => !open);` deleted from the `commandPalette` action): 3/3 red at `await expect.poll(async () => (await state()).mounted).toBe(true)` (line 119), `Expected: true / Received: false`.
5. Lint: eslint and prettier clean on the spec (`grep -c "waitForTimeout\|\.skip\|\.only\|eslint-disable"` = 0).

## The counter finding (why capture on `<html>`)
- First draft (as planned): a bubble `keydown` listener on `window`. With `armTypeAhead()` skipped the counter still read 0 after the first Escape, and the second Escape read 1. A scratch spec (deleted) that wrapped `Event.prototype.stopPropagation` showed the first Escape stopped inside Base UI's `FloatingRootStore` (react-dom synthetic `stopPropagation`): the focused Add button's floating root consumes it before it reaches window. A window bubble counter therefore reads 0 whatever the buffer does.
- Fix: capture listener on `document.documentElement`, which runs after the buffer's `document` capture listener (and its `stopPropagation`) and before any Base UI handler. It counts exactly the Escapes the buffer did not take. It is attached after `openApp` because `<html>` does not exist yet in an init script. Mutation 1 above shows it can fail.
- Side finding for the palette domain: with the buffer unarmed, an Escape typed right after the shortcut is eaten by the focused opener's floating root and never reaches the page either; nothing to fix.

## Not done
- Contention x20 (`--workers=4` under `nice -n 19 taskset -c 0,1`), waiting for the quiet slot.
- (Gate) `tools/gates/run.sh --level quick --paths app/e2e/a11y/palette-type-ahead.spec.ts`: `G0 PASS — app (210s) · G1 SKIP (no Rust or app paths changed) · G8 PASS — brand clean · Rust licences ok · GATES quick: PASS G0 G8 · SKIP G1 · FAIL —`.

## Follow-ups
- None for the palette: no real bug found; the honest test is green on unmutated code 20/20 (+5 in the whole spec).
