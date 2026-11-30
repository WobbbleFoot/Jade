# MAINTENANCE-MOUNT — plan (ui-authoring a1c86c0c1ddcfd802 phase 1, 2026-11-30)

## Problem
`checkDatabase`, `checkMedia` and `emptyCards` (menu, palette, keys) do nothing in the real app. `features/maintenance/MaintenanceWindow.tsx` (P12.07b, 5 tabs, `initialTool`) is never mounted. The ratchet allowlists them in `app/src/platform/handlers-coverage.test.ts` `KNOWN_GAPS` (R29).

## Approach
- **One Sheet over the main window**, size lg, the same pattern as `ProfilesSheet` (`HeadlessMounts.ProfilesSheetMount`). No new window kind, so no IPC change and no CCR.
- A lazy `MaintenanceMount` lives in `features/maintenance/`. It registers the three actions with `useActionHandlers` and holds `{tool, nonce} | null`. It lazy-loads the sheet on first open.
- Each action opens its own tab:
  - **Check Database** auto-runs only when opened by the action, as Anki's `aqt/dbcheck.py` does. The tab's Start button stays for manual re-runs.
  - **Check Media** scans on mount. **Empty Cards** reports on mount.
- A second action re-targets the open sheet by remounting with a new key. Esc closes it, and focus returns to where it was.
- **No freeze.** The commands are already P09.03 jobs. The UI reuses `features/import`'s `useJob` and `JobProgress`, so it shows the live phase (`dbcheck.progress.*`) and has Cancel (`jobsCancel`). There is a new "cancelled" state with its own copy and Run again; it is not an error. The static "integrity" label is replaced by the live phase.
- `maintenance/api.ts` `newJobId` uses the same counter as import, because two counters can issue the same job id to overlapping jobs.
- **Cross-path edits:**
  - `app-frame/FrameMounts.tsx`: `maintenance?: { api?: MaintenanceApi }` and `maintenance: {}` in `DEFAULT_MOUNTS`.
  - `app-frame/HeadlessMounts.tsx`: one line that mounts it.
  - `platform/handlers-coverage.test.ts`: remove the 3 `KNOWN_GAPS` lines.

## Tests first
1. Removing the 3 `KNOWN_GAPS` lines turns the ratchet red on main, and green after.
2. `MaintenanceMount.test.tsx` renders `AppFrame` with mock IPC, one test per action:
   - it opens the right tab;
   - Check Database runs without a click;
   - Check Media trashes unused files and rescans;
   - Empty Cards confirms, deletes and reloads;
   - a second action re-targets the open sheet;
   - Esc closes it;
   - no sheet code is in the DOM before the first action.
3. States:
   - loading with the live phase from a `progress` event;
   - Cancel calls `jobsCancel(jobId)`;
   - empty;
   - error with Retry, and no developer text;
   - cancelled;
   - integrity failed;
   - worst cases: 1,000 media files, a huge empty-cards list, an unknown problem key (a generic sentence), a long filename.
4. `maintenance.test.tsx` is extended for progress, cancel and the `autoStart` pass-through.

Size: about 450 lines (about 210 source, 240 tests). No split.

## Master's answers and changes (PLAN-OK pending apple-designer's read, 2026-11-30)
1. **Approved:**
   - a sheet over the main window, hosting all five tabs (least new surface; AW may reshape it later);
   - Check Database auto-runs only from the action.
2. **Cancel is safe.** The master verified that `crates/core/src/dbcheck/check.rs:241` runs every repair inside one `transact_reporting(Op::CheckDatabase)`. A cancel inside it returns `Err`, so the transaction rolls back. The integrity check runs before the transaction; VACUUM/ANALYZE run after it and can't be cancelled.
   - So the cancelled copy says nothing was changed. No Rust change.
   - The existing core test `cancelled_check_changes_nothing` cancels before the start. A mid-repair cancel test is a core-storage follow-up (DBCHECK-CANCEL-MID), not this step.
3. **Job ids:** grep every frontend source of job ids (import, maintenance, and any other such as backups, FSRS recompute or sync) and use one counter for import and maintenance. If others exist outside your lanes, list them in the report as a follow-up; don't edit them.
4. **Grants for this step:**
   - `app/src/app-frame/FrameMounts.tsx` and `app/src/app-frame/HeadlessMounts.tsx`, exactly the lines above;
   - in `app/src/platform/handlers-coverage.test.ts`, only the three MAINTENANCE-MOUNT `KNOWN_GAPS` lines. Leave the `openHelp` and `showShortcuts` entries alone; they are apple-designer's, for AW-REST. CARDINFO-BROWSE edits a comment in the same file; the master resolves that trivial overlap at merge.
5. **Lazy imports** are literal `import("./x")` so the WARMUP-SCREENS scanner sees them. `app/e2e/lazy-modules.ts` and its spec must stay green. Don't edit `app/e2e/`; if a pin there would need a change, say so in the report.
6. **Startup bundle:** about 20 KB of headroom is left (503,017 B vs the 523,060 B limit). Before reporting, run `tools/gates/run.sh --level merge --only G7` and report the startup and total bytes. `HeadlessMounts` may only gain the lazy import.
7. **Only the cancelled state is new UI.** Add no caps or "and N more" lists unless they already exist. Existing tokens and components only. New strings go through i18n, with keys added wherever a locale key-parity test needs them.
8. **Effort high** (fix work).

## apple-designer's read (apple-designer-f7, 2026-11-30): no objection, two asks (binding)
- (a) The new "cancelled" state reuses the sheet's existing empty/error component. It adds no new use of `text-footnote` or `text-subheadline` (under 12 px) and no `shadow-raised`, because wiring fixes have been adding to what AW must move.
- (b) If replacing the static "integrity" label with the live phase changes any existing gallery image, the report names those sections. The master sends apple-designer the startup bytes after merge; that headroom is also AW-PRIM's.
- Merge before AW-PRIM branches.
