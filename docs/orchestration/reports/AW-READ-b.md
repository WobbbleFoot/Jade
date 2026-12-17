# AW-READ-b (P19.07b): Card Info, Custom study, filtered decks, Onboarding + CARDINFO-EDIT-REDO: report

**Status:** PARTIAL: built, gated and slotted. Held for the owner's look in jade-latest before MERGE-LOCK (master, 2026-12-06).
**Branch:** `agent/apple-designer/AW-READ-b`, from origin/main 0fe00916 with notes carried. Plan 18, PLAN-OK with 7 conditions.

## Parts (each one red → green → revert-red; the lines are in the commit bodies)
| Part | Who | Commits | What |
|---|---|---|---|
| b1 Card Info | helper | 7eca008c, aa1db463 | Tiles, facts as `ui` labels / `reading` values with inset hairlines, the review table header in `ui` semibold. A `host` prop: the window shows an h1 in `section-title`; the sheet shows no h1, so the sheet's title is the one heading. A new gallery entry `card-info-sheet` and e2e `card-info-hosts.spec` (condition 3). card-info 31 → 39 (+2) |
| b2 CARDINFO-EDIT-REDO | helper | 9d57544f | CardInfoSheet takes Study's `editApi`, so a save from Card Info's Edit inside Study ends the redo list. Red: `StudyScreen.test.tsx:509` aria-valuenow 33 vs 0 |
| b3 Custom study + filtered decks | helper | d77d420b, 5561a0fd, f7f64162, b6b6df05 | The tag list is a tile on the sheet with 44 px `reading` rows; radio and switch labels are `reading`; FilteredDeckSheet's outlined fieldsets become plain groups with inset hairlines; filtered 14 → 27 |
| b4 Onboarding | helper | 092996b0, f45b480a | `display` headline and `lead` sentence; Next the one filled pill, Skip and Back plain (the owner: "Keep all three (Recommended)"); the start choices are tile buttons; new gallery sections `onboarding-slide-1/2/3` and `onboarding-choices` |
| TILE_ON_SHEET | me | fb8db316 | see below |
| walker lists | me | 16427b50 | 20 b sections in `SCREEN_SECTIONS` |
| a11y fix | me | 545ac949 | see below |

Old-token grep in every touched source file: **0**.

## For the owner (the master asked me to name these)
- **`TILE_ON_SHEET` and a new DESIGN_SYSTEM §3 Tile line.** On a sheet or dialog the surface (`--bg-elevated`) is white in light mode, the same as a tile, so tiles there disappeared (the Custom study tag list, the Onboarding start choices). A tile on a sheet now takes the quiet grey fill `--fill-3`. A sheet that shows a whole screen (Card Info) paints the page colour behind ordinary tiles instead.
- **A string fixed.** Custom study's tag-filter clear button had a literal English `clearLabel="Clear"` (a hard-rule break that was already there). It is now the i18n key `filtered.custom.tagFilterClear`, "Clear tag filter", in `app/src/i18n/locales/en/filtered.json`. The master accepted it.

## Found in the slot and fixed
- **Onboarding start choices, axe `label-content-name-mismatch`** (light, dark, light-hc). Each button's `aria-label` was its name only, while its visible text also holds the hint. This was already the case; it showed up once the step entered the gallery. Now one sr-only name span holds the name and the visible lines are `aria-hidden` (lesson 4's pattern); the hint stays the description. Test: "no aria-label on the choices", red with the fix stashed, green with it.

## Plan 18 corrections
- The TagPicker is private to CustomStudyDialog, not shared. The filtered-* pictures move because FilteredDeckSheet itself was restyled (b3), which §5.11 covers.

## Condition 4: the 15 `filtered-*` pictures
- Changed (9): `filtered-create-{light,dark,light-hc}`, `filtered-edit-preview-{light,dark,light-hc}`, `filtered-worst-{light,dark,light-hc}`.
- Unchanged byte for byte after `--update-snapshots=all` (6): `filtered-loading-{light,dark,light-hc}`, `filtered-error-{light,dark,light-hc}`. Neither state shows the restyled groups.

## Gates
- vitest card-info + filtered + onboarding + study + dev-gallery + design/primitives + i18n: 1003/1003 (onboarding 15/15 after the a11y fix); typecheck clean.
- quick: PASS G0 G1 G8.
- G7: total 2,453,482, startup 546,676 (+651 B vs the NAV-RACES merge, under the 1 KB stop). Headroom: total 534,672, startup 38,978.

## Slot (master's, 2026-12-06 ~02:50–03:00Z, load < 4.5)
- e2e card-info-hosts, windows, keyboard.flows, insights-flow, lazy-modules and study/*: **60/60**.
- walker + gallery.a11y on the b sections: 212/215. The 3 reds were the onboarding axe finding, now fixed; onboarding walker + a11y + keyboard.flows 45/45.
- Pictures: 30 rewritten and 15 new, all viewed. Rewritten: card-info ×12, custom-study ×9, filtered ×9. New: card-info-sheet ×3, onboarding-slide-1/2/3 ×9, onboarding-choices ×3. Unchanged: card-info-empty/-error, custom-study-error, filtered-loading/-error and the onboarding opener. frame-light.png restored. onboarding-choices re-checked after the a11y fix: 3/3, no change.
- Contact sheet: `reports/assets/AW-READ-b/sheet-cardinfo-custom-onboarding.png`.

## Named follow-ups
- Card Info's window always opens on the "no card" state (`App.tsx` passes `cardId={null}`), so its h1 appears only once a card loads (pre-existing).
- Merging a and b: both add to the walker's `SCREEN_SECTIONS`, so the second merge gets a trivial conflict, which I'll resolve.
