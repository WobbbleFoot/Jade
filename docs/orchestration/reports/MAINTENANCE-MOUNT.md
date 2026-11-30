# Report MAINTENANCE-MOUNT — Check Database / Check Media / Empty Cards work from the Tools menu
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/MAINTENANCE-MOUNT · **Head:** see `git log` (commit `feat(maintenance): mount Check Database, Check Media and Empty Cards`, plus one comment fix) · **Base:** main@2ed76cc
**Status:** DONE

## Summary
- `checkDatabase`, `checkMedia` and `emptyCards` (menu, palette, keys) now open the maintenance tools in one Sheet (size lg) over the main window, each on its own tab. `features/maintenance/MaintenanceMount.tsx` registers the three actions and holds `{tool, nonce}`; `MaintenanceSheet.tsx` is lazy (first action). `HeadlessMounts.tsx` lazy-imports the mount; `FrameMounts.tsx` has `maintenance?: { api?: MaintenanceApi }` and `maintenance: {}` in `DEFAULT_MOUNTS`. No IPC change, no CCR.
- Check Database auto-runs only when opened by the action (`MaintenanceWindow autoStart`, honoured only on the Check Database tab). Check Media scans on mount, Empty Cards reports on mount. A second action re-targets the open sheet (remount by key). Esc closes it and focus returns to the previous element.
- No freeze: Check Database and Check Media run through `features/import`'s `useJob` and `JobProgress`, so the live core phase shows (`dbcheck.progress.*`, and new labels for `media.check.files` / `media.check.notes`) with "n of N". The static "integrity" label is gone. Check Database has Cancel (`jobsCancel(jobId)`) and a new **cancelled** state (existing `Problem`/`EmptyState` component, "Check cancelled / Your collection was not changed.", Run again), not an error.
- **Deviation from the plan, with evidence: Check Media has no Cancel.** `crates/core/src/media/check.rs:88-101` renames badly named files on disk and removes the old ones in phase 1, and rewrites the notes' references only at the end (line 175). A cancel (the loop calls `job.check_cancelled()` at line 89 and again in phase 2) after a rename leaves a file under its new name while notes still point at the old one. Cancel is therefore omitted for the media scan (`JobProgress` supports an omitted `onCancel`). If an `Interrupted` ever arrives anyway, the cancelled state says "Scan stopped. Some files may already have been renamed to valid names." Follow-up below.
- One job-id counter: `maintenance/api.ts` owns it; `import/api.ts` re-exports it (profiles and options/FSRS already used it). It now starts at 1,000 so it stays clear of sync's counter (starts at 1).
- Ratchet: the three `KNOWN_GAPS` lines are removed. Red on the base (`every catalogue action has a handler or a known-gap entry` failed with `checkDatabase, checkMedia, emptyCards`), green after.
- Quick gates: `G0 PASS — app (117s)`, `G1 PASS — vitest 406 (48s)`, `G8 PASS` (see Gates). `just check-fast` OK. G7 merge: `PASS` startup 503,154 B (baseline 475,509, limit 523,060), total 2,300,406 B (baseline 2,263,753 = main; +36,653 B, from the new lazy chunks only).

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `platform/handlers-coverage.test.ts` (3 lines removed) | the three actions have a handler (was red on base) | R29 |
| `MaintenanceMount.test.tsx` "has no sheet code in the DOM" | handler registered, nothing rendered before the first action | R29 |
| "opens on its tab and runs without a click" (x3: Check Database, Check Media, Empty Cards) | each action opens its tab; DB check runs once without a click; media trash then rescan; empty cards confirm, delete, reload | R29 |
| "runs once under StrictMode" | mount effect runs twice in dev; one job only | |
| "shows the live phase, and Cancel stops it…" | progress event for this job id shows "Checking cards…", "30 of 120"; another job's event ignored; Cancel calls `jobsCancel(id)`; cancelled copy, no alert, Run again restarts | |
| "shows an error with Try again, without developer text" | no `SQLITE…` text; Retry reruns | A-Q6 |
| "warns when the integrity check failed", "unknown problem key" | integrity banner; generic sentence, never the key | |
| "keeps a running check when the user visits another tab and returns" | `keepMounted` on the Check Database panel; one call only | |
| Check Media: live phase and no Cancel; long file name truncated; Empty Cards: 5,000 notes capped; empty dataset | worst cases | break-ui |
| "re-targets when a second action arrives", "closes on Escape and gives focus back" | one dialog; tab follows the action; focus restored | WCAG 2.4.3 |
| `maintenance.test.tsx` "job states": cancelled DB / stopped media / one shared counter / `autoStart` pass-through only on its tab | | |

