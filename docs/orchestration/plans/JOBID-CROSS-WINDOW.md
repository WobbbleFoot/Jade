# JOBID-CROSS-WINDOW: plan (agent a5b75a011a1c9f2dd phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN JOBID-CROSS-WINDOW
Base read: main @ 5d834eed. Nothing was created, edited or run. Skills loaded: tauri-v2, tauri-ipc. I read the owner answers file: A-Q7 says the error shape is confirmed, so the new command returns `Result<u32, AppError>`. A-NAME-JADE says to write with today's `athena-*` names. A-ANKI-REF is not relevant to this step. A-I18N-RELOAD (reload on language change, other windows reload too) is the reload case judged below.

## 1. Facts

**Registry.** `JobRegistry` (`app/src-tauri/src/profile/jobs.rs`) is one process-wide `HashMap<u32, CancellationToken>`.
- `start(id)` rejects a duplicate running id with InvalidInput "job N is already running".
- `cancel(id)` and `is_running(id)` look up the id only. There is no owner and no window.
- `jobs_cancel(jobs, job_id)` (`commands/jobs.rs`) takes no window.

**Commands that take a job id.** There are 22 `job_id` parameters in total (the count includes the `jobs_cancel` parameter). They sit in `import_apkg`, `import_csv`, `import_colpkg` (which calls `jobs.start` itself), `export_apkg`, `export_colpkg`, `export_note_csv` (`Option<u32>`; `None` registers no job), `maintenance_check_database`, `media_check`, `notes_generate_latex`, `sync_collection`, `sync_full`, `sync_media`, and five FSRS commands: `scheduler_fsrs_compute_params`, `_evaluate`, `_recompute`, `_reschedule` and `_simulate`.

**Rust-owned job.** The deferred FSRS recompute uses the fixed id `FSRS_RECOMPUTE_JOB_ID = u32::MAX-1` (`config.rs`). It is started by `config_set_bool` and on collection open, with no UI handshake. No TypeScript code reads that id today.

**Windows.** The capability sets decide who can start jobs and who can cancel:

| Window | Can start | Can cancel (`cmds-jobs`) |
|---|---|---|
| `main` | all job commands | yes |
| `deck-options` | `cmds-fsrs`, `export_apkg` | yes |
| `settings` | `sync_*` | yes |
| `add`, `browse`, `note-types` | `notes_generate_latex` (via `cmds-notes`) | no |

`notes_generate_latex` has no TypeScript caller yet (only a mock stub).

**Progress events.** Core jobs emit `ProgressEvent{jobId, progress}` with `event.emit(&window)`. That is a broadcast to every webview. This happens in `jobs.rs::emit_progress`, in `scheduler.rs::progress_sender` and in `import_colpkg`. The UI filters by id only. The listeners are `useJob` in `import/api.ts`, `useJob` in `options/fsrsJob.ts` and `listenProgress` in `sync/api.ts`. `ProgressEvent` has no window field.

**Cancel.** The UI calls `jobs_cancel(id)` and the registry cancels whatever job holds that id, in any window.

**The counter.** `newJobId()` is a module-level counter starting at 1,000 (`maintenance/api.ts`). Import, export, sync, maintenance, backups and FSRS all share that one copy, but each webview loads its own. The contract text says "caller-chosen jobId (unique per window)", but the registry is global. That mismatch is the defect.

**Collisions possible today.**
- **Spurious refusal (real).** Each window's first job is 1000. If main and deck-options (or main and settings) run a job at the same time, the later `start` fails with "job 1000 is already running". The same happens whenever one window's counter reaches a value the other window is running. Example: main syncs while deck-options optimises FSRS.
- **Misrouted progress and cancel (real, but only briefly).** A refused window holds the colliding id until its command returns the error. During that moment it shows the other window's progress, and its Cancel button cancels the other window's job. This is a few milliseconds per refusal. A long-running job is never confused, because a duplicate id never runs at the same time.
- **Reload (real, rare).** A-I18N-RELOAD restarts a window's counter at 1000 while its old job still runs, for example a sync. The new page's first job is refused until the old one ends.
- **`FsrsOptions.tsx:110` passes the literal 0 to `schedulerFsrsSimulate`.** The slider is debounced, so two overlapping simulations in the same window collide. The second is refused, and the `.catch` turns it into the error state. This is a bug in a single window, and it needs a real id.
- **Theoretical only.** A UI id reaching `u32::MAX-1`, and `notes_generate_latex` from add/browse (no caller yet).
- **Not a bug today.** A refused job never starts, so core cannot interleave two jobs under one id.

