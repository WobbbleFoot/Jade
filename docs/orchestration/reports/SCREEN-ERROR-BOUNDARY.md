# Report: SCREEN-ERROR-BOUNDARY

**Agent:** apple-designer (helper "eb", Opus medium, built it; I reviewed every line, merged, and made two small test/plan fixes).
**Plan:** `notes/apple-designer-plan-11-error-boundary.md` (plan 11). **Spec:** DESIGN_SYSTEM §2.5 "A screen that fails" (`d6532e87`).
**Branch:** `agent/apple-designer/SCREEN-ERROR-BOUNDARY`.

## Summary
There was no error boundary in `app/src`: a screen whose code failed to load, or that threw while rendering, unmounted the whole React root and blanked the window. Now each screen sits in its own boundary, keyed by its route, inside `Screen` (`app-frame/screens.tsx`):
- **What it shows:** a page-size `EmptyState` in `role="alert"`, with no icon: "This screen couldn’t open", one sentence, and a primary **Try Again** button. The sidebar, toolbar and the rest of the frame stay usable.
- **h1:** the screen's h1 stays (sr-only, only for screens that own theirs; the others keep the one `Screen` gives them), so §4's focus rule is unchanged.
- **Ready:** the error state renders `ReadyOnMount`, so a screen change into a failed screen ends, including for Today, Decks and the deck page, which normally report their own readiness.
- **Try Again:** calls `preloadScreen` (never rejects). On success it swaps in a **fresh `lazy`**, because React keeps a rejected import forever: `feature()` now returns a stable `Feature` wrapper that renders the module's current lazy via `createElement`, and a private `RENEW` map renews it. Then the boundary resets. On failure the error state stays and the button stops loading. A render error (code already loaded) just remounts.
- **Logging:** the frame logs `frame: the <screen> screen failed to open` once per catch (screen id only; the route parameter stays out). React 19's default caught-error log also prints it, with the component stack; both go to the local console only.
- **Strings:** `frame.screenError.title|body|retry` in `en/frame.json` (the only locale), read through `app-frame/strings.ts`.

## Files
`app-frame/screens.tsx`, new `app-frame/ScreenErrorBoundary.tsx`, `app-frame/strings.ts`, `i18n/locales/en/frame.json`, `dev-gallery/sections-frame.tsx` + `section-ids.ts` (gallery `screen-error`), tests below, `docs/DESIGN_SYSTEM.md` §2.5.

## Commits
- `d6532e87` docs(design): §2.5 (me)
- `77e69145` red tests + strings → `6a4ff101` boundary → `5e68cd9b` gallery → `46b6c88f` e2e (helper eb; merged `58f1a55c`)
- `5b9c1ed7` e2e: the still-failing step asserts its premise (me, see Review)
- `6254a568` the 3 new pictures

## Tests (all seen red first)
- `screen-error.test.tsx` (4): a registry screen that throws → alert, h2 title, h1, Try Again, sidebar still works; Try Again after the cause is gone → the screen; away and back → clean; readiness.
- `screen-error-lazy.test.tsx` (3): the real lazy path (`vi.mock` makes `DecksScreen.tsx` throw while a flag is set): error state + h1 + ready; Try Again still failing → error state stays, button usable; Try Again succeeds → the screen renders (the fresh lazy).
- `screen-error-change.test.tsx` (2): a screen change into a failing screen settles, with the fake View Transitions API and without.
- **Red:** all 9 failed at `77e69145` for the right reason (`Error: render failed` uncaught, root unmounted → `Unable to find role="alert"`; lazy: `chunk failed to load` → no alert). **Green** 9/9. **Red again** on three separate reverts: all of `screens.tsx` (9 fail); only the lazy renewal (the Try-Again-loads test fails); only `ReadyOnMount` in the error state (both readiness tests fail).
- `e2e/nav/screen-error.spec.ts`: `page.route` aborts Statistics' module (counting requests) → error state in `main`, h1 present; sidebar to Decks and back; Try Again while still failing → **a new request is made** (premise), error state stays, button enabled; `unroute`, Try Again → Statistics. ×3 **3/3**. This also proves Chromium does not cache a failed dynamic import, so Try Again works after a dropped download (WebKitGTK to be checked in AW-MOTION-c).

