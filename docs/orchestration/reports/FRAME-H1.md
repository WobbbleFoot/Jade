# FRAME-H1: one h1 per page

Branch `agent/design-system/FRAME-H1` (base `agent/research/SIZE-2`). Skills loaded: accessibility-compliance, impeccable.

## Summary
- The frame toolbar title in `app/src/app-frame/AppFrame.tsx` is now a `div` (same classes, so no visual or metric change) instead of an `h1`. `main aria-labelledby` still points at it.
- `Screen` in `app/src/app-frame/screens.tsx` renders a screen-reader-only `h1` for every screen that has no visible h1 of its own: study, browse, notetypes, settings, decks, and every placeholder. Today, Statistics and Deck keep the visible h1 they already render (`SCREENS_WITH_OWN_H1`). Feature files are untouched.
- Result: exactly one h1 per screen in the frame. Transient Suspense loading state has none.
- WindowPlaceholder and AboutWindow each already had exactly one h1 (checked, unchanged). Card Info's h1 lives in a modal dialog (the page behind is inert), left as is. DeckOptions is its own window.

## Tests
- Added "one h1 per page (FRAME-H1)" to `AppFrame.test.tsx`: one h1 on decks/study/stats/today, the main landmark is named by the label, and a registry screen that owns its h1 is the only one.
- One existing assertion (`title()` on the fake deck screen) now checks `main` name "Deck"; no assertion removed.
- e2e: Today checks changed from the frame h1 text to `main` named "Today" plus `h1` count 1 (Today's own h1 is the greeting, not "Today"): command-palette, app-info, custom-scheduling.security, card-frame.security, gallery-helpers. Statistics checks unchanged and now target the Stats screen h1.
- vitest `src/app-frame` and `src/features/dev-gallery`: all pass.

## Snapshots
No visual change expected (same element classes); no baselines regenerated.

## Follow-ups
- Study, Browse, Notetypes, Settings have only an sr-only h1; a visible screen title would need those features' owners.