**Who may cancel or observe whom.** Nothing was designed on purpose. Any window with `cmds-jobs` can cancel any job, and every window sees all progress. Card and plugin JS cannot reach IPC (ADR-0006), so every caller is a first-party window and the risk is accidents, not attackers. Intent I propose: a window can cancel only the jobs it started, plus Rust-owned system jobs (the FSRS recompute). Progress stays broadcast, because unique ids make that harmless, and no window watches another window's jobs.

## 2. Designs

**(a) Rust allocates (recommended).** New command `jobs_new_id`. The registry hands out ids from one counter and records the caller's window label.
- *No collision by construction:* yes. The counter never repeats in a process.
- *Routing:* the registry knows each job's owner, so `jobs_cancel` can refuse another window's job without changing any feature command. `start` keeps its signature, because the owner is saved at allocation time. That means no edits to `scheduler.rs`, `import.rs`, `sync.rs` and the other command bodies that other agents own.
- *Reload:* safe. The new page asks for a new id, the old job keeps its id, and ids never overlap.
- *Cost:* one command (bindings plus mock handler). `newJobId` becomes async, a cost of 1 IPC round trip, well under a millisecond. About 8 call sites need an `await`.
- *Security:* the registry rejects ids it never issued, which kills the literal 0 and made-up ids.

**(b) Per-window id space.** Key the registry on (label, id), or give each window a counter offset.
- *Collision-free:* only between windows.
- *Size:* no new command, but `start` needs the window label. `run_job`, `jobs.start` and the feature command bodies would all change, which is larger than (a).
- *Reload:* the old hole remains. A reloaded window restarts its counter, so it collides with its own old job unless the counter is kept somewhere (`sessionStorage`).
- *Progress:* misroutes unless `emit_to(owner)` is added at 3 emit sites in files others own, or the event gets a window field (a payload change).

**(c) Random 53-bit id with a retry.** Rejected.
- Ids are `u32` in all 22 commands. Widening to 53 bits means u64 or f64 in specta and a contract change for every job command.
- A random 32-bit id still collides, with low probability.
- The retry needs to tell "already running" from other InvalidInput errors.
- Cross-window isolation is not provided.

## 3. Plan (the Rust half; the UI half is a separate step)

**Files:**
- `app/src-tauri/src/profile/jobs.rs`: a new registry core and its tests.
- `app/src-tauri/src/commands/jobs.rs`: `jobs_new_id(window, jobs)` and `jobs_cancel` with a `window` param. TypeScript still sees `jobsCancel(jobId)`.
- `app/src-tauri/permissions/command-groups.toml`: add `allow-jobs-new-id` to `cmds-jobs`. It reaches main, deck-options and settings with no capability-file edit.
- `docs/orchestration/notes/platform.md` and `reports/JOBID-CROSS-WINDOW.md`.
- Possibly a one-line `pub use` in `profile/mod.rs`.

**Registry design:**
- `Inner { next: u32, reserved: BTreeMap<u32, String /*owner*/>, running: HashMap<u32, Running{token, owner: Option<String>}> }`.
- Issued ids start at `FIRST_ISSUED = 1<<20`.
- `[0, 2^20)` is the transitional legacy range. It is accepted un-issued exactly as today, with owner None, so the old UI keeps working until the UI step lands.
- `SYSTEM_BASE = u32::MAX-15` and up are Rust-owned ids. They are accepted un-issued with owner None. The FSRS recompute id lies in that range.
- `new_id(owner)` allocates and records a reservation. If the next id would reach the system range it returns an Internal error "job ids exhausted".
- Reservations are capped at 256 per registry. When the cap is hit, the lowest id is evicted.
- `start(id)` rejects a running id (as today), and rejects an unissued id in the middle range (InvalidInput "job N was not issued"). Otherwise it moves the reservation into `running`. An issued id is single-use.
- `cancel(id)` keeps its signature.
- New `cancel_from(window_label, id)` returns false and does nothing when the owner differs. A system or legacy job (owner None) is cancellable by anyone. A foreign cancel returns `Ok(())` with no error text, so it is no probe for other windows' jobs.