## Decisions & assumptions
Owner answers applied: A-P16.01 (no product name or licence text; comment reworded so the G8 brand gate passes), A-Q6 (no raw developer error text; error state keeps showing only the generic copy; unknown problem keys become a generic sentence), A-ANKI-REF (cancel safety checked in `crates/core/src/dbcheck/check.rs:241` and `media/check.rs` source; the reference's check is modal and starts at once, which is the auto-run rule), A-APPLE-WEB and A-APPLE-WEB-2 (apple-designer's asks (a)-(b): the cancelled state reuses `Problem`/`EmptyState`; no new `text-footnote`/`text-subheadline` use, no `shadow-raised`; existing tokens only), A-DBCHECK (core-side only; the UI shows whatever problems core reports, so the "none after import" change needs no UI work).
Skills loaded: vitest-v4, tauri-frontend-events, accessibility-compliance, verify (loaded; the repo's own `just check-fast` and `tools/gates/run.sh` were what I ran).

1. **Check Media has no Cancel** (see Summary). Master asked for cancel on the jobs generally; this is a safety deviation. Core follow-up below makes it possible later.
2. **`useJob` change (features/import/api.ts):** its effect cleanup no longer clears `current`. Under StrictMode the cleanup runs between the two mount effects and cleared the id of a job started by a mount effect, so its result was dropped and the UI stayed on "running" forever. After a real unmount the result sets state on nothing, which React ignores. Import and Export start from clicks, so they are unaffected (their tests pass).
3. **Check Database panel is `keepMounted`** inside the tabs: leaving the tab mid-run and coming back shows the running job instead of a fresh Start (which would start a second one). Only that panel; Check Media (scans on mount) and the others unmount as before.
4. **Closing the sheet or re-targeting while Check Database runs does not cancel it.** The job continues in core (one transaction, undoable), with no UI left to show its result. A re-target to Check Database starts a second run, which core serialises. I chose not to auto-cancel on unmount to avoid surprising behaviour; the master can decide whether closing should cancel (one `useEffect` in `CheckDatabasePanel`).
5. **Shared counter starts at 1,000**, not 1 (sync starts at 1; profiles/options already shared the maintenance counter and could collide with sync at 1).
6. `Loading` (maintenance/shared.tsx) is untouched: Inspector, Settings and Deck Options use it; job UI lives in the new `maintenance/job.tsx` so those screens' chunks do not pull the import sheet.
7. The `import/api` and `import/shared` modules are now imported by the maintenance sheet chunk (dialog/opener plugin imports come with `import/api`); they load only with the lazy sheet.

## Requests to master
- Dependencies: none.
- CCRs: none.
- Cross-path edits made (granted): `app-frame/FrameMounts.tsx` (interface member, `DEFAULT_MOUNTS`, one type import), `app-frame/HeadlessMounts.tsx` (lazy import + 5-line `Suspense` mount), `platform/handlers-coverage.test.ts` (the three lines). `openHelp`/`showShortcuts` untouched.
- **Other job-id sources (not edited):**
  - `features/sync/api.ts:95` has its own counter from 1 (`newJobId`, used by `useSync.ts`). It can collide with any id the shared counter issues below 1,000 only if 1,000 jobs run, so it is safe in practice now, but it should re-export the shared one: owner sync lane.
  - `features/options/extras/logic.ts:49` `nextJobId()` uses `Math.random()` (my lane; collision chance negligible; left alone, can move to the shared counter in a tidy-up).
  - `features/study/custom-scheduling/runner.ts:180` `nextId` is a request id for plugin scripts, not a job id.
- Follow-ups suggested:
  - **MEDIACHECK-CANCEL-ATOMIC (core-storage):** make Check Media's rename phase safe to interrupt (check cancellation only before renames or after the rewrite is persisted, or do the rename + rewrite in one unit). Then the UI can show Cancel (one prop).
  - DBCHECK-CANCEL-MID (already noted by master): mid-repair cancel test.
  - Decide item 4 (cancel on close).
- Lazy-modules pins (`app/e2e/lazy-modules.spec.ts`): no change needed. The scanner finds the two new literal `import()` calls (`HeadlessMounts` -> `MaintenanceMount`, `MaintenanceMount` -> `MaintenanceSheet`) automatically; the spec only pins existing members.

## Risks noticed
- Gallery (apple-designer's ask (b)): sections that render the changed panels are `maintenance` (Check Database idle state with its Start button), `maintenance-media-worst` (a resolved scan result), `maintenance-tags` and `maintenance-error` (Empty Cards error). The only visual change is the loading view (live phase label in place of the static one), which none of those images captures because the mock backend resolves immediately. I expect no image to change; the master's G6 at merge confirms. Baselines not touched.
- The mount is lazy inside a lazy chunk, so a menu action fired in the first moments after launch (before `HeadlessMounts` and `MaintenanceMount` loaded) finds no handler. Same as the Profiles sheet; the window is a few milliseconds after first paint.
- `HeadlessMounts` startup contribution is zero (it is a lazy chunk); startup bytes went +137 B vs the plan's reference (503,017 -> 503,154) from `FrameMounts` (interface and default entry).

## Gates
- `just check-fast`: OK (eslint, prettier, tsc, vitest related 32 files / 413 tests).
- `tools/gates/run.sh --level quick --paths <changed files>`: `G0 PASS — app (117s)`, `G1 PASS — vitest 406 (48s)`; the first run's `G8 FAIL` was the word "Anki" in a code comment I wrote in `MaintenanceWindow.tsx`; reworded, rerun on that file: `G0 PASS (103s) · G1 PASS vitest 162 (12s) · G8 PASS — brand clean`.
- `tools/gates/run.sh --level merge --only G7`: `G7 PASS — bundle total 2300406B (baseline 2263753) bundle startup 503154B (baseline 475509)`. Headroom to the startup limit (523,060 B): 19,906 B.
- Broader vitest (maintenance, import, platform, i18n, app-frame): 28 files / 287 tests pass. No Playwright run.

## What to click in `just dev` to confirm
Tools > Check Database: the sheet opens on Check Database and starts at once, with the phase text and a Cancel button; cancel shows "Check cancelled". Tools > Check Media: Check Media tab scans and lists unused files. Tools > Empty Cards: lists empty cards; Delete asks to confirm. Choosing another tool while open switches the tab; Esc closes.

## Screenshots (UI steps)
None added (no gallery state added; the cancelled state is covered by Vitest).
