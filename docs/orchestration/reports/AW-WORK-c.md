# AW-WORK-c (P19.08 part c): Add / Edit, image occlusion, recorder

**Status:** built, gated, slotted; LOOK-NEEDED sent; then MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-WORK-c` from origin/main d2dbe664, with main merged in. **Plan:** plan 20 + `notes/apple-designer-plan-20c-aw-work-c.md` (PLAN-OK, the master's red lines).
**Spec:** DESIGN_SYSTEM.md §2.2, §3, §5.4, §5.11.

## c1: field editor (1b1618d6)
- FieldEditor, NoteEditor, EditNoteSheet: 17 old tokens + `shadow-raised` gone. Labels `ui` label-2 (semibold dropped, §3 Inputs), field text `reading`, link/MathJax dialogs mapped.
- Format bar: flat `rounded-full bg-fill-3` pill row, no shadow (named: if it wraps to two rows, the ends read as a stadium).
- Field outline `ring-separator` → `ring-control-border rounded-sm`, the same as TextField (§3, WCAG 1.4.11).
- EditNoteSheet: the conflict box → `TILE_ON_SHEET`; errors `ui`, status `fine`.
- **Red line held:** sanitise, parse, paste and render code is untouched, as is the DOM the security spec relies on.
- 5 red → green → revert-red; editor 548 → 553.

## c2: Add window (1fcb56bb)
- 5 old tokens → `ui`; the duplicate warning box → a plain warning row; the preview frame ring dropped; `max-w-3xl` → `max-w-measure` (672 → 680 px); single-hairline bands kept; Add the one primary.
- 2 red-first tests + one primary guard (proved by mutation); add 21 → 24. My follow-up: the look checks now cover the field editor too (add + editor 577/577).

## c3: occlusion editor + recorder (d3596872)
- Occlusion chrome: zoom/mode `ui`, hints `fine` in label-2 (12 px needs the contrast), Masks header `ui` semibold; note editor errors `ui` `danger-text`.
- RecorderDialog: recording and review states on `TILE_ON_SHEET` (meter track `fill-1` so it shows on the tile), one primary per state (Stop / Insert / Close / Try again).
- **Red line held:** a guard test pins the canvas wrapper, stage, img and svg class strings (a p-2 → p-3 mutation goes red). The canvas wrapper keeps its outlined box (`border border-separator`), because changing it would touch the canvas geometry.
- 10 red → green → revert-red; 36 → 46.

## Gates (step head)
- quick PASS G0 G1 G8; add + editor 577/577.
- G7 PASS: total 2,458,867 B, startup 546,137 B.
- Old-token grep over the touched sources: 0. Non-test app +107/−72.
- Walker: add-window ×3, note-editor ×3, occlusion ×6 in SCREEN_SECTIONS.

## Slot (2026-12-17, master's grant; Playwright browser checked before each run)
- `--update-snapshots=all` for add-window*, note-editor*, occlusion*: 24 of 36 changed (the loading/error and empty/image-error states are identical), viewed, committed bb6e7c72. No-update pass 36/36.
- e2e: walker (with the 12 new SCREEN_SECTIONS), gallery.a11y, axe.screens, keyboard.flows, windows, occlusion-editor, image-occlusion-review, editor-field-display.security: **1553/1553** (7.8 min).

## Named, not built
- The occlusion canvas wrapper's outlined box (red line). It's the owner's call whether it should go later.
- The format bar's shape if it wraps.
- `text-warning-text` on `fill-3` (EditNoteSheet conflict box): no gallery section shows it, so axe didn't see it. The token contrast test covers warning-text on the page colour only.
