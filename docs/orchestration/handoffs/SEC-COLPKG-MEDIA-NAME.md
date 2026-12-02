# Handoff SEC-COLPKG-MEDIA-NAME — package media names stay in the media folder    (handoff 1, 2026-12-02)
**Agent:** interop-parity · **Branch:** agent/interop-parity/SEC-COLPKG-MEDIA-NAME · **Head:** see `git log -1` · **Base:** main@3be3e771
**Dispatch:** build phase of the approved plan (Option R + master changes 1-3).

## Done (committed, WIP: does not compile yet)
- `crates/core/src/import_export/colpkg_media_name_tests.rs` (new, 6 tests) + `mod.rs` test module line.
  Red on base behaviour (run with a `media_target` stub that only joined the name): 5 red, the
  compatibility guard green, as planned.
- `crates/core/src/import_export/colpkg.rs`: `checked_media_names` (before the temp collection is
  built), `media_target` (single plain component + validate_filename + parent == media folder),
  `unsafe_media_name` (`unsafeMediaName`, `zipName`); old separator check removed.

## In progress (exact next action)
- BLOCKED on scope: `normalize_filename`/`validate_filename` live in `crates/core/src/media/files.rs`,
  and `media/mod.rs` declares `mod files;` (private). colpkg.rs imports
  `crate::media::{normalize_filename, validate_filename}`, which needs one line in
  core-storage's `crates/core/src/media/mod.rs`:
  `pub(crate) use files::{normalize_filename, validate_filename};`
- NEXT (after the grant): add that line, `cargo test -p jade-core --lib colpkg_media_name`,
  `package/media.rs` doc comment, `just check-fast`, quick gate, report.

## Not started
- `package/media.rs` doc comment; report; notes.

## Verified state
- Last gate run: NOT RUN. `cargo check -p jade-core --tests` fails only with E0432 on that import.

## Decisions made / things learned
- Master change 3: `restore_colpkg` returns `u32` (no details field) and core has no logging
  crate (no `log`/`tracing` dependency), so the renamed count can be neither put on the result nor
  logged without a manifest change. Not computed; MEDIA-RENAME-NOTICE carries it.

## Requests already sent to master / waiting on
- Grant for the one line in `crates/core/src/media/mod.rs` (revised PLAN in the final message).
