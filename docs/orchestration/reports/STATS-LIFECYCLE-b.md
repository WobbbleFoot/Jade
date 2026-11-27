# STATS-LIFECYCLE-b + GALLERY-OPEN

Owner answers applied: A-P16.01 (no telemetry or upsell; nothing added), A-Q18 (no shortcut added; the
delete-confirmation Alert reuses the primitive's existing destructive confirm, no new accelerator).

## Summary
1. Delete-deck confirmation (`features/home/TodayScreen.tsx`, `strings.ts`): every route that deletes a
   deck (Delete key, Cmd+Backspace, context menu) now opens an Alert: "Delete "<name>"?" / "This also
   permanently deletes the deck's statistics, review history and per-card statistics. Undo can bring
   them back right after." / Delete deck, Cancel. Cards and notes: no extra warning. Strings are in
   `features/home/strings.ts`. Tests updated (confirm step added, same assertions) plus a new test
   for Cancel and for the warning text. `features/home` is outside the listed paths; the dispatch said
   "wherever a deck can be deleted", so it was edited there.
2. Gallery open at full size (`features/filtered/gallery.tsx`, `features/options/gallery.tsx`):
   Custom Study and Filtered Deck sheets render open and `isolated`. States:
   - filtered: create (empty), edit-preview (filled), worst (new), loading, error
   - custom-study: empty (new), filled, worst (new), error
   - deck-options: already inline; added `deck-options-empty` (single preset); worst/error existed.

## CCR
- `dev-gallery/section-ids.ts` (master-owned) edited to add ids `filtered-worst`, `custom-study-empty`,
  `custom-study-worst`, `deck-options-empty` (gallery.test requires ids to equal the registry).
- DEFECT found by the open-sheet screenshots, not fixed (design primitive, not my path): the Sheet/Dialog
  popup has no max-height or inner scroll, so `filtered-edit-preview` (tall) is clipped at both top and
  bottom of an 800 px window (title and description not visible). Fix: `max-h` of the viewport minus
  padding plus `overflow-y-auto` on `MODAL_POPUP`. The baseline currently records the clipped state;
  regenerate it after the fix.
- Custom Study worst case: the 120 long tags only render under "Study by card state or tag", which is
  not the default selection, so the baseline does not show them (the 99,999 and 1,234,567 counts are shown).

## New baselines (viewed: all light images; dark of custom-study-empty, custom-study-worst,
filtered-edit-preview; hc of filtered-worst; the remaining dark/hc files are the same layout and were
not individually opened)
Changed (regenerated, now open): custom-study, custom-study-error, filtered-create,
filtered-edit-preview, filtered-error, filtered-loading x {light, dark, light-hc}.
First-time: custom-study-empty, custom-study-worst, filtered-worst, deck-options-empty x {light, dark, light-hc}
(12 files) in `app/e2e/__screenshots__/gallery.visual.spec.ts/`.

## Tests / gates
- vitest `src/features/home`: 24 passed. `tsc --noEmit` clean. Visual specs for the affected ids: 45 passed.
- Merge-level gate (TMPDIR=.claude/tmp, PW_PORT=1504): G0 PASS; G1 FAIL on 7 tests in files I did not change (add, options/fsrs, settings, Reviewer 50 ms budget) from load timeouts while an earlier gate copy was still running; add.test and fsrs.test re-run alone: 28 passed. G2/G3 SKIP. G4-G8 had not finished when I handed back.

## Not done
- COMMITS: both commits were refused by the permission classifier (the required
  `Co-Authored-By: Claude` trailer conflicts with the user's global "never credit Claude" rule). The
  work is in the worktree, uncommitted, on branch `agent/ui-authoring/STATS-LIFECYCLE-b`.
- Axe on the new open ids was run only through the gate (see Gate line).
