# Plan 25: MOTION-LADDER-RESET (v1, my lane)

**Source:** the master's decision on AW-MOTION-c (review r1, 2026-12-18): the stored ladders and the stored opaque are measured again after an app update (app version in the stored shape) and after a set age; no Settings row in v1 (a visible control is the owner's UI-look call). Written by designer [922350].
**Why:** AW-MOTION-c's ladders never step up by themselves and only the dev gallery can reset them, so one busy spell can switch off the card fade, a motion level or the blur for good.
**Design source:** DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade ladder" (it now says "outside dev builds there is no reset yet"), §2.4 Reduced transparency.

## What exists
- `design/frame-probe.ts` `read()` loads `{ level, opaque, card }` from `jade.motion-ladder.v1` when the probe loads (lazily, at the first screen change or Study's mount). `save()` writes it at each step down or trial outcome.
- `public/appearance-boot.js` (not processed by Vite) sets `materials-opaque` at launch from the stored `opaque`, before any app code runs (:57-62, :82).
- Versions: `package.json` and `tauri.conf.json` say 0.1.0 and may not change between the builds a user installs (non-commercial, no release pipeline). The `appInfo` IPC is async, so the boot script and the probe's first read can't use it.

## Design (for your OK)
1. **A build stamp, known synchronously:** `__JADE_BUILD__` = `<package version>+<git short sha>` (just the version when git isn't there), defined at build time in `vite.config.ts`. The same value goes in a `<meta name="jade-build">` through the config's existing HTML tags hook, so the boot script can read it. A fork building from its own commit gets its own stamp, which is right.
2. **Stored shape:** `{ level, opaque, card, build, savedAt }`. `savedAt` is ms since the epoch (`Date.now()`: a UI preference's age, not a measurement, so the probe's rAF rule doesn't apply). `save()` writes both.
3. **Stale means measured again:** `read()` treats the saved value as absent (level 3, card 1, blur on) and removes the key when:
   - its `build` differs from `__JADE_BUILD__` (an update, a rebuild, or an old save with no `build`: so every device is measured once more after this ships), or
   - `savedAt` is older than **14 days**, or in the future (a clock that jumped).
4. **14 days:** a device that is really slow steps down again within ~8 changes, so measuring again is cheap; a busy spell then costs at most two weeks of lower motion. The number is mine to set (your decision says "a set age"); change it if you prefer.
5. **Boot:** `appearance-boot.js` applies the stored opaque only when the save is fresh by the same two rules (the build meta, the age). Without that, a stale opaque would paint the first frames opaque and flip back at the first screen change.
6. **Nothing else changes:** the ladders' rules, the blur trial, Reset in the motion lab (it still removes the key), Reduce Motion, no new string, no Settings row.

## Parts (one helper; frame-probe has no other writer now)
| Part | Files | What |
|---|---|---|
| r1 | vite.config.ts (the define and the meta tag), src/vite-env.d.ts (the global's type), design/frame-budget.ts (`LADDER_MAX_AGE_MS`), design/frame-probe.ts + test, public/appearance-boot.js + design/window-background.test.ts | as above |
| docs (me) | DESIGN_SYSTEM §2.5 and §2.4 | "measured again after an update and after 14 days" replaces "no reset outside dev builds yet" |

`vite.config.ts` is a shared build file. If you'd rather own that edit, I'll send the two lines as a patch.

## Tests (red → green → revert-red in the bodies)
- frame-probe: a save from another build reads as fresh and removes the key; one older than 14 days the same; one from the future the same; a current, fresh save keeps level, card and opaque; an old shape with no `build` reads as fresh; `save()` writes `build` and `savedAt`. Uses a fake `Date.now` and an injected build value.
- boot (window-background.test's harness): a stale save doesn't set `materials-opaque` (both rules); a fresh one does, as today.
- G7: the define and the meta add bytes to the HTML, not the startup JS. Reported.

## Checks
Scoped vitest (design, app-frame, dev-gallery), tsc on both configs, quick gate, G7. No Playwright unless a picture moves (none should: the gallery starts with no stored ladder). If one does, I'll ask you for a short slot.

## Risks
- `git` missing at build: the stamp falls back to the version alone. Updates are then detected only when the version changes, and the age rule still holds.
- The dev server stamps the current commit, so a dev build measures again after each commit. That's fine for development.
