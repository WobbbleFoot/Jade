# AW-WORK-a (P19.08 part a): Deck options in the new look

**Status:** built, gated, slotted; LOOK-NEEDED sent; then the master's MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-WORK-a` (from origin/main 88a17211, with 540b1cc3 merged in). **Plan:** plan 20, PLAN-OK 2026-12-16, grants for Field.tsx, api.ts (options controller, given to a2) and features/deck/DeckMore.tsx (a3 r2, one prop).
**Spec:** DESIGN_SYSTEM.md §2.2 (type map l.147), §3 (Tile "On a sheet or dialog", grouped form), §5.6 (l.426-432).

## a0: FormSection `surface` prop (f20dad9f)
- `surface?: "window" | "sheet"`, default `"window"` = the old `FORM_SECTION_BODY`, so callers don't change. `"sheet"` → `FORM_SECTION_BODY_SHEET` on `TILE_ON_SHEET`, still `data-tile`.
- Red inputs.test.tsx:686 → green → revert-red; the default guard isn't claimed red. Class-contract snapshot +1 key, hand-added. primitives 378 → 380.

## a1: Deck options core (539bf807)
- The sr-only h1 → visible `text-section-title` "Options for <deck>" (the native title bar only names the window kind and is hidden on macOS). Footnotes `fine`, live steps preview `ui`, row labels `reading`, GroupRow on `FIELD_LAYOUT.row` (44 px `--row-list`). Old tokens 0 in DeckOptions/sections/rows.
- Red options.test.tsx:249 (title) and :260 (tokens) → green → revert-red; one-primary guard. The FSRS filter was later dropped (mine), so the checks cover the whole window.

## a2: FSRS options + FSRS-JOBBAR-SIM-RESCHED (d3c9862e, 13b8fce2)
- Old type out (in-tile h2s → `reading` semibold, by §2.2; footnotes `fine`; callouts `ui`), `tabular-nums` on figures. The metric comparison stays a plain token-styled table: the shared `Table` is a virtualised, sized scroller grid, wrong for two static rows.
- Optimize and Apply → secondary: Save is the one primary (§5.6).
- **Simulate:** runs through `useJob`; core's `progress.fsrsSimulating` drives a JobBar ("Estimating your workload… n of 30") in place of the bare "loading". A stale run is now cancelled in core (was: ran to the end).
- **Reschedule:** `api.ts` listens to `events.progress` before the command, keeps only its own job id, exposes `rescheduleProgress`, and stops the listener in `finally`. JobBar shows "Rescheduling your cards… n of m". The flow is unchanged (save, reschedule, a failure is reported and the saved options stay, refresh).
- Red ×3 (headings, no primary, reschedule progress) → green → revert-red; the id filter is proved by removing it (fails at :361). Cancel no-op guard. fsrs 25 → 28.
- `S.rescheduling` and `S.workload.loading` are removed from fsrsStrings.ts. **The i18n keys `fsrs.rescheduling` and `fsrs.workload.loading` are now unused** → AW-CLEAN.

## a3: deck extras (e7d6c53c, 23ba362f)
- DeckDescription: h2 `tile-title`, editor `reading`, hint/status `fine`, alert `ui`. New `titled` prop (default true); DeckMore's "Edit Description" dialog passes `false`, so the title isn't repeated (red deck.test.tsx:704 → green → revert-red).
- ExportDeckDialog: the four export checkboxes are one `TILE_ON_SHEET` list (inset hairlines, list rows); alerts `ui`; Export the one primary (red extras.test.tsx:409 → green → revert-red).
- DeckActionsMenu: no old tokens, so unchanged (guard test). extras 16 → 19.

## Gates (step head, after merging 540b1cc3)
- quick PASS G0 G1 G8; vitest options + deck + design/primitives + i18n 622/622.
- G7 PASS: total 2,455,044 B, startup 546,177 B (+173 B vs main 88a17211's 546,004; < 1 KB).
- Old-token grep over the touched sources: 0. Non-test app lines +190/−111.
- Walker: SCREEN_SECTIONS + deck-options ×6, deck-description-editor ×4.

## Slot (2026-12-16, granted by the master; load 0.3–4.3, workers 2)
- `--update-snapshots=all` for deck-options* and deck-description-editor*: 30 pictures, 18 changed, 12 identical (the loading and error states; their old tokens map to the same size). frame-light.png restored. Each changed picture viewed (deck-options-light, -fsrs-degraded-light, description-editor-dark checked closely): visible h1, new type, white tiles on the page colour, Save the one primary. Commit 4a2292b6.
- e2e: gallery-walker (with the 10 new SCREEN_SECTIONS), gallery.a11y, axe.screens, keyboard.flows, windows, deck-export, gallery-focus: **1470/1470** (7.6 min).
- Full no-update visual: 509 passed, 3 failed: insights-card light/dark/light-hc. **Not this step:** the diff is only the card text inside the sandboxed frame, from 8da01f65 (BATCH-191 PLATFORM-CLASSES), which landed after AW-READ-a rewrote those baselines. Told the master.
- Second targeted no-update pass: 30/30. Tree clean.
- **insights-card follow-up (master OK, option b):** cause found. The fixture used `css: ""`, and frame.html sets no font, so the text used Chromium's default standard font. `ttf-liberation` was installed on this host on 2026-12-08 (pacman.log), after AW-READ-a's baselines, so it became Liberation Serif. The fixture now names `.card { font-family: system-ui, sans-serif }` (sections-insights-card.tsx), and the 3 pictures are rewritten and viewed (sans again; 1,822 px vs the old fallback face). No-update pass 4/4.

## Named, not built
- **Candidate CARD-FRAME-DEFAULT-FONT (parity):** a card with no font rule renders in the browser's default serif in our frame, but sans in the reference. Its webview `standard_css` gives the body a font: Segoe UI on Windows, Helvetica on macOS, and on Linux the Qt font, sans-serif (tools/parity/anki-ref/qt/aqt/webview.py:644-672). frame.html should get the same per-platform default on body, so that card CSS still overrides it. That fixes parity and makes card pictures independent of host fonts. For ui-study or the card-frame owner, with a red test.
- ExportDeckDialog has no gallery entry (behaviour covered by deck-export.spec); a picture is for AW-CLEAN or a gallery step.
- The two unused fsrs i18n keys (above).
- Helper slips: three helpers ran vitest at pgrep > 2 once each (all passes, gates re-run properly).
