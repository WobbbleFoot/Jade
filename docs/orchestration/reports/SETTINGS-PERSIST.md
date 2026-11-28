# SETTINGS-PERSIST report: settings survive a restart and are applied

Branch `agent/research/SETTINGS-PERSIST`, eight commits on main `ec5058d` (rebased after the SIZE-2 + FRAME-H1 merge).
Owner request (2026-11-27, to the research side session): "The user tweaks a setting today, closes the app, opens it again tomorrow, and the same tweaked setting should still be applied."

## What the audit found

| Setting | Stored | Applied before this branch |
|---|---|---|
| Appearance (theme, accent, text size, contrast, motion), custom themes | Device (localStorage) | Yes |
| Sidebar width and collapsed state, palette recents | Device | Yes |
| Window size and position | Device (window-state plugin) | Yes |
| Day rollover, learn-ahead, FSRS, load balancer, new-card limits, backup schedule | Collection (typed preferences) | Yes, the core reads them |
| Add cards to the current deck | Collection | Yes (Add screen) |
| Deck options, current deck, deck collapsed state, saved searches | Collection | Yes |
| **Two answer buttons, answer timer, remaining counts, next review times, card width, session time limit** | Collection | **No**: nothing read them |
| **Show sidebar, On launch show** | Collection | **No** |
| **When pasting** | Collection | **No** |
| **Sync when opening and closing, Sync media** | Collection | **No** |
| **Developer tools, Language** | Collection | **No** |
| **Browser row density, cards/notes mode, sort order, chosen columns** | **Not stored** | Reset on every open |

So storage was sound: the Settings window writes through `config_set_json` / `config_set_preferences`, the undoable config path. The gap was that twelve stored settings were read by nothing outside `features/settings`, and the browser's view was not stored at all.

## What changed

| Commit | Change |
|---|---|
| `feat(settings)` | `features/settings/AppSettings.tsx`: `<AppSettingsProvider>` (mounted in `main.tsx`) reads the UI preferences, the typed preferences and the current deck when a window opens, and follows changes through the query cache: a save in Settings (published by `useSettings`), another window, an undo, a profile switch. Features call `useAppSettings()`. Study: `StudyScreen` passes six settings to the reviewer |
| `feat(app-frame)` | Show sidebar and On launch are applied in `AppFrame` |
| `feat(sync)` | `useSync` takes `{ media }`; `SyncMount` starts one sync per window at launch when the setting is on and the account is signed in |
| `feat(editor)` | The field editor follows When pasting, including "hold Shift to do the opposite" |
| `feat(browser)` | Density, mode, sort order and columns are remembered on the device |
| `test(settings)` | Next-launch tests, a core reopen test, and a mock-backend fix |
| `test(e2e)` | The browser tests' warm-up navigations get the cold-start allowance |
| `docs(settings)` | Two comments reworded for the brand gate |

Decisions I took, for you or the owner to overrule:

- **Show sidebar has two controls.** The setting is in the collection; the toolbar toggle (⌘⌃S) is remembered on the device. The most recent wins: the setting is applied when its value is new to this device (changed in Settings, changed on another device, or never seen and not the default); otherwise the sidebar stays as the user left it. The toggle does not write the setting, so it creates no undo step and no sync change.
- **On launch, show: Last studied deck** opens that deck's screen from the collection's `curDeck`, once the saved settings arrive and only if the user has not navigated yet. Today is visible for the moment before they arrive.
- **Sync when opening and closing** defaults to on, so a signed-in user now syncs at launch. Before this branch nothing synced automatically.
- **Next review times off** also removes the time from the answer buttons' accessible names: the user chose not to be told.
- **Browser view is device-local** (`athena.browser.view` in localStorage), not collection config: nothing to undo or sync, and the reference format's own browser keys (`sortType`, `activeCols`…) are not touched or repurposed.
- **Card widths** are `max-w-140` / `max-w-180` (unchanged default) / `max-w-240` on the spacing scale.

