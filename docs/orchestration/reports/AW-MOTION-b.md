# AW-MOTION-b (P19.06 part b) — report (Apple Designer)

**Status:** PARTIAL — built, gates and slot green; the master's review and the owner's `just dev` check pending.
**Branch:** `agent/apple-designer/AW-MOTION-b` from origin/main `152bb0d5`. Plan 13 (PLAN-OK; refresh: start points Today tile name + Decks row; reveal on Today tiles + deck page). Owner, AW-GATE Q5: the glide "Yes, build it".

## b1 — shared title (helper M1, `3c0e3c24` + `a0f980e8`)
- `withSharedTitle(from, open)` marks the activated name (Today deck tile name, or a Decks row by click or Space); `changeScreen` puts `data-shared-title` (→ `view-transition-name: deck-title`) on it before the old snapshot and moves it to `#deck-title` after the swap; cleared on finish, skip, the next change and the instant path. One way (Back never glides). Skipped below level 3, under Reduce Motion, when the deck code isn't in within the hold, when the name is gone, without the API, and for non-name starts. Group on `dur.medium` + `spring.smooth`; the images only fade/scale; `:only-child` old image fades out with the screen if the h1 never arrived.
- The Decks start uses the Sidebar row label's `data-tree-label` (follow-up, replaces a markup selector).
- Tests: 18 unit (red → green; revert-red per guard), `sidebar.test` label test; e2e `e2e/nav/deck-title.spec.ts` (old state exactly the name span, new state exactly `h1#deck-title`, group animating, images opacity-only, Back no pair, no name left; Reduce Motion none; RTL `ar-XB` pair + no sideways scroll).
## b2 — below-the-fold reveal (helper M2, `9eeb9dbe`, `c3a22f7d`, `ea43e7a4`; spec fix mine)
- `[data-screen-main] [data-reveal]` inside `@supports (animation-timeline: view())`: `tile-reveal` (opacity 0 + `translateY(var(--motion-rise))` → static), `ease.out`, `animation-range: entry 0% entry 40%`. On Today's deck tiles and a wrapper round the deck page's Coming up; not on Decks. Off by the app's `.reduce-motion` class only (no media query: a user's "Off" wins; my decision, M2 concern 2).
- Shared e2e helpers (`waitUntilSettled`, `runningAnimations`) count only document-clock animations (a scroll-driven one stays "running" below the fold) — reviewed, kept, with a control test.
- Spec fix (mine): at rest the reveal holds `matrix(1,0,0,1,0,0)`; the spec compared with `none` → it now tests `DOMMatrix.isIdentity`.
- Tests: `reveal-css.test.ts` (5, incl. "no reduce media block"), +1 each in home/decks/deck tests; e2e `e2e/smooth/reveal.spec.ts` (below-the-fold tile fades/rises, 0 layout shift; in-view tiles static from the first frame; Reduce Motion still).
## b3 — frame probe and ladder (helper M3, `6620dc0f`, `25b39f21`)
- `design/frame-probe.ts`, lazy (`import("../design/frame-probe")` at the first screen change; until then level 3, untimed). `measureFrames` (worst, median, frames), `Ladder` 3→0 (3 of the last 5 miss worst > 34 ms or median > 17 ms → down one, window cleared; never up by itself; Reset), `localStorage` `jade.motion-ladder.v1` (UI preference only). Timing starts once the new screen is in (the designed 50 ms data wait paints nothing and isn't counted; accepted) and ends at `finished`.
- Levels: 3 full, 2 no shared title, 1 fade only (no direction/kind marks), 0 instant.
- Dev line `[motion] screen today→deck worst 21 ms median 16 ms level 3` (dev builds only).
- Motion lab panel: from → to, worst, median, frames, level, Reset ladder.
- Linux blur switch: on `.platform-linux` at level ≤ 1, `materials-opaque` on the root = Reduce Transparency's opaque tokens; saved with the ladder; Reset clears it.
- 35 tests; 33 deliberate breaks each went red.
## b4 — CPU throttle (helper M3, `be8c0e16`; warm-up fix mine)
- `e2e/nav/throttle.spec.ts`: CDP 4× CPU, Today → deck → Back → Decks → Today ×2; every change ends, h1 shown, no Loading, focus kept, Back restores scroll (pressed at 242 px), one `[motion]` line per animated change, the ladder consistent with the misses.
- Fix (mine): the first change after launch is untimed by design, so the spec warms the probe with two unthrottled sidebar changes and counts from there (it was red 3/3 on that).
- Numbers (throttled 4×, one run; all three runs identical): round 1 today→deck worst 50 / median 17 ms (level 3), deck→today 183/17, today→decks 33/17, decks→today 83/17 → the ladder stepped to **level 2** after round 1; round 2 at level 2: 33/17, 183/17, 33/17, 100/17. Back to Today is the heaviest change (183 ms worst throttled) — AW-MOTION-c measures it on the T480.
## b5 — me
- DESIGN_SYSTEM §2.5 rewritten to what was built (shared element, scroll reveal, probe/ladder, dev line, Linux materials-opaque).
- GIFs for the owner: `reports/assets/AW-MOTION-b/glide-light.gif`, `glide-dark.gif` (Today → Japanese, animations at ⅓ speed).

## Skips (master-approved 6 → 10, set in the merge commit)
| Spec | Runs when | Chromium runs it |
|---|---|---|
| `e2e/nav/deck-title.spec.ts` | `browserName === "chromium"` (view transitions + their pseudo-elements) | yes |
| `e2e/nav/throttle.spec.ts` | `browserName === "chromium"` (CDP CPU throttle) | yes |
| `e2e/smooth/reveal.spec.ts` | `browserName === "chromium"` (CHROMIUM_ONLY: layout-shift entries) | yes |
| `e2e/wait-until-settled.spec.ts` (scroll-driven control) | the browser has `ViewTimeline` | yes |

## Slot (22:59Z on; load 0.4 at start; ~6–8 around 23:03Z when another agent's cargo ran; reruns below at 2–4)
- `e2e/nav` + `e2e/smooth` + `keyboard.flows` + `lazy-modules` + `wait-until-settled`, Chromium ×3: 98/99 each run; the one red was throttle.spec (deterministic: the untimed first change, fixed above), then throttle alone 3/3 green (load 3.0, 2.3, 2.0).
- Walker + a11y on today/decks/deck/frame/motion-lab: 270/270.
- Pictures `=all` over motion|today|decks|deck|frame|sidebar: 4 motion-lab pictures rewritten (the new panel; viewed); frame-light (the gate's self-check) restored, frame-dark / frame-reduced-motion rewritten at 0 px and restored; no Today/Decks/deck picture moved (the reveal is static in view; the glide only runs during a change). No-update 126/126.

## Checks
- vitest design + app-frame + home + deck + dev-gallery + study: 130 files, 2072/2072; typecheck clean.
- Quick gate: G0 G8 PASS; G1 only the skip count (approved; ignored.ts 6 → 10 at merge).
- G7: total 2,446,416 B (+3,775 B vs main; headroom ~541.7 KB), startup 544,545 B (+1,592 B vs main 542,953: b1 ~0.9 KB, b2 321 B, b3 325 B; headroom 41,109 B; my +3 % stop line 548,385 B not reached).

## Follow-ups (named)
- Card changes aren't timed yet (AW-MOTION-c).
- A saved `materials-opaque` comes back only at the first screen change after launch (popovers before that still blur).
- The reveal replays when a tile leaves through the bottom and re-enters; a tile cut by the fold at load is drawn partly faded; each revealed tile may keep a compositor layer.
- The deck page's reveal is unit-tested only; Back to Today's 183 ms worst under 4× throttle → measure on the T480 (AW-MOTION-c).
- The throttle spec hard-codes the ladder key and budget (frame-probe.ts touches `document` at import).
