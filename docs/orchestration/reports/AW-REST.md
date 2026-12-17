# AW-REST (P19.09): the command palette, About and the Profiles gallery

**Status:** built, gated, slotted; sent to the master (pre-approved: no owner look before merge); then MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-REST` from origin/main d1a3862e, with main aaca53de (AW-WORK-e) merged in. **Plan:** `notes/apple-designer-plan-22-aw-rest.md`, revision 2 (PLAN-OK 2026-12-17, per A-V1-NO-SYNC-PLUGINS).
**Spec:** DESIGN_SYSTEM.md §3 (palette :266, dialog and sheet :269, Tile :227), §5.11 :478, §2.2.
**Owner:** "From now onwards, I pre approve any AW-WORK-x requirements, so continue building without asking me" (via the master, PREAPPROVED.md).

## r1: command palette + About (4187118a)
- Palette:
  - items `ui`; group labels `ui` semibold; shortcut hints (`Kbd variant="subtle"`) `fine`;
  - the search input is `reading`, per §3 Inputs (it was title-3);
  - the empty state is `ui` semibold with a `ui` hint, because the palette is chrome;
  - the popover surface, `shadow-sheet`, focus, opener memory and type-ahead are unchanged, and the existing palette tests are untouched and green.
- About:
  - the app name is `section-title`; the section headers (License, Source, Credits, Notices) are `ui` semibold;
  - text is `reading`, the version `ui`, and copyright, compatibility, credits and hints are `fine`;
  - the outlined notices box is now a `TILE` (p-6; the window paints bg-window), and it keeps its focus outline; the notices text stays mono, at `fine`;
  - no primary: the only button, Try again, stays secondary.
- 5 red → green → revert-red; app-frame 362 → 368 (with B). Non-test: CommandPalette 12 lines, AboutWindow 38.

## The v1-hide palette guard (new, app-frame/palette-v1-hide.test.tsx)
- It reads the shipped switches from the real features.json, with no mock. It renders AppFrame with its default mounts, marks the welcome flow done, waits for the palette to be visible and focused, and first finds "check database", so it can't pass empty. Then it asserts that typing "sync" or "plugin" offers no such action.
- Mutation `sync: true`: it fails at the shipped-switch check ("features.json must ship sync and plugins off: this guard is the v1 hide (A-V1-NO-SYNC-PLUGINS)"). With that check bypassed, it fails on the palette itself: `[ 'SyncCtrl+Shift+Y' ]`.
- Mutation `plugins: true`: the palette has no plugin action even then, so only the switch check catches it.
- features.json restored, unchanged.
- **Finding (master's call, not my file):** `app-frame/v1-hide.test.tsx:222` "the palette lists no Sync" likely passes without checking anything: the welcome flow opens over the palette, so option queries return nothing.

## r4: the Profiles gallery (8b998918, designer)
- PROFILES_SECTIONS joins FEATURE_GALLERIES (`dev-gallery/section-ids.ts`) and the `dev-gallery/feature-sections.ts` glob. **This is the registry edit the master granted** (2026-12-17). Profiles was restyled in AW-WORK-e; now it gets pictures and the walker.
- Walker SCREEN_SECTIONS: + about, profiles, profiles-many, profiles-backups, profiles-error.
- dev-gallery + profiles 38/38; tsc clean.

## Out of v1, left as-is (A-V1-NO-SYNC-PLUGINS)
FullSyncDialog, AccountSheet, CloseSyncOverlay, features/sync/SyncPanel.tsx (unused in the app; kept, not in the walker), PermissionPrompt, PluginsSettings. SYNC_SECTIONS stays unregistered. **For AW-CLEAN:** these still use the old type tokens and outlined boxes. When the old tokens are deleted, keep them working for these files, or confirm the screens are unreachable in v1 and say so.

## Fix found in the slot: Profiles › Backups "Show in Folder" (acad95de, designer's tiny edit)
- Once the Profiles gallery was registered, axe flagged `label-content-name-mismatch` on profiles-backups (light, dark, light-hc). Each row's "Show in Folder" was named "Show backup from <date> in folder", which doesn't contain its visible text. The bug predates this step (the section had never met axe).
- Fix: no aria-label; the row's date span has an id, and the button's `aria-describedby` points at it. The name is the visible text and the date is the description. No new strings; the `showNamed` accessor is dropped, so the i18n key `profiles.backups.showNamed` is now unused (AW-CLEAN). Restore's label already contained its visible text.
- Red: `Unable to find an accessible element with the role "button" and name "Show in Folder"`; green 23/23; a source-only revert gives the same red; reapplied, 23/23.

## Gates (step head)
- vitest app-frame + dev-gallery + profiles 406/406 (51 files) before the fix; profiles 23/23 after it. tsc clean; old-token grep 0 in CommandPalette and AboutWindow.
- quick PASS G0 G1 G8 (and again on profiles after the fix).
- G7 PASS: total 2,458,941 B (−518 vs main), startup 545,534 B (−546). Non-test app +38/−26 before the fix (5 files).

## Slot (2026-12-17, after BENCH DONE; headless_shell-1255 checked before each run)
- `PW_VISUAL=1 --update-snapshots=all` for about|profiles|frame: about ×3 changed and viewed; profiles ×12 new and viewed. frame-dark (6 px) and frame-reduced-motion (2,110 px) came out rewritten, but pass twice against the old baselines, so they are noise and were restored. No-update pass 21/21.
- e2e (walker, gallery.a11y, axe.screens, keyboard.flows, palette-opener, palette-type-ahead, windows; workers 1): **1671/1674**. The 3 failures were axe on profiles-backups (above). After the fix: gallery.a11y + walker on profiles 40/40, and profiles visual 12/12 (unchanged).
- Contact sheet: `reports/assets/AW-REST/contact-sheet.png` (about before | after; profiles, backups, many-dark new).

## For a later look (pre-approved, no wait)
1. Command palette (Ctrl+K): items and group labels a little smaller (`ui`), shortcut hints small; the search text at reading size.
2. Palette with no match: "No results" in ui semibold.
3. About window: the name larger (section-title), the section headers as labels, the notices in a tile.
4. Profiles window (both tabs) now in the gallery, so its look from AW-WORK-e has pictures; in Backups, a screen reader reads "Show in Folder" with the backup's date.
5. With sync and plugins off (v1), the palette offers no Sync item.
