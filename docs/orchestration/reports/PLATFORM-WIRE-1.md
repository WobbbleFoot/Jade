# PLATFORM-WIRE-1 — shell wiring follow-ups

## Summary
- Owner answers applied: A-Q24 (from docs/OPEN_QUESTIONS.md Q24). NOTE: `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` does not exist on this base (branched from P16.02), so I could not read it; I followed the dispatch text.
- 1. About window: new `WindowKind::About` (label `about`, `index.html?window=about`, 480x640), `MenuAction::About` now opens it (`window_for_action`); title "About {app}" via actions.json `windows.about`; added to `secondary.json` (core:default + dragging only). Page content comes from the existing `app_legal` command. UI page NOT written (outside my paths): requested from ui/design-system owner.
- 2. Window menu no longer lists OpenStats; OpenStats moved to the Go menu and `window_for_action(OpenStats)` is now None, so it routes as a bus action to the main window. (Note Types remains in the Window menu; not asked to remove.)
- 3. main capability: `dialog:default` and `opener:default` replaced by `dialog:allow-open`, `dialog:allow-save`, `opener:allow-reveal-item-in-dir`; test asserts presence, no broad defaults, and nothing of the sort on secondary windows. No frontend code used the old broad permissions.
- 4. P08.05 backup is NOT on this base (`maybe_backup` is a `stub!`), so the NotImplemented arm in `profile/state.rs` stays with a TODO (periodic.rs has the same arm).
- Tests: `cargo test -p athena-app`: 59 pass, 1 fail = `bindings_are_up_to_date` (expected, see CCR). clippy -D warnings clean, fmt clean. Logs in `reports/assets/PLATFORM-WIRE-1/`. I did not run the full gate script nor the frontend gates (blocked on the CCR and on frontend follow-ups).

## CCRs / requests for the master
1. Regenerate `app/src/ipc/bindings.ts` (`just bindings`): `WindowKind` gains `"about"`. Then `app/src/platform/windows.ts` `LABELS` (needs `about: "about"`) must be updated or tsc fails.
2. Frontend (ui owner), outside my paths:
   - `platform/windows.ts` `WINDOW_ACTIONS`: add `about: "about"`, remove `openStats: "stats"`; bus handler for `openStats` should navigate main to Stats.
   - `app-frame/windows-menu.ts:83` still lists `openStats` in the Window menu.
   - About page for `?window=about` (App.tsx currently falls back to WindowPlaceholder): render `commands.appLegal()` (version via appInfo, licence, source offer, credits, notices).
3. `app/src/platform/actions.json` got `windows.about` (shared file; Rust catalogue test requires an entry per WindowKind).

## Files
app/src-tauri/src/{commands/windows.rs, shell/windows.rs, shell/menu.rs, profile/state.rs}, app/src-tauri/capabilities/{default,secondary}.json, app/src/platform/actions.json.
