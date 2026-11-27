# Report FRAME-WIRE-1 — app routes, About removed, robust frame test
**Agent:** design-system · **Branch:** agent/design-system/FRAME-WIRE-1 · **Base:** main@3703292
**Status:** DONE

## Summary
- **A-Q8:** the in-app About page is removed: `AboutView`, its hard-coded strings (`STRINGS.about`, the "About Athena" screen title), the `about` route and `AboutView.test.tsx`. The frame no longer handles the `about` action. It stays in the menus and goes to whatever handles it; the About window comes from platform's P16.01 + `app_legal` (see Requests). The palette lists only handled actions, so About disappears from it until then.
- **Routes** (`navigation.ts`, `screens.tsx`, `AppFrame.tsx`). `ScreenId` is now `today | decks | browse | stats | study`.

| Route | Module | Wiring |
|---|---|---|
| `today` | `features/home/TodayScreen` (`TodayScreen`, P11.01) | default props; its own default `onStudy` dispatches `studyNow` |
| `study` | `features/study/StudyScreen` (`StudyScreen`, P11.04) | `deckName = route.param ?? ""`, `onExit` = Back; the `studyNow` action navigates here |
| `stats` | `features/stats/StatsScreen` (`StatsScreen`, P11.14) | `onBrowse(search)` opens Browse **in this window** with the search; the frame handles `openStats` by navigating here, so Statistics stays in the main window (A-Q24) |
| `browse` | `features/browser/Browser` (`Browser`, P11.09) | `initialSearch = route.param`. The palette has an **"Open Browse in New Window"** item that dispatches `openBrowse` (platform's default handler opens the detached window, A-Q24). The sidebar opens Browse in the main window |
| `decks` | placeholder | — |

- **How the unmerged features are handled: the lazy, guarded imports option (not a wiring list).** `screens.tsx` loads the four modules with `import.meta.glob([...exact paths])` + `React.lazy`. A file that isn't in the tree yields an empty glob, so there is no build or type error and the frame shows the placeholder. When a feature branch merges, its screen appears with **no frame change**, provided the path and export name stay as above. I checked the paths and export names on `agent/ui-study/P11.01`, `P11.04-r1`, `P11.14` and `agent/ui-authoring/P11.09`. I also proved the lazy load with a temporary `features/home/TodayScreen.tsx` and a test (passed), then deleted both. A missing export throws inside Suspense (fails loudly), so a rename isn't silently hidden.
- **Robust sidebar test:** "navigates from the sidebar…" now waits for each route (`routeIs` = `waitFor` on the `<h1>`) and for Back to be enabled. It no longer asserts right after a click. Every assertion is kept and one was added: the `<main>` is named Statistics. Frame tests also pass an empty screen registry, so a merged feature screen (with IPC) never runs inside frame unit tests.

## Tests
| Test | Proves |
|---|---|
| AppFrame › dispatches the menu actions… (updated) | `studyNow` → Study, Back, and `openStats` → Statistics in-frame |
| › leaves About to its window (A-Q8) | the frame doesn't handle `about` and shows no About text |
| › lists only actions… (updated) | the palette has no "About Athena" |
| AppFrame screens › mounts the feature screen… | the registry screen per route, `studyNow` → study screen, the sidebar deselects, `onExit` returns to Today |
| › opens Browse in this window on a search from Statistics | `onBrowse("deck:French")` → the browse route with that param |
| › falls back to a placeholder | a missing module gives the placeholder |
| › offers Browse in a new window from the palette (A-Q24) | the palette item dispatches `openBrowse` |
| `e2e/app-info.spec.ts` (rewritten) | the main window starts on Today against the mock backend; with mock latency the frame works and the palette has no About |

`AboutView.test.tsx` was deleted with the feature it tested (A-Q8). The old e2e's About assertions were replaced, not skipped.

## Gates
- Quick: `G0 PASS`, `G1 PASS — vitest 404`, `G8 PASS` → `GATES quick: PASS G0 G1 G8` (`target/fw1-gates.log`).
- Playwright (`PW_VISUAL=1`, 1 worker): app-info ×2, command-palette, frame a11y ×3 and frame visual ×4 → **10 passed** (`target/fw1-pw.log`). The frame baselines are unchanged.

## Decisions & assumptions
- Owner answers applied: A-Q8, A-Q24.
- `e2e/app-info.spec.ts` is outside my paths. I edited it because the dispatch removes the feature it tested; please confirm.
- `deckName` for Study comes from the route parameter, which is empty for `studyNow`. Choosing which deck to study (Today's `onStudy(deckId)`) is left to ui-study: set the current deck, then dispatch `studyNow`. Today keeps its own default.
- The Windows ••• menu (`windows-menu.ts`) still mirrors Rust's Window menu, `openStats` included. The frame now routes `openStats` in-frame, so its behaviour matches A-Q24.

## Requests to master
1. **platform (P16.01):** handle the `about` action by opening the About window (`app_legal`). Until then the menu item shows "About Athena isn't available yet." from frame controls, and nothing from the native menu.
2. **platform (shell/menu.rs):** A-Q24 says the Window menu lists only the detached Browse window, so drop `OpenStats` from the Window menu (keep it reachable through Go/View). I'll mirror the change in `windows-menu.ts` afterwards.
3. Note: the `target/ds2/` logs that DS-2 cited were gone from this worktree's `target/` when I started this step. The directory was missing, presumably cleaned. The DS-2 numbers are in its report, and I can re-run them on request.

## Screenshots
No UI change in the gallery: the frame baselines still pass unchanged (`app/e2e/__screenshots__/gallery.visual.spec.ts/frame-{light,dark,light-hc,reduced-motion}.png`).
