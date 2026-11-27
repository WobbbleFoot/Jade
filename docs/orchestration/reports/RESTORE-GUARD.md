# RESTORE-GUARD (RESTORE-BACKUP-GUARD + USN-RANGE-UNIFY), round 2

## Summary
- A-FIX-IMPORT-1: the only public restore entry point, `import_colpkg(colpkg, col_path, media, backup, not_before, job)`, now refuses (Conflict, details `{reason:"noVerifiedBackup"}`) unless `backup` exists, opens as a package and has an mtime >= `not_before`. The raw restore is `pub(crate)`. A `col_path` that does not exist has nothing to protect and skips the check (testkit parity restores into fresh targets that way).
- App: `commands/import.rs` takes `not_before` from `SystemClock` before the forced backup, passes the path `maybe_backup(backups, true)` returned (a nonexistent placeholder path if it wrote nothing, so the guard refuses). A stale older backup in the folder cannot satisfy it.
- A-FIX-IMPORT-2 / A-Q6: usn columns bounded to i32 in `foreign/validate.rs::prescan`; usn in (i32::MAX, 2^53-1) gives `idOutOfRange`, field `usn`, object named. Approved in round 1.
- Tests: `colpkg_guard_tests.rs` (missing/junk backup refused; old valid backup plus failed new backup refused, collection bytes unchanged; fresh backup proceeds; fixed mtimes, no wall clock), plus the usn test. Callers in backup tests and testkit updated to the new signature.
- Public API snapshot regenerated: `docs/contracts/public-api.txt` line for `import_colpkg` only (G5 diff for master to accept).
- Results: `cargo check -p athena-app` ok; `tools/gates/run.sh --level quick --paths "crates/core/src/import_export app/src-tauri/src/commands"` PASS G0 G1 G8; `just parity` 12/12.

## Notes
Schema 11 JSON usn fallback to 0 left as is (open question recorded by master).
