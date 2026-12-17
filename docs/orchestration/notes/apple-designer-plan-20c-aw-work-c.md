# Plan 20c: AW-WORK-c (P19.08 part c), Add / Edit, occlusion, recorder

Plan 20 covers this part (PLAN-OK 2026-12-16). This file is the build-time detail for the master.
**Branch:** `agent/apple-designer/AW-WORK-c` from origin/main (after AW-WORK-b, d2dbe664). **Spec:** §5.4 Add & Edit, §5.11 (Image Occlusion editor), §3 (inputs, grouped form, Tile "On a sheet or dialog", dialog rules), §2.2.
**Survey (2026-12-16):** the editor has 34 old type and 20 boxes, plus `shadow-raised` on the format bar (FieldEditor:191); occlusion 10, recorder 7, AddWindow 5 old type and 10 boxes (pane borders). No primitives are used yet.

| Part | Helper task | Files (only these + their tests) | Notes |
|---|---|---|---|
| c1 | Field editor | `features/editor/FieldEditor.tsx`, `NoteEditor.tsx`, `EditNoteSheet.tsx` | Field labels `ui`, field text `reading` (the editable area keeps its own size if §5.4 says so). The format bar is a flat pill row: no `shadow-raised`, no shadow at rest. EditNoteSheet is a sheet, so grouped content takes `surface="sheet"` / TILE_ON_SHEET. Never change how field HTML is sanitised or rendered (`editor-field-display.security.spec` must stay green). |
| c2 | Add window | `features/add/AddWindow.tsx` | Pane borders become single hairlines or tiles per §5.4; one filled pill (Add); old type out. ADD-DEFAULTS-CORE (540b1cc3) changed this window's data path, so classes change only. |
| c3 | Occlusion + recorder | `features/editor/occlusion/OcclusionEditor.tsx`, `occlusion/OcclusionNoteEditor.tsx`, `features/editor/recording/RecorderDialog.tsx` | Old type out, the 12 px floor, RecorderDialog is a dialog (TILE_ON_SHEET, one primary). **Never change padding or size around the occlusion canvas** (`occlusion-editor.spec` checks mask positions). |
| me | Walker | `e2e/gallery-walker.spec.ts` | add-window ×3, note-editor ×3, occlusion ×6 → SCREEN_SECTIONS or MIGRATED (one-primary rule). |

Run c1, c2 and c3 in parallel (c1-frame, c1-bar, c1-head). Common helper rules: `.claude/tmp/aw-work-c/COMMON.md` (copied from b).
**Slot:** the visual update for add-window*, note-editor*, occlusion* (+ any edit-note sheet section), then the walker, a11y and axe, and the e2e `occlusion-editor`, `image-occlusion-review`, `editor-field-display.security`, `keyboard.flows`, `windows`.
**Size:** about 450 non-test lines. **G7:** lazy screens; stop at > 1 KB startup.
**Risks:** the editor's contentEditable focus ring and caret colours (keep the tokens); the IO canvas geometry; the security spec.