Reviewer and `AnswerBar` changes are additive props with today's behaviour as the default (`showCounts`, `showIntervals`, `cardWidth`). No string was added, renamed or relabelled. No IPC contract change; `bindings.ts` untouched.

## Not done

| Item | Why |
|---|---|
| Sync **on close** | Needs the native close request, and Quit on macOS; I cannot verify that from this session. For the sync or platform lane. The setting's label says "opening and closing", so half of it is still unapplied |
| Developer tools | Nothing defines what it enables; the webview inspector in a release build needs Tauri's `devtools` feature, which is a platform and security decision. Saved and read back, controls nothing |
| Language | Only English exists. Saved and read back |
| Stats scope, range and metric; the Settings window's last tab | View selections, not settings; they still reset. Say if you want them remembered |
| The real webviews | Device-local storage (appearance, sidebar, browser view) is `localStorage`. It persists in WKWebView, WebView2 and WebKitGTK unless the window is created incognito (it is not), but I ran nothing in the packaged app |

## Tests

| Where | What |
|---|---|
| `features/settings/next-launch.test.tsx` (15) | Per setting: save through the Settings code in one session, start a second session (new query cache, new tree) on the same collection, check the feature it controls |
| `crates/core` `config_survives_reopen` | Typed preferences, the UI preferences' JSON entry and a boolean read back unchanged from the collection file after close and open |
| `features/settings/AppSettings.test.tsx` (5) | Provider: defaults until loaded, repair of unreadable values, live update from a save |
| `features/study/study-settings.test.tsx` (11) | Each study setting in the reviewer |
| `app-frame/frame-settings.test.tsx` (12) | Sidebar setting versus toggle across launches; launch view |
| `app-frame/sync-settings.test.tsx` (6) | Sync at launch on, off, signed out, before settings load; media on and off |
| `features/editor/paste.test.tsx` (6) | The four setting × Shift cases in the real editor |
| `features/browser/view-prefs.test.tsx` (6) | Round trip, repair, close and reopen |

One fix outside the features: the mock backend's `configSetPreferences` kept only `fsrs`, so in the browser mock a saved preference read back as its default. It keeps every field now.

## Gates

On the rebased branch (main `ec5058d` + 8 commits). Wave 2 was running: load average 35–50 and the machine out of memory (15 GB used, swap nearly full), so the browser gates could not complete here.

| Check | Result |
|---|---|
| Typecheck, ESLint, Prettier | PASS |
| Unit tests (`pnpm test`) | 1,386 of 1,386 at load ~35. In the quick gate at load ~50 two timing tests failed (`structure-logic` "builds a 200k range quickly": 630 ms against a 500 ms limit; `editor-ui` HTML view wait); both pass alone. Neither is touched by this branch |
| G0 hygiene (Rust + app) | PASS |
| G8 brand and licences | PASS, after rewording two of my comments that used the reference app's name |
| G7 bundle | PASS: startup 478,999 B (baseline 475,509, +0.7%), total 1,909,722 B (baseline 1,904,972) |
| `cargo nextest` `config_survives_reopen` | PASS |
| **G6 visual + accessibility** | **Not completed.** Two attempts aborted in the dev-server warm-up (the gallery did not load within 30 s, then within 120 s); the third run was stopped by the system for lack of memory. No screenshot or axe result exists for this branch yet |
| Functional browser specs | Not completed, same reason |

What to look at when G6 does run: defaults are unchanged, so I expect no screenshot to move. The one behaviour that is new by default is the sync at launch for a signed-in user; if the mock backend reports a signed-in account, the frame's sync button may be caught mid-sync.

One commit here fixes something already on main: `e2e/global-setup.ts` (from SIZE-2) left `page.goto` on its 30 s default, so on a very busy machine the warm-up threw and every browser test was skipped. It now allows 120 s, which was still not enough at this load.

## Size

About 420 lines of code and 1,190 of tests. If you want it in two parts: (a) `feat(settings)` (provider and study), then (b) the other commits; the `test(settings)` commit's tests cover both.
