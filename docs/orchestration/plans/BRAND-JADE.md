# BRAND-JADE — approved plan (platform afe58cbfa0d4c4e2f phase 1, 2026-11-30)

The full plan is the agent's phase-1 PLAN, logged in LOG.md on 2026-11-30. This file keeps what binds the build.

## Split (approved): three sub-steps, each on its own branch, merged in order
- **BRAND-JADE-a** (~200 lines + ~15 PNGs): every user-visible name becomes Jade. **The identifier stays `…athena` in a**, so no data folder moves before the migration exists. AW-PRIM may branch after a merges.
- **BRAND-JADE-b1** (~750 lines, mostly tests): the migration engine (`app/src-tauri/src/profile/migrate.rs`) as a pure, tested module, not yet wired (temporary `dead_code` allow).
- **BRAND-JADE-b2** (~200 lines): keychain re-key, startup wiring before `Builder::build`, and the id flip (`brand.rs` APP_ID, `brand.ts`, the tauri.conf identifier). The flip never merges without the wiring.

## Part a (as planned)
- `tauri.conf.json`: productName, window title, publisher, copyright, longDescription. Also the macOS and Windows conf titles, and the `Info.plist` microphone string. `legal.rs` COPYRIGHT is "Copyright © 2026 The Jade contributors".
- `generate_notices.py` reads APP_NAME from brand.rs, then THIRD_PARTY_NOTICES.md is regenerated. `repo_checks.py` message aligned.
- `brand.rs` / `brand.ts`: APP_NAME = "Jade" only.
- **i18n:** `translate()` passes `{ appName: APP_NAME, ...params }`. The 7 en keys use `{appName}`. Lock tests: no literal Jade or Athena in `locales/en/*.json`; `t("onboarding.title")` is `Welcome to ${APP_NAME}`; an explicit parameter overrides it; the index.html titles contain APP_NAME.
- `app/index.html`, the dev-gallery `index.html` and `sections-frame.tsx`; `ipc/mock/base.ts` built from APP_NAME.
- `crates/sync-server/src/app.rs:256`: `format!("Please update {}", athena_core::brand::APP_NAME)`.
- **Expected-value test edits** follow the owner's rename. Each uses APP_NAME, never a new literal: `commands/app.rs:120`, `AboutWindow.test.tsx`, `AppFrame.test.tsx:320`, `shortcuts.test.ts:103-104`, `occlusion-ui.test.tsx:51`, `e2e/app-info.spec.ts:28`.
- **Binary and artifacts:** the binary stays `athena-app` (Cargo bin name; `mainBinaryName` not set). Bundles become Jade_*. No ci.yml change.
- **Kept internal** (A-NAME-JADE: file formats, wire and code identifiers): the `athena://` scheme, `athena-card:`/`athena-media:`/`athena-plugin:` protocols, `.athenaplugin`, `window.athena`, `X-Athena-Sync-Version`, localStorage keys, keychain service `athena-sync`, icon file name, Docker image names.
- **Baselines:**
  1. Run gallery.visual once (PW_VISUAL=1, 2 workers).
  2. Regenerate exactly the failing images whose only change is the name (`--update-snapshots --grep`).
  3. Run the full visual spec again: 0 differences.
  4. List the files for apple-designer and the master.

## Part b (as planned)
- **Roots per OS:** Linux `~/.local/share/<id>` (data + webview store) and `~/.config/<id>` (window state); macOS Application Support plus a best-effort copy of `~/Library/WebKit/<id>/WebsiteData`; Windows Roaming + Local (WebView2).
- **Per root:** old absent → nothing. Old present, new absent → migrate. New present → never touch either, log `BothExist`.
- **Migrate:**
  1. Wipe any stale `<new>.migrating`.
  2. Take a shared read-only lock on each old `collection.lock`; fail with "close the previous version first" if one is locked.
  3. Copy into staging, skipping lock, `*.shm`, symlinks and special files. Owner-writable perms.
  4. Verify: file set, sizes, a byte comparison of SQLite files, then core's integrity check.
  5. (b2) Keychain re-key.
  6. Write and fsync the marker `.migrated-from.json`.
  7. Atomic rename of staging to new.
- **Failures:** remove staging, leave old untouched and new absent. Show a blocking native dialog naming the old path, then exit 1. Never start on an empty new folder.
- **Never delete or modify old data.**
- Optional pin: `bundle.windows.wix.upgradeCode`, if the schema accepts it.
- **Tests 1–13** as planned (temp dirs; data_safety "no file deleted" snapshot over every case; per-OS root derivation; a `SecretStore` fake for the re-key).

## Master's answers (PLAN-OK pending apple-designer's read of part a, 2026-11-30)
1. **Split approved.** a first. b1 and b2 are separate steps after it.
2. **Old data is never deleted, modified or "retired" in this step.** The owner's "so nothing is lost" and the brief rank above A-NAME-JADE's "retire". Manual cleanup is documented. A later "Remove old data" action needs its own step.
3. **A byte-identical copy that fails the integrity check is a warning in the marker, not a block** (the source was already damaged; Check Database exists).
4. **Startup abort with a native dialog** on migration failure: approved. Verify it by fault injection on Linux. Say plainly in the report that macOS and Windows are covered by tests only.
5. **No local release build.** The master runs a CI dispatch with `platforms=all` (fork-build on 3 OSes) on the a branch, to confirm artifact names and the desktop entry.
6. **The previous-id const stays private** in migrate.rs. No core API change.
7. **`athena://` and `.athenaplugin` stay internal**, as file formats and identifiers (A-NAME-JADE). Wayland icon matching is pre-existing and out of scope.
8. **Grants:**
   - a: the i18n catalogues and `i18n/index.ts`; `app/index.html`; the dev-gallery files; `ipc/mock/base.ts`; the named test files; `crates/sync-server/src/app.rs` (one line); `brand.rs` and `brand.ts` (APP_NAME only); the APP_NAME line of `app/src/ipc/bindings.ts`, set by hand to the exact regenerated text (the master re-runs `just bindings` at merge to confirm).
   - b2: `lib.rs` (~30 lines), `sync_auth.rs`, brand APP_ID.
9. **Manifest:** `dirs = "7"` in `app/src-tauri/Cargo.toml` is approved for b1 (already in Cargo.lock through Tauri; MIT/Apache). The master adds it before b1 dispatches.
10. **Effort:** high for all three (b is data safety).
