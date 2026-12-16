# Plan 20: AW-WORK (P19.08): the working screens in the new look

**Source:** the owner's table (2026-12-06, P19.08 row). Master 2026-12-16: "split it into parts the size of AW-REF-c1 to c3, with sub-agents for the small chunks". Fold in FSRS-JOBBAR-SIM-RESCHED and WIRE-IGNORE-ACCENTS (QUEUE.md:407, :381). Stay out of `app/src/ipc/mock/base.ts` and `card-frame/runtime.ts`. The survey (2026-12-16) is in `notes/apple-designer-plan-20-survey.md`.
**Waits on:** AW-READ-b and NOTETYPE-LASTONE-STRING merged (AW-READ-b adds `TILE_ON_SHEET`; LASTONE touches NotetypesManager).
**Design source:** `docs/DESIGN_SYSTEM.md` §2.2 (old → new type map, 12 px floor), §3 (Tile, grouped form, dialog, Table), §4 (tool screens), §5.4, §5.5, §5.6, §5.7, §5.9, §5.11.

## Split: five sub-steps, one merge and one owner look each (each ≤ ~600 non-test lines, the AW-REF-c size)
| Sub-step | Parts (one helper each) | Rough non-test lines |
|---|---|---|
| **a: Deck options + shared form** | a0 `FormSection` `surface` prop (`"window"` default \| `"sheet"` → `TILE_ON_SHEET`), Field.tsx:242 + test (comes first); a1 DeckOptions/sections/rows (sr-only h1 → visible `section-title` per §5.6 if the spec says so, footnotes → `fine`, 17 callout → `ui`); a2 FsrsOptions (raw `<table>` :258 → `Table`, h2s → `tile-title`) + **FSRS-JOBBAR-SIM-RESCHED** (simulate and reschedule on JobBar with the PROGRESS-LABELS-2 labels, red-first); a3 DeckDescription, ExportDeckDialog, DeckActionsMenu | ~500 |
| **b: Browse + Settings** | b1 Browser toolbar/footer/sidebar headers + Inspector (old type, `border-b/t` bands → hairline separators per §5.5); b2 BulkDialogs + BulkActions (dialogs → `TILE_ON_SHEET`, 13 old type); b3 Settings leftovers (SettingsWindow:161, AppearancePanel:141, InsightsSection:170) + **WIRE-IGNORE-ACCENTS** (Settings › Browsing switch "Ignore accents in search (slower)", `config_set_bool(IgnoreAccentsInSearch)` (core key exists, config/mod.rs:103), Browser re-runs its search on the config OpChange, i18n, red-first for both halves) | ~550 |
| **c: Add / Edit** | c1 FieldEditor + NoteEditor + EditNoteSheet (flat format bar, no `shadow-raised` :191, labels `ui`, text `reading`); c2 AddWindow (pane borders, one filled pill); c3 OcclusionEditor + OcclusionNoteEditor + RecorderDialog (12 px floor) | ~550 |
| **d: Note types** | d1 NotetypesManager + ItemList (44 px rows in `reading`, detail h2 `text-title-3` → `tile-title`); d2 CardsTab, TemplateCodeEditor, FieldsTab (lastField → `fine`), OptionsTab; d3 (tiny, design primitive) `MenuItem` passes `aria-describedby` through (MenuPopup.tsx:111-155), then wire LASTONE's `lastOneId` onto the disabled Delete (the limit named in NOTETYPE-LASTONE-STRING) | ~400 |
| **e: Import / Export / Maintenance / Profiles** | e1 ImportSheet, CsvOptions (raw table :239 → `Table`), ImportResults; e2 ExportSheet; e3 Maintenance shared.tsx (bordered list :87) + 5 panels in the grouped form (`surface="sheet"` where they sit on a sheet); e4 ProfilesPanel + BackupsPanel (`subheadline` h2s) | ~550 |

Last helper of each sub-step (or me if tiny): its gallery ids into `SCREEN_SECTIONS` (one primary) or `MIGRATED` (several states side by side) in `app/e2e/gallery-walker.spec.ts`.

Order: a (it builds the `surface` prop that b, d and e use), then b, c, d, e. A sub-step starts only after the one before has merged, so the walker list only conflicts in trivial ways. Within a sub-step, 2–3 helpers run at once in `c1-frame`, `c1-bar` and `c1-head`.