**Tests first (Rust, red then green):**
1. `two_windows_starting_at_the_same_counter_value_both_run`: two owners call `new_id` and both start. It is red today because the legacy counter refuses the second.
2. `issued_ids_are_unique_across_threads`: 8 threads times 1000 allocations are all distinct.
3. `unissued_middle_range_id_is_rejected`, `issued_id_is_single_use`, and `legacy_and_system_ids_still_start_and_reject_duplicates`.
4. Cancel routing:
   - A cancelling B's job is a no-op and B's token stays live.
   - A cancelling its own job works.
   - Any window can cancel a system job.
   - The FSRS recompute id is asserted to lie in the system range.
5. Progress routing: two `run_job` calls on distinct ids run concurrently, and each sink sees only its own labels. Cancelling one leaves the other running to completion.
6. The reservation cap evicts the lowest id, and exhaustion returns an error.
7. The existing `capability_lock` test is red until `jobs_new_id` is registered and in a set.
8. The command bodies are thin over `new_id` and `cancel_from`. The repo has no `tauri::test` mock app, so the label is checked in the registry tests.

**UI half (separate step, JOBID-UI, ui-authoring), tests first in Vitest:**
- Two simulated webviews (via `vi.resetModules()`) calling `newJobId` against one shared fake `jobsNewId` get different ids. Today both get 1000, which is red.
- A reload simulation (counter lost, old job running) gives a new id different from the old one.
- `useJob.start` passes the issued id to the command and then to `jobsCancel`. Progress for a foreign id is ignored.
- `useSync`: two rapid `syncNow` calls start one job (`busy` is set before the await).
- The SYNC-JOBID tests T1 to T3 are updated to await.
- `FsrsOptions` simulate gets a real id, not 0 (this is JOBID-FSRS-SIM, which can be folded in).
- The mock IPC test: `jobsNewId` returns unique, increasing ids starting at 2^20 (so literals stand out), and `jobsCancel` stays a no-op.
- `newJobId` becomes `async`. If `window.__TAURI_INTERNALS__` is absent (jsdom, plain browser) it falls back to a local counter in the legacy range, so the 14 existing test files keep working. In the app, an IPC error is surfaced, not hidden.

## 4. Contract changes and edits by file

**CCR-JOBID-1.**
- Add command `jobs_new_id() -> Result<u32, AppError>` (managed params `window` and `jobs` are invisible to TypeScript). Binding: `commands.jobsNewId(options?)` returning `Result<number, AppError>`. The mock type `MockCommandHandlers` gains `jobsNewId`.
- `jobs_cancel`: TypeScript signature unchanged. The Rust signature gains `window: tauri::Window`, so the `public-api.txt` snapshot line 697 changes. If you do not want that, say so and I drop the cancel scoping (keep only `jobs_new_id`).
- `ProgressEvent` is unchanged.
- Semantic change: a job's `job_id` must come from `jobs_new_id`. Legacy ids below 2^20 are accepted until the strict follow-up.
- `ipc.md` line 9 changes "caller-chosen jobId (unique per window)" to "issued by `jobs_new_id`, unique per process".

**Edits by file:**

| File | Who |
|---|---|
| `profile/jobs.rs`, `commands/jobs.rs`, `permissions/command-groups.toml` | platform (this step) |
| `commands/mod.rs` (register `jobs::jobs_new_id`) | master (the registry is master-owned) |
| `permissions/autogenerated/jobs_new_id.toml` (generated by the build and committed) | master |
| `bindings.ts` regen (`just bindings`) | master |
| `ipc/mock/base.ts` (`jobsNewId` handler) | master |
| `docs/contracts/ipc.md`, `public-api.txt` | master |
| `features/maintenance/api.ts` (async `newJobId` with fallback; replaces the stale comment) | ui-authoring |
| `features/import/api.ts` (`useJob.start` awaits the id) | ui-authoring |
| `features/options/fsrsJob.ts` | ui-authoring |
| `features/sync/useSync.ts` (3 call sites) | ui-authoring |
| `features/options/extras/ExportDeckDialog.tsx` and `logic.ts` (the JOBID-EXPORT call) | ui-authoring |
| `features/options/FsrsOptions.tsx:110` (literal 0) | ui-authoring (JOBID-FSRS-SIM) |
| the matching tests | ui-authoring |

