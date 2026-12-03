# Plan 11: SCREEN-ERROR-BOUNDARY (2026-12-03)

**Why:** there is no error boundary in `app/src`. A screen whose code fails to load (a rejected lazy
import) or that throws while rendering unmounts the whole React root: the window goes blank, with no
way back but a restart. DESIGN_SYSTEM §2.5 says a failed screen shows an error state with Retry and
that it isn't built. Agreed with the master as mine; listed in the owner-approved session plan.

## Behaviour (the spec; §2.5 gets the same words)
- **One boundary per screen**, inside `Screen` (`app-frame/screens.tsx`), around the `Suspense`. It is
  keyed by the route (`routeKey`), so navigating away and back starts clean. The sidebar, toolbar and
  the rest of the frame stay alive and usable.
- **What it catches:** a rejected screen import and any error thrown while the screen renders.
- **The error state:** `EmptyState` `size="page"`, in a `role="alert"` region, no icon (as Decks' own
  error):
  - title (h2): "This screen couldn’t open"
  - one sentence: "Something went wrong while opening it. Try again; if it keeps happening, restart the app."
  - primary Button "Try Again" (`loading` while it retries).
  - The screen's h1 stays: screens without their own h1 already get the sr-only h1 from `Screen`;
    for a screen that owns its h1, the error state carries an sr-only h1 with the screen title (as
    the Suspense fallback does). §4's focus rule then works unchanged (follow-heading).
  - It **reports ready**, so a screen change into a failed screen ends (no stuck hold, nothing left
    running).
- **Try Again:** asks for the code again (`preloadScreen`, which never rejects). If it loads, the
  boundary resets and the screen renders (a **fresh** lazy component: React's `lazy` keeps a rejected
  import forever). If it fails again, the error state stays and the button stops loading. For a
  render error (code already loaded) it simply remounts the screen.
- The frame logs the error once per catch with `console.error` (frame context and screen id; the route parameter stays out). React 19's default caught-error log shows it too (with the component stack); both stay in the local console.
- Strings: new keys in `i18n/locales/en/frame.json` (`frame.screenError.title|body|retry`), read via
  `app-frame/strings.ts`. No literals, tokens only, no new dependency.

## Tests first (red → green → red on revert)
1. jsdom (`app-frame/screen-error.test.tsx`): a registry screen that throws → alert with the title,
   h1 present, Retry; the rest of the frame (sidebar) still rendered; Retry after the cause is gone →
   the screen renders. Navigate away and back → clean.
2. jsdom: the real lazy path: a screen module whose import rejects once → error state; Retry → loads
   (proves the fresh lazy). Fails again → error state stays, button not stuck loading.
3. jsdom: a screen change (fake `startViewTransition`, as the existing screen-change tests do) into a
   failing screen settles and focus follows to the h1.
4. e2e (`e2e/nav/screen-error.spec.ts`, Chromium, slot from the master): abort the Statistics chunk
   with `page.route` → navigate → error state, sidebar works; unroute, Try Again → Statistics shows.
- Gallery: a `screen-error` entry in `dev-gallery/sections-frame.tsx` → 3 new pictures
  (screen-error-light, -dark, -light-hc), master approval before merge.

## Who does what
- **Helper "eb"** (Opus, medium): code + tests 1–4 + gallery entry, own worktree
  `apple-designer-eb`, branch `agent/apple-designer/SCREEN-ERROR-BOUNDARY-eb`.
- **Me:** this plan, the brief, §2.5 text, every diff, merge, checks (check-fast, quick gate,
  e2e in a slot, full `--level merge` with G6/G7), report, merge by §12.

## Done when
Tests 1–4 green and seen red; the 3 new pictures looked at and approved; full merge gate PASS with
G6 changing only those 3; §2.5 updated; master APPROVE; main CI green.

## Review r1 (master: CHANGES_REQUESTED, 2026-12-03)
- Must: a failed lazy is renewed on the next successful fetch by any path (not only Try Again), so away-and-back starts clean. jsdom red first + e2e step (unroute, away, back, no Try Again).
- Should: after a successful Try Again, focus goes to the h1 (`followHeading`).
- Should: the re-fetch is proven in Chromium only. **Carried to AW-MOTION-c**: when the master adds the `webkit` testMatch (D8) for `e2e/nav`, `screen-error.spec.ts` runs there too (it has no Chromium-only skip), and the real WebKitGTK window check includes a forced chunk failure + Try Again.
- Nits: §2.5 "First data" sentences moved back into "Hold, then swap"; "a successful Retry" → the data Try again; optional `SrH1`, `{Component, renew}`.
- Not mine: "Try Again" title case vs §8 sentence case (master queues it for the owner).
