# Phase 16 — Public release · Phase 17 — Mobile (optional)

> **Scope (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL):** Jade is a non-commercial, personal project. There is no public release pipeline, no distribution infrastructure and no launch. **DROPPED:** P16.03 code signing, P16.04 auto-update, P16.05 release pipeline, P16.07 beta and launch checklist, and all of Phase 17 (mobile). **Changed:** P16.06 is now a README plus a local manual in the repo (no website). **Still planned:** P16.06, P16.08 (fork-ready build from source); P16.01 and P16.02 are done.

---

## Phase 16 — Public release

### P16.01 — Identity and legal
**Do:** The name **Jade** lives only in `APP_NAME`/`APP_ID` (bundle id e.g. `app.jade.desktop` — the owner must confirm the bundle id and run a trademark and domain check for "Jade" — log it in `OPEN_QUESTIONS.md`; no "Anki" in the name); bundle identifiers; original app icon (1024 master → all platform sizes via `tauri icon`); About window (version, licenses, credits incl. FSRS and "compatible with Anki files" wording); generated third-party notices (`cargo about` + `license-checker`); AGPL source-offer link.
**Commit:** `chore(release): identity and legal (P16.01)`

### P16.02 — Packaging
**Do:** Bundles: macOS `.dmg` (universal or per-arch), Windows NSIS + MSI, Linux AppImage, `.deb`, `.rpm` (+ optional Flatpak manifest and an AUR `PKGBUILD` for Arch users); file associations; installer UX (license, shortcuts); smoke test each artifact in CI with `tauri-driver`/WebDriver where supported.
**Commit:** `build: platform packages (P16.02)`

### P16.03 — Code signing
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
**Do:** macOS Developer ID signing + notarization (hardened runtime entitlements for audio input); Windows signing (Azure Trusted Signing or an OV/EV certificate); Linux artifacts with SHA-256 checksums signed by a GPG key. Document every secret in `docs/release.md`; secrets only in CI.
**Commit:** `build: code signing (P16.03)`

### P16.04 — Auto-update
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
**Do:** `tauri-plugin-updater` with an Ed25519 key pair (private key only in CI secrets; public key in config), `latest.json` on GitHub Releases, stable/beta channels, quiet in-app update UI (badge + "Restart to update", never interrupts a review session), signature verification failure handling.
**Commit:** `feat(app): auto-update (P16.04)`

### P16.05 — Release pipeline
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
**Do:** Tag-triggered workflow with `tauri-apps/tauri-action` matrix (macOS arm64 + x64, Windows x64, Linux x64 + arm64), draft release → manual publish, changelog with `git-cliff` from Conventional Commits, SBOM (CycloneDX), sync-server container image to GHCR, version bump script keeping Cargo/package.json/tauri.conf in sync.
**Commit:** `ci: release pipeline (P16.05)`

### P16.06 — README and local manual
_Changed 2026-12-03 (owner, A-SCOPE-NONCOMMERCIAL): no website. The old goal was a static Astro site with downloads, a hosted manual and a changelog, deployed by CI._
**Needs:** P15.06 (unchanged).
**Do:** A good `README.md` (what Jade is, a screenshot, Anki compatibility in plain factual words, how to build and run it from source with a pointer to `docs/BUILDING.md` from P16.08, how to self-host sync with a pointer to `docs/self-hosting.md`, licence) and a local usage manual `docs/MANUAL.md` (getting started, importing from Anki, studying, editing, browsing, deck options, FSRS explained, sync and self-hosting, backups, privacy: no telemetry and how sync data is handled). Plain Markdown in the repo; no site generator, no hosting, no deploy job. The product name goes through the same rules as the app ("Jade" in prose is fine in docs; never "Anki" as the product name).
**Done when:** a newcomer can build, run, import an Anki deck, study and set up sync using only `README.md` and `docs/MANUAL.md`; every manual section matches the shipped screens after P15.06.
**Commit:** `docs: README and local manual (P16.06)`

### P16.07 — Beta and launch checklist
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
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
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.

### P17.01 — Mobile targets and adaptive layout
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
**Do:** `tauri android init` / `tauri ios init`; compact-width layouts for every screen (single column, tab bar: Today · Decks · Browse · Stats · Settings), safe areas, touch targets ≥ 44 px, reviewer with bottom answer bar, tap-to-reveal, optional swipe gestures, haptics plugin on answers, share-sheet/open-in import of `.apkg`, keyboard avoidance in the editor.
**Crate type (SIZE-CRATETYPE, 2026-11-30):** `app/src-tauri/Cargo.toml` builds the desktop lib as `crate-type = ["rlib"]` only. Mobile needs `["staticlib", "cdylib", "rlib"]` (cargo-mobile2 requires all three; cargo has no target-conditional `crate-type`). This step restores the three types, or adds a small mobile wrapper crate, and proves its choice. Verify the cargo-mobile2 source citation (`src/android/target.rs:74`, unverified offline) when you have it. See `docs/orchestration/notes/platform.md`.
**Commit:** `feat(mobile): targets and adaptive layout (P17.01)`

### P17.02 — Mobile platform integration and stores
> **Status: DROPPED — project is non-commercial, no public release pipeline** (owner, 2026-12-03, A-SCOPE-NONCOMMERCIAL). The text below is kept for reference; the step is not dispatched and blocks nothing.
**Do:** Background-safe sync (sync on foreground/background), storage paths, audio session handling, app lifecycle (pause timers), store assets and listings, TestFlight / Play internal testing pipelines.
**Commit:** `feat(mobile): platform integration and store builds (P17.02)`
