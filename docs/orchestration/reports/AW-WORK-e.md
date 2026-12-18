# AW-WORK-e (P19.08 part e): Import, Export, Maintenance, Profiles

**Status:** built, gated, slotted; LOOK-NEEDED sent; then MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-WORK-e` (integration worktree `../apple-designer-c1-stage`) from origin/main 1ba0e764, with main d1a3862e (AW-WORK-d) merged in. **Plan:** plan 20 + `notes/apple-designer-plan-20de-aw-work-d-e.md` (PLAN-OK 2026-12-17; IMPORT-FIRSTFIELD-COMMENT folded in).
**Spec:** DESIGN_SYSTEM.md §2.2, §3, §4, §5.11.

## e1: Import sheet (e87d941e, r2 001f6909)
- `Group` (controls.tsx) is now `FormSection surface="sheet"` with an optional footer. Rows use `FIELD_LAYOUT.row` / `FIELD_LABEL.row` (labels `reading`).
- r2: ToggleRow is a `FormRow` with a bare `Toggle`, as in Settings, and its hint is the row's description. This removed a `[&>span]` override that reached into Toggle's DOM, and the hint is now linked to the switch.
- The CSV preview stays a plain `<table>` on tokens inside one sheet tile, because the shared `Table` is a virtualised grid (the same call as FsrsOptions). The outlined box is gone and header cells are start-aligned. The mapping hint is now the group's footnote.
- Results: the four counts are sheet tiles (dt `ui`, number `tile-title`); the note lists sit in one sheet tile (rows `reading`).
- The .colpkg warning is a sheet tile. Its main action is the destructive pill, so that state has no primary.
- **IMPORT-FIRSTFIELD-COMMENT:** the logic.ts comment above `csvReady` now says the gate matches the reference's field mapper (FieldMapper.svelte:24-28: the first field must be assigned some column), and that core skips only a literally empty first cell (CSV-FIRST-FIELD-ADD). Comment only.
- 5 red-first tests + 1 guard; import 52 → 58.

## e2: Export sheet (e4 r2 4c1de44e, r3 fc7f7742)
- The done heading is `reading` semibold. The done sentence (label colour) and the path (`fine`) sit in one sheet tile. Format hints are `fine`.
- One primary per state, tested: Export, Done, Back, and none while running.
- r3 (from the slot pictures): the Include and Format radio lists were loose small text next to the tiled Options group, with misaligned headers. Each RadioGroup now sits in a `Group` (sheet tile) with its label as the header, and the RadioGroup takes an `aria-label` so the name shows once. Rows use the 44 px row inset with hairlines; labels `reading`, hints `fine`. Radio.tsx is untouched.
- **Debt (AW-CLEAN):** r3 removes RadioGroup's inner list gap with `[&>div]:gap-0`, which reaches into the primitive's markup. RadioGroup needs a grouped/list class prop. If its markup changes, a gap comes back (visible, harmless).
- import 58 → 63 (r2 + r3).

## e3: Maintenance (454ed4e3)
- The Maintenance window paints `bg-window` inside its sheet, so its content uses ordinary tiles (§3: "a sheet that shows a whole screen may instead paint the page colour behind ordinary tiles").
- The shared list is a `Tile` with inset hairlines; the tag tree is a tile; Find Duplicates' fields are FormSection rows (labels `reading`), and Find stays the one primary.
- Results `reading`; counts, "and N more" and the trash note `fine`; alerts `ui`. The tab bar divider is kept.
- 7 red → green → revert-red; maintenance 113 → 120.

## e4: Profiles (0402a386)
- Same surface call as e3 (ProfilesWindow paints `bg-window` inside ProfilesSheet).
- The lists and their skeletons are FormSections. The subheadline h2s are now their headers, so there is one tile and none nested.
- Intro `reading`, notices `ui`, rows `reading`, "last opened" `fine`, sizes `ui`. The dialogs already met §3.
- **Design calls for the owner's look:** the intro sentence and its action pills share one wrapping row (text left, pills right). The empty and error states have no section header.
- 4 red-first + 1 guard; profiles 17 → 22.
- **No pictures:** PROFILES_SECTIONS isn't registered in the gallery, so the profiles change is covered by its 22 unit tests only until AW-REST. The master granted the registration (FEATURE_GALLERIES + section-ids.ts, profiles ×4 back in the walker with pictures) to AW-REST.

## Gates (step head, before main was merged in)
- vitest import + maintenance + profiles 204/204; tsc clean; quick PASS G0 G1 G8.
- G7 PASS: total 2,458,560 B (headroom 529,594), startup 545,837 B (−300 B vs main; headroom 39,817).
- Old-token grep over the e sources: 0. Non-test app +293/−229 (16 files).
- Walker: import ×9 (incl. export-notes, export-collection, import-sheet) and maintenance ×4 in SCREEN_SECTIONS.

## Slot (2026-12-17, master's grant + ~15 min for r3; headless_shell-1255 checked before each run)
- `PW_VISUAL=1 --update-snapshots=all` for import|export|maintenance|settings-backups-worst: 42 ran.
  - 33 changed and viewed (before | after sheets). Export ×6 re-shot after r3.
  - Unchanged: import-pick, import-sheet and settings-backups-worst (×3 each). The other BackupsPanel is untouched, as planned.
  - frame-light.png restored.
- No-update pass: 42/42.
- e2e: walker (13 new SCREEN_SECTIONS), gallery.a11y, axe.screens, keyboard.flows, windows, deck-export: **1624/1624** (15.0 min, workers 1 because the load was above 4), first run.
- Contact sheets: `reports/assets/AW-WORK-e/contact-import.png`, `contact-export-maintenance.png`.
- main d1a3862e (AW-WORK-d) merged in before the slot. The walker conflict kept both lists; a diff3 base marker I left was caught on read-back and removed before any run (2f30e2b7).

## For the owner's look
1. Import (import an .apkg and a .csv): the options are grouped tiles with thin lines between rows, and the labels are bigger. The CSV preview is a plain table in one tile.
2. Import results: four labelled count tiles, and the note lists in one tile.
3. Export (export some notes, and the whole collection): Include, Format and Options are three matching tiles.
4. Maintenance (each tool tab): the media/tag lists and the tag tree are tiles; Find Duplicates' fields are form rows.
5. Profiles (the Profiles window, both tabs): the lists are grouped tiles. The intro sentence and its buttons share one row (the helper's call), and the empty/error states have no section header.

## Named, not built
- Register the Profiles gallery (PROFILES_SECTIONS in FEATURE_GALLERIES + section-ids.ts) and add profiles ×4 to the walker with pictures. The master granted this to AW-REST.
- RadioGroup grouped/list class prop (AW-CLEAN; see e2).
