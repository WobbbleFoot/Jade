# Report FRAME-WIRE-3 — remaining screens in the frame + gallery registrations
**Agent:** design-system · **Branch:** agent/design-system/FRAME-WIRE-3 · **Base:** agent/design-system/FRAME-WIRE-2
**Status:** DONE (none of the target features is in this tree, so everything is guarded; see "Not verified against real modules")

## Summary
- New routes (`navigation.ts`): `deck` (`deck/<id>`), `notetypes`, `settings`. Today's `onOpenDeck` now navigates to `deck/<id>`; `onStudy` goes to Study. DeckOverview gets `deckId`, `onStudy`, `onBack` (= exit).
- `openNoteTypes` and `openSettings` open the NotetypesManager and SettingsWindow as in-frame screens. `import`, `export` and `openCardInfo` open `ImportSheet`, `ExportSheet` and a Sheet around `CardInfo` over the current screen (`DEFAULT_OVERLAYS`, lazy, mounted only while open).
- Missing module => the action has no handler, so the frame says "isn't available yet" and the palette hides it. Handlers are registered from the screen/overlay registries, so tests can inject them.
- Gallery: `feature-sections.ts` registers HOME, DECK, STUDY, BROWSER, ADD, EDITOR, OPTIONS, SETTINGS, STATS, CARD_INFO, NOTETYPES and IMPORT sections via an eager `import.meta.glob` (absent file => no entries, no build error). Their ids are in `FEATURE_GALLERIES` (section-ids.ts, grouped per feature, ids copied from the P11.xx branches).
- Owner answers applied: A-Q24 (Stats and Browse stay in the main window; no new window for them), A-Q8 (no English outside `strings.ts`), A-P11.01 (Study All semantics untouched: `onStudy` still routes to `studyNow`).
- Quick gates: G0 PASS, G1 PASS (vitest 432), G8 PASS. Merge-level gates (G6 Playwright) not run: no new sections exist in this tree.

## Tests added
| Test | Proves |
|---|---|
| AppFrame: opens a deck from Today and goes back | `onOpenDeck(42)` shows route `deck/42`, title "Deck", Back returns to Today |
| AppFrame: routes note types and settings | `openNoteTypes`/`openSettings` mount the screens |
| AppFrame: opens import, export and card info as sheets | the three actions mount their overlays |
| AppFrame: unhandled when modules are missing | `dispatch` returns false for `openSettings` and `import` |
| gallery.test (updated) | registry ids = `SECTION_IDS` + ids of the feature galleries present |

## Decisions & assumptions
1. Settings and Note Types are in-frame screens (the frame has no second-window mechanism for them); they stay out of the sidebar.
2. Card Info opens with `cardId = null` ("no card" state): the frame doesn't know the current card, and `bus.dispatch` carries no payload. A follow-up should let Study/Browser publish the selected card (CCR if a contract change is needed).
3. Import/Export sheets open without an initial path/target (collection export).
4. Feature gallery ids are listed statically because the e2e imports them in Node. If a feature adds or renames an entry, `gallery.test` fails with the diff: update `FEATURE_GALLERIES`.

## Requests to master
- I touched `app/e2e/gallery-helpers.ts` (outside my paths) minimally: it adds the ids of feature galleries whose `gallery.tsx` exists (`existsSync`), so G6 covers them automatically once merged. Without it, G6 would not see the new sections.
- After the feature branches merge, re-run `pnpm exec playwright test --grep @visual --update-snapshots` to create baselines for the new sections (there are no baselines for them yet), and check axe.
- Feature ids were taken from: P11.02 (home, deck), P11.04 (study), P11.10 (browser), P11.07 (add), P11.13 (editor, notetypes), P11.12 (options), P11.15 (settings), P11.14 (stats), P11.18 (card-info), P11.16 (import). If a later branch changes them, update `FEATURE_GALLERIES`.

## Not verified against real modules
The target features aren't in this branch, so exports were verified with `git show <branch>:<path>`: `DeckOverview`, `NotetypesManager`, `SettingsWindow`, `ImportSheet`, `ExportSheet`, `CardInfo`, `TodayScreen` all exist with the props used. The glob/lazy path with real files is untested here; frame tests use injected registries.

## Evidence
`docs/orchestration/reports/assets/FRAME-WIRE-3/gates-quick.txt` (quick gate output). Vitest on app-frame + dev-gallery: 43 passed. `tsc` and `eslint . --max-warnings 0`: clean. No visual change in this tree (no new sections present), so no screenshots.