## Pictures (3 new, nothing else changed)
`gallery.visual.spec.ts/screen-error-light.png`, `screen-error-dark.png`, `screen-error-light-hc.png`. Shot with `--update-snapshots=missing` only; looked at all three: centred, title over a two-tone secondary line, one primary action; HC has the stronger border and darker accent.

## Checks
- jsdom 9/9 on the merged branch; `e2e/nav` ×1 12/12; screen-error ×3 3/3.
- `just check-fast`, quick gate `GATES_SCANS=all`: see Results below.
- Full `--level merge` (G6, G7): to run in a master slot before the merge.

## Review (mine, of eb's diff)
- Accepted the design: stable wrapper + renew is the smallest way past React's cached rejection while keeping the sync thenable (a fetched screen still renders on its first frame).
- **Fixed by me:** the e2e "still failing" step could pass before the click took effect (eb flagged it). It now counts requests and asserts that Try Again asked again (`toBeGreaterThan`, since a hover preload may also ask), and that the error state is still there.
- **Kept, wording corrected:** the double console log (frame's + React's). The frame's line adds the screen id; plan 11 now says so.

## Known limits
- The boundary covers main-window screens only (not overlays such as Card Info, nor the root itself).
- A render error's own message may contain user text; it only ever reaches the local console.

## Results
- `just check-fast`: OK, 3108 tests.
- Quick gate `GATES_SCANS=all`, first run: **G1 FAIL**, new `.skip` count 5 > baseline 4. The cause was eb's `test.skip(browserName !== "chromium")` in the new spec. Only the chromium project runs `e2e/nav`, and nothing in the spec is Chromium-only, so I removed it (`b79a24aa`); in WebKit (AW-MOTION-c) the spec will also show whether a failed import is retried there. Rerun: `PASS G0 G1 G8` (rust 1855, vitest 3108).
- Full `--level merge` (G6, G7): pending, in a master slot.

## Review rounds
- **r1 (master: CHANGES_REQUESTED, 1 Must).** Must: away-and-back after a failed import showed the error again even once the code was in. Fixed by helper seb-r1 (per-feature failed-import renewers, renewed by any successful fetch); focus to the h1 after a successful Try Again (`followHeading`); SrH1; comments that claimed rendering refetches; the false log claim. Reds `ce5e6066`, `4b6761ba` → fixes `047a4e23`, `1af32571`. §2.5 nits fixed by me. WebKit carried to AW-MOTION-c (the master added the OPEN_QUESTIONS line). **role="alert" kept** (an error is what alert is for; it is the only thing that says the screen failed; the h1 focus speaks only the screen name): accepted.
- **My gate found a race (r2).** Under load, a return visit mounted before the hold's fetch finished and rendered the old rejected lazy. Fix (helper seb-r2): a new boundary mount makes a fresh attempt (`renewIfFailed` in the constructor, once per mount, never in render). Reds `cd116674` → `e77c2210`. e2e forces the race with a 400 ms delayed first load. **Master: APPROVED.**

## Final checks (head `0fb2a1ae`)
- Full `--level merge` GATES_SCANS=all on `25dd88f9`: PASS G0 G4 G5 G6 G7 G8; G1 1 failed / 1416 passed, the one failure an unrelated WebKit timing test (custom-scheduling.security.spec.ts:142, 1019 ms vs < 1000 at load 18–19), rerun unchanged 9/9; the master logged it as a flake to watch. G6 no picture update; **G7 startup 535034 B** (baseline 532413).
- e2e screen-error ×3 6/6. After merging origin/main `76e9ea7e`: vitest app-frame 243/243; quick gate PASS (vitest 3153).
- §8 updated for A-BUTTON-TITLE-CASE (owner) in the same push.
