# SIZE-CRATETYPE — plan (platform, abb4cb8dc484ca4da, 2026-11-30) — PLAN-OK (option A, comment only)

## Finding
- `app/src-tauri/Cargo.toml:14` sets `crate-type = ["staticlib","cdylib","rlib"]`. Nothing in the repo consumes the `.a` or `.so` outputs; the only artifact paths are the installer bundles in `ci.yml:284-289`.
- `lib.rs:45` `cfg_attr(mobile, tauri::mobile_entry_point)` stays as it is.
- Mobile needs all three types: cargo-mobile2's `src/android/target.rs:74` error demands them. Cargo has no target-conditional `crate-type`.

## Options
- **A (recommended):** desktop uses `["rlib"]` now. P17.01 restores the three types, or adds a mobile wrapper crate, and proves its choice.
- **B:** a mobile wrapper crate now. Not now (YAGNI).
- **C:** keep the three types and shrink the outputs. Rejected.
- **D:** a `--config` override. Not supported.

## Consumers checked
- `cargo tauri dev` and `cargo tauri build`
- `build-release.sh`
- `tools/smoke`
- `export_bindings` and G5 `bindings_are_up_to_date`
- fork-build: the master proves it with a dispatch on the branch.

## Master's answers (PLAN-OK)
1. **Option A, with the comment only.** The comment above `crate-type` names P17 and the cargo-mobile2 requirement, with a quoted path. No manifest-parsing test: it checks configuration rather than behaviour, P17 changes it on purpose, and a regression shows up as build size, not as a failure.
2. **In the build phase,** re-fetch and quote the Tauri mobile docs and cargo-mobile2 `compile_lib` in the report, as you proposed. Add a P17.01 note in `docs/orchestration/notes/platform.md` (and tell the master, who adds it to the P17.01 step text).
3. **Measurement, slimmed down:**
   - The size saving is measured with `du` on the `athena_app_lib` outputs after a dev build. It is size, not timing, so it needs no quiet slot.
   - Time: one before and one after incremental rebuild (the one-line `crates/core/src/time.rs` edit). That needs a QUIET SLOT of ~6 min, not 3 runs each. The expected gain is small, so report it honestly either way.
   - No clean `cargo tauri build` slot: the master's fork-build dispatch on the branch covers bundling on 3 OSes before merge.
4. **Machine:** the build waits until the WARMUP-SCREENS proof slot ends (07:45Z).
