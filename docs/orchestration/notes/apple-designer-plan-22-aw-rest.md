# Plan 22: AW-REST (P19.09): the last surfaces in the new look

**Source:** the owner's table (2026-12-06, P19.09 row): command palette, About, sync dialogs, profiles sheet, features/sync, features/plugins. Survey: an Explore agent, 2026-12-17 ~20:40Z, on origin/main d1a3862e (summary below). Written by designer [922350].
**Waits on:** AW-WORK-e merged. It already restyles ProfilesPanel, BackupsPanel and ProfilesWindow, so this step doesn't touch them.
**Design source:** DESIGN_SYSTEM.md §5.11 :478 ("Sync and plugin prompts, the About window and the profiles sheet follow the dialog rules of §3"), §3 :227 (TILE / TILE_ON_SHEET, the whole-screen-sheet exception), :236 (destructive pill), :266 (palette: "Items `ui`, shortcut hints `fine`"), :269 (dialog and sheet: `section-title`, a `reading` explanation, pills, destructive on the right), §2.2 (type map).

## Survey (old type / boxes; non-test lines)
- Command palette (app-frame/CommandPalette.tsx 393): body 2, footnote 2, headline 1, title-3 1. Its own popover surface (shadow-sheet, rounded-xl), which stays. Kbd `text-footnote` :323. No gallery of its own; it shows only in `frame` (Ctrl+K).
- About (app-frame/AboutWindow.tsx 160): body 4, callout 1, footnote 6, headline 4, title-2 1. A full window on bg-window; the notices box :110 is outlined.
- Sync (features/sync): FullSyncDialog 150 (callout 3, footnote 4, headline 2; SummaryTable outlined :145), AccountSheet 147 (callout 2), CloseSyncOverlay 57 (footnote 1), SyncPanel 169 (outlined :75). features/sync/SyncPanel.tsx is **not used in the app**: Settings has its own (settings/panels.tsx:382). It's used only by the sync gallery.
- Plugins (features/plugins): PermissionPrompt 90 (body 1, footnote 2, subheadline 2), PluginsSettings 207 (body 1, headline 1; outlined list :143, on Settings' bg-window).
- Galleries: SYNC_SECTIONS (10 ids) and PROFILES_SECTIONS (4 ids) are **not registered** (not in FEATURE_GALLERIES or the feature-sections.ts glob). `about` is in SECTION_IDS but not in the walker.
- No `shadow-raised` in scope.

## Revision 2 (master PLAN-CHANGES, 2026-12-17, per A-V1-NO-SYNC-PLUGINS: v1 hides every user path to sync and custom plugins and keeps the code; "Nobody spends time on a feature you're replacing")
- **Out of v1, left as-is:** FullSyncDialog, AccountSheet, CloseSyncOverlay, features/sync/SyncPanel.tsx (kept, not restyled, not in the walker), PermissionPrompt, PluginsSettings. The report names them under "out of v1, left as-is (A-V1-NO-SYNC-PLUGINS)". AW-CLEAN must keep their old tokens working, or confirm the screens are unreachable and say so.
- SYNC_SECTIONS stays unregistered (grant declined).

## Parts (about 150–200 non-test lines; one step, one look)
| Part | Files (+ their tests) | Notes |
|---|---|---|
| r1 | app-frame/CommandPalette.tsx, app-frame/AboutWindow.tsx | Palette items `ui`, hints `fine`, group headers `ui` semibold (§3:266); Kbd keeps `variant="subtle"`, its class → `fine`. The popover surface, `shadow-sheet`, focus and opener memory are unchanged. About: name `section-title`, text `reading`, labels `ui`, notices `fine`, the outlined notices box → TILE (window surface); one primary. **v1-hide guard (new test):** with the shipped feature switches (features.sync and features.plugins off; see AppFrame.test.tsx:17 and :309), the palette offers no sync or plugin action, e.g. typing "sync" / "plugin" gives no such item. No such palette test exists yet (AppFrame.test.tsx:309 covers the toolbar button only; palette-late-actions.test.tsx registers `sync` by hand). |
| r4 (mine, a list edit) | dev-gallery/section-ids.ts, dev-gallery/feature-sections.ts, e2e/gallery-walker.spec.ts | Register PROFILES_SECTIONS (master's grant, 2026-12-17) in FEATURE_GALLERIES + the glob; gallery.test.tsx green. Walker SCREEN_SECTIONS + about, profiles, profiles-many, profiles-backups, profiles-error. |

## Rules (as plan 20; COMMON copied to .claude/tmp/aw-rest/)
Type, surfaces and boxes only. No new strings. No ipc/mock/base.ts, card-frame/runtime.ts, card iframe, plugin sandbox or IPC. Red → green → revert-red in commit bodies. Helpers never run Playwright. Skills ≤ 3: apple-design, impeccable, test-driven-development (r3 may swap one for security-review, read-only).

## Gates, slot, look
- Scoped vitest (app-frame, sync, plugins, dev-gallery), tsc, quick gate, G7. The palette and About sit in app-frame: if either is in the startup chunk, any growth counts there. Stop at > 1 KB startup.
- Slot: `PW_VISUAL=1 --update-snapshots=all` for about, frame (palette), profiles-* (new baselines: 4 × 3), then view and diff, a no-update pass, walker + gallery.a11y (profiles meets axe for the first time) + axe.screens, and e2e palette-opener, palette-type-ahead, windows, keyboard.flows.
- Report reports/AW-REST.md; the registry edit named; LOOK-NEEDED with a 5-point list; MERGE-LOCK; §12.

## Named, not built
- features/sync/SyncPanel.tsx: unused in the app (Settings uses its own). Master: keep it (the owner said keep the code), no restyle, out of the walker.
- `frame` stays out of SCREEN_SECTIONS (it shows the whole shell); AW-CLEAN walks every section.

## Risks
- Profiles meets axe for the first time: a violation may need a small fix (the profiles files were restyled in AW-WORK-e; a fix there is a one-line change, named).
- The palette is keyboard-heavy: palette-opener and palette-type-ahead must stay green.

## PLAN-OK (master [d69ce4], 2026-12-17)
Revision 2 as written. Condition: the v1-hide palette test reads the shipped feature switches, not a hand-built set, so it fails if sync or plugins is turned on by default. Start after AW-WORK-e merges.
