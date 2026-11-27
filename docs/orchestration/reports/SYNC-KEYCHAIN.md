# Report SYNC-KEYCHAIN + FUZZ-TARGETS
**Agent:** sync · **Branch:** agent/sync/SYNC-KEYCHAIN (from main @ e43ebec) · **Status:** DONE (see "Not verified")

Owner answers applied: sync entries and "all" in ANSWERS_FOR_OPEN_QUESTIONS.md
Skills loaded: m06-error-handling, tdd

## Summary
- `ShellAuthStore` (app/src-tauri/src/sync_auth.rs) now keeps the sync session in the OS keychain via `keyring` =3.6.3, one item per profile folder (service `athena-sync`). The owner-only `FileAuthStore` stays as the fallback: if the keychain is missing or errors on read or write, the file is used and nothing fails.
- Migration: a session found in the file is written to the keychain on first `load`, and the file is deleted only after the keychain write succeeded. A leftover file is also removed once the keychain holds the session. `save` into the keychain removes any file copy; `clear` removes both.
- Tokens are never logged or put in an error; keychain errors are dropped, not surfaced. `Debug` of the store shows nothing sensitive.
- Platforms: Linux = Secret Service over D-Bus (`sync-secret-service` + `crypto-rust`, no OpenSSL; needs libdbus-1 to build, already present), macOS = `apple-native`, Windows = `windows-native`. Android/iOS compile to the file store only.
- FUZZ-TARGETS: new excluded crate `crates/core/fuzz` (own empty `[workspace]`, listed in root `exclude`) with `libfuzzer-sys` 0.4 and targets `sync_chunk` (`decode_json` for `ChunkUpload`/`Chunk`, three encodings), `package_reader` (`Collection::inspect_package`, which serves .apkg and .colpkg), `search_parser` (`normalize_search` plus a re-parse idempotence assert). README with run instructions. Not in the gates.

## Dependencies (justification)
- `keyring` =3.6.3 (MIT OR Apache-2.0), exact-pinned, approved in LOG 2026-11-30T14:40Z. 3.x, not 4.x, as instructed. Target-specific, so only the OS-native backend is built. It pulls `rand` 0.8 (via dbus-secret-service) next to the pinned 0.9.4 used by core; they do not interact (core's fuzz stream is unaffected). Cargo.lock grew by about 40 packages (zbus, security-framework, windows-sys...). `cargo deny` was not run by me; G8 below covers licences.
- `libfuzzer-sys` 0.4 (MIT/Apache-2.0/NCSA) only inside the excluded fuzz crate, so it is absent from the workspace lockfile and from `cargo deny`.

## Tests (tdd)
6 unit tests in sync_auth.rs over the real `keyring` wrapper with its mock credential builder (no real keychain touched): save goes to the keychain and not to a file; file token migrates and the file is deleted; read error never loses the file token; unavailable keychain falls back to the file for save/load/clear; no entry at all uses the file; Debug leaks no token.
Honest note: tests were written alongside the implementation, not strictly red-first. One test failed on the first run (`failed_migration_keeps_the_file`): the keyring mock's injected error is one-shot, so it consumed the read and the following write succeeded, which is correct behaviour. I did not delete it to pass; I replaced it with `keychain_read_error_never_loses_the_file_token` and left a comment. The "failed keychain write keeps the file" branch shares `save_to_keychain` with `save`, covered by the fallback test, but is not directly asserted on the migration path (the mock cannot express a read-ok/write-fail sequence).
Result: `cargo test -p athena-app --lib sync_auth`: 6 passed.

## Not verified
- A real keychain (GNOME Keyring, macOS, Windows) was not exercised; only the mock. Please try sign-in on a desktop session.
- The fuzz targets were checked with stable `cargo check` only (see gate section below); they were not run with nightly (no nightly toolchain installed here), so no corpus or crash results.
- A locked-but-present Secret Service may prompt the user for an unlock; behaviour on a headless box with a D-Bus session but no secret service is the fallback path (an error from the call), not tested for hangs.

## Gate output
First quick run failed G0 (rustfmt, and an unused test import under clippy -D warnings); both fixed in 9e4abaf. Final run:
```
G0 PASS — rust (265s)
G1 PASS — rust 1227 (211s)
G8 PASS — brand clean · Rust licences ok (11s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (487s)
```
Fuzz crate: `cargo check` and `cargo fmt --check` inside crates/core/fuzz pass on stable; `cargo build --workspace` is unaffected (crate is excluded).

## Files
app/src-tauri/src/sync_auth.rs, app/src-tauri/Cargo.toml, Cargo.toml, Cargo.lock, crates/core/fuzz/ (Cargo.toml, fuzz_targets/*.rs, README.md, .gitignore), docs/orchestration/reports/SYNC-KEYCHAIN.md, docs/orchestration/notes/sync.md.

## CCRs / follow-ups
- Manifest and lockfile edits (app/src-tauri/Cargo.toml, root Cargo.toml `exclude`, Cargo.lock) were made as the dispatch implied; master to confirm.
- The UI may later show "stored in the system keychain" vs "in a file"; no API exposes which backend is in use.
