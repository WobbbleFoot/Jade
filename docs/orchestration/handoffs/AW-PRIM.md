# Handoff AW-PRIM — the primitives in the new look (P19.03)    (handoff 2, 2026-12-01T01:25Z)
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-PRIM (local, never pushed) · **Head:** see `git log -1` (after 216b625a) · **Base:** main@b14fdece (merged in at f108597d; `origin/main` is further, frozen at 41b65f65)
**Dispatch:** plan 4 (`notes/apple-designer-plan-4-build.md`) with plan changes 1 (Jade and Deep Jade themes), 2 (smoothness checks) and 3 (a moodier Deep Jade) and the part-b work plan, all approved by the owner. The full record is `notes/apple-designer-log.md`; its "Open items" table is current.

## Done (committed)
- **Part a** optical size per type token (R31), proven in the real webview.
- **Part b** radii, surfaces, Glaukos accent, page tint tokens, Deep Jade (rich deep green, plum and violet tint), motion tokens, the saved-Blue move (`jade.appearance.v2`), the accent distance test, spec corrections.
- **Part c** `PageTint` in `AppFrame` and `SecondaryWindow`; `Tile` (`TILE`, `data-tile`, gallery section `tile`); pill `Button`, circular `IconButton`, pill `SegmentedControl` (`pills.test.tsx`); `ProgressRing` arc in `--success-text` on `--fill-3`; `motion-rules.test.ts`.
- **Parts d, e** by four helpers, each diff read by me and merged one at a time: text inputs and the grouped form (p1), choice controls (p2), overlays (p3), table, counts, key hints, KPI card (p4). Then mine: TextArea `aria-describedby` merge and `rows`/`text`/pass-through props (R5, R6); form group `px-3` + row `px-3`; four hand-made group lists as tiles; Sidebar `size` (`chrome` | `list`); Toolbar; EmptyState; the frame title; the "Colour theme" row in Settings › Appearance.
- No old type utility or `shadow-raised` is left in `design/primitives` or `design/insights`.
- **Part f, first pictures** (`<scratch>/sheet-prims.mjs`, not baselines): 34 sections × Jade and Deep Jade × light and dark; the walker's checks measured in the page all pass (min text 12 px, no resting shadow, no nested tile). Gallery fixes: its captions in the new type; `onPage` sections (`tile`, `form`, `insights-kpi`) no longer sit tile on tile (`60bf0898`).
- **Plan change 3, a moodier Deep Jade** (`7277a908`): a sage light page `#d5e2d8`, an almost-black green dark page `#03110c` under bold green tiles, bolder action colours (`#00785a` light, `#00bdb8` dark), Deep Jade's own deeper coloured text in light, a pale page under Increase contrast. **Owner, 01:25Z: "its perfect".** Sheet: `reports/assets/AW-PRIM/plan-change-3-deep-jade.png`.

- **The gallery walker** `e2e/gallery-walker.spec.ts` (`@walker`, `MIGRATED` list, 5 looks incl. Extra Large via the gallery's new `?size=`): **165 passed** at 0d7f70d2. Font check proven able to fail; shadow and nesting checks not yet seen red.

## In progress (exact next action)
- NEXT: wait for BATCH-23 (I18N-LANGS a4) and JADE-RENAME part a on main; then merge main in, the charts' text sizes (tick labels `fine`, legends `ui`; add the chart sections to `MIGRATED`), SELECT-TRIGGER-LANG (test first). Meanwhile, if useful: look one by one at the sections seen only on four-up sheets; the THEME-BOOT measurement owed to the master.

## Not started
- `design/charts/` text sizes (tick labels `fine`, legends `ui`): after BATCH-23 (I18N-LANGS a4) is on main.
- SELECT-TRIGGER-LANG (the closed Select trigger takes the option's `lang`/`dir`): mine, after BATCH-23 is merged in.
- JADE-RENAME: when the master announces the freeze, apply its script on this branch by the plan's in-flight recipe (never rename by hand), then merge main.
- The one-time baseline remake, the whole Playwright suite once, two more picture passes (about 70 quiet minutes under MERGE-LOCK), G7, the contact sheet, `reports/AW-PRIM.md` with a Smoothness table, the master's review, the merge by ORCHESTRATION §12.
- THEME-BOOT measurement owed to the master (colour and duration of the blank first frame).

## Verified state (be honest: say what you didn't run)
- Last gate run: `just check-fast` → exit 0, 158 test files, 2,113 tests, at 7277a908 (the commits after it are docs and a picture only).
- NOT RUN since part b: `tools/gates/run.sh --level quick`, G7 (startup size; 13,358 B of room at last measure, before parts c–e), any Playwright spec, `opsz.mjs`.
- `gallery.visual` is red on this branch by design since b1: baselines are remade once, in part f. The new `tile` section has no baseline.
- Seen in the browser (Chromium, gallery): buttons, switch, segmented, select, stepper and slider, form, alert, table, KPI cards, sidebar, menu, text fields, toolbar, frame. **Not yet looked at one by one:** badge, kbd, tooltip, progress, empty state, search field, tag input, colour picker, open dialog and sheet, popover, toast, tabs, disclosure, split view; right-to-left; text size Extra Large; the real WebKitGTK window.
- For the Browse step (AW-WORK), older than AW-PRIM: the table's row stripes and selection stop at the last column.
- Known flaky, not mine to change: `features/browser/paged.test.tsx` fails now and then inside whole runs, never alone (the master queued PAGED-TEST-SORT).

## Decisions made / things learned
- Departures from plan 4, each in the log: the ring's two-half-ring sweep moves to AW-REF-c; the ring's arc is `--success-text` (plain `--success` is about 2:1 on white); a selected sidebar row keeps `--fill-2`/`--fill-1`; the form group's inset is split between tile and row.
- One whole-suite check at a time on this machine; read `$?`, never commit behind a pipe; every log file its own name; commit a merge before `check-fast`; read `date -u` before writing a time; copy commit ids from output.
- `motion-rules.test.ts` has a `KNOWN` list (Insights hover scale until AW-READ; Reviewer inline exit timing until AW-REF-c): entries must keep matching.
- Helpers: plan phase read-only, then build in their own worktree with an offline `pnpm install`; their final checks must not overlap.

## Requests already sent to master / waiting on
- The master is session `project-hercules-56` [656680] since 2026-12-01T00:27Z; its record is on branch `record` in the main checkout. Agreed with it: a 10-minute picture window on my ask; BATCH-23 and JADE-RENAME part a on main before the baseline remake; then 70 quiet minutes under MERGE-LOCK; its review and picture check.
- Pushes: the master's were refused since 2026-11-30T20:08Z; the owner and the master are fixing the push path. I push nothing until then, and only my own AW step.
- A security hold from the master is in force; its terms are not written in this repository. Ask the master for them at the start of every AW step and after any compaction.
- The owner check of the three rebuilt screens (AW-GATE) waits for CCR-STUDY-SUMMARY and is the owner's alone.
