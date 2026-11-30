# Phase 16 — Public release · Phase 17 — Mobile (optional)

---

## Phase 16 — Public release

### P16.01 — Identity and legal
**Do:** The name **Athena** lives only in `APP_NAME`/`APP_ID` (bundle id e.g. `app.athena.desktop` — the owner must confirm the bundle id and run a trademark and domain check for "Athena" — log it in `OPEN_QUESTIONS.md`; no "Anki" in the name); bundle identifiers; original app icon (1024 master → all platform sizes via `tauri icon`); About window (version, licenses, credits incl. FSRS and "compatible with Anki files" wording); generated third-party notices (`cargo about` + `license-checker`); AGPL source-offer link.
**Commit:** `chore(release): identity and legal (P16.01)`

### P16.02 — Packaging
**Do:** Bundles: macOS `.dmg` (universal or per-arch), Windows NSIS + MSI, Linux AppImage, `.deb`, `.rpm` (+ optional Flatpak manifest and an AUR `PKGBUILD` for Arch users); file associations; installer UX (license, shortcuts); smoke test each artifact in CI with `tauri-driver`/WebDriver where supported.
**Commit:** `build: platform packages (P16.02)`

### P16.03 — Code signing
**Do:** macOS Developer ID signing + notarization (hardened runtime entitlements for audio input); Windows signing (Azure Trusted Signing or an OV/EV certificate); Linux artifacts with SHA-256 checksums signed by a GPG key. Document every secret in `docs/release.md`; secrets only in CI.
**Commit:** `build: code signing (P16.03)`

### P16.04 — Auto-update
**Do:** `tauri-plugin-updater` with an Ed25519 key pair (private key only in CI secrets; public key in config), `latest.json` on GitHub Releases, stable/beta channels, quiet in-app update UI (badge + "Restart to update", never interrupts a review session), signature verification failure handling.
**Commit:** `feat(app): auto-update (P16.04)`

### P16.05 — Release pipeline
**Do:** Tag-triggered workflow with `tauri-apps/tauri-action` matrix (macOS arm64 + x64, Windows x64, Linux x64 + arm64), draft release → manual publish, changelog with `git-cliff` from Conventional Commits, SBOM (CycloneDX), sync-server container image to GHCR, version bump script keeping Cargo/package.json/tauri.conf in sync.
**Commit:** `ci: release pipeline (P16.05)`

### P16.06 — Website and manual
**Do:** Static site (Astro) with the design system's tokens: landing page (hero screenshot, features, honest comparison/compatibility notes), downloads (auto-detect OS), user manual (getting started, importing from Anki, study, editing, browsing, options, FSRS explained, sync, self-hosting), privacy policy (no telemetry; sync data handling), changelog; deploy to GitHub Pages or Cloudflare Pages via CI.
**Commit:** `docs: website and manual (P16.06)`

### P16.07 — Beta and launch checklist
**Do:** `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue/PR templates (bug report asks for version, OS, steps, optional anonymised `.apkg`), opt-in crash reporting (scrubbed), a beta channel run with real Anki users' collections (import checklist), a release checklist (`docs/release.md`): all CI green, parity suite green, budgets met, a11y audit clean, signed artifacts verified on clean VMs, update from previous version tested, sync server deployed and monitored.
**Done when:** v1.0.0 is published.
**Commit:** `chore(release): launch readiness (P16.07)`

### P16.08 — Fork-ready build from source
_Added 2026-11-26 at the owner's request: anyone must be able to fork the repository and build the app (and the sync server) themselves._
**Do:**
- `docs/BUILDING.md`: exact prerequisites per OS (Linux distro packages for WebKitGTK 4.1 etc. for Debian/Ubuntu, Fedora, Arch; macOS Xcode Command Line Tools; Windows MSVC Build Tools + WebView2), toolchain pins (rust-toolchain.toml, .nvmrc, Corepack/pnpm), the dev tools needed for checks (just, cargo-nextest, cargo-deny — with versions), and step-by-step commands for: dev run, unsigned release build (`pnpm -C app tauri build`), where the installers land, the CLI, and the sync server (binary + container). README links to it.
- `tools/doctor.sh` (+ `.ps1` for Windows): checks every prerequisite and prints the exact fix command for anything missing; `just doctor`.
- Release builds must **not require any secret**: code signing, notarisation and updater signing are skipped automatically when their env vars are absent (with a clear log line), never a build failure. Updater stays disabled in self-built binaries unless the builder supplies their own key.
- No build step may depend on private resources (private repos, the owner's servers, paid services); bundle ids / names stay overridable for forks (document how to rebrand a fork without touching the AGPL notices).
- CI job `fork-build` in `ci.yml`: from a clean checkout, on ubuntu-22.04, macOS and Windows, runs doctor, installs with frozen lockfiles, builds unsigned installers and uploads them as artifacts. It must use **no secrets** and pass on a fork (test by running it on `pull_request` from a branch with secrets unavailable).
**Done when:** a clean clone on each OS builds installable artifacts with only the documented steps (proved by the `fork-build` CI job); the master has reproduced the Linux build from a fresh clone on a machine without the dev caches.
**Commit:** `build: fork-ready build from source (P16.08)`

---

## Phase 17 — Mobile (optional; iOS builds require a Mac with Xcode)

### P17.01 — Mobile targets and adaptive layout
**Do:** `tauri android init` / `tauri ios init`; compact-width layouts for every screen (single column, tab bar: Today · Decks · Browse · Stats · Settings), safe areas, touch targets ≥ 44 px, reviewer with bottom answer bar, tap-to-reveal, optional swipe gestures, haptics plugin on answers, share-sheet/open-in import of `.apkg`, keyboard avoidance in the editor.
**Crate type (SIZE-CRATETYPE, 2026-11-30):** `app/src-tauri/Cargo.toml` builds the desktop lib as `crate-type = ["rlib"]` only. Mobile needs `["staticlib", "cdylib", "rlib"]` (cargo-mobile2 requires all three; cargo has no target-conditional `crate-type`). This step restores the three types, or adds a small mobile wrapper crate, and proves its choice. Verify the cargo-mobile2 source citation (`src/android/target.rs:74`, unverified offline) when you have it. See `docs/orchestration/notes/platform.md`.
**Commit:** `feat(mobile): targets and adaptive layout (P17.01)`

### P17.02 — Mobile platform integration and stores
**Do:** Background-safe sync (sync on foreground/background), storage paths, audio session handling, app lifecycle (pause timers), store assets and listings, TestFlight / Play internal testing pipelines.
**Commit:** `feat(mobile): platform integration and store builds (P17.02)`
