# WIRE-WINDOWS report

## Summary
- Branch `agent/ui-authoring/WIRE-WINDOWS` from `48ec324`. Complete except the G7 total, which is over budget (see Gates).
- Root cause confirmed: `App.tsx` rendered `WindowPlaceholder` ("This window is coming soon.") for every secondary window except About. Fixed: each kind now lazy-loads its real screen, one dynamic import per kind, inside a new `app-frame/SecondaryWindow.tsx` shell.
- Windows now showing their real screen: **add** (`AddWindow`), **browse** (`Browser`), **note-types** (`NotetypesManager`), **settings** (`SettingsWindow`), **deck-options** (new `features/options/DeckOptionsWindow.tsx` around `DeckOptions`), **card-info** (`CardInfo` in its "No card selected" state, see gaps). **stats** keeps `WindowPlaceholder` (A-Q24, nothing can open it). `WindowPlaceholder` and `frame.window.placeholder` stay for that one kind.
- Tests, red before and green after:
  - `app/src/App.test.tsx` (vitest, 20 tests): loads `App` with `?window=<label>` for every kind on the mock IPC. 13 failed before the fix (6 screens x 2 checks + the Add-deck test), 20 pass after. Also asserts stats is still the placeholder.
  - `app/e2e/windows/windows.spec.ts` (Playwright, 8 tests): `index.html?window=add|settings|note-types|browse|deck-options|card-info` show the screen, not the placeholder, are axe-clean (light); stats placeholder; Add window starts on "Default" and adds a note (types in the first field, Ctrl+Enter, "Added" toast). Against the old `App.tsx`: 7 failed, 1 passed (stats). After: 8 passed.
