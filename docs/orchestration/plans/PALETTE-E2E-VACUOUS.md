# PALETTE-E2E-VACUOUS — approved plan (design-system a1dd5ec256ca17412 phase 1, 2026-11-30)

## Problem
With `CommandPalette.tsx:117` (`if (typed.escape) onClose();`) deleted, `app/e2e/a11y/palette-type-ahead.spec.ts` passed 4/4 (PALETTE-ESC-TEST evidence run, 09:35:59Z). Its `:58` case ("Escape pressed straight after the shortcut closes the palette again") waits on `networkidle` and a probe rAF, which say nothing about whether the palette has mounted. So `toHaveCount(0)` passes before the palette exists. Its final "Add focused" check is also vacuous, since Add had focus before the shortcut.

## Approach: rewrite only the `:58` test body
1. **Hold the palette chunk** with `page.route(/CommandPalette/, …)` and a `held` promise, as case 1 does, registered before `openApp`. While it is held, no input exists, so Escape is necessarily buffered.
2. **A sticky mount marker.** An `addInitScript` MutationObserver on `document` sets `window.__paletteMounted = true` when a node with or containing `[data-command-palette]` is added. It sees a fast mount-and-close, and it proves the shortcut was handled.
3. **An Escape counter.** A bubble-phase `keydown` listener on `window` counts Escape. It must stay 0, which proves type-ahead's capture listener swallowed it.
4. **The flow:**
   - `openApp`, focus Add, then mod+K and Escape with nothing awaited between them.
   - While the chunk is held: the marker is false, `[data-command-palette]` has count 0, and the counter is 0.
   - `release()`.
   - `expect.poll(marker).toBe(true)`.
   - A retrying `toHaveCount(0)`.
   - `Add` focused, which is now meaningful.
5. **Drop the 1 s rAF delay from this case only.** The held chunk fixes the order; two mechanisms for one guarantee would hide which one works. Cases 1 and 2 keep their late-frame setups.
6. **Update the case comment.** Remove the probe rAF and the `networkidle` wait.

Cases 1, 2 and 4 were checked and are sound: each makes positive assertions on the real input, or retries. There is no change to `openSection` or `gallery-helpers.ts`, and no webkit project for this spec. About 35 lines in one file.

## Proofs (in the report, with outputs)
- **Red ×10,** with line 117 deleted locally (workers=1). It must fail at `toHaveCount(0)` receiving 1, not at a marker timeout.
- **Green ×20,** with the line restored.
- **The whole spec ×5,** green.
- **A marker-guard mutation** (skip `armTypeAhead()`) goes red; it is reverted.
- **Contention ×20** (`--workers=4` under `nice -n 19 taskset -c 0,1`), in the master's quiet window.
- Nothing mutated is committed.

## Answers (PLAN-OK, master + apple-designer-f7, 2026-11-30)
1. **Approved as written:** (a) the rAF delay is dropped from `:58` only; (b) the Escape counter is kept.
2. **apple-designer's ask:** the report says, in one line per proof, what a vacuous pass would look like: the marker never set; the counter above 0; `toHaveCount(0)` passing with line 117 deleted.
3. **If the honest test exposes a real bug** in the palette, report the root cause; never weaken the test.
4. **Timing:** run red, green and the whole spec at workers=1 now. Stop at PARTIAL with `QUIET SLOT NEEDED: contention ×20, ~2 min` before the contention run.
5. **Must be on main before AW-PRIM branches.** Effort high (fix).
