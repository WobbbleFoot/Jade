# SIZE-CRATETYPE — report (platform)

Status: PARTIAL (waiting for the QUIET SLOT timing run). Branch `agent/platform/SIZE-CRATETYPE`, base main a49ec9b.

## Change
- `app/src-tauri/Cargo.toml`: `crate-type = ["rlib"]`, with a comment naming P17 and cargo-mobile2 (`src/android/target.rs:74`). `lib.rs` `cfg_attr(mobile, tauri::mobile_entry_point)` untouched. No manifest-parsing test (master's answer 1).
- `docs/orchestration/notes/platform.md`: P17.01 note (restore the three types, or a mobile wrapper crate, and prove it).

## Size (dev build of `athena-app`, fresh worktree target dir, `du`/`ls`)
| output | before | after |
|---|---|---|
| `target/debug/libathena_app_lib.a` | 449 MB (470,057,678 B) | not produced |
| `target/debug/libathena_app_lib.so` | 20 MB (20,753,856 B) | not produced |
| `target/debug/libathena_app_lib.rlib` | 121 MB | 121 MB (126,239,006 B) |
| `target/debug/athena-app` | 143 MB (hard-linked to deps) | 142 MB (149,383,552 B listed; same bin) |

The two removed outputs total about 470 MB per profile and are no longer relinked. After: I deleted the old `.a`/`.so` from `target/debug` first, a rebuild did not recreate them.

## Consumers checked
- `cargo build -p athena-app`: OK (cold 3m57s before; 22.7 s relink after the manifest edit).
- `export_bindings` (`--features dev-tools --bin export_bindings`): builds. G5 `bindings_are_up_to_date`: passes (also in `just check-fast`, 170/170).
- `build-release.sh`: reads only `$CARGO_TARGET_DIR/release/bundle`, not the lib outputs. `tools/smoke` and `just smoke-dist` run the `athena-app` binary. `ci.yml` uploads installer bundles only. A repo-wide grep for `athena_app_lib`/`cdylib`/`staticlib` finds only `main.rs` and `export_bindings.rs` (both link the lib by name as rlib) plus docs.
- Not run (needs bundling on 3 OSes): `cargo tauri build`. Covered by the master's fork-build dispatch on this branch.

## Tauri mobile docs and cargo-mobile2 `compile_lib` quotes
Not available. No network from the worktree, and `~/.cargo/registry` has no `cargo-mobile2` source (only `tauri-2.12.7`). I therefore could not re-quote them; the only citation is the path `src/android/target.rs:74` from my plan-phase finding. The master or P17.01 should re-verify it online.

## Quick gate
`G0 PASS — rust (217s)`
`G1 PASS — rust 170 (12s)`
`G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (4s)`
`GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (233s)`
`just check-fast`: OK (170/170).

## Decisions and surprises
- The worktree had no `target/`, so "before" was a cold build in this worktree at the base commit, not a reuse of the main checkout's outputs (those are older commits).
- No scope change. No CCR.

## Pending
`QUIET SLOT NEEDED: one incremental rebuild before/after (time.rs one-line edit), ~6 min`
