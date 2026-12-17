# AW-WORK-d (P19.08 part d): Note types

**Status:** built, gated, slotted; LOOK-NEEDED sent; then MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-WORK-d` from origin/main 1ba0e764. **Plan:** plan 20 + `notes/apple-designer-plan-20de-aw-work-d-e.md` (PLAN-OK 2026-12-17: at most 4 helpers, ≥ 6 G free; MenuPopup.tsx grant for d3 only).
**Spec:** DESIGN_SYSTEM.md §2.2, §3, §4, §5.7.

## d1: master list and detail shell (5b39e461)
- List rows: 44 px (`min-h-(--row-list)`), name `reading`, note count `fine`. The selected and hover fills are unchanged.
- Detail h2 `title-3` → `tile-title`. The unsaved/sync status and the loading label are `fine`.
- Errors (SaveErrorText, the rename "invalid" line, ItemList's name issue) are `ui`, the same as FIELD_ERROR, because the user needs them to fix the problem.
- ItemList: the outlined box is now `<Tile as="ul" padding="none">` with `px-3 divide-y` hairlines. Row padding is unchanged.
- Kept: the header's `border-b`, and the sidebar's `border-e`/`border-b` pane dividers.
- 3 red → green → revert-red (managerLook.test.tsx); notetypes 85 → 88.

## d2: Fields, Cards and Options tabs (bc5181ed, r2 c5edb76a)
- Hints `fine`; completion chips and errors `ui`.
- The lint banner is a tile. It had a warning border; now its title is in `warning-text` so the warning still shows.
- The preview wrapper and the CodeMirror host are tiles. The host keeps its focus-within accent ring.
- **My call (r2):** the three content headings ("Options for <field>", "LaTeX", "Preview") are `reading` semibold (§2.2 headline map), the same call as AW-WORK-a's in-tile headings.
- **Held:** CARDSTAB-CLOZE-EXTRAS and its tests are untouched and green. The card iframe, CardFrame and runtime.ts are untouched.
- Red-first tests in tabsLook.test.tsx (red :61/:68/:77, then :62/:69/:89 in r2), with 4 revert-red mutations.

## d3: MenuItem aria-describedby + the last-one Delete (65fd9e73, 936dbe57)
- r1: `MenuItem` takes an optional `aria-describedby`, passed to `BaseMenu.Item` (+4 lines). With no prop there is no attribute; a test pins the disabled item's whole attribute set. primitives 380 → 382.
- r2: Delete gets `aria-describedby={items.length === 1 ? lastOneId : undefined}`, the same condition that renders the footnote. Red: `Expected element to have accessible description` → green → revert-red. With 2+ note types there is no attribute (guard). notetypes 88 → 90.
- **Finding:** Base UI 1.9.0 keeps a disabled Menu.Item reachable by arrow keys:
  - `menu/item/useMenuItem.js:36` sets `focusableWhenDisabled: true`;
  - `menu/root/MenuRoot.js:403` passes `disabledIndices: []`;
  - `floating-ui-react/utils/composite.js:435-438` only skips `:disabled` elements.
  - Only the first highlight on open skips them (`useListNavigation.js:253-258`).
  - So a screen reader user can reach Delete and hear why it's off. No behaviour change.

## Gates (step head)
- vitest notetypes + design/primitives 475/475; tsc clean; quick PASS G0 G1 G8 (vitest 602).
- G7 PASS: total 2,459,397 B (headroom 528,757), startup 546,260 B (headroom 39,394; +123 B, the MenuItem prop).
- Old-token grep over the touched sources: 1 kept (below). Non-test app +43/−28.
- Walker: notetypes, notetypes-worst, notetypes-error in SCREEN_SECTIONS.

## Slot (2026-12-17, master's grant; headless_shell-1255 checked before each run)
- `PW_VISUAL=1 --update-snapshots=all` for notetypes* and menu-open*:
  - 6 rewritten: notetypes and notetypes-worst, in light, dark and light-hc. All viewed.
  - Unchanged: notetypes-error ×3, and menu-open ×3 (as required for the MenuItem prop).
  - frame-light.png restored.
- **Found in the pictures:**
  - The selected field row in the fields ItemList was a square fill band, inset by the tile's px-3, so it floated inside the tile. **Designer's own tiny edit (2 classes):** the row takes `rounded-md` and the tile `py-1`, so the selection reads as an inset rounded band, like a source list. notetypes 93/93; re-shot and viewed (26d68f73).
  - Long note type names ("Basic (and reversed card)") now truncate in the 230 px list at `reading` size. Before, at `body`, they fit. The full name is in the row's title. This is spec-driven (§5.7), so it goes to the owner's look.
- No-update pass: 12/12.
- e2e (`--workers=1`, master's call: the load came from sessions outside Jade): walker (with notetypes ×3), gallery.a11y, axe.screens, keyboard.flows, menu-keyboard, windows: **1563/1563** (14.5 min), first run.
- Contact sheet: `reports/assets/AW-WORK-d/contact-sheet.png` (notetypes light, dark, worst; before | after).

## For the owner's look
1. The Note types list: bigger names (`reading`), 44 px rows; long names now end in "…".
2. The fields list in one tile; the selected field is a rounded band (the designer's tiny fix).
3. The detail header: the note type's name in `tile-title`; "Options for <field>", "LaTeX" and "Preview" in `reading` semibold.
4. Cards tab: the template editor and the preview sit in tiles; the template warning has no orange border, and its title is in the warning colour instead.
5. With one note type left: Delete in its ••• menu is off, and a screen reader reads "why" from the footnote.

## Named, not built
- **AW-CLEAN:** TemplateCodeEditor's CodeMirror theme sets `fontSize: var(--text-callout)` (§5.7 keeps the mono size). It needs a code-size token before the old tokens are deleted.
- FieldsTab's toggles aren't grouped with hairlines; this step only changed their type.