**Order:**
1. JOBID-EXPORT merges (as planned).
2. This step: Rust half, and it is safe on its own because of the legacy range.
3. Master: bindings, mock, contract.
4. JOBID-UI, which also needs `await` at the JOBID-EXPORT call site.
5. JOBID-STRICT (platform, about 20 lines): remove the legacy range so any unissued id is refused, and flip the legacy test.

## 5. Size and timing
- Rust half is about 90 lines of implementation plus about 170 lines of tests, plus a toml line and doc lines: roughly 280 lines. The UI half is about 120 lines of change plus about 150 lines of tests. Both are under 600 lines.
- Recommendation: build the Rust half right after JADE-RENAME, not before the freeze. The rename touches `jobs.rs` (the `athena_core` imports), so merging a 280-line change there first only buys the rename agent a rebase. It also gains nothing, because the UI half cannot land before the freeze anyway (it needs the bindings and JOBID-EXPORT merged first). The defect is real but low-frequency, so a delay costs little. If you want it earlier, the Rust half is additive and low-conflict, and it can merge before the freeze if dispatched now.

## Owner answers applied
- A-Q7: the new command returns `Result<u32, AppError>` and errors use AppError kinds. The unissued-id and exhaustion errors use InvalidInput and Internal.
- A-NAME-JADE: today's `athena-*` names are used, and no user-visible text is added.
- A-I18N-RELOAD: the reload case is the main argument for (a).

## Risks and questions for the master
1. Keep or drop the cancel scoping? It changes the public-api snapshot line for `jobs_cancel`.
2. The legacy range 0 to 2^20 is a transitional leniency, and JOBID-STRICT must follow. Say if you would rather merge the Rust and UI halves in one batch and skip the legacy range.
3. `add`, `browse` and `note-types` can call `notes_generate_latex` but have no `cmds-jobs`, so they cannot get an id. When a UI for it appears, those windows need the set.
4. Optional hardening, not planned now: route progress only to the owning window with `emit_to`. It needs edits in `scheduler.rs` and `import.rs` (files other agents own).
5. Surprise: `FsrsOptions.tsx:110` passing 0 is a same-window bug today, not only a cross-window one.
6. Logging: I will log these decisions in `docs/orchestration/notes/platform.md` and the report when the build phase starts, as this plan phase is read-only.

## Master's answers (PLAN-OK, 2026-11-30)
1. **Design (a), Rust allocates: approved.** CCR-JOBID-1 granted: the command `jobs_new_id`, and `jobs_cancel` gaining the window on the Rust side.
2. **Keep the cancel scoping.** A window cancels only its own jobs and Rust-owned system jobs. The snapshot line for `jobs_cancel` changes under this CCR.
3. **Keep the legacy range for the transition**, and JOBID-STRICT follows the UI half. The three steps are: JOBID-CROSS-WINDOW (platform, this plan's Rust half), JOBID-UI (ui-authoring; it absorbs JOBID-FSRS-SIM: the literal 0, the export dialog's Enter-while-busy guard and the two test nits), JOBID-STRICT (platform, about 20 lines).
4. **Timing: right after JADE-RENAME**, as you recommend, so the rename does not have to merge around it.
5. Progress stays broadcast. Routing it only to the owning window (`emit_to`) is not in these steps.
6. Noted for LATEX-GEN-UI: the add, browse and note-types windows need `cmds-jobs` before they can start `notes_generate_latex`.
7. The master does: `commands/mod.rs` registration, the generated permission file, bindings, the mock `jobsNewId` handler, `ipc.md` and the snapshot, at integration.
8. Build: fresh agent, effort high, skills tauri-v2 and tauri-ipc.
