# Report SYNC-ON-CLOSE — Sync when closing (sync part)
**Agent:** sync · **Branch:** agent/sync/SYNC-ON-CLOSE · **Head:** see final commit · **Base:** main@3be3e771
**Status:** DONE (merges with or after SYNC-ON-CLOSE-P, master change 1)

## Summary
- Closing the main window, while "Sync when opening and closing" is on and the user is signed in, now holds the close. An overlay shows, the collection syncs and then media (when Sync media is on), and the window is destroyed whatever the result. Files: `features/sync/closeSync.ts` (`runCloseSync`, `useSyncOnClose`), `closeWindow.ts` (the `CloseWindowApi` seam, null outside Tauri), `closeRecord.ts`, `CloseSyncOverlay.tsx`, and `useSync.closeSync()` / `isFullRunning()`.
- Bounds: an incremental close sync gets 30 s, then `jobsCancel` and a 2 s grace, then destroy. A **full sync is never cut off** (master change 3, not-proven branch, see decision 2). The close waits for it, and "Close now" asks for confirmation first ("Stop the full sync?", "Close anyway" / "Keep waiting"). A second close request is let through and cancels the job. During a full sync the second request asks first and a third goes through.
- Never auto-resolves: `fullSyncRequired` (from the server, or a status already `needsFullSync`) closes without syncing and never opens the choice dialog. Errors close quietly with no dialog.
- Master change 4: what the close sync left behind is kept in a localStorage record (`jade.sync.closeResult`: outcome, reason or error kind, `server|username`; no secret). It is written as "failed" **before** the sync starts, so a window destroyed mid-sync still leaves it. The next launch's account check turns it into the usual toolbar state ("Sync needs your choice" with the dialog closed, or the error). A later successful sync, or signing out, clears it.
- Master change 5: the mock IPC has no listener (`isTauri()` is false). The `sync` mock scenario takes `?sync=done|noChanges|fullRequired|failed` (signed in), and the tests drive each `closeSync` outcome through the real bindings.
- UI: the modal primitives (`Dialog` + `Alert`, so spring fade and scale on opacity/transform, a crossfade under Reduce Motion), `ProgressBar`, tokens only, 8 new `sync.close.*` strings. Gallery entries `sync-close-overlay` and `sync-close-full` added to `SYNC_SECTIONS`.
- "Done when" (plan): armed-only listener ✔ (`useSyncOnClose › listens only while armed, on the main window`, wiring test `off: closing is left to the platform`). Close → overlay → sync → destroy ✔ (`a close keeps the window, shows the overlay, syncs, then destroys it`, wiring test `on: closing the window syncs first, then closes it`). 30 s + grace ✔ (`is bounded: at 30 s …`). Full sync waited for ✔ (`a full sync is never cut off at 30 s` plus a mutation check: removing the full-sync branch turns 2 tests red). Status for the next launch ✔ (4 tests under "the next launch reads …"). Mock outcomes ✔ (4 `?sync=` cases).
- Quick gates: PASS. `G0 PASS — app rename`, `G1 PASS — vitest 681`, `G8 PASS — brand clean · Rust licences ok`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`. `just check-fast`: PASS (52 files / 648 tests).

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `features/sync/closeSync.test.tsx` › closeSync (the controller), 12 tests | done/noChanges/skipped/failed/fullRequired, media on/off, never opens the choice, waits for an in-flight sync, pessimistic record, full-sync detection (chosen, or a `sync-full-*` label inside a sync) | SYNC_PROTOCOL §6 (never auto-resolve) |
| same › the next launch reads what the close sync left, 5 tests | needsFullSync with dialog closed / error state at next mount; other account ignored; cleared on success; storage round trip and a corrupt value | master change 4 |
| same › runCloseSync, 11 tests (injected timers) | close on finish; 30 s cancel + 2 s grace; full sync never cut; bound after a long full sync; Close now; confirm before abandoning a full sync; second/third close; destroy failure gives the window back | master changes 2–3 |
| same › useSyncOnClose, 4 tests (fake `CloseWindowApi`) | listener only while armed and on `main`; none without a window; prevent → overlay → sync → destroy; Close now cancels | plan "Flow" |
| same › CloseSyncOverlay, 2 tests | full-sync wording, confirmation copy and actions; nothing when idle | DESIGN_SYSTEM §3 Alert copy |
| same › mock scenario, 5 tests | each `?sync=` outcome through the real bindings; no param = base | master change 5 |
| `app-frame/sync-settings.test.tsx`, 2 tests | SyncMount wiring: on → close held, syncs, destroys; off → no close handler | Settings › Sync |

## Gates
- `just check-fast`: PASS on run 2 (52 files, 648 tests). Run 1 had 2 failures in files that aren't sync, under load (see Risks).
- `tools/gates/run.sh --level quick --paths <14 changed paths>`:
  - `G0 PASS — app rename (49s)`
  - `G1 PASS — vitest 681 (170s)`
  - `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (4s)`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (223s)`

