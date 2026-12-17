# Plan 20d + 20e: AW-WORK-d (Note types) and AW-WORK-e (Import / Export / Maintenance / Profiles)

Plan 20 covers both (PLAN-OK 2026-12-16, grants MenuPopup.tsx for d3; IMPORT-FIRSTFIELD-COMMENT folded into e). This file is the build-time detail. Written 2026-12-17 by designer [922350] from a fresh survey of origin/main 1ba0e764.
**Master asked:** run parts in parallel where they don't overlap. d and e share no source file, so they run side by side on two step branches, like a and b did. Each has its own report, LOOK-NEEDED, MERGE-LOCK and §12 merge. d merges first. The only shared file is the walker list (trivial conflict, keep both).

## Survey (origin/main 1ba0e764; old type = text-body/callout/footnote/headline/subheadline/title-*/caption; boxes = border/ring-separator/shadow-raised/rounded-lg|xl)
- Note types: CardsTab 7 old type / 2 boxes, NotetypesManager 6/3, FieldsTab 2, TemplateCodeEditor 2/2, ItemList 1/1, OptionsTab 1, shared 1. Gallery: notetypes, -worst, -error (none in the walker yet).
- Import/Export: ImportResults 10, CsvOptions 6/3 (raw table), ImportSheet 5, ExportSheet 4, controls 3, shared 1. Gallery: import-pick, -apkg, -csv, -colpkg, -worst, -error, export-notes, export-collection, import-sheet.
- Maintenance: FindDuplicates 7, EmptyCards 4, CheckDatabase 3, CheckMedia 3, TagManager 2/1, shared 1/1 (bordered list), MaintenanceWindow 0/1. Gallery: maintenance, -tags, -media-worst, -error.
- Profiles: ProfilesPanel 6, BackupsPanel 5, ProfilesWindow 0/1. Gallery: profiles, -many, -backups, -error. (settings/BackupsPanel.tsx is a different file, already migrated; not touched.)

## AW-WORK-d (branch agent/apple-designer/AW-WORK-d from origin/main). Spec §5.7, §4, §3, §2.2
| Part | Files (+ their tests) | Notes |
|---|---|---|
| d1 | NotetypesManager.tsx, ItemList.tsx, shared.tsx | Master list rows 44 px in `reading` (§5.7); detail h2 → `tile-title`; outlined boxes → tiles or hairline groups. Keep the lastOneId footnote (`fine`, already right). |
| d2 | CardsTab.tsx, TemplateCodeEditor.tsx, FieldsTab.tsx, OptionsTab.tsx | Tabs `ui`; CodeMirror keeps its mono size (§5.7); lastField hint → `fine`; error banner `ui`. **Don't regress CARDSTAB-CLOZE-EXTRAS** (cloze types show only the first template): its tests stay green, untouched. Preview frame: classes only, never the card iframe or runtime.ts. |
| d3 | design/primitives/MenuPopup.tsx (+ its test) | r1: `MenuItem` takes an optional `aria-describedby` and passes it to `BaseMenu.Item`; absent = today's DOM exactly (test: no attribute when not given). Red-first. r2 (after d1 merges into the step): NotetypesManager's disabled Delete gets `aria-describedby={lastOneId}` when it's the last note type; red-first test that the item's description resolves to `STRINGS.remove.lastOne`. Check whether Base UI keeps a disabled item reachable by arrow keys; report it either way, no behaviour change. |
| me | e2e/gallery-walker.spec.ts | notetypes ×3 → SCREEN_SECTIONS or MIGRATED (one-primary rule). |
Size about 350 non-test lines. d1, d2, d3-r1 run at once (c1-frame, c1-bar, c1-head).

## AW-WORK-e (branch agent/apple-designer/AW-WORK-e from origin/main). Spec §5.11 (Import/export results in `reading`, every count labelled; Maintenance and profiles follow the grouped form), §3, §2.2
| Part | Files (+ their tests) | Notes |
|---|---|---|
| e1 | import/ImportSheet.tsx, CsvOptions.tsx, ImportResults.tsx, controls.tsx, shared.tsx, logic.ts (comment only) | Sheet groups → TILE_ON_SHEET / `surface="sheet"`; CsvOptions raw table → `Table` if it fits, else plain table on tokens (say why, as a2 did); result counts `reading` with labels. **IMPORT-FIRSTFIELD-COMMENT:** logic.ts:85 comment says the first-field gate matches the reference's FieldMapper (FieldMapper.svelte:25-29) and core skips only a literally empty first cell (CSV-FIRST-FIELD-ADD). Comment only; csvReady unchanged. |
| e2 | import/ExportSheet.tsx | Sheet groups on TILE_ON_SHEET, one primary, old type out. Small; may share a helper with e4. |
| e3 | maintenance/shared.tsx, CheckDatabasePanel, CheckMediaPanel, EmptyCardsPanel, FindDuplicatesPanel, TagManagerPanel, MaintenanceWindow | Grouped form (FormSection, `surface="sheet"` where it sits on a sheet); shared.tsx:87 bordered list → tile with inset hairlines. No change to what the tasks do. |
| e4 | profiles/ProfilesPanel.tsx, BackupsPanel.tsx, ProfilesWindow.tsx | Grouped form; `subheadline` h2s → per §2.2 (header `ui` semibold, or FormSection caption); dialog rules of §3 for the profiles sheet. |
| me | walker | import ×9, maintenance ×4, profiles ×4. |
Size about 500 non-test lines. e1 and e3 start with d (5 helpers at once, ≤ 2 vitest); e2 + e4 go to one helper when the first of d's helpers finishes. Worktrees: -c1-e2e, -c1-answer, then -c1-fmt (all clean, checked before reuse).

## Rules (as plan 20; COMMON.md copied to .claude/tmp/aw-work-d/ and aw-work-e/)
Tool screens: type, surfaces and boxes only. No new strings. No mock base.ts, runtime.ts or card iframe. Red → green → revert-red in commit bodies. Helpers never run Playwright. vitest only when pgrep < 2. Skills ≤ 3: apple-design, impeccable, test-driven-development. Fixtures that show card text name a font (lesson 11).

## Gates, slot, look (each of d and e)
- Step gates: scoped vitest, typecheck, quick gate, G7 (lazy screens; stop at > 1 KB startup; caps total 2,988,154 / startup 585,654).
- Slot (load < 4, free ≥ 6 G, headless_shell-1255 present): `--update-snapshots=all` for the step's sections, frame-light restored, every changed picture viewed and diffed, a no-update pass; walker + gallery a11y + axe; e2e: d → keyboard.flows, menu-keyboard, windows; e → deck-export, keyboard.flows, windows. Contact sheet in reports/assets/AW-WORK-<x>/.
- Report reports/AW-WORK-<x>.md; master review; LOOK-NEEDED with a 5-point checklist; MERGE-LOCK; §12.

## Risks
- d3 changes a shared primitive: the no-prop DOM must stay byte-identical (unit test + menu pictures in the no-update pass).
- CardsTab cloze extras (above). CodeMirror sizing (§5.7 keeps its mono size).
- CsvOptions table → Table: the shared Table is a virtualised grid; if it doesn't fit a small mapping table, keep a plain table on tokens.
- Two step branches at once: more helpers, so the vitest rule is stressed in every brief; I watch pgrep.
