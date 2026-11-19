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

---

## Phase 17 — Mobile (optional; iOS builds require a Mac with Xcode)

### P17.01 — Mobile targets and adaptive layout
**Do:** `tauri android init` / `tauri ios init`; compact-width layouts for every screen (single column, tab bar: Today · Decks · Browse · Stats · Settings), safe areas, touch targets ≥ 44 px, reviewer with bottom answer bar, tap-to-reveal, optional swipe gestures, haptics plugin on answers, share-sheet/open-in import of `.apkg`, keyboard avoidance in the editor.
**Commit:** `feat(mobile): targets and adaptive layout (P17.01)`

### P17.02 — Mobile platform integration and stores
**Do:** Background-safe sync (sync on foreground/background), storage paths, audio session handling, app lifecycle (pause timers), store assets and listings, TestFlight / Play internal testing pipelines.
**Commit:** `feat(mobile): platform integration and store builds (P17.02)`