## Decisions & assumptions
Owner answers applied: A-P16.01 (sync is optional: nothing is armed when signed out; `skipped`), A-NAME-JADE (no product name in the new strings; storage key prefix `jade.`), A-Q6 / A-ANKI-REF (not touched: no core change; Anki's close hook is in aqt, not in anki-ref, so the design follows our docs), A-P13.02 (no server change).
Skills loaded: m07-concurrency, tdd, tauri-frontend-events.

1. **Sync-on-close behaviour (OPEN_QUESTIONS candidate, master change 6). No owner answer covers it.** Assumed behaviour: when the main window closes with "Sync when opening and closing" on and an account signed in, the app keeps the window open behind a "Syncing before closing" overlay and runs a normal sync (collection, then media if "Sync media" is on). It waits first for a sync already running. The window closes when the sync ends, whatever the result: errors don't show a dialog, and a "full sync required" result is never asked about while closing. The next launch shows the usual "Sync needs your choice" or error state. An incremental sync is cancelled after 30 s and the window closes 2 s later. A full sync already running is waited for, however long it takes. "Close now" ends the wait at once for an incremental sync, and asks for confirmation before abandoning a full sync. A second close request closes at once, except during a full sync, where it asks first. Secondary windows and signed-out users close without syncing.
2. **Full sync is not cut off (master change 3): not proven safe, so it waits.** Cited path, `crates/core/src/sync_client/session.rs` @3be3e771. `full_upload` (397–418) checks cancel only at 409, *before* the single `POST /sync/upload` (410). There is no check while the request runs (that is the SYNC-CANCEL-MIDREQUEST follow-up), and none between the server's reply and the local `sync_stamp_pending` / `sync_set_client_state` (414–415). A destroy (process exit) in that window leaves the server replaced but the client unstamped with its old scm, so the next sync asks for a full sync again with both sides holding content. `full_download` (420–450) checks at 424 and 442, but the swap (`swap_collection_file`, 479–501) closes the collection and renames files with no check, and an exit there depends on rename atomicity per platform. I did not write a core or server test that proves both sides stay consistent under a mid-way kill (that is core or server work, outside this UI step), so I took the "wait" branch. The overlay says "A full sync is running", and "Close now" confirms before abandoning.
3. Full-sync detection: `fullRunning` is true for `chooseFull`, and also when core reports a `sync-full-upload` / `sync-full-download` progress label inside an ordinary sync (core auto-runs a full sync when one side is empty, `session.rs` 221–229). After 30 s, if a full sync is still running, the check repeats every 1 s. Once it ends, what follows (the close's own incremental round) gets the 2 s cancel grace.
4. The record lives in localStorage, not in the shell `STATUS` atomic (`app/src-tauri/src/commands/sync.rs`). That atomic is per-process and is lost on exit, and the shell is outside my paths. The record is keyed by `server|username`, not by profile. Two profiles signed in to the same account on one machine would share it, and the cost is a stale status that the next sync clears.
5. `latest` ref mirror in `useSync`: every state change goes through `patch`, which updates the ref and then `setState`. The close sequence reads the ref between renders (`isFullRunning`, the state after an awaited sync). The store passed in options is held through a stable delegating handle, so an inline store doesn't restart the mount effect (an inline store did loop in a first test).
6. If `destroy()` rejects (no `core:window:allow-destroy` until SYNC-ON-CLOSE-P), the overlay hides and the hook disarms for the rest of the window's life, so the next close is a plain platform close. Without SYNC-ON-CLOSE-P, the "second close let through" path also needs destroy, because Tauri's JS wrapper calls `destroy()` when a handler does not prevent.
7. Grant use: `SyncMount.tsx` changed the comment at lines 24–25, added one hook call after the sync-on-open effect and one JSX line, and also needed **two import lines** at the top (outside the 24–33 range; there was no way to wire it without them). No props were changed. The wiring tests inject the window by `vi.mock("../features/sync/closeWindow")`, which is why the loader is its own module. `ipc/mock/scenarios/sync.ts` (header "Owner: sync") was edited under master change 5.
8. The `mock` scenario only reads `?sync=` from `window.location`. Without it, base behaviour (signed out) is unchanged for every other screen.

## Requests to master
- Dependencies: none.
- CCRs: none (no contract or bindings change; `SyncController` gained two methods, used by SyncMount only).
- Cross-path edits needed: **register the sync gallery** in `features/dev-gallery/feature-sections.ts` (`"../sync/gallery.tsx"`) and `section-ids.ts` (`FEATURE_GALLERIES` entry `{ dir: "sync", exportName: "SYNC_SECTIONS" }` plus the ids). Today no `SYNC_SECTIONS` entry is registered, so `gallery.a11y.spec.ts` never scans the sync UI, the new overlay entries included. Axe in light and dark for `sync-close-overlay` / `sync-close-full` therefore runs only once this is registered (see Risks).
- OPEN_QUESTIONS: copy decision 1 (and 2) as the sync-on-close assumption.
- Follow-ups: SYNC-CANCEL-MIDREQUEST (already created) would let a full sync be cancelled safely mid-transfer, and with a core test proving consistency, master change 3's "proven" branch (same 30 s rule) could replace the wait. Possibly a small item to move the next-launch status into the shell (per profile) if profiles sharing an account matters.

## Risks noticed
- Merge order: without SYNC-ON-CLOSE-P, an armed close in the real app shows the overlay, syncs, then fails to destroy. The overlay hides and the next close works (decision 6). It is harmless but looks odd, so merge in the same batch as SYNC-ON-CLOSE-P or after it, as planned.
- Axe for the new gallery entries was not run locally: the sync gallery is not registered (request above), and Playwright runs in CI after merge (A-SHIP-FAST). The overlay uses only primitives already axe-clean in every theme (`Dialog`, `Alert`, `Button`, `ProgressBar`) with token classes (`text-footnote text-label-2`).
- check-fast run 1 had 2 failures in files unrelated to sync (one is `features/options/refresh.test.tsx:372`, a `waitFor` timeout) while six other builds were running. `vitest related` over every touched file then passed 55/55 files, 681/681 tests, and the re-run is recorded under Gates.
- PERF-CHECKPOINT-c is editing `session.rs` `full_upload`. I only read it, and the line numbers cited in decision 2 are at base 3be3e771.

## Screenshots (UI steps)
None: no browser run this dispatch (the gallery entry is not registered and the main window close needs Tauri). The gallery entries `sync-close-overlay` and `sync-close-full` render both states once registered.
