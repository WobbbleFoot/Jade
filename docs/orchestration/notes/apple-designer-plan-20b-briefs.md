# AW-WORK-b briefs (prep, 2026-12-16; dispatch after AW-WORK-a merges)
Common rules: .claude/tmp/aw-work-a/COMMON.md (copy it to aw-work-b; temp dir aw-work-b/<you>/). Spec §5.5 Browse, §5.9 Settings, §3, §4.

- **b1 Browser + Inspector** (`features/browser/Browser.tsx` 698, `Inspector.tsx` 120, `ResultsTable.tsx` if only its classes): 22 old type → map; the toolbar and footer `border-b/t` bands become hairline separators (§5.5); sidebar headers `fine`. Never change the virtualised row height (paged.test.tsx guards it). Tests: browser.test.tsx, view-prefs.test.tsx.
- **b2 BulkDialogs + BulkActions** (677 + 519): dialogs → FormSection `surface="sheet"` / TILE_ON_SHEET, 13 old type, one primary per dialog. Tests: bulk.test.tsx.
- **b3 Settings leftovers + WIRE-IGNORE-ACCENTS**:
  - Leftovers: SettingsWindow.tsx:161 header `border-b`; AppearancePanel.tsx:141 `rounded-md` box; InsightsSection.tsx:170 `rounded-sm bg-fill-3` box.
  - Switch: there's no Browsing tab. The reference puts "Ignore accents in search (slower)" in its Preferences › Editing tab under a "Browsing" group, so add a "Browsing" FormSection to `EditingPanel` (panels.tsx:268). It's a Switch bound to `configGetBool/configSetBool("ignoreAccentsInSearch")` (bindings.ts:101; core key config/mod.rs:103, default false). i18n keys in en/settings.json (label + group title). Check the reference's wording in tools/parity/anki-ref (ftl `preferences-ignore-accents-in-search`).
  - Re-search: Browser must re-run its current search when that config changes. Config writes go through an Op → OpChanges → `useOpChangesListener` → `applyChanges` (ipc/queries.ts:303). Check that the config change flag invalidates the browser's search query. If it doesn't, add the narrowest invalidation (config change → browser search key) in the Browser, not in queries.ts unless needed; name it if so. Red test: the search count is called again exactly once after the switch flips.
  - Grants (PLAN-OK): features/settings, features/browser, i18n en/*.json.
- Slot: browser*, settings*, bulk* gallery sections; e2e nav/sidebar-settings, axe.screens, keyboard.flows, windows.
