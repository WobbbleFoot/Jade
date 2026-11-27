# RESTORE-GUARD (RESTORE-BACKUP-GUARD + USN-RANGE-UNIFY)

## Summary
- A-FIX-IMPORT-1: new `athena_core::import_export::import_colpkg_guarded(colpkg, col_path, media, backup_folder, job)` refuses (AppErrorKind::Conflict, details `{reason:"noVerifiedBackup"}`) unless the newest backup in `backup_folder` exists and opens as a package; the existing collection is untouched. The Tauri `import_colpkg` command now uses it.
- A-FIX-IMPORT-2 / A-Q6: `foreign/validate.rs::prescan` bounds usn columns to i32; a usn in (i32::MAX, 2^53-1) now gives `ImportFailed` with `reason: idOutOfRange`, `field: usn`, object named. No `corrupt` path left for it.
- Tests: `colpkg_guard_tests.rs` (refused with no folder and with junk backup, file bytes unchanged; proceeds with readable backup), `a_fix_import_2_usn_beyond_i32_reports_id_out_of_range` (note, card, revlog, deck). Existing A-Q6 tests unchanged and green.
- `just parity` 12/12 pass.

## CCR
Public `import_colpkg` is unchanged (additive new fn), so it stays unguarded for callers that have no backup folder (testkit parity). Suggest master decide whether to deprecate it. Schema 11 JSON usn still silently falls back to 0 (tolerant reader by design); not changed.
