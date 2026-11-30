# Handoff BRAND-JADE-a (platform) — 2026-11-30

## Done (committed in the wip commit)
- APP_NAME = "Jade" in brand.rs, brand.ts, bindings.ts line 343 (by hand). APP_ID unchanged.
- Rust tests written (lib.rs, commands/app.rs, sync-server app.rs `version_message_tests`, brand.rs lock). Sync-server 426 message uses APP_NAME.
- TS: `translate()` default `{ appName: APP_NAME }`, 7 en keys use `{appName}`, new `i18n/brand-name.test.ts`, html titles, sections-frame, mock base, test expectations use APP_NAME.
- generate_notices.py reads APP_NAME from brand.rs; repo_checks.py message aligned.

## In progress (background, logs under /run/media/wobbblefoot/Cache/tmp/BRAND-JADE-a/)
- red-rust.log: cold `cargo test -p athena-app --lib` (red evidence for conf/plist/legal tests).
- visual1.log: first gallery.visual run (PW_VISUAL=1 PW_PORT=1477 --workers=2), started 11:50:56Z.

## Next
1. Record Rust red. 2. Edit tauri.conf.json, macOS/Windows conf, Info.plist, legal.rs; regenerate THIRD_PARTY_NOTICES (script, then --check). 3. Rust green.
4. just check-fast, quick gate. 5. Baselines (regenerate name-caused diffs only, rerun 0 diffs, per-picture list incl. layout changes, date -u each).
6. G7. 7. Report + notes (appName default stays permanently). 8. Final commit, delete this file.
