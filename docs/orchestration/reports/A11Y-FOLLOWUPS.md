# Report A11Y-FOLLOWUPS — Menu Enter key, focus-ring lint, sidebar auto-collapse, Study deck name
**Agent:** design-system · **Branch:** agent/design-system/A11Y-FOLLOWUPS · **Head:** see `git log -1` · **Base:** master/BATCH-4@dbb774a
**Status:** DONE

## Summary
- **Menu Enter**: NOT reproducible. `e2e/a11y/menu-keyboard.spec.ts` (7 tests, Windows user agent so the button shows) opens the "Menu" button with Enter, Space and ArrowDown, also straight after Tab and also with the menu chunk delayed 1.5 s (the stand-in path); Escape closes and focus returns to the button. All pass, so no WCAG 2.1.1 failure in the primitive; the audit note was most likely the platform branch (`os === "win"`, the button does not exist on a Linux user agent). Kept as a guard.
- **Lint**: local rule `athena/no-bare-outline-none` (`app/eslint-rules/focus-ring.js`, wired in `eslint.config.js` for `src/**`, tests excluded). `outline-none`/`outline-0` must have `focus-visible:` in the same string. 17 existing hits (popup surfaces, roving items, framed inputs, Table's own ring) got `eslint-disable-next-line ... -- <reason>`; no real defect found. 4 fixture tests in `src/design/focus-ring-rule.test.ts`.
- **Sidebar**: below 700 px (`useNarrowWindow`, matchMedia) the sidebar folds away; "Toggle Sidebar" (and its shortcut) peeks it open, not saved, closes after choosing a screen; widening restores the saved state. Reduce Motion unchanged (SplitView's own). This alone cleared both `SIDEWAYS_AT_200` entries (Settings, Note Types), so the list is now `[]`.
- **Study deck name**: `studyNow` and the deck screen's Study now pass the viewed deck's (else the collection's current deck) full "A::B" name via `decks_get`; no deck known goes straight to Study as before; an unreadable name gives "" (Reviewer omits the heading).
- **`docs/A11Y_WALKTHROUGH.md`**: per flow (every screen, welcome, navigation, palette, study, add, browse, settings and deck options, import/sync, Windows menu, preferences), steps with expected announcements for VoiceOver, NVDA and Orca, plain language, tick boxes.
- Done when: Menu keyboard tests ✔ (7 pass); lint rule + fixtures ✔ (4 pass, eslint clean on changed files); narrow sidebar ✔ (vitest 2 + `sidebar-narrow.spec.ts` 1); reflow at 200 % ✔ (the 2 "exception no longer needed" checks flipped, 4 pass with the list emptied); studyNow deck name ✔ (2 vitest tests).
- Quick gates: G0 PASS (194s) · G8 PASS · **G1 1 FAIL / 1463 pass**: `src/features/editor/html-language.test.ts > closing-tag completion` (not my paths, file untouched). It passes alone (9/9) on a re-run, so it is load-dependent flakiness in the editor test (ui-authoring), not caused by this branch.

GATES quick: PASS G0 G8 · FAIL G1 (flaky test outside my paths, passes alone) · SKIP —

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `e2e/a11y/menu-keyboard.spec.ts` | Menu button: Enter/Space/ArrowDown open (loaded and still-loading), Escape returns focus | WCAG 2.1.1 |
| `src/design/focus-ring-rule.test.ts` | the lint rule flags bare outline removal, accepts a ring, honours a disable | WCAG 2.4.7 |
| `src/app-frame/AppFrame.test.tsx` (narrow window x2, Study name x2) | fold, peek, not saved, restore; deck name passed / none known | DESIGN_SYSTEM §7 |
| `e2e/a11y/sidebar-narrow.spec.ts` | real window at 640 px: hidden, keyboard toggle, restores at 1280 | WCAG 1.4.10 |
| `e2e/a11y/reflow.spec.ts` | `SIDEWAYS_AT_200 = []` is now enforced for all screens | WCAG 1.4.10 |

## Decisions & assumptions
Owner answers applied: A-Q17 (no Apple emulation; token focus ring), A-Q18, all (Playwright only, CSS springs only, Reduce Motion honoured: no new animation added).
Skills loaded: accessibility-compliance, responsive-design, vitest-v4, ponytail, verification-before-completion, ponytail-review (review of my own diff: no findings; verified by the runs above, G1 re-run of the one failing test passes alone).
1. The narrow sidebar is a peek that squeezes the content (no overlay). Simplest thing that clears F1; an overlay with scrim could come in P15.06.
2. The lint rule only sees `outline-none` as a bare class (variants like `focus-visible:outline-none` are ignored), and string literals/templates only, not `cx()` runtime composition.
3. Study's name needs one IPC read, so the screen opens a tick later when a deck is known.
4. Menu: could not be reproduced; if the owner sees it on a real Windows build, report the exact steps.

## Requests to master
- Dependencies: none (the rule uses ESLint's own API).
- CCRs: none.
- Cross-path edits: `docs/A11Y_WALKTHROUGH.md` (asked for by the dispatch); `app/eslint-rules/` and `eslint.config.js` (asked for by the dispatch).
- Follow-ups: flaky `html-language.test.ts` closing-tag test under load (ui-authoring); owner runs the walkthrough (P15.04b); F2 (separator focus contrast) still for P15.06.

## Screenshots
No visual change: `PW_VISUAL=1 -g "frame|sidebar"` 7 pass with no baseline regenerated (the gallery runs at 1280 px, above the breakpoint). Baselines regenerated: none.

## Verification and review
- Playwright a11y: menu-keyboard 7 pass, sidebar-narrow 1 pass, reflow 200 % 4 pass after the list emptied; PW_PORT=14871, workers 1-2.
- Self-review (ponytail): no wrapper or option added; `savedCollapsed`/`narrowOpen` are the only new state; the settings effect keeps writing the saved (not the peek) state.