## Rules every helper brief quotes (same as plan 18, plus the tool-screen rules)
- **Tool screens** (§4) aren't title screens: no `data-enter`, no `max-w-page` unless §5.x says so. Keep each screen's own layout widths. The change is type, surfaces and boxes.
- **Type:** old tokens out by the §2.2 map (`text-body/callout/footnote/headline/subheadline/title-*`), nothing under 12 px. Use the new set only (theme.css:159).
- **Surfaces:** grouped content is `Tile` or `FormSection`. On a sheet or dialog use `TILE_ON_SHEET` / `surface="sheet"`. No shadow at rest, no tile inside a tile. Outlined boxes become tiles or plain groups with inset hairlines.
- **Not touched:** scheduling, search or data logic (only the Browser's re-search on OpChange in b3), string text (no new strings except WIRE-IGNORE-ACCENTS' label + any JobBar labels already in PROGRESS-LABELS-2), `ipc/mock/base.ts`, `card-frame/runtime.ts`, the card iframe.
- **Tests:** a test that pins an old class may move, listed before → after. Behaviour tests stay. Each helper adds a red-first structure test for its part, red → green → revert-red, with the lines in the commit body.
- **Never** update baselines or run Playwright (I do that in the master's slot). Run vitest only when fewer than 2 runs are live. eslint `--max-warnings 0`, prettier, typecheck. No "Anki" in comments (G8).
- **Skills (≤ 3 per helper):** `apple-design`, `impeccable`, `test-driven-development`.
- Model opus, effort medium. Big temp files go in `.claude/tmp/<task>/` only.

## Per sub-step: gates, slot, look
- vitest for the sub-step's features, typecheck, quick gate, G7 (stop at > 1 KB startup; every screen here is lazy, so startup should not move).
- Slot (load < 4, free ≥ 6 G): `--update-snapshots=all` for the sub-step's sections, restore `frame-light.png`, view and diff each picture, two no-update passes, walker + axe, the sub-step's e2e (a: deck options/fsrs specs; b: browser + `nav/sidebar-settings`; c: `occlusion-editor`, `image-occlusion-review`, `editor-field-display.security`; d: notetypes in `keyboard.flows`; e: `deck-export`). Contact sheet in `reports/assets/AW-WORK-<x>/`.
- Report `reports/AW-WORK-<x>.md`, one section per part. The master's review, then **LOOK-NEEDED** to the master (what to check, jade-latest, ~minutes), then MERGE-LOCK, then §12.

## Risks
- `FormSection` is shared: the `surface` default must leave every current caller's picture unchanged (a0 proves it with a test plus a no-update visual pass in a's slot).
- The Browser is the 200k-row screen: b1 changes classes only, never the virtualised table's row height (paged.test.tsx guards it). `browser-200k` picture viewed.
- The occlusion editor's canvas coordinates: c3 must not change padding around the canvas (`occlusion-editor.spec` checks the mask positions).
- WIRE-IGNORE-ACCENTS: the re-search must fire once per config change and not loop (red test counts the search calls).
- Machine: Rust builds by others; ≤ 2 vitest helpers; Playwright only in a slot.

## Done when (each sub-step)
Every part merged with red → green → revert-red; the old tokens grep to 0 in the touched files (listed); walker green with the new sections; baselines rewritten and viewed; the e2e green ×1–3; quick gate + G7; the master's APPROVE; the owner's look; §12.

## PLAN-OK (master [c19881], 2026-12-16)
Five parts a–e as planned. Grants: app/src/design Field.tsx + MenuPopup.tsx (a0, d3; props that keep the defaults only, pictures unchanged unless the part says so); features/settings + features/browser (b3); i18n en/*.json (b3 label). Folded into e: IMPORT-FIRSTFIELD-COMMENT (app/src/features/import/logic.ts:85 comment: the first-field mapping gate matches the reference's FieldMapper (FieldMapper.svelte:25-29); core now skips only a literally empty first cell, landing with CSV-FIRST-FIELD-ADD). LOOK-NEEDED to the master before each part merges. Start a after AW-READ-b + LASTONE are on main.
