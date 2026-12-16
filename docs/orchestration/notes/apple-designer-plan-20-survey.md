# Plan 20 (P19.08 AW-WORK): Explore survey, 2026-12-16 ~20:35Z

The survey read the worktree while it sat detached at 822f3a9b for the THEME merge, so it doesn't include the AW-READ-b changes. For the six work areas, the differences are small: notetypes/CardsTab.tsx (12 lines), import/ImportResults.tsx (7), Tile.tsx (+8).

## Shared facts
- `FormSection` (app/src/design/primitives/Field.tsx:242) has NO surface prop; its body is always TILE. Its props: header, headerStyle caption|title, info, footer, className. **Add a `surface` option (TILE_ON_SHEET) before the Deck options and Maintenance tasks.**
- None of the six areas uses screen-title, data-enter or max-w-page (they use max-w-2xl/3xl).
- No work-area gallery id is in SCREEN_SECTIONS or MIGRATED, except Settings. The ids live in app/src/features/dev-gallery/section-ids.ts.
- `text-callout` is an old type token too (theme.css).
- Spec sections: §3, §4, §5.4 Add/Edit, §5.5 Browse, §5.6 Deck options, §5.7 Note types, §5.9 Settings, §5.11 Import / IO editor / Maintenance / Profiles.

## Areas (main files, old type count, boxes)
1. Browse: Browser 698, BulkDialogs 677, BulkActions 519, ResultsTable 126, Inspector 120. 22 old type, 12 boxes. Uses Table/SplitView/Sidebar/Tabs. No h1. Gallery: browser, -200k, -empty, -invalid.
2. Add/Edit: FieldEditor 728 (shadow-raised format bar :191), OcclusionEditor 654, AddWindow 362, RecorderDialog 310, EditNoteSheet 259, OcclusionNoteEditor 172, NoteEditor 170. Editor 34 old type, 20 boxes. No primitives. Gallery: add-window ×3, note-editor ×3, occlusion ×6.
3. Note types: NotetypesManager 664, CardsTab 347, ItemList 204, TemplateCodeEditor 176, FieldsTab 174, OptionsTab 67. 21 old type, 22 boxes. Tabs only. Gallery: notetypes ×3.
4. Deck options: FsrsOptions 569 (raw <table> :258), sections 521, DeckOptions 397 (sr-only h1 :356), rows 229, DeckDescription 195, ExportDeckDialog 142, DeckActionsMenu 122. 42 old type. FormSection with caption headers. Gallery: deck-options ×6, deck-description-editor ×4.
5. Settings: already migrated. Leftovers: SettingsWindow:161 border-b; AppearancePanel:141 and InsightsSection:170 boxes. All its gallery ids are in SCREEN_SECTIONS.
6. Import/Export: ImportSheet 415, ExportSheet 301, CsvOptions 270 (raw table :239), ImportResults 153. 29 old type. Maintenance: TagManagerPanel 303, others 83–159, shared.tsx:87 bordered list. 20 old type. Profiles: ProfilesPanel 299, BackupsPanel 192. 12 old type, subheadline h2s.

## Proposed helper tasks (≤ ~300 changed lines each)
0. FormSection `surface` prop (TILE_ON_SHEET). Comes first: it unblocks 3 and 9.
1. Field editor (FieldEditor, NoteEditor, EditNoteSheet): flat pill format bar, ui/reading.
2. Deck options FSRS (+ raw table → Table, h2s).
3. Deck options core (DeckOptions, sections, rows).
4. Note types: Manager + ItemList.
5. Note types: CardsTab, TemplateCodeEditor, FieldsTab, OptionsTab.
6. Import: ImportSheet, CsvOptions (table), ImportResults.
7. Browse: Browser toolbar/footer/sidebar headers, Inspector.
8. Browse: BulkDialogs + BulkActions (dialogs → TILE_ON_SHEET).
9. Maintenance: shared + 5 panels in the grouped form.
10. Occlusion + Recorder.
11. Export + deck extras (ExportSheet, ExportDeckDialog, DeckDescription).
12. Add window (pane borders, one primary pill).
13. Profiles (ProfilesPanel, BackupsPanel).
14. Settings leftovers + walker lists (SCREEN_SECTIONS / MIGRATED).
Pictures and the walker: one separate helper per sub-step, run in a slot.
