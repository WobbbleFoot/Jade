# AW-CLEAN-b (P19.10, part b): primitive follow-ups

**Status:** built, gated, slotted; then to the master (pre-approved: no owner look before merge), MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-CLEAN-b` from main 4ed52f2a (AW-CLEAN-a merged). **Plan:** `notes/apple-designer-plan-23-aw-clean.md` (PLAN-OK master 2026-12-17).
**Spec:** DESIGN_SYSTEM.md §3 (grouped lists, Radio, Kbd, Progress), §5.3, §5.7, §2.2.
**Owner:** "From now onwards, I pre approve any AW-WORK-x requirements, so continue building without asking me" (via the master, PREAPPROVED.md).

## b1: RadioGroup grouped (51469b87, helper)
- `RadioGroup variant="grouped"`: the list is `flex flex-col divide-y divide-separator` and each Radio takes the row size (`w-full min-h-(--row-list) px-3 py-2`) through a small context, with no reach-in. The default variant's classes are byte-identical (a guard, proven red with gap-3).
- ExportSheet drops `RADIO_LIST` (`[&>div]:gap-0`), `RADIO_ROW` and the per-Radio classes. The hairline now paints as the upper row's bottom border instead of the lower row's top border, the same way FormSection does it, so export-notes moves by up to 1 px (below).
- The radio gallery section gains a "grouped (form rows)" example.
- Tests: controls 13 → 15, export-look 5 → 6 (one assertion moved from row `border-t` to the list's `divide-y`; not weaker). Non-test +34 / −18.

## b2: Kbd, Progress, card host, answer margin (e5c5efc5, 8143436e, 28c58d80, f0ebbc0e, helper)
- Kbd gains `onButton` and `plain` variants (plus an `aria-hidden` prop). Study's two ad-hoc key hints use them and render byte-identical elements, so no Study picture moved. Added to the kbd gallery.
- `RATING_FILL` moves to `features/study/rating-fill.ts`. SessionBar's `last` is a fill class or `undefined`, so the Progress primitive no longer imports `Rating` (a source test pins it).
- The card host is passed to Reviewer by ref (lifted, a `hostRef` prop). No `querySelector("[data-card-host]")` is left, and the attribute stays for tests. jsdom has no layout, so the proof is a source test, and the scroll behaviour tests stay green.
- `ANSWER_MARGIN` is exported. `answer-margin.test.ts` pins it to `--study-answer-margin` at text scale 1 (red at 9; that also reddens two Reviewer scroll tests).
- Tests +6 cases (scoped 1571 → 1577). Non-test about 121 lines.

## b3: FieldsTab + orphan keys (4ea5a8d6, 8753ef1a, helper)
- FieldsTab's six toggles are one FormSection (no header) of FormRow + bare Toggle rows, as in settings/panels.tsx. The TabPanel isn't a tile, so nothing is nested. Labels are `reading` (grouped rows); the stacked fields above stay `ui`. The sort-field row is disabled on both the label and the switch.
- Deleted `fsrs.rescheduling`, `fsrs.workload.loading` and `profiles.backups.showNamed` (no uses anywhere). New orphanKeys.test.ts pins them as gone.
- Tests: tabsLook 3 → 4, orphanKeys 0 → 3. Non-test: FieldsTab +53 / −46, locales −3.

## Designer's edits
- 924a7a39, the master's review note 2 on a: the retired guard flags `--type-<old>-` anywhere (a read or a redefinition) and walks `.html` too (dev-gallery index.html, card-frame frame.html). Red 2, then green 3/3 with 0 offenders, then revert-red, then green. The tokens.css answer-margin comment now names answer-margin.test.ts.
- `frame` joins the walker's one-primary list, from review note 1. Probe: frame passed the one-primary check in all 5 looks (7/7 with the number-field looks).
- Review note 3 (one shared retired-name list and one editorRules helper) is optional and not done.

## Gates (b head before the slot)
- tsc 0. Scoped vitest (design, study, import, notetypes, dev-gallery, i18n, options, profiles): 1937/1937, 111 files.
- `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (99s)`.
- G7: PASS, total 2,456,633 B (+269 vs main), startup 541,551 B (−120).

## Slot (granted by the master, priority; load 2.6, 9 G free)
- `PW_VISUAL=1 --update-snapshots=all` on 64 tests (radio, kbd, progress, study-*, notetypes*, export-*) rewrote 19. The per-picture diff (raw / YIQ > 14.1):
  - kept: radio ×3 (~209.5k px, the new example), kbd ×3 (~88k, the new example), notetypes + notetypes-worst ×3 each (~112k, FieldsTab), export-notes ×3 (~1.6k px in the radio rows: the hairline placement and ≤ 1 px text re-centring; real and deterministic).
  - restored: progress ×4 (37 px, a 12×9 spot). The no-update pass then passed twice on the old pictures, so it was noise (lesson 19).
  - unchanged: every study-* picture, export-collection, notetypes-error.
- No-update after: 64/64, twice.
- Contact sheet: `reports/assets/AW-CLEAN-b/contact-sheet.png` (radio, kbd, notetypes and export-notes, light and dark; before on the left, after on the right).
- walker + gallery.a11y + a11y/axe.screens + a11y/keyboard.flows + study/reviewer.spec: **1729/1729 passed** (13.9 min, 2 workers, first run; frame in the one-primary list).

## For the owner (later look; not blocking)
1. Note types › a field: the six options are one grouped list with hairlines, labels at reading size, switches on the right.
2. Export: the Include and Format lists look the same as before (the hairline moved by a pixel).
3. Study: the Show answer key hint and the answer-button digits look exactly as before.

## Named, not built
- Review note 3 (a shared helper): optional.
- The streak tick: AW-MOTION-c.