- Add window opens on the current deck: tested in vitest (`decksSetCurrent(Biology)` then `?window=add`, deck combobox shows "Biology") and in Playwright (Default). It works through `curDeck`, as `DeckOverview.addCards` and Today's row menu set it before `openAdd`.
- Capabilities: see the table below. No capability or permission file needed a change. A vitest check ties each window to its capability file (mount-time command recorder, plus a source scan of the window's feature folders). Nothing is denied.
- Full Playwright suite, `--workers=2`, `PW_PORT=47219`: 597 passed, 1 failed (37.3 min). The failure was `a11y/axe.screens › light › window card-info` (color-contrast on a `p`), a race: the shell's heading showed before the lazy screen had, so `openApp` returned early and axe ran while the empty state was fading in. It passed 6/6 on rerun. Fixed by moving `Suspense` outside the shell so the heading and screen appear together (`App.tsx`). After the fix I reran `e2e/a11y/axe.screens.spec.ts` + `e2e/windows` (50 tests): 49 passed, 1 failed in my own new spec, a strict-mode locator clash (the Note type picker is a text input plus a toggle button, both named "Note type"). Fixed with `.first()`; `e2e/windows` then passed 24/24 with `--repeat-each=3`. All axe window tests (every theme, every window) passed. I did not rerun the whole 37-minute suite for these small changes.

## What each window calls (capability check)
Mount-time commands observed on the mock (all allowed), and the capability groups:

| Window | Commands at mount | Capability groups |
|---|---|---|
| add | configGetJson, configGetPreferences, decksGetAll, notesFieldsCheck, notesNew, notetypesGet, notetypesNames, tagsAll | base, undo, catalog-read, config-write, render, notes |
| browse | browserColumns, browserRows, browserSearch, configGetJson, decksTree, notetypesNames, tagsTree | base, undo, catalog-read, render, notes, search, browse-actions |
| note-types | notetypesGet, notetypesNames | base, catalog-read, notetype-admin, render, notes, search |
| settings | configGetJson, configGetPreferences (plugins, backups, sync load per tab) | base, config-write, backups, sync, jobs, plugins |
| deck-options | configGetBool, configGetJson, decksConfigAll, decksGet, decksGetAll, schedulerFsrsSimulate | base, catalog-read, config-write, deck-config, fsrs, jobs, export-apkg |
| card-info | none (no card) | base, stats-card |

The source scan (every `api.`/`commands.` call in `features/add`+`editor`, `browser`, `notetypes`, `settings`, `card-info`, `options`) also finds nothing denied. It over-approximates by folder, so a future failure there means "look at the capability or the folder map in `App.test.tsx`".

Not verified here: the real Tauri runtime. Plugin permissions (dialog, opener) are main-window only by design; the screens in these windows were not checked for those calls (Browser's Export is hidden without `onExport`, which the window does not pass).

## Gates
- Quick, `--paths` the changed files: G1 vitest 1714 passed, G8 passed. G0 failed once on 2 lint errors in `App.test.tsx`; fixed (eslint, prettier, tsc clean on the changed files). I did not rerun the whole quick gate after that fix; eslint, tsc and the vitest file were rerun directly.
- G7 (`--level merge --only G7 --paths app`): **FAIL on total**. Main at `48ec324` measures total 2,107,954 B, startup 496,088 B (PASS). With this fix: total **2,263,753 B** (+155,799 B, +7.4% over main, +18.8% over the 1,904,972 B baseline; limit 2,133,568 B at +12%), startup **498,970 B** (+2,882 B, within +10% of 475,509). Cause: `AddWindow` and `DeckOptionsWindow` were never imported by anything, so the build did not contain them. New chunks: `NoteEditor` 336,778 B (TipTap/ProseMirror), `DeckOptionsWindow` 106,861 B (deck options + FSRS), `AddWindow`, `OcclusionNoteEditor`, `RecorderDialog`, `Popover`, small shared chunks. They load only in their own window, never at startup. I could not reduce this without removing the feature. The master needs to re-lock the baseline (or approve the increase); I did not touch `tools/gates`.

## Gaps and findings (for the master)
1. **No window parameters exist.** `windows_open(kind)` takes only a kind; `shell/windows.rs` says Card Info and Deck Options "need a card/deck chosen by the focused screen" and `window_for_action` returns `None` for them. Nothing in the frontend opens `cardInfo`, `deckOptions` or `stats` windows at all (only `WINDOW_ACTIONS` kinds are opened: main, add, browse, noteTypes, settings, about).
   - Deck Options: mounted on the **current deck** (`curDeck`, else Default id 1), which is what the Deck Overview and Today row menu set before dispatching. Reachable only once something opens it (item 2).
   - Card Info: mounted with `cardId={null}` ("No card selected"); it cannot show a card until a card id can be passed. The main window shows Card Info as a sheet, which works.
   - Add `onEdit` / `onShowDuplicates` and Browse `initialSearch`: not wired. A callback would have to hand a note id or a search to another window, which needs new cross-window plumbing (a `windows_open` parameter or a main-window event listener in `AppFrame`, outside my paths). Effect in the real Add window: the "Added" toast offers **Undo** instead of Edit, the History menu items do nothing, and "Show Duplicates" is hidden.
   - **CCR (Rust/contract, platform):** `windows_open(window, params?)` (or an `open_with` command) so Add can open the Browser on `dupe:...` / a note, Browse can start on a search and Card Info / Deck Options can receive an id. Until then these three items stay as above.
2. **Dead "Options" buttons in the main window (same class as R27, not fixed, outside my paths).** `DeckOverview` ("Options") and Today's deck row menu dispatch `openDeckOptions`, and `AppFrame` registers no handler for it (`WINDOW_ACTIONS` has no entry; the Reviewer registers one that shows "isn't available" when `onDeckOptions` is missing). So the button does nothing in the real app. One-line fix for platform/frame: add `openDeckOptions: "deckOptions"` to `WINDOW_ACTIONS` in `app/src/platform/windows.ts` (the window then opens on the current deck) and pass `onDeckOptions={() => void openWindow("deckOptions")}` from the study screen. I did not edit `windows.ts` (not needed for a parameter).
3. Statistics: only main-window routes reach it (`openStats` is handled by `AppFrame`); nothing opens the `stats` window, so the placeholder stays for it. If the owner wants the window gone, it is a Rust `WindowKind` change (contract).
4. G7 total (above).
5. `app-frame/SecondaryWindow.tsx` is a new file in `app-frame/` (not in my path list; it is the replacement for the placeholder's shell). Move it if you prefer.

## Hooks other suites can rely on (REAL-WEBVIEW-SMOKE)
- Every mounted window: `<main data-window="<label>">` (labels `add`, `browse`, `note-types`, `settings`, `deck-options`, `card-info`), page `h1` = window title (`Add`, `Browse`, `Note Types`, `Settings`, `Deck Options`, `Card Info`; Deck Options also has `Options for <deck>`).
- Add: `combobox` "Note type" and `combobox` "Deck" (each is a text input plus a toggle button with the same name: use `.first()`), buttons "History" and "Preview", the first `textbox` is the first field, "Add" button, toast text "Added".
- Settings: `tablist`. Note Types: `h2` of the selected type. Browse: `tree` "Browser sidebar" and the search field. Deck Options: `combobox` "Preset". Card Info: text "No card selected".

## What to click in `just dev` to confirm
1. Today, a deck row menu (or an empty deck's page), "Add cards": the Add window opens with the Note type and Deck pickers on that deck, two fields and tags. Type a front and back, press Ctrl/Cmd+Enter: "Added" toast with Undo, fields clear.
2. Menu Window, "Open Browse in New Window" (or the Browse screen's "open in new window" button): the Browse window shows the table with the sidebar.
3. From the Add window's menu, Settings and Note Types: each opens its own window with its real screen (not "coming soon").
4. Known to still do nothing: the deck "Options" button (finding 2), "Edit" after adding in the Add window (toast shows Undo instead), "Show Duplicates".

## Notes
- Visual baselines: none changed or added. I looked at screenshots of the six windows at their Rust sizes (720x640, 680x560, 820x600, 1100x720, 760x680, 560x640); layouts fill the window, nothing clipped. Screenshots are scratch files, not committed.
- Worst-case (break-ui): Add and Browse are the existing worst-case-tested screens; the new shell adds only a heading and a viewport. If `curDeck` points at a deleted deck, Deck Options shows its existing "Options couldn't be loaded" with Try Again.

Owner answers applied: A-Q24 (Browse mounted for its detached window, which the Browser already anticipates; Stats stays main-window only), A-Q25 (Add window mounted unchanged, so its sticky pins and the pin toggle show), A-P16.01 (no name or licence text touched), A-Q6 (no new reader of external data), A-ANKI-REF (no reference behaviour changed).
Skills loaded: impeccable, accessibility-compliance, break-ui, webapp-testing, vitest-v4, tauri-frontend-events.
